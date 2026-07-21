/**
 * Preset provider — provider-specific setups with pre-filled base URLs
 * (Google Gemini, OpenAI, etc.). The user only supplies an API key;
 * the base URL is fixed by the chosen preset.
 */

import { z } from "zod";
import type { CredentialProvider, ConnectionProfile, ResolvedCredentials } from "./types.js";

export const PresetSettingsSchema = z.object({
  preset_id: z.string().min(1),
  api_key: z.string().min(1),
});
export type PresetSettings = z.infer<typeof PresetSettingsSchema>;

/** Well-known provider presets. Extend as needed. */
export const PROVIDER_PRESETS: Record<string, { label: string; baseUrl: string }> = {
  "google-gemini": {
    label: "Google Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
  },
  openai: {
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
  },
  anthropic: {
    label: "Anthropic",
    baseUrl: "https://api.anthropic.com/v1",
  },
};

export class PresetProvider implements CredentialProvider {
  readonly kind = "preset" as const;
  readonly displayName = "Provider Preset";
  readonly settingsSchema = PresetSettingsSchema;

  async resolveCredentials(profile: ConnectionProfile): Promise<ResolvedCredentials> {
    const settings = PresetSettingsSchema.parse(profile.settings);
    const preset = PROVIDER_PRESETS[settings.preset_id];
    if (!preset) {
      throw new Error(`Unknown preset: ${settings.preset_id}`);
    }
    return { apiKey: settings.api_key, baseUrl: preset.baseUrl };
  }

  supportsOAuth(): boolean {
    return false;
  }
}
