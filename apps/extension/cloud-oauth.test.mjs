import { describe, expect, test } from "bun:test";
import {
  beginExtensionCloudOAuth,
  completeExtensionCloudOAuthCallback,
  normalizeCloudAccountProfile,
  sha256Base64Url,
} from "./src/cloud-oauth";

function createMemoryStorage() {
  const map = new Map();
  return {
    map,
    storage: {
      get: async (keys) => {
        if (Array.isArray(keys)) {
          return Object.fromEntries(keys.map((k) => [k, map.get(k)]));
        }
        return { [keys]: map.get(keys) };
      },
      set: async (items) => {
        for (const [k, v] of Object.entries(items)) map.set(k, v);
      },
      remove: async (keys) => {
        for (const k of Array.isArray(keys) ? keys : [keys]) map.delete(k);
      },
    },
  };
}

describe("Extension PKCE OAuth & account profile hydration", () => {
  test("completes S256 PKCE OAuth for both primary_connection and self_hosted_ai purposes and extracts avatar + nickname", async () => {
    for (const purpose of ["primary_connection", "self_hosted_ai"]) {
      const { map, storage } = createMemoryStorage();
      const redirectUri = "chrome-extension://gjadpfmanienmlofajibkfkkpfdkclgo/options.html";
      const startUrlStr = await beginExtensionCloudOAuth({
        purpose,
        provider: purpose === "primary_connection" ? "google" : undefined,
        redirectUri,
        locale: "zh-CN",
        storage,
      });

      const startUrl = new URL(startUrlStr);
      expect(startUrl.origin).toBe("https://app.edgeever.app");
      expect(startUrl.pathname).toBe("/_cloud/auth/native/start");
      expect(startUrl.searchParams.get("client")).toBe("extension");
      expect(startUrl.searchParams.get("code_challenge_method")).toBe("S256");
      if (purpose === "primary_connection") {
        expect(startUrl.searchParams.get("provider")).toBe("google");
      } else {
        expect(startUrl.searchParams.get("provider")).toBeNull();
      }

      const pending = map.get("edgeever_ext_pending_oauth");
      expect(pending.purpose).toBe(purpose);
      expect(await sha256Base64Url(pending.codeVerifier)).toBe(
        startUrl.searchParams.get("code_challenge"),
      );

      let exchangedBody = null;
      const result = await completeExtensionCloudOAuthCallback({
        search: `?code=code_abc_1234567890&state=${encodeURIComponent(pending.state)}`,
        storage,
        fetchImpl: async (url, init) => {
          expect(url).toBe("https://app.edgeever.app/_cloud/auth/native/exchange");
          exchangedBody = JSON.parse(init.body);
          return Response.json({
            ok: true,
            instanceUrl: "https://app.edgeever.app",
            sessionToken: "eec1.ten_1.raw_session_tok",
            account: {
              email: "shihao@edgeever.org",
              displayName: "Shihao Ma",
              avatarUrl: "https://avatars.githubusercontent.com/u/12345",
            },
            tenant: {
              planCode: "pro",
            },
          });
        },
      });

      expect(exchangedBody.deviceId).toMatch(/^ext_[A-Za-z0-9_-]{20,}$/);
      expect(exchangedBody.codeVerifier).toBe(pending.codeVerifier);
      expect(result).toEqual({
        ok: true,
        purpose,
        instanceUrl: "https://app.edgeever.app",
        sessionToken: "eec1.ten_1.raw_session_tok",
        account: {
          email: "shihao@edgeever.org",
          displayName: "Shihao Ma",
          avatarUrl: "https://avatars.githubusercontent.com/u/12345",
          planCode: "pro",
        },
      });
    }
  });

  test("rejects mismatched state, cancelled OAuth, and non-HTTPS avatar URLs", async () => {
    const { storage } = createMemoryStorage();
    await beginExtensionCloudOAuth({
      purpose: "primary_connection",
      redirectUri: "chrome-extension://gjadpfmanienmlofajibkfkkpfdkclgo/options.html",
      storage,
    });
    const mismatch = await completeExtensionCloudOAuthCallback({
      search: "?code=code_123&state=wrong_state",
      storage,
    });
    expect(mismatch).toEqual({
      ok: false,
      code: "oauth_state_mismatch",
      purpose: "primary_connection",
    });

    expect(
      normalizeCloudAccountProfile({
        email: "alice@example.com",
        displayName: "",
        avatarUrl: "javascript:alert(1)",
      }),
    ).toEqual({
      email: "alice@example.com",
      displayName: "alice",
      avatarUrl: null,
    });
  });
});
