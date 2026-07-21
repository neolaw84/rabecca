/**
 * Provider registry — maps provider kinds to their CredentialProvider
 * implementations (Strategy pattern). Adding a new provider kind means
 * registering it here; no changes to chat/orchestration code.
 */

import type { CredentialProvider, ProviderKind } from "./types.js";
import { PresetProvider } from "./preset.js";
import { CustomProvider } from "./custom.js";
import { OpenRouterOAuthProvider } from "./openrouter-oauth.js";
import { RabeccaCreditProvider } from "./rabecca-credit.js";

const registry = new Map<ProviderKind, CredentialProvider>([
  ["preset", new PresetProvider()],
  ["custom", new CustomProvider()],
  ["openrouter-oauth", new OpenRouterOAuthProvider()],
  ["rabecca-credit", new RabeccaCreditProvider()],
]);

export function getProvider(kind: ProviderKind): CredentialProvider {
  const provider = registry.get(kind);
  if (!provider) {
    throw new Error(`Unknown provider kind: ${kind}`);
  }
  return provider;
}

export function listProviders(): CredentialProvider[] {
  return [...registry.values()];
}
