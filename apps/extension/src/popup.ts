import { type BookmarkTableSettings, type SavedBookmarkTableRow } from "./bookmark-table-sync";
import { bookmarkPermissionInBackground, getInstancePermissionPattern, requestInstancePermission, type ExtensionSettings, type SavedClip } from "./extension";
import { t } from "./i18n";

// Called directly by the React click handler: request permissions before yielding
// so Firefox retains the user gesture. UI rendering must never request access.
export async function captureCurrentPage(
  settings: ExtensionSettings,
  mode: ExtensionSettings["defaultCaptureMode"],
): Promise<{ message: string; clip?: SavedClip; bookmarkRow?: SavedBookmarkTableRow }> {
  if (!settings.instanceUrl || !settings.token) throw new Error(t("completePluginConfiguration"));
  if (mode === "clip" || !bookmarkPermissionInBackground()) {
    await requestInstancePermission(settings.instanceUrl);
  }
  const response = await chrome.runtime.sendMessage(mode === "bookmark"
    ? { type: "saveBookmark", instanceUrl: settings.instanceUrl }
    : { type: "captureCurrentPage" });
  if (!response?.ok) throw new Error(response?.message || t("saveFailed"));
  return {
    clip: response.clip,
    bookmarkRow: response.bookmarkRow,
    message: typeof response.message === "string" && response.message ? response.message : t("savedToEdgeEver"),
  };
}

export async function startRegionClip(settings: ExtensionSettings): Promise<void> {
  if (!settings.instanceUrl || !settings.token) throw new Error(t("completePluginConfiguration"));
  await requestInstancePermission(settings.instanceUrl);
  const response = await chrome.runtime.sendMessage({ type: "startRegionClip" });
  if (!response?.ok) throw new Error(response?.message || t("saveFailed"));
}

export async function enableBookmarkTableFromPopup(
  settings: ExtensionSettings,
): Promise<BookmarkTableSettings> {
  if (!settings.instanceUrl || !settings.token) throw new Error(t("completePluginConfiguration"));
  const needsForegroundOrigin = !bookmarkPermissionInBackground();

  // Start background table creation immediately (fire-and-forget does not consume the user gesture)
  // so that even if the browser closes the popup when showing the native "bookmarks" permission prompt,
  // the background worker still creates the table and auto-enables mirror sync on permission grant.
  if (!needsForegroundOrigin) {
    void Promise.resolve(
      chrome.runtime.sendMessage({
        type: "ensureBookmarkTable",
        autoEnableSyncOnPermission: true,
      }),
    ).catch(() => undefined);
  }

  let bookmarksGranted = false;
  if (typeof chrome.permissions?.request === "function") {
    if (needsForegroundOrigin) {
      const pattern = getInstancePermissionPattern(settings.instanceUrl);
      bookmarksGranted = await chrome.permissions
        .request({ permissions: ["bookmarks"], origins: [pattern] })
        .catch(() => false);
      if (!bookmarksGranted) {
        await requestInstancePermission(settings.instanceUrl);
      }
    } else {
      bookmarksGranted = await chrome.permissions
        .request({ permissions: ["bookmarks"] })
        .catch(() => false);
    }
  } else if (needsForegroundOrigin) {
    await requestInstancePermission(settings.instanceUrl);
  }

  const response = await chrome.runtime.sendMessage({
    type: "ensureBookmarkTable",
    enableBrowserSync: bookmarksGranted,
  }) as {
    ok?: boolean;
    btSettings?: BookmarkTableSettings;
    message?: string;
  };
  if (!response?.ok || !response.btSettings) {
    throw new Error(response?.message || t("settingsSaveFailed"));
  }
  return response.btSettings;
}

export function openBookmarkTableSettingsPage(): void {
  if (typeof chrome.runtime?.getURL === "function" && typeof chrome.tabs?.create === "function") {
    void chrome.tabs.create({ url: chrome.runtime.getURL("options.html#bookmark-table") });
    return;
  }
  void chrome.runtime?.openOptionsPage?.();
}
