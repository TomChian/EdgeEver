import { ExternalLink, RefreshCw } from "lucide-react";
import {
  OFFICIAL_CLOUD_AI_TOKENS_URL,
  type CloudAiCreditsStatus,
} from "../bookmark-cloud-ai";
import {
  type BookmarkSyncLocalState,
  type BookmarkTableSettings,
} from "../bookmark-table-sync";
import {
  type CloudAccountProfile,
  type ExtensionCloudOAuthProvider,
} from "../cloud-oauth";
import { normalizeInstanceUrl } from "../extension";
import { t } from "../i18n";
import {
  AccountAvatar,
  CloudOAuthSignInButtons,
} from "./cloud-account-widgets";
import { Button, Input, Status, type Feedback } from "./primitives";

export interface BookmarkTableOptionsCardProps {
  ready: boolean;
  busy: boolean;
  btBusy: boolean;
  oauthBusy: boolean;
  backfillBusy: boolean;
  isConnected: boolean;
  isOfficialCloud: boolean;
  instanceUrl: string;
  highlightBookmarkSection: boolean;
  btSettings: BookmarkTableSettings;
  btSyncState: BookmarkSyncLocalState | null;
  btFeedback: Feedback;
  cloudAiStatus: CloudAiCreditsStatus | null;
  cloudAiProfile: CloudAccountProfile | null;
  cloudAiTokenDraft: string;
  editingCloudAiToken: boolean;
  onChangeCloudAiTokenDraft: (value: string) => void;
  onSetEditingCloudAiToken: (editing: boolean) => void;
  onEnableBookmarkTable: () => void;
  onToggleBrowserBookmarkMirrorSync: () => void;
  onRunManualBookmarkSync: () => void;
  onToggleBookmarkCloudAi: () => void;
  onStartSelfHostedAiOAuth: (provider?: ExtensionCloudOAuthProvider) => void;
  onBindSelfHostedCloudAiToken: () => void;
  onUnlinkSelfHostedCloudAiToken: () => void;
  onRunManualAiBackfill: () => void;
}

export function BookmarkTableOptionsCard(props: BookmarkTableOptionsCardProps) {
  const {
    ready,
    busy,
    btBusy,
    oauthBusy,
    backfillBusy,
    isConnected,
    isOfficialCloud,
    instanceUrl,
    highlightBookmarkSection,
    btSettings,
    btSyncState,
    btFeedback,
    cloudAiStatus,
    cloudAiProfile,
    cloudAiTokenDraft,
    editingCloudAiToken,
    onChangeCloudAiTokenDraft,
    onSetEditingCloudAiToken,
    onEnableBookmarkTable,
    onToggleBrowserBookmarkMirrorSync,
    onRunManualBookmarkSync,
    onToggleBookmarkCloudAi,
    onStartSelfHostedAiOAuth,
    onBindSelfHostedCloudAiToken,
    onUnlinkSelfHostedCloudAiToken,
    onRunManualAiBackfill,
  } = props;

  return (
    <section
      id="bookmark-table-section"
      aria-labelledby="bookmark-table-title"
      className={`mt-4 rounded-xl border bg-card p-4 transition-shadow sm:p-[22px] ${
        highlightBookmarkSection ? "border-foreground/45 ring-2 ring-foreground/15" : "border-border"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="bookmark-table-title" className="text-sm font-semibold text-foreground">
              {t("bookmarkTableSectionTitle")}
            </h2>
            {btSettings.enabled && (
              <span className="inline-flex items-center rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-foreground">
                {t("bookmarkTableEnabledBadge")}
              </span>
            )}
          </div>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">{t("bookmarkTableSectionDesc")}</p>
        </div>
        {isConnected && btSettings.enabled && btSettings.tableMemoId && (
          <a
            id="options-open-bookmark-table"
            href={`${normalizeInstanceUrl(instanceUrl)}/?memo=${encodeURIComponent(btSettings.tableMemoId)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground underline decoration-border underline-offset-4 transition hover:text-foreground"
          >
            <span>{t("openBookmarkTable")}</span>
            <ExternalLink aria-hidden="true" className="size-3 shrink-0" />
          </a>
        )}
      </div>

      <div className="mt-4 space-y-4 border-t border-border/70 pt-4">
        {!btSettings.enabled ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-semibold text-foreground">{t("bookmarkTableEnableLabel")}</div>
              <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{t("bookmarkTableEnableHint")}</p>
            </div>
            <Button
              id="bookmark-table-enable-button"
              type="button"
              size="sm"
              disabled={!ready || busy || btBusy || !isConnected}
              onClick={onEnableBookmarkTable}
              className="h-8 shrink-0 px-3 text-xs font-medium"
            >
              {t(btBusy ? "bookmarkPopupEnabling" : "bookmarkPopupPromptAction")}
            </Button>
          </div>
        ) : (
          <>
            <div
              className={`flex items-start justify-between gap-3 transition-colors ${
                !btSettings.browserSyncEnabled
                  ? "rounded-lg border border-foreground/20 bg-muted/45 p-3.5"
                  : ""
              }`}
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[13px] font-semibold text-foreground">{t("bookmarkBrowserSyncLabel")}</span>
                  <span
                    className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors ${
                      !btSettings.browserSyncEnabled
                        ? "bg-foreground text-background"
                        : "bg-muted text-muted-foreground"
                    }`}
                  >
                    {t("bookmarkRecommendedBadge")}
                  </span>
                </div>
                <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{t("bookmarkBrowserSyncHint")}</p>
                {btSettings.browserSyncEnabled && (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Button
                      id="bookmark-sync-now"
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={btBusy || !isConnected}
                      onClick={onRunManualBookmarkSync}
                      className="h-7 gap-1.5 px-2.5 text-xs"
                    >
                      <RefreshCw aria-hidden="true" className={`size-3 ${btBusy ? "animate-spin" : ""}`} />
                      <span>{t("bookmarkSyncNow")}</span>
                    </Button>
                    {btSyncState?.lastSyncSummary && (
                      <span className="text-[11.5px] text-muted-foreground">
                        {t("bookmarkSyncSummary", [
                          String(btSyncState.lastSyncSummary.totalBrowserBookmarks),
                          String(btSyncState.lastSyncSummary.added),
                          String(btSyncState.lastSyncSummary.updated),
                          String(btSyncState.lastSyncSummary.removed),
                        ])}
                      </span>
                    )}
                  </div>
                )}
              </div>
              <button
                id="bookmark-browser-sync-toggle"
                type="button"
                role="switch"
                aria-checked={btSettings.browserSyncEnabled}
                disabled={!ready || busy || btBusy || !isConnected}
                onClick={onToggleBrowserBookmarkMirrorSync}
                className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35 disabled:cursor-not-allowed disabled:opacity-50 ${
                  btSettings.browserSyncEnabled ? "border-foreground bg-foreground" : "border-border bg-muted"
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`pointer-events-none block size-3.5 rounded-full bg-card transition-transform ${
                    btSettings.browserSyncEnabled ? "translate-x-[18px]" : "translate-x-[2px] ring-1 ring-border/70"
                  }`}
                />
              </button>
            </div>

            <div className="border-t border-border/60 pt-3.5">
              {!isOfficialCloud && (!btSettings.cloudAiToken || editingCloudAiToken) ? (
                <div className="rounded-lg border border-foreground/20 bg-muted/40 p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[13px] font-semibold text-foreground">{t("bookmarkCloudAiLabel")}</span>
                      <span className="inline-flex items-center rounded-full bg-foreground px-2 py-0.5 text-[11px] font-medium text-background">
                        {t("bookmarkCloudAiFreeGiftBadge")}
                      </span>
                    </div>
                    {editingCloudAiToken && btSettings.cloudAiToken && (
                      <button
                        type="button"
                        onClick={() => {
                          onSetEditingCloudAiToken(false);
                          onChangeCloudAiTokenDraft("");
                        }}
                        className="text-xs text-muted-foreground underline hover:text-foreground"
                      >
                        {t("cancelClipNotebook")}
                      </button>
                    )}
                  </div>
                  <p className="mt-1 mb-3 text-xs leading-5 text-muted-foreground">
                    {t("bookmarkCloudAiSelfHostedBindHint")}
                  </p>
                  <CloudOAuthSignInButtons
                    idPrefix="selfhosted-ai"
                    busy={btBusy || oauthBusy}
                    primaryLabel={t("bookmarkCloudAiOAuthButton")}
                    onSignIn={onStartSelfHostedAiOAuth}
                  />
                  <details className="mt-2.5 text-xs text-muted-foreground">
                    <summary className="cursor-pointer select-none hover:text-foreground">
                      {t("manualApiTokenFallbackToggle")}
                    </summary>
                    <div className="mt-2 space-y-2">
                      <a
                        id="get-cloud-ai-token"
                        href={OFFICIAL_CLOUD_AI_TOKENS_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-medium text-foreground underline decoration-border underline-offset-4 transition hover:opacity-80"
                      >
                        <span>{t("bookmarkCloudAiGetFreeTokenLink")}</span>
                        <ExternalLink aria-hidden="true" className="size-3 shrink-0" />
                      </a>
                      <div className="flex flex-wrap items-center gap-2">
                        <Input
                          id="cloud-ai-token-input"
                          type="password"
                          value={cloudAiTokenDraft}
                          onChange={event => onChangeCloudAiTokenDraft(event.target.value)}
                          placeholder={t("bookmarkCloudAiTokenPlaceholder")}
                          className="h-8 min-w-[200px] flex-1 text-xs"
                        />
                        <Button
                          id="bind-cloud-ai-token"
                          type="button"
                          size="sm"
                          disabled={btBusy || !cloudAiTokenDraft.trim()}
                          onClick={onBindSelfHostedCloudAiToken}
                          className="h-8 shrink-0 px-3 text-xs font-medium"
                        >
                          {t("bookmarkCloudAiBindButton")}
                        </Button>
                      </div>
                    </div>
                  </details>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[13px] font-semibold text-foreground">{t("bookmarkCloudAiLabel")}</span>
                        {cloudAiStatus?.supported && (
                          <span className="inline-flex items-center rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-foreground">
                            {t("bookmarkCloudAiCreditsBadge", String(cloudAiStatus.balance))}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
                        {t("bookmarkCloudAiHint")}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-3">
                        {!isOfficialCloud && cloudAiProfile && (
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-border/80 bg-muted/45 py-0.5 ps-0.5 pe-2 text-xs font-medium text-foreground">
                            <AccountAvatar profile={cloudAiProfile} size="xs" />
                            <span className="max-w-[140px] truncate">{cloudAiProfile.displayName}</span>
                          </span>
                        )}
                        {cloudAiStatus?.supported && (
                          <a
                            id="bookmark-buy-ai-credits"
                            href={cloudAiStatus.upgradeUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground underline decoration-border underline-offset-4 transition hover:text-foreground"
                          >
                            <span>{t("bookmarkGetAiCredits")}</span>
                            <ExternalLink aria-hidden="true" className="size-3 shrink-0" />
                          </a>
                        )}
                        {!isOfficialCloud && btSettings.cloudAiToken && (
                          <>
                            <button
                              type="button"
                              onClick={() => onStartSelfHostedAiOAuth(undefined)}
                              className="text-xs text-muted-foreground underline decoration-border underline-offset-4 transition hover:text-foreground"
                            >
                              {t("bookmarkCloudAiSwitchAccount")}
                            </button>
                            <button
                              type="button"
                              onClick={onUnlinkSelfHostedCloudAiToken}
                              className="text-xs text-muted-foreground underline decoration-border underline-offset-4 transition hover:text-foreground"
                            >
                              {t("bookmarkCloudAiUnlinkToken")}
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                    <button
                      id="bookmark-cloud-ai-toggle"
                      type="button"
                      role="switch"
                      aria-checked={Boolean(cloudAiStatus?.supported && btSettings.cloudAiEnabled)}
                      disabled={!ready || busy || btBusy || !isConnected || !cloudAiStatus?.supported}
                      onClick={onToggleBookmarkCloudAi}
                      className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35 disabled:cursor-not-allowed disabled:opacity-50 ${
                        cloudAiStatus?.supported && btSettings.cloudAiEnabled
                          ? "border-foreground bg-foreground"
                          : "border-border bg-muted"
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`pointer-events-none block size-3.5 rounded-full bg-card transition-transform ${
                          cloudAiStatus?.supported && btSettings.cloudAiEnabled
                            ? "translate-x-[18px]"
                            : "translate-x-[2px] ring-1 ring-border/70"
                        }`}
                      />
                    </button>
                  </div>

                  {cloudAiStatus?.supported && (btSyncState?.unclassifiedCount ?? 0) > 0 && (
                    cloudAiStatus.balance === 0 ? (
                      <div
                        id="bookmark-ai-backlog-callout"
                        className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-foreground/20 bg-muted/45 px-3.5 py-2.5"
                      >
                        <p className="min-w-0 flex-1 text-xs leading-5 text-foreground/90">
                          {t("bookmarkAiBacklogExhaustedPrompt", String(btSyncState?.unclassifiedCount ?? 0))}
                        </p>
                        <a
                          href={cloudAiStatus.upgradeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-foreground px-2.5 text-xs font-medium text-background transition hover:opacity-90"
                        >
                          <span>{t("bookmarkAiUnlockPackButton")}</span>
                          <ExternalLink aria-hidden="true" className="size-3 shrink-0" />
                        </a>
                      </div>
                    ) : btSettings.cloudAiEnabled ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          id="bookmark-ai-backfill-now"
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={backfillBusy || btBusy}
                          onClick={onRunManualAiBackfill}
                          className="h-7 gap-1.5 px-2.5 text-xs"
                        >
                          <RefreshCw aria-hidden="true" className={`size-3 ${backfillBusy ? "animate-spin" : ""}`} />
                          <span>{t("bookmarkAiBackfillRemainingButton", String(btSyncState?.unclassifiedCount ?? 0))}</span>
                        </Button>
                      </div>
                    ) : null
                  )}
                </div>
              )}
            </div>
          </>
        )}
      </div>
      <Status {...btFeedback} id="bookmark-table-status" busy={btBusy} />
    </section>
  );
}
