/**
 * OpenRouter OAuth provider — PKCE flow.
 *
 * Unlike the preset/custom providers, credentials are obtained through an
 * interactive OAuth flow. `beginAuth()` starts the PKCE redirect;
 * `handleCallback()` exchanges the authorization code for an access token,
 * which is then stored in the connection profile settings.
 */

import crypto from "node:crypto";
import { z } from "zod";
import type {
  CredentialProvider,
  ConnectionProfile,
  ResolvedCredentials,
  OAuthBeginResult,
  OAuthCallbackParams,
} from "./types.js";
import { ProviderError } from "./types.js";

export const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";

export const OpenRouterOAuthSettingsSchema = z.object({
  access_token: z.string().min(1),
});
export type OpenRouterOAuthSettings = z.infer<typeof OpenRouterOAuthSettingsSchema>;

/** In-memory store for pending PKCE challenges. Keyed by state UUID. */
const pendingChallenges = new Map<string, { codeVerifier: string; createdAt: number }>();

export class OpenRouterOAuthProvider implements CredentialProvider {
  readonly kind = "openrouter-oauth" as const;
  readonly displayName = "OpenRouter (OAuth)";
  readonly settingsSchema = OpenRouterOAuthSettingsSchema;

  async resolveCredentials(profile: ConnectionProfile): Promise<ResolvedCredentials> {
    const settings = OpenRouterOAuthSettingsSchema.parse(profile.settings);
    return { apiKey: settings.access_token, baseUrl: OPENROUTER_BASE_URL };
  }

  supportsOAuth(): boolean {
    return true;
  }

  /** Start PKCE flow: generate verifier/challenge, return the redirect URL. */
  async beginAuth(baseUrl: string, profileId?: string): Promise<OAuthBeginResult> {
    const codeVerifier = crypto.randomBytes(32).toString("base64url");
    const codeChallenge = crypto
      .createHash("sha256")
      .update(codeVerifier)
      .digest("base64url");
    // State carries a UUID plus the profile id so the callback can locate
    // both the PKCE challenge and the target profile.
    const state = `${crypto.randomUUID()}:${profileId ?? ""}`;

    pendingChallenges.set(state, { codeVerifier, createdAt: Date.now() });
    this.pruneChallenges();

    const clientId = process.env.OPENROUTER_CLIENT_ID ?? "";
    const authUrl = new URL(`${OPENROUTER_BASE_URL}/auth/authorization`);
    authUrl.searchParams.set("client_id", clientId);
    authUrl.searchParams.set("code_challenge", codeChallenge);
    authUrl.searchParams.set("code_challenge_method", "S256");
    authUrl.searchParams.set("redirect_uri", `${baseUrl}/oauth/openrouter/callback`);
    authUrl.searchParams.set("state", state);

    return { authorizationUrl: authUrl.toString() };
  }

  /** Exchange code + verifier for an access token; return profile settings. */
  async handleCallback(
    params: OAuthCallbackParams,
    baseUrl: string,
  ): Promise<Record<string, unknown>> {
    const { code, state } = params;
    if (!code || !state) {
      throw new ProviderError("Missing code or state parameter");
    }

    const challenge = pendingChallenges.get(state);
    if (!challenge) {
      throw new ProviderError("Invalid or expired state");
    }
    pendingChallenges.delete(state);

    const tokenResponse = await fetch(`${OPENROUTER_BASE_URL}/auth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code,
        code_verifier: challenge.codeVerifier,
        client_id: process.env.OPENROUTER_CLIENT_ID ?? "",
        redirect_uri: `${baseUrl}/oauth/openrouter/callback`,
      }),
    });

    if (!tokenResponse.ok) {
      const errText = await tokenResponse.text();
      throw new ProviderError(`Token exchange failed: ${errText}`, 502);
    }

    const tokenData = (await tokenResponse.json()) as { access_token?: string };
    if (!tokenData.access_token) {
      throw new ProviderError("No access token received", 502);
    }

    return { access_token: tokenData.access_token };
  }

  /** Drop challenges older than 10 minutes. */
  private pruneChallenges(): void {
    const cutoff = Date.now() - 10 * 60 * 1000;
    for (const [key, val] of pendingChallenges) {
      if (val.createdAt < cutoff) pendingChallenges.delete(key);
    }
  }
}
