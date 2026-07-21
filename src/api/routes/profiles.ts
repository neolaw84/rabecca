/**
 * Connection profile routes + OAuth delegation.
 *
 * CRUD for named LLM connection profiles and the OAuth PKCE flow for
 * providers that support it (OpenRouter). Profiles are resolved per chat
 * request; the active profile supplies upstream LLM credentials.
 */

import { z } from "zod";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { ProfileStore } from "../../storage/profiles.js";
import { getProvider, listProviders, PROVIDER_PRESETS } from "../../llm/providers/index.js";
import { ProviderKindSchema, ProviderError } from "../../llm/providers/types.js";
import type { RabeccaConfig } from "../../types/config.js";

const CreateProfileSchema = z.object({
  name: z.string().min(1),
  kind: ProviderKindSchema,
  settings: z.record(z.unknown()).default({}),
});

const UpdateProfileSchema = z.object({
  name: z.string().min(1).optional(),
  settings: z.record(z.unknown()).optional(),
});

function getBaseUrl(request: FastifyRequest): string {
  const proto = request.headers["x-forwarded-proto"] ?? request.protocol;
  const host = request.headers.host ?? "localhost:3000";
  return `${proto}://${host}`;
}

/** Strip secrets from a profile before sending to the client. */
function redact(profile: { settings: Record<string, unknown> } & Record<string, unknown>) {
  const redactedSettings: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(profile.settings)) {
    if (/key|token|secret/i.test(key) && typeof value === "string") {
      redactedSettings[key] = value.length > 0 ? "••••••••" : "";
      redactedSettings[`${key}_present`] = value.length > 0;
    } else {
      redactedSettings[key] = value;
    }
  }
  return { ...profile, settings: redactedSettings };
}

export async function registerProfileRoutes(
  app: FastifyInstance,
  config: RabeccaConfig,
): Promise<void> {
  const store = new ProfileStore(config.session.storage_dir);

  /** GET /v1/providers — List available provider kinds and presets. */
  app.get("/v1/providers", async (_request, reply) => {
    reply.send({
      providers: listProviders().map((p) => ({
        kind: p.kind,
        display_name: p.displayName,
        supports_oauth: p.supportsOAuth(),
      })),
      presets: Object.entries(PROVIDER_PRESETS).map(([id, p]) => ({
        id,
        label: p.label,
        base_url: p.baseUrl,
      })),
    });
  });

  /** GET /v1/profiles — List all profiles (secrets redacted). */
  app.get("/v1/profiles", async (_request, reply) => {
    const profiles = await store.list();
    const activeProfileId = await store.getActiveId();
    reply.send({
      profiles: profiles.map(redact),
      active_profile_id: activeProfileId,
    });
  });

  /** POST /v1/profiles — Create a profile. */
  app.post("/v1/profiles", async (request, reply) => {
    const parse = CreateProfileSchema.safeParse(request.body);
    if (!parse.success) {
      reply.code(400).send({ error: "Invalid body", details: parse.error.issues.map((i) => i.message).join("; ") });
      return;
    }
    const { name, kind, settings } = parse.data;

    // Validate settings against the provider's schema (OAuth profiles are
    // created empty and filled in by the callback).
    const provider = getProvider(kind);
    if (!provider.supportsOAuth()) {
      const settingsParse = provider.settingsSchema.safeParse(settings);
      if (!settingsParse.success) {
        reply.code(400).send({
          error: `Invalid settings for provider kind '${kind}'`,
          details: settingsParse.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
        });
        return;
      }
    }

    const profile = await store.create(name, kind, settings);
    reply.code(201).send(redact(profile));
  });

  /** PATCH /v1/profiles/:id — Update name/settings. */
  app.patch("/v1/profiles/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const parse = UpdateProfileSchema.safeParse(request.body);
    if (!parse.success) {
      reply.code(400).send({ error: "Invalid body" });
      return;
    }
    const updated = await store.update(id, parse.data);
    if (!updated) {
      reply.code(404).send({ error: "Profile not found" });
      return;
    }
    reply.send(redact(updated));
  });

  /** DELETE /v1/profiles/:id — Delete a profile. */
  app.delete("/v1/profiles/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const deleted = await store.delete(id);
    if (!deleted) {
      reply.code(404).send({ error: "Profile not found" });
      return;
    }
    reply.send({ success: true });
  });

  /** POST /v1/profiles/:id/activate — Mark a profile active. */
  app.post("/v1/profiles/:id/activate", async (request, reply) => {
    const { id } = request.params as { id: string };
    const ok = await store.setActive(id);
    if (!ok) {
      reply.code(404).send({ error: "Profile not found" });
      return;
    }
    reply.send({ success: true, active_profile_id: id });
  });

  // ── OAuth (delegated to the profile's provider) ───────────────────────────

  /** GET /oauth/:profileId/login — Begin OAuth flow for a profile. */
  app.get("/oauth/:profileId/login", async (request, reply) => {
    const { profileId } = request.params as { profileId: string };
    const profile = await store.get(profileId);
    if (!profile) {
      reply.code(404).send({ error: "Profile not found" });
      return;
    }
    const provider = getProvider(profile.kind);
    if (!provider.supportsOAuth() || !provider.beginAuth) {
      reply.code(400).send({ error: `Provider kind '${profile.kind}' does not support OAuth` });
      return;
    }
    const { authorizationUrl } = await provider.beginAuth(getBaseUrl(request), profile.id);
    reply.redirect(authorizationUrl);
  });

  /** GET /oauth/openrouter/callback — Handle OAuth callback. */
  app.get("/oauth/openrouter/callback", async (request, reply) => {
    const { code, state } = request.query as { code?: string; state?: string };
    // Profile id is encoded in state ("<uuid>:<profileId>") by beginAuth.
    const profileId = state?.split(":")[1];
    if (!profileId) {
      reply.code(400).send({ error: "Missing profile id in state" });
      return;
    }
    const profile = await store.get(profileId);
    if (!profile) {
      reply.code(404).send({ error: "Profile not found" });
      return;
    }
    const provider = getProvider(profile.kind);
    if (!provider.handleCallback) {
      reply.code(400).send({ error: "Provider does not support OAuth callbacks" });
      return;
    }
    try {
      const settings = await provider.handleCallback({ code, state }, getBaseUrl(request));
      await store.markAuthenticated(profile.id, settings);
      app.log.info({ profileId: profile.id, kind: profile.kind }, "Profile authenticated via OAuth");
      reply.send({ success: true, message: `Profile '${profile.name}' authenticated.` });
    } catch (err) {
      if (err instanceof ProviderError) {
        reply.code(err.statusCode).send({ error: err.message });
        return;
      }
      throw err;
    }
  });
}
