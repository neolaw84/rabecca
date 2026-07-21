/**
 * Rabecca-credit provider — STUB.
 *
 * Cloud mode: chat requests are routed through the Rabecca service
 * provider's OpenRouter gateway, billed against the customer's token
 * credit balance. Tenant identity, metering, and billing are owned by a
 * SEPARATE project; this provider only defines the seam.
 *
 * Expected future contract:
 *   Input:  tenant token (issued by the billing/identity project)
 *   Output: { apiKey: <per-request credit token>, baseUrl: <rabecca gateway URL> }
 */

import { z } from "zod";
import type { CredentialProvider, ConnectionProfile, ResolvedCredentials } from "./types.js";
import { ProviderNotImplementedError } from "./types.js";

export const RabeccaCreditSettingsSchema = z.object({
  tenant_token: z.string().optional(),
});
export type RabeccaCreditSettings = z.infer<typeof RabeccaCreditSettingsSchema>;

export class RabeccaCreditProvider implements CredentialProvider {
  readonly kind = "rabecca-credit" as const;
  readonly displayName = "Rabecca Credits (Cloud)";
  readonly settingsSchema = RabeccaCreditSettingsSchema;

  async resolveCredentials(_profile: ConnectionProfile): Promise<ResolvedCredentials> {
    throw new ProviderNotImplementedError(
      "Rabecca credit provider is not yet available. " +
      "Credit billing and multi-tenant identity are provided by a separate project.",
    );
  }

  supportsOAuth(): boolean {
    return false;
  }
}
