/**
 * Custom provider — user-supplied base URL + API key.
 * Covers localhost LLMs (LM Studio, Ollama OpenAI-compatible endpoints)
 * and OpenRouter-by-key, among others.
 */

import { z } from "zod";
import type { CredentialProvider, ConnectionProfile, ResolvedCredentials } from "./types.js";

export const CustomSettingsSchema = z.object({
  base_url: z.string().url(),
  api_key: z.string().min(1),
});
export type CustomSettings = z.infer<typeof CustomSettingsSchema>;

export class CustomProvider implements CredentialProvider {
  readonly kind = "custom" as const;
  readonly displayName = "Custom Endpoint";
  readonly settingsSchema = CustomSettingsSchema;

  async resolveCredentials(profile: ConnectionProfile): Promise<ResolvedCredentials> {
    const settings = CustomSettingsSchema.parse(profile.settings);
    return { apiKey: settings.api_key, baseUrl: settings.base_url };
  }

  supportsOAuth(): boolean {
    return false;
  }
}
