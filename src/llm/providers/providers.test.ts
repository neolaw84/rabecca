/**
 * Tests for credential providers and registry.
 */

import { describe, it, expect } from "vitest";
import { getProvider, listProviders } from "./registry.js";
import { PROVIDER_PRESETS } from "./preset.js";
import { ProviderNotImplementedError } from "./types.js";
import type { ConnectionProfile } from "./types.js";

function makeProfile(kind: ConnectionProfile["kind"], settings: Record<string, unknown>): ConnectionProfile {
  return {
    id: "test-id",
    name: "Test Profile",
    kind,
    settings,
    createdAt: new Date().toISOString(),
    lastUsedAt: null,
    lastAuthAt: null,
  };
}

describe("Provider registry", () => {
  it("returns providers for all known kinds", () => {
    expect(getProvider("preset").kind).toBe("preset");
    expect(getProvider("custom").kind).toBe("custom");
    expect(getProvider("openrouter-oauth").kind).toBe("openrouter-oauth");
    expect(getProvider("rabecca-credit").kind).toBe("rabecca-credit");
  });

  it("lists all providers", () => {
    expect(listProviders().length).toBe(4);
  });
});

describe("PresetProvider", () => {
  it("resolves credentials using the preset base URL", async () => {
    const provider = getProvider("preset");
    const creds = await provider.resolveCredentials(
      makeProfile("preset", { preset_id: "openai", api_key: "sk-test" }),
    );
    expect(creds.apiKey).toBe("sk-test");
    expect(creds.baseUrl).toBe(PROVIDER_PRESETS["openai"]!.baseUrl);
  });

  it("throws for unknown preset", async () => {
    const provider = getProvider("preset");
    await expect(
      provider.resolveCredentials(makeProfile("preset", { preset_id: "nope", api_key: "k" })),
    ).rejects.toThrow("Unknown preset");
  });

  it("rejects invalid settings", async () => {
    const provider = getProvider("preset");
    await expect(
      provider.resolveCredentials(makeProfile("preset", { preset_id: "openai" })),
    ).rejects.toThrow();
  });

  it("does not support OAuth", () => {
    expect(getProvider("preset").supportsOAuth()).toBe(false);
  });
});

describe("CustomProvider", () => {
  it("resolves credentials from user-supplied URL and key", async () => {
    const provider = getProvider("custom");
    const creds = await provider.resolveCredentials(
      makeProfile("custom", { base_url: "http://localhost:1234/v1", api_key: "local-key" }),
    );
    expect(creds.apiKey).toBe("local-key");
    expect(creds.baseUrl).toBe("http://localhost:1234/v1");
  });

  it("rejects invalid settings", async () => {
    const provider = getProvider("custom");
    await expect(
      provider.resolveCredentials(makeProfile("custom", { api_key: "k" })),
    ).rejects.toThrow();
  });
});

describe("OpenRouterOAuthProvider", () => {
  it("supports OAuth", () => {
    expect(getProvider("openrouter-oauth").supportsOAuth()).toBe(true);
  });

  it("resolves credentials from stored access token", async () => {
    const provider = getProvider("openrouter-oauth");
    const creds = await provider.resolveCredentials(
      makeProfile("openrouter-oauth", { access_token: "or-token-123" }),
    );
    expect(creds.apiKey).toBe("or-token-123");
    expect(creds.baseUrl).toContain("openrouter.ai");
  });

  it("beginAuth returns a PKCE authorization URL", async () => {
    const provider = getProvider("openrouter-oauth");
    const result = await provider.beginAuth!("http://localhost:3000");
    const url = new URL(result.authorizationUrl);
    expect(url.origin).toContain("openrouter.ai");
    expect(url.searchParams.get("code_challenge")).toBeTruthy();
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("state")).toBeTruthy();
    expect(url.searchParams.get("redirect_uri")).toBe("http://localhost:3000/oauth/openrouter/callback");
  });

  it("handleCallback rejects invalid state", async () => {
    const provider = getProvider("openrouter-oauth");
    await expect(
      provider.handleCallback!({ code: "abc", state: "nonexistent" }, "http://localhost:3000"),
    ).rejects.toThrow("Invalid or expired state");
  });

  it("handleCallback rejects missing params", async () => {
    const provider = getProvider("openrouter-oauth");
    await expect(
      provider.handleCallback!({}, "http://localhost:3000"),
    ).rejects.toThrow("Missing code or state");
  });
});

describe("RabeccaCreditProvider", () => {
  it("is a stub that throws ProviderNotImplementedError", async () => {
    const provider = getProvider("rabecca-credit");
    await expect(
      provider.resolveCredentials(makeProfile("rabecca-credit", {})),
    ).rejects.toThrow(ProviderNotImplementedError);
  });

  it("reports 501 status code", async () => {
    const provider = getProvider("rabecca-credit");
    try {
      await provider.resolveCredentials(makeProfile("rabecca-credit", {}));
      expect.unreachable();
    } catch (err) {
      expect((err as ProviderNotImplementedError).statusCode).toBe(501);
    }
  });
});
