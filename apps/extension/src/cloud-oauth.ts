export type ExtensionCloudOAuthProvider = "google" | "apple" | "github";
export type ExtensionCloudOAuthPurpose = "primary_connection" | "self_hosted_ai";

export interface CloudAccountProfile {
  email: string;
  displayName: string;
  avatarUrl: string | null;
  planCode?: string;
}

export const EXTENSION_CLOUD_ORIGIN = "https://app.edgeever.app";
export const CLOUD_PRIMARY_PROFILE_KEY = "cloudPrimaryAccountProfile" as const;
export const CLOUD_AI_PROFILE_KEY = "cloudAiAccountProfile" as const;

const PENDING_OAUTH_STORAGE_KEY = "edgeever_ext_pending_oauth";
const EXTENSION_DEVICE_ID_STORAGE_KEY = "edgeever_ext_device_id";
const PENDING_OAUTH_TTL_MS = 10 * 60 * 1000;
const DEVICE_ID_RE = /^ext_[a-zA-Z0-9._:-]{16,150}$/;

interface PendingExtensionOAuth {
  codeVerifier: string;
  state: string;
  redirectUri: string;
  purpose: ExtensionCloudOAuthPurpose;
  createdAt: number;
}

interface StorageAreaLike {
  get(keys: string | string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
}

const toBase64Url = (bytes: Uint8Array): string => {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
};

const randomBase64Url = (byteLength: number): string => {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return toBase64Url(bytes);
};

export const sha256Base64Url = async (value: string): Promise<string> => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return toBase64Url(new Uint8Array(digest));
};

function sanitizeAvatarUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 600) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export function normalizeCloudAccountProfile(raw: unknown): CloudAccountProfile | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const email = typeof obj.email === "string" ? obj.email.trim() : "";
  const rawName = typeof obj.displayName === "string" ? obj.displayName.trim() : "";
  const displayName = rawName || (email ? email.split("@")[0] ?? "" : "");
  if (!email && !displayName) return null;
  const planCode = typeof obj.planCode === "string" && obj.planCode.trim() ? obj.planCode.trim() : undefined;
  return {
    email,
    displayName: displayName || "EdgeEver",
    avatarUrl: sanitizeAvatarUrl(obj.avatarUrl),
    ...(planCode ? { planCode } : {}),
  };
}

export async function getStoredCloudAccountProfiles(): Promise<{
  primaryProfile: CloudAccountProfile | null;
  cloudAiProfile: CloudAccountProfile | null;
}> {
  if (typeof chrome === "undefined" || typeof chrome.storage?.local?.get !== "function") {
    return { primaryProfile: null, cloudAiProfile: null };
  }
  try {
    const stored = await chrome.storage.local.get([
      CLOUD_PRIMARY_PROFILE_KEY,
      CLOUD_AI_PROFILE_KEY,
    ]);
    return {
      primaryProfile: normalizeCloudAccountProfile(stored?.[CLOUD_PRIMARY_PROFILE_KEY]),
      cloudAiProfile: normalizeCloudAccountProfile(stored?.[CLOUD_AI_PROFILE_KEY]),
    };
  } catch {
    return { primaryProfile: null, cloudAiProfile: null };
  }
}

export async function saveStoredCloudAccountProfile(
  slot: "primary" | "cloud_ai",
  profile: CloudAccountProfile | null,
): Promise<void> {
  if (typeof chrome === "undefined" || !chrome.storage?.local) return;
  const key = slot === "primary" ? CLOUD_PRIMARY_PROFILE_KEY : CLOUD_AI_PROFILE_KEY;
  try {
    if (!profile) {
      await chrome.storage.local.remove?.(key);
    } else {
      await chrome.storage.local.set?.({ [key]: profile });
    }
  } catch {
    // Ignore in partial test mocks
  }
}

const getOrCreateExtensionDeviceId = async (storage: StorageAreaLike): Promise<string> => {
  const stored = await storage.get(EXTENSION_DEVICE_ID_STORAGE_KEY).catch(() => ({} as Record<string, unknown>));
  const existing = stored[EXTENSION_DEVICE_ID_STORAGE_KEY];
  if (typeof existing === "string" && DEVICE_ID_RE.test(existing.trim())) {
    return existing.trim();
  }
  const next = `ext_${randomBase64Url(18)}`;
  await storage.set({ [EXTENSION_DEVICE_ID_STORAGE_KEY]: next }).catch(() => undefined);
  return next;
};

export const beginExtensionCloudOAuth = async (input: {
  purpose: ExtensionCloudOAuthPurpose;
  provider?: ExtensionCloudOAuthProvider;
  redirectUri: string;
  locale?: string;
  storage?: StorageAreaLike;
  cloudOrigin?: string;
}): Promise<string> => {
  const storage = input.storage ?? (chrome.storage.local as unknown as StorageAreaLike);
  const origin = (input.cloudOrigin ?? EXTENSION_CLOUD_ORIGIN).replace(/\/+$/, "");
  const codeVerifier = randomBase64Url(32);
  const codeChallenge = await sha256Base64Url(codeVerifier);
  const state = randomBase64Url(24);

  const pending: PendingExtensionOAuth = {
    codeVerifier,
    state,
    redirectUri: input.redirectUri,
    purpose: input.purpose,
    createdAt: Date.now(),
  };
  await storage.set({ [PENDING_OAUTH_STORAGE_KEY]: pending });

  const url = new URL("/_cloud/auth/native/start", origin);
  url.searchParams.set("client", "extension");
  if (input.provider) {
    url.searchParams.set("provider", input.provider);
  }
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("code_challenge", codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("state", state);
  if (input.locale?.trim()) url.searchParams.set("locale", input.locale.trim());
  return url.toString();
};

export const completeExtensionCloudOAuthCallback = async (input: {
  search: string;
  storage?: StorageAreaLike;
  fetchImpl?: typeof fetch;
  cloudOrigin?: string;
}): Promise<
  | null
  | {
      ok: true;
      purpose: ExtensionCloudOAuthPurpose;
      instanceUrl: string;
      sessionToken: string;
      account: CloudAccountProfile | null;
    }
  | { ok: false; code: string; purpose?: ExtensionCloudOAuthPurpose }
> => {
  const params = new URLSearchParams(input.search);
  const code = (params.get("code") ?? "").trim();
  const error = (params.get("error") ?? "").trim();
  const state = (params.get("state") ?? "").trim();
  if (!code && !error) return null;

  const storage = input.storage ?? (chrome.storage.local as unknown as StorageAreaLike);
  const stored = await storage.get(PENDING_OAUTH_STORAGE_KEY);
  const pending = stored[PENDING_OAUTH_STORAGE_KEY] as PendingExtensionOAuth | undefined;
  await storage.remove(PENDING_OAUTH_STORAGE_KEY).catch(() => undefined);

  const purpose: ExtensionCloudOAuthPurpose =
    pending?.purpose === "self_hosted_ai" ? "self_hosted_ai" : "primary_connection";

  if (
    !pending ||
    typeof pending.state !== "string" ||
    !state ||
    pending.state !== state ||
    Date.now() - Number(pending.createdAt ?? 0) > PENDING_OAUTH_TTL_MS
  ) {
    return { ok: false, code: "oauth_state_mismatch", purpose };
  }

  if (error || !code) {
    return {
      ok: false,
      code: error === "access_denied" ? "oauth_cancelled" : error || "oauth_failed",
      purpose,
    };
  }

  const origin = (input.cloudOrigin ?? EXTENSION_CLOUD_ORIGIN).replace(/\/+$/, "");
  const fetchFn = input.fetchImpl ?? fetch;
  const deviceId = await getOrCreateExtensionDeviceId(storage);
  try {
    const response = await fetchFn(`${origin}/_cloud/auth/native/exchange`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code,
        codeVerifier: pending.codeVerifier,
        redirectUri: pending.redirectUri,
        deviceId,
      }),
    });
    const payload = (await response.json().catch(() => null)) as {
      ok?: unknown;
      instanceUrl?: unknown;
      sessionToken?: unknown;
      account?: {
        email?: unknown;
        displayName?: unknown;
        avatarUrl?: unknown;
      } | null;
      tenant?: {
        planCode?: unknown;
      } | null;
      error?: unknown;
    } | null;
    if (
      !response.ok ||
      !payload ||
      payload.ok !== true ||
      typeof payload.instanceUrl !== "string" ||
      !payload.instanceUrl.trim() ||
      typeof payload.sessionToken !== "string" ||
      !payload.sessionToken.trim()
    ) {
      return {
        ok: false,
        code: typeof payload?.error === "string" ? payload.error : "oauth_exchange_failed",
        purpose,
      };
    }

    const account = normalizeCloudAccountProfile({
      email: payload.account?.email,
      displayName: payload.account?.displayName,
      avatarUrl: payload.account?.avatarUrl,
      planCode: payload.tenant?.planCode,
    });

    return {
      ok: true,
      purpose,
      instanceUrl: payload.instanceUrl.trim().replace(/\/+$/, ""),
      sessionToken: payload.sessionToken.trim(),
      account,
    };
  } catch {
    return { ok: false, code: "oauth_exchange_failed", purpose };
  }
};
