import { useEffect, useState, type FormEvent } from "react";
import { ChevronRight, ExternalLink } from "lucide-react";
import {
  fetchCloudAiCreditsStatus,
  isOfficialCloudAiInstance,
  OFFICIAL_CLOUD_AI_ORIGIN,
  type CloudAiCreditsStatus,
} from "../bookmark-cloud-ai";
import {
  beginExtensionCloudOAuth,
  completeExtensionCloudOAuthCallback,
  getStoredCloudAccountProfiles,
  saveStoredCloudAccountProfile,
  type CloudAccountProfile,
  type ExtensionCloudOAuthProvider,
  type ExtensionCloudOAuthPurpose,
} from "../cloud-oauth";
import {
  DEFAULT_BOOKMARK_TABLE_SETTINGS,
  getBookmarkSyncLocalState,
  getBookmarkTableSettings,
  saveBookmarkTableSettings,
  type BookmarkSyncLocalState,
  type BookmarkTableSettings,
} from "../bookmark-table-sync";
import {
  DEFAULT_SETTINGS,
  getInstancePermissionPattern,
  getSettings,
  listNotebooks,
  normalizeInstanceUrl,
  requestInstancePermission,
  saveSettings,
  testConnection,
  type ExtensionSettings,
  type Notebook,
} from "../extension";
import {
  getApiTokensUrl,
  isSelfHostedInstanceUrl,
  resolveEffectiveInstanceUrl,
  resolveNotebookIdOnConnectionChange,
} from "../options-state";
import { getDiagnosticInfo, diagnosticText, type DiagnosticInfo } from "../diagnostics";
import { t } from "../i18n";
import {
  CloudOAuthSignInButtons,
  ConnectedCloudAccountCard,
} from "./cloud-account-widgets";
import { BookmarkTableOptionsCard } from "./options-bookmark-table-card";
import { Button, Input, Status, type Feedback } from "./primitives";
import { platformGroups } from "./platforms";

const diagnosticFields = [
  ["extensionVersion", "extensionVersion"], ["manifestVersion", "manifestVersion"], ["browserVersion", "browser"],
  ["systemVersion", "system"], ["extensionId", "extensionId"], ["instanceOrigin", "instanceOrigin"], ["instancePermission", "instancePermission"],
] as const;
const selectStyle = "h-10 w-full rounded-md border border-border bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35 disabled:opacity-50";

async function preloadNotebooksIfPermitted(settings: ExtensionSettings): Promise<Notebook[] | null> {
  if (!settings.instanceUrl.trim() || !settings.token.trim()) return null;
  if (typeof chrome.permissions?.contains !== "function") return null;
  try {
    const pattern = getInstancePermissionPattern(settings.instanceUrl);
    const granted = await chrome.permissions.contains({ origins: [pattern] });
    if (!granted) return null;
    const result = await listNotebooks(settings);
    return result.notebooks;
  } catch {
    return null;
  }
}

export function Options() {
  const requestedOrigin = new URLSearchParams(window.location.search).get("modelOrigin");
  const modelOrigin = requestedOrigin && /^https?:\/\/[^/]+\/\*$/.test(requestedOrigin) ? requestedOrigin : null;
  const [modelAccess, setModelAccess] = useState(false);
  const [modelBusy, setModelBusy] = useState(false);
  const [modelFeedback, setModelFeedback] = useState<Feedback>({ message: "" });

  const [savedSettings, setSavedSettings] = useState<ExtensionSettings>(DEFAULT_SETTINGS);
  const [useSelfHosted, setUseSelfHosted] = useState(false);
  const [customInstanceUrl, setCustomInstanceUrl] = useState("");
  const [token, setToken] = useState("");

  const [ready, setReady] = useState(false);
  const [notebooks, setNotebooks] = useState<Notebook[]>([]);
  const [notebooksInstanceUrl, setNotebooksInstanceUrl] = useState("");
  const [diagnostics, setDiagnostics] = useState<DiagnosticInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [copyBusy, setCopyBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>({ message: "" });
  const [prefFeedback, setPrefFeedback] = useState<Feedback>({ message: "" });
  const [copyFeedback, setCopyFeedback] = useState<Feedback>({ message: "" });

  const [btSettings, setBtSettings] = useState<BookmarkTableSettings>(DEFAULT_BOOKMARK_TABLE_SETTINGS);
  const [btSyncState, setBtSyncState] = useState<BookmarkSyncLocalState | null>(null);
  const [btBusy, setBtBusy] = useState(false);
  const [btFeedback, setBtFeedback] = useState<Feedback>({ message: "" });
  const [cloudAiStatus, setCloudAiStatus] = useState<CloudAiCreditsStatus | null>(null);
  const [cloudAiTokenDraft, setCloudAiTokenDraft] = useState("");
  const [editingCloudAiToken, setEditingCloudAiToken] = useState(false);
  const [highlightBookmarkSection, setHighlightBookmarkSection] = useState(false);
  const [oauthBusy, setOauthBusy] = useState(false);
  const [backfillBusy, setBackfillBusy] = useState(false);
  const [primaryProfile, setPrimaryProfile] = useState<CloudAccountProfile | null>(null);
  const [cloudAiProfile, setCloudAiProfile] = useState<CloudAccountProfile | null>(null);

  const isConnected = Boolean(savedSettings.instanceUrl.trim() && savedSettings.token.trim());
  const isOfficialCloud = isOfficialCloudAiInstance(savedSettings.instanceUrl);
  const effectiveInstanceUrl = resolveEffectiveInstanceUrl({ useSelfHosted, customInstanceUrl });
  const tokenSettingsUrl = getApiTokensUrl(effectiveInstanceUrl);

  async function refreshCloudAiAndSyncState(activeSettings: ExtensionSettings, activeBt: BookmarkTableSettings) {
    if (!activeSettings.instanceUrl.trim() || !activeSettings.token.trim()) {
      setCloudAiStatus(null);
      setBtSyncState(null);
      return;
    }
    const [aiStat, syncStat] = await Promise.all([
      fetchCloudAiCreditsStatus(activeSettings, fetch, activeBt),
      activeBt.tableMemoId
        ? getBookmarkSyncLocalState(activeSettings.instanceUrl, activeBt.tableMemoId)
        : Promise.resolve(null),
    ]);
    setCloudAiStatus(aiStat);
    setBtSyncState(syncStat);
    if (aiStat.supported && aiStat.account) {
      if (aiStat.mode === "native_cloud") {
        setPrimaryProfile(aiStat.account);
      } else {
        setCloudAiProfile(aiStat.account);
      }
    }
  }

  async function startCloudOAuth(
    purpose: ExtensionCloudOAuthPurpose,
    provider?: ExtensionCloudOAuthProvider,
  ) {
    if (!ready || busy || btBusy || oauthBusy) return;
    setOauthBusy(true);
    if (purpose === "primary_connection") setFeedback({ message: "" });
    else setBtFeedback({ message: "" });
    try {
      await requestInstancePermission(OFFICIAL_CLOUD_AI_ORIGIN);
      const redirectUri = chrome.runtime.getURL("options.html");
      const authUrl = await beginExtensionCloudOAuth({
        purpose,
        provider,
        redirectUri,
        locale: chrome.i18n?.getUILanguage?.(),
      });
      window.location.assign(authUrl);
    } catch (error) {
      const msg = error instanceof Error ? error.message : t("connectionFailed");
      if (purpose === "primary_connection") setFeedback({ message: msg, kind: "error" });
      else setBtFeedback({ message: msg, kind: "error" });
      setOauthBusy(false);
    }
  }

  async function runManualAiBackfill() {
    if (!ready || backfillBusy || btBusy || !btSettings.enabled || !btSettings.cloudAiEnabled) return;
    setBackfillBusy(true);
    setBtFeedback({ message: t("bookmarkAiBackfilling") });
    try {
      await chrome.runtime.sendMessage({ type: "backfillBookmarkTableAi" });
      await refreshCloudAiAndSyncState(savedSettings, btSettings);
      setBtFeedback({ message: "" });
    } catch (error) {
      setBtFeedback({ message: error instanceof Error ? error.message : t("saveFailed"), kind: "error" });
    } finally {
      setBackfillBusy(false);
    }
  }

  useEffect(() => {
    let active = true;
    void Promise.all([
      getSettings(),
      getBookmarkTableSettings().catch(() => DEFAULT_BOOKMARK_TABLE_SETTINGS),
      getStoredCloudAccountProfiles(),
    ]).then(async ([initialValue, initialBtValue, storedProfiles]) => {
      if (!active) return;
      let value = initialValue;
      let btValue = initialBtValue;
      let nextPrimaryProfile = storedProfiles.primaryProfile;
      let nextCloudAiProfile = storedProfiles.cloudAiProfile;

      if (typeof window !== "undefined" && (window.location.search.includes("code=") || window.location.search.includes("error="))) {
        const oauthRes = await completeExtensionCloudOAuthCallback({ search: window.location.search });
        window.history.replaceState(null, "", `${window.location.pathname}${window.location.hash}`);
        if (oauthRes?.ok) {
          if (oauthRes.purpose === "self_hosted_ai") {
            btValue = {
              ...btValue,
              cloudAiToken: oauthRes.sessionToken,
              cloudAiEnabled: true,
            };
            await saveBookmarkTableSettings(btValue);
            nextCloudAiProfile = oauthRes.account;
            await saveStoredCloudAccountProfile("cloud_ai", oauthRes.account);
            setHighlightBookmarkSection(true);
            setBtFeedback({ message: t("cloudOAuthConnectedStatus"), kind: "success" });
            void chrome.runtime.sendMessage({ type: "backfillBookmarkTableAi" }).catch(() => undefined);
          } else {
            value = {
              ...value,
              instanceUrl: oauthRes.instanceUrl,
              token: oauthRes.sessionToken,
            };
            await saveSettings(value);
            nextPrimaryProfile = oauthRes.account;
            await saveStoredCloudAccountProfile("primary", oauthRes.account);
            setFeedback({ message: t("cloudOAuthConnectedStatus"), kind: "success" });
          }
        } else if (oauthRes && !oauthRes.ok && oauthRes.code !== "oauth_cancelled") {
          const targetSetter = oauthRes.purpose === "self_hosted_ai" ? setBtFeedback : setFeedback;
          targetSetter({ message: t("cloudOAuthFailedStatus"), kind: "error" });
        }
      }

      if (!active) return;
      const selfHosted = isSelfHostedInstanceUrl(value.instanceUrl);
      setSavedSettings(value);
      setBtSettings(btValue);
      setPrimaryProfile(nextPrimaryProfile);
      setCloudAiProfile(nextCloudAiProfile);
      setUseSelfHosted(selfHosted);
      setCustomInstanceUrl(selfHosted ? value.instanceUrl : "");
      setToken(value.token);
      setReady(true);

      const [info, preloaded] = await Promise.all([
        getDiagnosticInfo(value),
        preloadNotebooksIfPermitted(value),
        refreshCloudAiAndSyncState(value, btValue),
      ]);
      if (!active) return;
      setDiagnostics(info);
      if (preloaded) {
        setNotebooks(preloaded);
        setNotebooksInstanceUrl(normalizeInstanceUrl(value.instanceUrl));
      }
    }).catch(error => {
      if (active) {
        setReady(true);
        setFeedback({ message: error instanceof Error ? error.message : t("settingsSaveFailed"), kind: "error" });
      }
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!ready || typeof window === "undefined") return;
    if (window.location.hash === "#bookmark-table") {
      setHighlightBookmarkSection(true);
      document.getElementById("bookmark-table-section")?.scrollIntoView?.({
        behavior: "smooth",
        block: "center",
      });
    }
  }, [ready]);

  function toggleSelfHosted() {
    if (!ready || busy) return;
    setUseSelfHosted(current => !current);
    setFeedback({ message: "" });
  }

  async function testCurrent() {
    if (busy || !ready) return;
    setBusy(true);
    setFeedback({ message: t("connecting") });
    const target: ExtensionSettings = {
      ...savedSettings,
      instanceUrl: effectiveInstanceUrl,
      token: token.trim(),
    };
    try {
      const found = await testConnection(target);
      setNotebooks(found);
      setNotebooksInstanceUrl(normalizeInstanceUrl(target.instanceUrl));
      setFeedback({ message: t(found.length === 1 ? "connectionSuccessOne" : "connectionSuccessMany", String(found.length)), kind: "success" });
      setDiagnostics(await getDiagnosticInfo(savedSettings));
    } catch (error) {
      setFeedback({ message: error instanceof Error ? error.message : t("connectionFailed"), kind: "error" });
    } finally {
      setBusy(false);
    }
  }

  async function saveConnection(event: FormEvent) {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    try {
      const nextInstanceUrl = effectiveInstanceUrl;
      const nextToken = token.trim();
      const nextNotebookId = resolveNotebookIdOnConnectionChange({
        currentInstanceUrl: savedSettings.instanceUrl,
        nextInstanceUrl,
        currentNotebookId: savedSettings.notebookId,
        loadedNotebooksInstanceUrl: notebooksInstanceUrl,
        loadedNotebooks: notebooks,
      });
      const next: ExtensionSettings = {
        ...savedSettings,
        instanceUrl: nextInstanceUrl,
        token: nextToken,
        notebookId: nextNotebookId,
      };
      await saveSettings(next);
      const nextSelfHosted = isSelfHostedInstanceUrl(nextInstanceUrl);
      setSavedSettings(next);
      setUseSelfHosted(nextSelfHosted);
      setCustomInstanceUrl(nextSelfHosted ? nextInstanceUrl : "");
      setToken(nextToken);
      const nextNormalized = normalizeInstanceUrl(nextInstanceUrl);
      if (notebooksInstanceUrl && notebooksInstanceUrl !== nextNormalized) {
        setNotebooks([]);
        setNotebooksInstanceUrl("");
      }
      setFeedback({ message: t("settingsSaved"), kind: "success" });
      setDiagnostics(await getDiagnosticInfo(next));
      await refreshCloudAiAndSyncState(next, btSettings);
    } catch (error) {
      setFeedback({ message: error instanceof Error ? error.message : t("settingsSaveFailed"), kind: "error" });
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    if (busy || !ready) return;
    setBusy(true);
    try {
      const next: ExtensionSettings = { ...savedSettings, instanceUrl: "", token: "", notebookId: "" };
      await saveSettings(next);
      await saveStoredCloudAccountProfile("primary", null);
      setPrimaryProfile(null);
      setSavedSettings(next);
      setUseSelfHosted(false);
      setCustomInstanceUrl("");
      setToken("");
      setNotebooks([]);
      setNotebooksInstanceUrl("");
      setFeedback({ message: t("instanceDisconnected"), kind: "success" });
      setDiagnostics(await getDiagnosticInfo(next));
    } catch (error) {
      setFeedback({ message: error instanceof Error ? error.message : t("settingsSaveFailed"), kind: "error" });
    } finally {
      setBusy(false);
    }
  }

  async function updatePreference<K extends "notebookId" | "defaultCaptureMode">(key: K, value: ExtensionSettings[K]) {
    if (!ready) return;
    const next: ExtensionSettings = { ...savedSettings, [key]: value };
    setSavedSettings(next);
    try {
      await saveSettings(next);
      setPrefFeedback({ message: t("settingsSaved"), kind: "success" });
    } catch (error) {
      setPrefFeedback({ message: error instanceof Error ? error.message : t("settingsSaveFailed"), kind: "error" });
    }
  }

  async function enableBookmarkTable() {
    if (!ready || btBusy || !isConnected || btSettings.enabled) return;
    setBtBusy(true);
    setBtFeedback({ message: "" });
    try {
      // Request optional "bookmarks" permission right inside the first-enable user gesture
      let bookmarksGranted = false;
      if (typeof chrome.permissions?.request === "function") {
        bookmarksGranted = await chrome.permissions
          .request({ permissions: ["bookmarks"] })
          .catch(() => false);
      }
      await requestInstancePermission(savedSettings.instanceUrl);
      const res = await chrome.runtime.sendMessage({
        type: "ensureBookmarkTable",
        enableBrowserSync: bookmarksGranted,
      }) as {
        ok?: boolean;
        btSettings?: BookmarkTableSettings;
        message?: string;
      };
      if (!res?.ok || !res.btSettings) {
        throw new Error(res?.message || t("settingsSaveFailed"));
      }
      setBtSettings(res.btSettings);
      if (res.btSettings.browserSyncEnabled) {
        setBtFeedback({ message: t("bookmarkSyncing") });
        await chrome.runtime.sendMessage({ type: "syncBookmarkTableNow" }).catch(() => undefined);
        const latestBt = await getBookmarkTableSettings();
        setBtSettings(latestBt);
        await refreshCloudAiAndSyncState(savedSettings, latestBt);
        setBtFeedback({ message: "" });
      } else {
        await refreshCloudAiAndSyncState(savedSettings, res.btSettings);
        setBtFeedback({ message: t("bookmarkTableReadyStatus"), kind: "success" });
      }
    } catch (error) {
      setBtFeedback({ message: error instanceof Error ? error.message : t("settingsSaveFailed"), kind: "error" });
    } finally {
      setBtBusy(false);
    }
  }

  async function toggleBrowserBookmarkMirrorSync() {
    if (!ready || btBusy || !isConnected || !btSettings.enabled) return;
    setBtBusy(true);
    setBtFeedback({ message: "" });
    try {
      if (!btSettings.browserSyncEnabled) {
        // Request optional "bookmarks" permission synchronously inside the user click gesture
        const alreadyHasBookmarks = typeof chrome.permissions?.contains === "function"
          ? await chrome.permissions.contains({ permissions: ["bookmarks"] }).catch(() => false)
          : false;
        if (!alreadyHasBookmarks) {
          const granted = await chrome.permissions.request({ permissions: ["bookmarks"] });
          if (!granted) {
            setBtFeedback({ message: t("bookmarkPermissionDenied"), kind: "error" });
            return;
          }
        }
        await requestInstancePermission(savedSettings.instanceUrl);
        const next: BookmarkTableSettings = { ...btSettings, browserSyncEnabled: true };
        await saveBookmarkTableSettings(next);
        setBtSettings(next);
        setBtFeedback({ message: t("bookmarkSyncing") });
        const syncRes = await chrome.runtime.sendMessage({ type: "syncBookmarkTableNow" }) as {
          ok?: boolean;
          tableMemoId?: string;
          stats?: { totalBrowserBookmarks: number; added: number; updated: number; removed: number };
          error?: { code: string; message: string };
          message?: string;
        };
        const latestBt = await getBookmarkTableSettings();
        setBtSettings(latestBt);
        await refreshCloudAiAndSyncState(savedSettings, latestBt);
        if (!syncRes?.ok) {
          throw new Error(syncRes?.error?.message || syncRes?.message || t("saveFailed"));
        }
        setBtFeedback({ message: "" });
      } else {
        const next: BookmarkTableSettings = { ...btSettings, browserSyncEnabled: false };
        await saveBookmarkTableSettings(next);
        setBtSettings(next);
        setBtFeedback({ message: t("settingsSaved"), kind: "success" });
      }
    } catch (error) {
      setBtFeedback({ message: error instanceof Error ? error.message : t("saveFailed"), kind: "error" });
    } finally {
      setBtBusy(false);
    }
  }

  async function runManualBookmarkSync() {
    if (!ready || btBusy || !isConnected || !btSettings.enabled || !btSettings.browserSyncEnabled) return;
    setBtBusy(true);
    setBtFeedback({ message: t("bookmarkSyncing") });
    try {
      const syncRes = await chrome.runtime.sendMessage({ type: "syncBookmarkTableNow" }) as {
        ok?: boolean;
        stats?: { totalBrowserBookmarks: number; added: number; updated: number; removed: number };
        error?: { code: string; message: string };
        message?: string;
      };
      const latestBt = await getBookmarkTableSettings();
      setBtSettings(latestBt);
      await refreshCloudAiAndSyncState(savedSettings, latestBt);
      if (!syncRes?.ok) {
        throw new Error(syncRes?.error?.message || syncRes?.message || t("saveFailed"));
      }
      setBtFeedback({ message: "" });
    } catch (error) {
      setBtFeedback({ message: error instanceof Error ? error.message : t("saveFailed"), kind: "error" });
    } finally {
      setBtBusy(false);
    }
  }

  async function toggleBookmarkCloudAi() {
    if (!ready || btBusy || !btSettings.enabled || !cloudAiStatus?.supported) return;
    const enabling = !btSettings.cloudAiEnabled;
    const next: BookmarkTableSettings = {
      ...btSettings,
      cloudAiEnabled: enabling,
    };
    setBtSettings(next);
    await saveBookmarkTableSettings(next);
    setBtFeedback({ message: t("settingsSaved"), kind: "success" });
    if (enabling) {
      void chrome.runtime
        .sendMessage({ type: "backfillBookmarkTableAi" })
        .then(() => refreshCloudAiAndSyncState(savedSettings, next))
        .catch(() => undefined);
    }
  }

  async function bindSelfHostedCloudAiToken() {
    const candidateToken = cloudAiTokenDraft.trim();
    if (!ready || btBusy || !isConnected || !btSettings.enabled || !candidateToken) return;
    setBtBusy(true);
    setBtFeedback({ message: "" });
    try {
      await requestInstancePermission(OFFICIAL_CLOUD_AI_ORIGIN);
      const status = await fetchCloudAiCreditsStatus(savedSettings, fetch, {
        cloudAiToken: candidateToken,
      });
      if (!status.supported) {
        throw new Error(
          status.reason === "unauthorized" ? t("authTokenInvalid") : t("connectionFailed"),
        );
      }
      const next: BookmarkTableSettings = {
        ...btSettings,
        cloudAiToken: candidateToken,
        cloudAiEnabled: true,
      };
      await saveBookmarkTableSettings(next);
      setBtSettings(next);
      setCloudAiStatus(status);
      setCloudAiTokenDraft("");
      setEditingCloudAiToken(false);
      setBtFeedback({ message: t("settingsSaved"), kind: "success" });
      void chrome.runtime
        .sendMessage({ type: "backfillBookmarkTableAi" })
        .then(() => refreshCloudAiAndSyncState(savedSettings, next))
        .catch(() => undefined);
    } catch (error) {
      setBtFeedback({
        message: error instanceof Error ? error.message : t("connectionFailed"),
        kind: "error",
      });
    } finally {
      setBtBusy(false);
    }
  }

  async function unlinkSelfHostedCloudAiToken() {
    if (!ready || btBusy) return;
    const next: BookmarkTableSettings = {
      ...btSettings,
      cloudAiToken: "",
      cloudAiEnabled: false,
    };
    await saveBookmarkTableSettings(next);
    await saveStoredCloudAccountProfile("cloud_ai", null);
    setCloudAiProfile(null);
    setBtSettings(next);
    setCloudAiTokenDraft("");
    setEditingCloudAiToken(false);
    await refreshCloudAiAndSyncState(savedSettings, next);
  }

  async function copy() {
    setCopyBusy(true);
    try {
      const info = await getDiagnosticInfo(savedSettings);
      await navigator.clipboard.writeText(diagnosticText(info));
      setDiagnostics(info);
      setCopyFeedback({ message: t("diagnosticsCopied"), kind: "success" });
    } catch {
      setCopyFeedback({ message: t("diagnosticsCopyFailed"), kind: "error" });
    } finally {
      setCopyBusy(false);
    }
  }

  return <main className="mx-auto max-w-[640px] px-6 py-8">
    <h1 className="text-[22px] font-semibold">{t("extensionName")}</h1>
    {modelOrigin && <section className="mt-4 rounded-xl border border-border bg-card p-4">
      <p className="mb-3 text-sm">{t("modelDirectPermission", modelOrigin)}</p>
      <Button disabled={modelAccess || modelBusy} onClick={() => {
        if (modelAccess || modelBusy) return;
        setModelBusy(true);
        void chrome.permissions.request({ origins: [modelOrigin] }).then((granted: boolean) => {
          setModelAccess(granted);
          setModelFeedback({ message: t(granted ? "modelDirectReady" : "modelDirectDenied"), kind: granted ? "success" : "error" });
        }).catch(() => setModelFeedback({ message: t("modelDirectDenied"), kind: "error" })).finally(() => setModelBusy(false));
      }}>{t("modelDirectAllow")}</Button>
      <Status {...modelFeedback} />
    </section>}

    <section aria-labelledby="connection-title" className="mt-6 rounded-xl border border-border bg-card p-4 sm:p-[22px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="connection-title" className="text-sm font-semibold text-foreground">{t("connectionTitle")}</h2>
        <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-muted-foreground select-none">
          <span>{t("useSelfHosted")}</span>
          <button
            id="self-hosted-toggle"
            type="button"
            role="switch"
            aria-checked={useSelfHosted}
            disabled={!ready || busy}
            onClick={toggleSelfHosted}
            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35 disabled:cursor-not-allowed disabled:opacity-50 ${
              useSelfHosted
                ? "border-foreground bg-foreground"
                : "border-border bg-muted"
            }`}
          >
            <span
              aria-hidden="true"
              className={`pointer-events-none block size-3.5 rounded-full bg-card transition-transform ${
                useSelfHosted
                  ? "translate-x-[18px]"
                  : "translate-x-[2px] ring-1 ring-border/70"
              }`}
            />
          </button>
        </label>
      </div>
      {!useSelfHosted && isConnected && isOfficialCloud ? (
        <div className="mt-4 space-y-3">
          <ConnectedCloudAccountCard
            profile={
              primaryProfile ?? {
                email: "",
                displayName: "EdgeEver Cloud",
                avatarUrl: null,
              }
            }
            planCode={cloudAiStatus?.supported ? cloudAiStatus.planCode : undefined}
            busy={busy || oauthBusy}
            onSignOut={() => void disconnect()}
          />
          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer select-none hover:text-foreground">
              {t("manualApiTokenAdvancedToggle")}
            </summary>
            <form id="settings-form" onSubmit={event => void saveConnection(event)} className="mt-3">
              <fieldset disabled={!ready || busy} className="space-y-3">
                <div className="grid gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-[13px] font-semibold text-foreground" htmlFor="token">API Token</label>
                    <a id="get-api-token" href={tokenSettingsUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground underline decoration-border underline-offset-4 transition hover:text-foreground">
                      <span>{t("getApiToken")}</span>
                      <ExternalLink aria-hidden="true" className="size-3 shrink-0" />
                    </a>
                  </div>
                  <Input id="token" type="password" placeholder={t("tokenPlaceholder")} required value={token} onChange={event => setToken(event.target.value)} />
                </div>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <Button id="test" type="button" variant="outline" onClick={() => void testCurrent()}>{t("testConnection")}</Button>
                  <Button id="save" type="submit">{t("saveSettings")}</Button>
                </div>
              </fieldset>
            </form>
          </details>
        </div>
      ) : !useSelfHosted ? (
        <div className="mt-4 space-y-3">
          <p className="text-xs leading-5 text-muted-foreground">{t("cloudOAuthSignInHint")}</p>
          <CloudOAuthSignInButtons
            idPrefix="primary-cloud"
            busy={!ready || busy || oauthBusy}
            primaryLabel={t("cloudOAuthSignInButton")}
            onSignIn={provider => void startCloudOAuth("primary_connection", provider)}
          />
          <details className="pt-1 text-xs text-muted-foreground">
            <summary className="cursor-pointer select-none hover:text-foreground">
              {t("manualApiTokenFallbackToggle")}
            </summary>
            <form id="settings-form" onSubmit={event => void saveConnection(event)} className="mt-3">
              <fieldset disabled={!ready || busy} className="space-y-3">
                <div className="grid gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-[13px] font-semibold text-foreground" htmlFor="token">API Token</label>
                    <a id="get-api-token" href={tokenSettingsUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground underline decoration-border underline-offset-4 transition hover:text-foreground">
                      <span>{t("getApiToken")}</span>
                      <ExternalLink aria-hidden="true" className="size-3 shrink-0" />
                    </a>
                  </div>
                  <Input id="token" type="password" placeholder={t("tokenPlaceholder")} required value={token} onChange={event => setToken(event.target.value)} />
                </div>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <Button id="test" type="button" variant="outline" onClick={() => void testCurrent()}>{t("testConnection")}</Button>
                  <Button id="save" type="submit">{t("saveSettings")}</Button>
                </div>
              </fieldset>
            </form>
          </details>
        </div>
      ) : (
        <form id="settings-form" onSubmit={event => void saveConnection(event)} className="mt-4">
          <fieldset disabled={!ready || busy} className="space-y-4">
            <label className="grid gap-2 text-[13px] font-semibold" htmlFor="instance-url">
              {t("instanceAddress")}
              <Input
                id="instance-url"
                type="url"
                placeholder="https://notes.example.com"
                required
                value={customInstanceUrl}
                onChange={event => setCustomInstanceUrl(event.target.value)}
              />
            </label>
            <div className="grid gap-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[13px] font-semibold" htmlFor="token">API Token</label>
                <a id="get-api-token" href={tokenSettingsUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground underline decoration-border underline-offset-4 transition hover:text-foreground">
                  <span>{t("getApiToken")}</span>
                  <ExternalLink aria-hidden="true" className="size-3 shrink-0" />
                </a>
              </div>
              <Input id="token" type="password" placeholder={t("tokenPlaceholder")} required value={token} onChange={event => setToken(event.target.value)} />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div>
                {isConnected && (
                  <Button id="disconnect" type="button" variant="ghost" className="h-auto min-h-9 whitespace-normal" onClick={() => void disconnect()}>
                    {t("disconnectInstance")}
                  </Button>
                )}
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <Button id="test" type="button" className="h-auto min-h-9 whitespace-normal" variant="outline" onClick={() => void testCurrent()}>
                  {t("testConnection")}
                </Button>
                <Button id="save" type="submit" className="h-auto min-h-9 whitespace-normal">
                  {t("saveSettings")}
                </Button>
              </div>
            </div>
          </fieldset>
        </form>
      )}
      <Status {...feedback} busy={busy} />
    </section>

    <section aria-labelledby="preferences-title" className="mt-4 rounded-xl border border-border bg-card p-4 sm:p-[22px]">
      <h2 id="preferences-title" className="text-sm font-semibold text-foreground">{t("preferencesTitle")}</h2>
      <fieldset disabled={!ready || busy} className="mt-4 space-y-4">
        <label className="grid gap-2 text-[13px] font-semibold" htmlFor="notebook-id">
          {t("defaultNotebook")}
          <select
            id="notebook-id"
            className={selectStyle}
            value={savedSettings.notebookId}
            onChange={event => void updatePreference("notebookId", event.target.value)}
          >
            <option value="">{t("autoFirstNotebook")}</option>
            {savedSettings.notebookId && !notebooks.some(book => book.id === savedSettings.notebookId) && (
              <option value={savedSettings.notebookId}>{t("defaultNotebook")}</option>
            )}
            {notebooks.map(book => <option key={book.id} value={book.id}>{book.name}</option>)}
          </select>
        </label>
        <label className="grid gap-2 text-[13px] font-semibold" htmlFor="capture-mode">
          {t("defaultCaptureMode")}
          <select
            id="capture-mode"
            className={selectStyle}
            value={savedSettings.defaultCaptureMode}
            onChange={event => void updatePreference("defaultCaptureMode", event.target.value as ExtensionSettings["defaultCaptureMode"])}
          >
            <option value="clip">{t("saveCurrentPage")}</option>
            <option value="bookmark">{t(btSettings.enabled ? "saveToBookmarkTable" : "saveLinkOnly")}</option>
          </select>
        </label>
      </fieldset>
      <Status {...prefFeedback} id="preferences-status" />
    </section>

    <BookmarkTableOptionsCard
      ready={ready}
      busy={busy}
      btBusy={btBusy}
      oauthBusy={oauthBusy}
      backfillBusy={backfillBusy}
      isConnected={isConnected}
      isOfficialCloud={isOfficialCloud}
      instanceUrl={savedSettings.instanceUrl}
      highlightBookmarkSection={highlightBookmarkSection}
      btSettings={btSettings}
      btSyncState={btSyncState}
      btFeedback={btFeedback}
      cloudAiStatus={cloudAiStatus}
      cloudAiProfile={cloudAiProfile}
      cloudAiTokenDraft={cloudAiTokenDraft}
      editingCloudAiToken={editingCloudAiToken}
      onChangeCloudAiTokenDraft={setCloudAiTokenDraft}
      onSetEditingCloudAiToken={setEditingCloudAiToken}
      onEnableBookmarkTable={() => void enableBookmarkTable()}
      onToggleBrowserBookmarkMirrorSync={() => void toggleBrowserBookmarkMirrorSync()}
      onRunManualBookmarkSync={() => void runManualBookmarkSync()}
      onToggleBookmarkCloudAi={() => void toggleBookmarkCloudAi()}
      onStartSelfHostedAiOAuth={provider => void startCloudOAuth("self_hosted_ai", provider)}
      onBindSelfHostedCloudAiToken={() => void bindSelfHostedCloudAiToken()}
      onUnlinkSelfHostedCloudAiToken={() => void unlinkSelfHostedCloudAiToken()}
      onRunManualAiBackfill={() => void runManualAiBackfill()}
    />

    <section aria-labelledby="platforms-title" className="mt-6">
      <h2 id="platforms-title" className="text-base font-semibold">{t("adaptedPlatformsTitle")}</h2>
      {platformGroups.map(group => <section key={group.title} aria-labelledby={group.title} className="mt-[18px]">
        <h3 id={group.title} className="mb-2 text-[13px] font-semibold">{t(group.title)}</h3>
        <ul className="grid grid-cols-2 gap-x-3 gap-y-2.5 min-[400px]:grid-cols-3 min-[540px]:grid-cols-4">
          {group.platforms.map(platform => <li key={platform.icon} className="flex min-h-7 min-w-0 items-center gap-2 text-xs"><img src={platform.icon} width={18} height={18} alt="" className="size-[18px] shrink-0 object-contain" /><span className="break-words">{"key" in platform ? t(platform.key) : platform.name}</span></li>)}
        </ul>
      </section>)}
    </section>
    <section aria-labelledby="diagnostics-title" className="mt-6 border-t border-border pt-5">
      <h2 id="diagnostics-title" className="text-base font-semibold">{t("diagnosticsTitle")}</h2>
      <p className="mt-2 mb-3 text-xs text-muted-foreground">{t("extensionVersion")} <span id="extension-version-summary" className="ms-2 font-mono text-foreground">{diagnostics?.extensionVersion ?? "—"}</span></p>
      <details className="group">
        <summary className="flex cursor-pointer list-none items-center justify-between rounded-lg border border-border bg-card px-3 py-2.5 text-[13px] hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 [&::-webkit-details-marker]:hidden"><span>{t("viewDiagnostics")}</span><ChevronRight aria-hidden="true" className="size-4 group-open:rotate-90" /></summary>
        <p className="mt-3 text-xs leading-5 text-muted-foreground">{t("diagnosticsDescription")}</p>
        <dl className="mt-4 overflow-hidden rounded-lg border border-border bg-card">
          {diagnosticFields.map(([label, key]) => <div key={key} className="grid grid-cols-[minmax(0,.8fr)_minmax(0,1.2fr)] gap-3 border-b border-border/60 px-3 py-2 text-xs last:border-0"><dt className="text-muted-foreground">{t(label)}</dt><dd className="break-all font-mono">{diagnostics?.[key] ?? "—"}</dd></div>)}
        </dl>
        <div className="mt-3 flex flex-wrap items-center gap-2"><Button id="copy-diagnostics" type="button" variant="outline" disabled={copyBusy || !ready} onClick={() => void copy()}>{t("copyDiagnostics")}</Button><Status {...copyFeedback} id="copy-status" /></div>
      </details>
    </section>
    <footer className="mt-5 flex flex-wrap gap-1.5 text-xs text-muted-foreground">
      {[
        ["agplLicense", "https://github.com/tianma-if/edgeever/blob/main/LICENSE"],
        ["projectAndSource", "https://github.com/tianma-if/edgeever"],
        ["reportIssue", "https://github.com/tianma-if/edgeever/issues"],
        ["privacyPolicy", "https://edgeever.org/privacy"],
      ].map(([label, url], index) => <span key={label} className="flex gap-1.5">{index > 0 && <span aria-hidden="true">·</span>}<a href={url} target="_blank" rel="noopener noreferrer" className="underline hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2">{t(label)}</a></span>)}
    </footer>
  </main>;
}
