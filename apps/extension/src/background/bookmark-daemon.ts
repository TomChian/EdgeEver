import {
  BOOKMARK_SYNC_DEBOUNCE_MS,
  backfillBookmarkTableWithCloudAi,
  ensureBookmarkTableMemo,
  getBookmarkSyncLocalState,
  getBookmarkTableSettings,
  saveBookmarkTableSettings,
  syncBrowserBookmarksToTable,
  updateBookmarkTableRowFields,
  type BookmarkTableSettings,
} from "../bookmark-table-sync";
import { type BookmarkCategoryKey } from "../bookmark";
import { getSettings } from "../extension";

let listenersAttached = false;
let importingBookmarks = false;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let pendingResyncAfterRun = false;
let activeSyncPromise: Promise<unknown> | null = null;
let activeEnsurePromise: Promise<{
  tableMemoId: string;
  btSettings: BookmarkTableSettings;
  created: boolean;
}> | null = null;
let autoEnableSyncOnNextBookmarksGrantUntil = 0;

async function hasBookmarksApiPermission(): Promise<boolean> {
  if (typeof chrome === "undefined" || !chrome.permissions?.contains) {
    return Boolean(chrome?.bookmarks?.getTree);
  }
  try {
    return await chrome.permissions.contains({ permissions: ["bookmarks"] });
  } catch {
    return false;
  }
}

function scheduleDebouncedBookmarkSync(delayMs = BOOKMARK_SYNC_DEBOUNCE_MS): void {
  if (importingBookmarks) return;
  if (debounceTimer) {
    clearTimeout(debounceTimer);
  }
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    void triggerAutomaticBookmarkMirrorSync();
  }, delayMs);
}

async function triggerAutomaticBookmarkMirrorSync(): Promise<void> {
  if (importingBookmarks) return;
  const [settings, btSettings, permitted] = await Promise.all([
    getSettings(),
    getBookmarkTableSettings(),
    hasBookmarksApiPermission(),
  ]);
  if (
    !permitted ||
    !chrome.bookmarks?.getTree ||
    !settings.instanceUrl.trim() ||
    !settings.token.trim() ||
    !btSettings.enabled ||
    !btSettings.browserSyncEnabled
  ) {
    return;
  }

  if (btSettings.tableMemoId) {
    const localState = await getBookmarkSyncLocalState(settings.instanceUrl, btSettings.tableMemoId);
    if (localState.lastError?.paused) {
      // Halted by 401/402/403/429 circuit breaker until manual sync or settings update
      return;
    }
  }

  if (activeSyncPromise) {
    pendingResyncAfterRun = true;
    return;
  }

  activeSyncPromise = syncBrowserBookmarksToTable({ settings, btSettings })
    .catch(() => undefined)
    .finally(() => {
      activeSyncPromise = null;
      if (pendingResyncAfterRun) {
        pendingResyncAfterRun = false;
        scheduleDebouncedBookmarkSync(BOOKMARK_SYNC_DEBOUNCE_MS);
      }
    });
  await activeSyncPromise;
}

export function attachBookmarkMirrorListenersIfAvailable(): void {
  if (listenersAttached || typeof chrome === "undefined" || !chrome.bookmarks) {
    return;
  }
  listenersAttached = true;

  const onMutation = () => {
    scheduleDebouncedBookmarkSync(BOOKMARK_SYNC_DEBOUNCE_MS);
  };

  chrome.bookmarks.onCreated?.addListener(onMutation);
  chrome.bookmarks.onChanged?.addListener(onMutation);
  chrome.bookmarks.onMoved?.addListener(onMutation);
  chrome.bookmarks.onRemoved?.addListener(onMutation);
  chrome.bookmarks.onImportBegan?.addListener(() => {
    importingBookmarks = true;
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
  });
  chrome.bookmarks.onImportEnded?.addListener(() => {
    importingBookmarks = false;
    scheduleDebouncedBookmarkSync(3_000);
  });
}

async function activateBrowserSyncAfterFirstEnableGrant(): Promise<void> {
  if (activeEnsurePromise) {
    await activeEnsurePromise.catch(() => undefined);
  }
  const btSettings = await getBookmarkTableSettings();
  if (!btSettings.enabled) return;
  if (!btSettings.browserSyncEnabled) {
    await saveBookmarkTableSettings({
      ...btSettings,
      browserSyncEnabled: true,
    });
  }
  attachBookmarkMirrorListenersIfAvailable();
  void triggerAutomaticBookmarkMirrorSync();
}

export function registerBookmarkDaemonLifecycle(): void {
  attachBookmarkMirrorListenersIfAvailable();
  chrome.permissions?.onAdded?.addListener?.((added: { permissions?: string[] }) => {
    if (added?.permissions?.includes("bookmarks")) {
      attachBookmarkMirrorListenersIfAvailable();
      if (Date.now() < autoEnableSyncOnNextBookmarksGrantUntil) {
        autoEnableSyncOnNextBookmarksGrantUntil = 0;
        void activateBrowserSyncAfterFirstEnableGrant();
      }
    }
  });
  chrome.runtime?.onStartup?.addListener?.(() => {
    attachBookmarkMirrorListenersIfAvailable();
    scheduleDebouncedBookmarkSync(5_000);
  });
}

export async function handleEnsureBookmarkTableMessage(options?: {
  forceCreateNew?: boolean;
  autoEnableSyncOnPermission?: boolean;
  enableBrowserSync?: boolean;
}): Promise<{
  ok: true;
  tableMemoId: string;
  btSettings: BookmarkTableSettings;
  created: boolean;
}> {
  if (options?.autoEnableSyncOnPermission) {
    autoEnableSyncOnNextBookmarksGrantUntil = Date.now() + 60_000;
  }

  const runEnsure = async () => {
    const [settings, btSettings] = await Promise.all([
      getSettings(),
      getBookmarkTableSettings(),
    ]);
    const ensured = await ensureBookmarkTableMemo(
      settings,
      { ...btSettings, enabled: true },
      { forceCreateNew: options?.forceCreateNew === true },
    );
    return {
      tableMemoId: ensured.snapshot.memoId,
      btSettings: ensured.btSettings,
      created: ensured.created,
    };
  };

  let ensured: {
    tableMemoId: string;
    btSettings: BookmarkTableSettings;
    created: boolean;
  };
  if (options?.forceCreateNew) {
    ensured = await runEnsure();
  } else {
    if (!activeEnsurePromise) {
      activeEnsurePromise = runEnsure().finally(() => {
        activeEnsurePromise = null;
      });
    }
    ensured = await activeEnsurePromise;
  }

  let finalBt = ensured.btSettings;
  if (options?.enableBrowserSync) {
    autoEnableSyncOnNextBookmarksGrantUntil = 0;
    const permitted = await hasBookmarksApiPermission();
    if (permitted) {
      const latestStored = await getBookmarkTableSettings();
      finalBt = {
        ...ensured.btSettings,
        ...latestStored,
        enabled: true,
        browserSyncEnabled: true,
      };
      await saveBookmarkTableSettings(finalBt);
      attachBookmarkMirrorListenersIfAvailable();
      void triggerAutomaticBookmarkMirrorSync();
    }
  } else if (Date.now() < autoEnableSyncOnNextBookmarksGrantUntil && (await hasBookmarksApiPermission())) {
    // User already granted "bookmarks" while ensureBookmarkTableMemo was in flight
    autoEnableSyncOnNextBookmarksGrantUntil = 0;
    finalBt = {
      ...ensured.btSettings,
      enabled: true,
      browserSyncEnabled: true,
    };
    await saveBookmarkTableSettings(finalBt);
    attachBookmarkMirrorListenersIfAvailable();
    void triggerAutomaticBookmarkMirrorSync();
  }

  return {
    ok: true,
    tableMemoId: ensured.tableMemoId,
    btSettings: finalBt,
    created: ensured.created,
  };
}

export async function handleManualBookmarkTableSyncMessage(): Promise<{
  ok: boolean;
  tableMemoId: string;
  stats: {
    totalBrowserBookmarks: number;
    added: number;
    updated: number;
    removed: number;
    aiClassified: number;
  };
  error?: { code: string; message: string; upgradeUrl?: string | null };
}> {
  attachBookmarkMirrorListenersIfAvailable();
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  if (activeSyncPromise) {
    await activeSyncPromise.catch(() => undefined);
  }

  const [settings, btSettings, permitted] = await Promise.all([
    getSettings(),
    getBookmarkTableSettings(),
    hasBookmarksApiPermission(),
  ]);
  if (!permitted || !chrome.bookmarks?.getTree) {
    throw new Error("Bookmarks permission has not been granted.");
  }

  const runPromise = syncBrowserBookmarksToTable({
    settings,
    btSettings: { ...btSettings, enabled: true, browserSyncEnabled: true },
  });
  activeSyncPromise = runPromise;
  try {
    return await runPromise;
  } finally {
    activeSyncPromise = null;
  }
}

export async function handleBackfillBookmarkTableAiMessage(): Promise<{
  ok: boolean;
  aiClassified: number;
  exhausted: boolean;
  upgradeUrl: string | null;
}> {
  if (activeSyncPromise) {
    await activeSyncPromise.catch(() => undefined);
  }
  const [settings, btSettings] = await Promise.all([
    getSettings(),
    getBookmarkTableSettings(),
  ]);
  const runPromise = backfillBookmarkTableWithCloudAi({ settings, btSettings });
  activeSyncPromise = runPromise;
  try {
    return await runPromise;
  } finally {
    activeSyncPromise = null;
  }
}

export async function handleUpdateBookmarkTableRowMessage(input: {
  tableMemoId: string;
  recordId: string;
  categoryKey: BookmarkCategoryKey;
  summary: string;
}): Promise<{ ok: true }> {
  const settings = await getSettings();
  await updateBookmarkTableRowFields({
    settings,
    tableMemoId: input.tableMemoId,
    recordId: input.recordId,
    categoryKey: input.categoryKey,
    summary: input.summary,
  });
  return { ok: true };
}
