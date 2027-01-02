import { type TableRecord } from "@edgeever/shared/table";
import {
  classifyBookmarksWithCloudAi,
  type CloudBookmarkAiInput,
} from "./bookmark-cloud-ai";
import {
  BOOKMARK_TABLE_FIELD_IDS,
  BOOKMARK_TABLE_MEMO_TAG,
  resolveBookmarkSchemaLocale,
  resolveCategoryOptionForFields,
} from "./bookmark-table-schema";
import {
  getBookmarkSyncLocalState,
  saveBookmarkSyncLocalState,
  type BookmarkTableSettings,
} from "./bookmark-table-storage";
import {
  applyTableOperationsInBatches,
  fetchRemoteBookmarkTableSnapshot,
  type RemoteBookmarkTableSnapshot,
  type TableRecordOperation,
} from "./bookmark-table-sync";
import { normalizeInstanceUrl, type ExtensionSettings } from "./extension";

export function countUnclassifiedBookmarkRows(
  records: ReadonlyMap<string, Record<string, unknown>> | readonly TableRecord[],
  aiClassifiedIds: Readonly<Record<string, true>>,
): number {
  let count = 0;
  if (Array.isArray(records)) {
    for (const rec of records) {
      if (aiClassifiedIds[rec.id]) continue;
      const summary = String(rec.cells?.[BOOKMARK_TABLE_FIELD_IDS.summary] ?? "").trim();
      const url = String(rec.cells?.[BOOKMARK_TABLE_FIELD_IDS.url] ?? "").trim();
      if (!summary && url) count += 1;
    }
    return count;
  }
  for (const [recordId, cells] of (records as ReadonlyMap<string, Record<string, unknown>>).entries()) {
    if (aiClassifiedIds[recordId]) continue;
    const summary = String(cells[BOOKMARK_TABLE_FIELD_IDS.summary] ?? "").trim();
    const url = String(cells[BOOKMARK_TABLE_FIELD_IDS.url] ?? "").trim();
    if (!summary && url) count += 1;
  }
  return count;
}

/**
 * Searches the account for an already-created Bookmark Multi-Dimensional Table
 * (`tag=bookmarks-table`) so a second browser (e.g. Edge / Firefox / another PC)
 * automatically binds and merges into the exact same table instead of creating a duplicate.
 */
export async function findExistingRemoteBookmarkTable(
  settings: ExtensionSettings,
  fetchImpl: typeof fetch = fetch,
): Promise<RemoteBookmarkTableSnapshot | null> {
  const baseUrl = normalizeInstanceUrl(settings.instanceUrl);
  if (!baseUrl || !settings.token.trim()) return null;

  try {
    const res = await fetchImpl(
      `${baseUrl}/api/v1/memos?tag=${encodeURIComponent(BOOKMARK_TABLE_MEMO_TAG)}&limit=8&includeTotal=0`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${settings.token}`,
          Accept: "application/json",
        },
      },
    );
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as {
      memos?: Array<{ id?: unknown; tags?: unknown }>;
    } | null;
    if (!Array.isArray(data?.memos)) return null;

    for (const candidate of data.memos) {
      const id = typeof candidate?.id === "string" ? candidate.id.trim() : "";
      if (!id) continue;
      if (Array.isArray(candidate.tags) && !candidate.tags.includes(BOOKMARK_TABLE_MEMO_TAG)) {
        continue;
      }
      const snapshot = await fetchRemoteBookmarkTableSnapshot(settings, id, fetchImpl);
      if (snapshot) {
        return snapshot;
      }
    }
  } catch {
    // Fall back to creating a fresh table if discovery fails
  }
  return null;
}

export async function backfillBookmarkTableWithCloudAi(input: {
  settings: ExtensionSettings;
  btSettings: BookmarkTableSettings;
  maxItems?: number;
  locale?: string;
  fetchImpl?: typeof fetch;
}): Promise<{
  ok: boolean;
  aiClassified: number;
  unclassifiedCount: number;
  exhausted: boolean;
  upgradeUrl: string | null;
}> {
  const { settings, btSettings } = input;
  if (!btSettings.enabled || !btSettings.cloudAiEnabled || !btSettings.tableMemoId) {
    return { ok: true, aiClassified: 0, unclassifiedCount: 0, exhausted: false, upgradeUrl: null };
  }
  const fetchFn = input.fetchImpl ?? fetch;
  const snapshot = await fetchRemoteBookmarkTableSnapshot(
    settings,
    btSettings.tableMemoId,
    fetchFn,
  );
  if (!snapshot) {
    return { ok: false, aiClassified: 0, unclassifiedCount: 0, exhausted: false, upgradeUrl: null };
  }

  const localState = await getBookmarkSyncLocalState(settings.instanceUrl, snapshot.memoId);
  const nextAiClassifiedIds: Record<string, true> = { ...localState.aiClassifiedIds };
  const limit = Math.max(1, Math.min(200, input.maxItems ?? 200));
  const candidates: CloudBookmarkAiInput[] = [];

  for (const [recordId, cells] of snapshot.records.entries()) {
    if (candidates.length >= limit) break;
    if (nextAiClassifiedIds[recordId]) continue;
    const existingSummary = String(cells[BOOKMARK_TABLE_FIELD_IDS.summary] ?? "").trim();
    if (existingSummary) continue;
    const url = String(cells[BOOKMARK_TABLE_FIELD_IDS.url] ?? "").trim();
    if (!url) continue;
    const title = String(cells[BOOKMARK_TABLE_FIELD_IDS.title] ?? "").trim() || url;
    const folder = String(cells[BOOKMARK_TABLE_FIELD_IDS.folder] ?? "").trim();
    candidates.push({ id: recordId, title, url, ...(folder ? { folder } : {}) });
  }

  if (candidates.length === 0) {
    const remaining = countUnclassifiedBookmarkRows(snapshot.records, nextAiClassifiedIds);
    if (localState.unclassifiedCount !== remaining) {
      await saveBookmarkSyncLocalState(settings.instanceUrl, snapshot.memoId, {
        ...localState,
        unclassifiedCount: remaining,
      });
    }
    return { ok: true, aiClassified: 0, unclassifiedCount: remaining, exhausted: false, upgradeUrl: null };
  }

  const aiOutcome = await classifyBookmarksWithCloudAi(settings, candidates, {
    locale: input.locale,
    fetchImpl: fetchFn,
    btSettings,
  });

  if (aiOutcome.results.length > 0) {
    const schemaLocale = resolveBookmarkSchemaLocale(input.locale);
    const aiOps: TableRecordOperation[] = aiOutcome.results.map((r) => {
      nextAiClassifiedIds[r.id] = true;
      const appliedCells = snapshot.records.get(r.id);
      if (appliedCells && r.summary) {
        appliedCells[BOOKMARK_TABLE_FIELD_IDS.summary] = r.summary;
      }
      return {
        op: "update_record",
        recordId: r.id,
        cells: {
          [BOOKMARK_TABLE_FIELD_IDS.category]: resolveCategoryOptionForFields(
            snapshot.fields,
            r.categoryKey,
            schemaLocale,
          ),
          ...(r.summary ? { [BOOKMARK_TABLE_FIELD_IDS.summary]: r.summary } : {}),
        },
      };
    });
    await applyTableOperationsInBatches(
      settings,
      snapshot.memoId,
      snapshot.revision,
      aiOps,
      fetchFn,
    ).catch(async () => {
      const refreshed = await fetchRemoteBookmarkTableSnapshot(
        settings,
        snapshot.memoId,
        fetchFn,
      );
      if (refreshed) {
        await applyTableOperationsInBatches(
          settings,
          refreshed.memoId,
          refreshed.revision,
          aiOps,
          fetchFn,
        ).catch(() => undefined);
      }
    });
  }

  const unclassifiedCount = countUnclassifiedBookmarkRows(snapshot.records, nextAiClassifiedIds);

  await saveBookmarkSyncLocalState(settings.instanceUrl, snapshot.memoId, {
    ...localState,
    aiClassifiedIds: nextAiClassifiedIds,
    unclassifiedCount,
    ...(aiOutcome.exhausted
      ? {
          lastError: {
            code: "ai_credits_exhausted",
            message: "AI credits exhausted",
            upgradeUrl: aiOutcome.upgradeUrl,
            paused: false,
          },
        }
      : {}),
  });

  return {
    ok: true,
    aiClassified: aiOutcome.results.length,
    unclassifiedCount,
    exhausted: aiOutcome.exhausted,
    upgradeUrl: aiOutcome.upgradeUrl,
  };
}
