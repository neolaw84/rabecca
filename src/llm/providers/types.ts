/**
 * Credential provider types (Strategy + Registry pattern).
 *
 * A CredentialProvider knows how to turn a stored ConnectionProfile into
 * ResolvedCredentials usable by the LLMClient. New provider kinds are added
 * by implementing this interface and registering them in the registry —
 * chat/orchestration code never changes.
 */

import { z } from "zod";

// ─── Provider Kinds ───────────────────────────────────────────────────────────

export const ProviderKindSchema = z.enum([
  "preset",           // Provider-specific preset: Gemini, OpenAI, etc. (key + pre-filled base URL)
  "custom",           // User-supplied base URL + API key (localhost LLMs, OpenRouter-by-key, ...)
  "openrouter-oauth", // OpenRouter via PKCE OAuth flow
  "rabecca-credit",   // Rabecca-hosted OpenRouter via credits (cloud; stub — separate project)
]);
export type ProviderKind = z.infer<typeof ProviderKindSchema>;

// ─── Connection Profile ───────────────────────────────────────────────────────

/**
 * A named, user-managed LLM connection. `settings` shape depends on `kind`
 * (see per-provider settings schemas). Audit fields are maintained by the
 * profile store / chat route.
 */
export const ConnectionProfileSchema = z.object({
  id: z.string(),
  name: z.string().min(1),
  kind: ProviderKindSchema,
  settings: z.record(z.unknown()),
  createdAt: z.string(), // ISO timestamp
  lastUsedAt: z.string().nullable().default(null),
  lastAuthAt: z.string().nullable().default(null),
});
export type ConnectionProfile = z.infer<typeof ConnectionProfileSchema>;

// ─── Resolved Credentials ─────────────────────────────────────────────────────

/** Credentials ready to construct an LLMClient. */
export interface ResolvedCredentials {
  apiKey: string;
  baseUrl: string;
  extraHeaders?: Record<string, string>;
}

// ─── OAuth Flow Types ─────────────────────────────────────────────────────────

export interface OAuthBeginResult {
  /** URL to redirect the user's browser to. */
  authorizationUrl: string;
}

export interface OAuthCallbackParams {
  code?: string;
  state?: string;
}

// ─── Credential Provider Interface (Strategy) ─────────────────────────────────

export interface CredentialProvider {
  readonly kind: ProviderKind;
  readonly displayName: string;

  /** Zod schema validating this kind's `settings` object. */
  readonly settingsSchema: z.ZodType;

  /** Resolve stored profile settings into usable credentials. */
  resolveCredentials(profile: ConnectionProfile): Promise<ResolvedCredentials>;

  /** Whether this kind supports an interactive OAuth flow. */
  supportsOAuth(): boolean;

  /** Begin OAuth flow (only when supportsOAuth() is true). */
  beginAuth?(baseUrl: string, profileId?: string): Promise<OAuthBeginResult>;

  /** Handle OAuth callback; returns completed profile settings. */
  handleCallback?(
    params: OAuthCallbackParams,
    baseUrl: string,
  ): Promise<Record<string, unknown>>;
}

// ─── Errors ───────────────────────────────────────────────────────────────────

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly statusCode: number = 400,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

export class ProviderNotImplementedError extends ProviderError {
  constructor(message: string) {
    super(message, 501);
    this.name = "ProviderNotImplementedError";
  }
}
