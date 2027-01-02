import { useEffect, useState } from "react";
import { LoaderCircle, LogOut } from "lucide-react";
import {
  type CloudAccountProfile,
  type ExtensionCloudOAuthProvider,
} from "../cloud-oauth";
import { t } from "../i18n";
import { Button } from "./primitives";

function resolveAvatarInitial(profile: Pick<CloudAccountProfile, "displayName" | "email">): string {
  const source = (profile.displayName || profile.email || "E").trim();
  const firstChar = Array.from(source)[0] ?? "E";
  return firstChar.toUpperCase();
}

function formatPlanLabel(planCode?: string): string | null {
  if (!planCode) return null;
  const lower = planCode.trim().toLowerCase();
  if (lower === "ultra") return "Ultra";
  if (lower === "pro" || lower === "personal") return "Pro";
  if (lower === "free") return "Free";
  return null;
}

export function AccountAvatar({
  profile,
  size = "md",
}: {
  profile: Pick<CloudAccountProfile, "displayName" | "email" | "avatarUrl">;
  size?: "xs" | "sm" | "md";
}) {
  const [imgFailed, setImgFailed] = useState(false);
  useEffect(() => {
    setImgFailed(false);
  }, [profile.avatarUrl]);

  const dims =
    size === "xs"
      ? "size-[18px] text-[10px]"
      : size === "sm"
        ? "size-5 text-[10.5px]"
        : "size-9 text-[13px]";

  if (profile.avatarUrl && !imgFailed) {
    return (
      <img
        src={profile.avatarUrl}
        alt=""
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className={`${dims} shrink-0 rounded-full border border-border/80 bg-muted object-cover`}
      />
    );
  }

  return (
    <span
      aria-hidden="true"
      className={`${dims} inline-flex shrink-0 items-center justify-center rounded-full border border-border/80 bg-muted font-semibold text-foreground select-none`}
    >
      {resolveAvatarInitial(profile)}
    </span>
  );
}

export function PopupHeaderAccountPill({
  profile,
  onClick,
}: {
  profile: CloudAccountProfile;
  onClick: () => void;
}) {
  const tooltip = profile.email && profile.email !== profile.displayName
    ? `${profile.displayName} (${profile.email})`
    : profile.displayName;
  return (
    <button
      id="popup-account-pill"
      type="button"
      title={tooltip}
      aria-label={tooltip}
      onClick={onClick}
      className="inline-flex max-w-[98px] min-w-0 items-center gap-1.5 rounded-full border border-border/75 bg-muted/45 py-0.5 ps-0.5 pe-2 text-[11px] font-medium text-foreground/90 transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/25"
    >
      <AccountAvatar profile={profile} size="xs" />
      <span className="truncate">{profile.displayName}</span>
    </button>
  );
}

export function CloudOAuthSignInButtons({
  idPrefix,
  busy,
  primaryLabel,
  onSignIn,
}: {
  idPrefix: string;
  busy: boolean;
  primaryLabel: string;
  onSignIn: (provider?: ExtensionCloudOAuthProvider) => void;
}) {
  return (
    <div className="space-y-2">
      <Button
        id={`${idPrefix}-oauth-primary`}
        type="button"
        disabled={busy}
        onClick={() => onSignIn(undefined)}
        className="h-9 w-full justify-center gap-2 text-xs font-medium"
      >
        {busy && <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin" />}
        <span>{primaryLabel}</span>
      </Button>
      <div className="grid grid-cols-3 gap-2">
        {(
          [
            ["google", "Google"],
            ["apple", "Apple"],
            ["github", "GitHub"],
          ] as const
        ).map(([provider, label]) => (
          <Button
            key={provider}
            id={`${idPrefix}-oauth-${provider}`}
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => onSignIn(provider)}
            className="h-8 justify-center bg-card text-xs font-medium"
          >
            <span>{label}</span>
          </Button>
        ))}
      </div>
    </div>
  );
}

export function ConnectedCloudAccountCard({
  profile,
  planCode,
  busy,
  onSignOut,
}: {
  profile: CloudAccountProfile;
  planCode?: string;
  busy?: boolean;
  onSignOut: () => void;
}) {
  const planLabel = formatPlanLabel(planCode ?? profile.planCode);
  return (
    <div
      id="connected-cloud-account-card"
      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/35 px-3.5 py-3"
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <AccountAvatar profile={profile} size="md" />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-[13.5px] font-semibold text-foreground">
              {profile.displayName}
            </span>
            {planLabel && (
              <span className="inline-flex items-center rounded-full border border-border/80 bg-card px-2 py-0.5 text-[10.5px] font-medium text-foreground">
                {planLabel}
              </span>
            )}
          </div>
          {profile.email && (
            <div className="truncate text-xs text-muted-foreground">{profile.email}</div>
          )}
        </div>
      </div>
      <Button
        id="cloud-sign-out"
        type="button"
        variant="outline"
        size="sm"
        disabled={busy}
        onClick={onSignOut}
        className="h-8 shrink-0 gap-1.5 bg-card px-2.5 text-xs"
      >
        <LogOut aria-hidden="true" className="size-3.5" />
        <span>{t("disconnectInstance")}</span>
      </Button>
    </div>
  );
}
