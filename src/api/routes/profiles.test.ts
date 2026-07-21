/**
 * Tests for connection profile routes.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import Fastify from "fastify";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { registerProfileRoutes } from "./profiles.js";
import type { RabeccaConfig } from "../../types/config.js";

function makeConfig(storageDir: string): RabeccaConfig {
  return {
    session: { num_states_to_track: 5, storage_dir: storageDir, storage_engine: "json" },
    sandbox: { timeout_seconds: 5 },
    orchestration: {
      max_iterations: 5,
      plan: { trigger_type: "periodic", interval_turns: 10, plan_offset: 0, bundle_llm: true, llm: { model: "m", base_url: "https://example.com", temperature: 0.2 } },
      summary: { trigger_type: "periodic", interval_turns: 10, plan_summary_gap: 5, bundle_llm: true, summary_target_words: 250, llm: { model: "m", base_url: "https://example.com", temperature: 0.3 } },
      cleanup: { trigger_type: "periodic", interval_turns: 15, plan_cleanup_gap: 7, bundle_llm: false, llm: { model: "m", base_url: "https://example.com", temperature: 0.1 } },
    },
    llm: { default_model: "m", base_url: "https://example.com", include_reasoning: true, reasoning_format: "Open-Router" },
  };
}

describe("Profile routes", () => {
  let app: Fastify.FastifyInstance;
  let tempDir: string;

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "rabecca-profiles-test-"));
    app = Fastify();
    await registerProfileRoutes(app, makeConfig(tempDir));
  });

  afterEach(async () => {
    await app.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("GET /v1/providers lists provider kinds and presets", async () => {
    const res = await app.inject({ method: "GET", url: "/v1/providers" });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.providers.map((p: { kind: string }) => p.kind)).toEqual(
      expect.arrayContaining(["preset", "custom", "openrouter-oauth", "rabecca-credit"]),
    );
    expect(body.presets.length).toBeGreaterThan(0);
  });

  it("creates, lists, activates, and deletes a custom profile; secrets redacted", async () => {
    const create = await app.inject({
      method: "POST",
      url: "/v1/profiles",
      payload: { name: "Local LM Studio", kind: "custom", settings: { base_url: "http://localhost:1234/v1", api_key: "secret-key-123" } },
    });
    expect(create.statusCode).toBe(201);
    const created = JSON.parse(create.body);
    expect(created.settings.api_key).toBe("••••••••");
    expect(created.settings.api_key_present).toBe(true);

    // First profile becomes active automatically
    const list = await app.inject({ method: "GET", url: "/v1/profiles" });
    const listed = JSON.parse(list.body);
    expect(listed.profiles).toHaveLength(1);
    expect(listed.active_profile_id).toBe(created.id);

    const del = await app.inject({ method: "DELETE", url: `/v1/profiles/${created.id}` });
    expect(del.statusCode).toBe(200);
    const list2 = await app.inject({ method: "GET", url: "/v1/profiles" });
    expect(JSON.parse(list2.body).profiles).toHaveLength(0);
    expect(JSON.parse(list2.body).active_profile_id).toBeNull();
  });

  it("rejects invalid settings for the provider kind", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/profiles",
      payload: { name: "Bad", kind: "custom", settings: { api_key: "k" } },
    });
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error).toContain("custom");
  });

  it("allows creating an OAuth profile with empty settings", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/profiles",
      payload: { name: "My OpenRouter", kind: "openrouter-oauth", settings: {} },
    });
    expect(res.statusCode).toBe(201);
  });

  it("GET /oauth/:profileId/login redirects for OAuth profiles", async () => {
    const create = await app.inject({
      method: "POST",
      url: "/v1/profiles",
      payload: { name: "OR", kind: "openrouter-oauth", settings: {} },
    });
    const { id } = JSON.parse(create.body);

    const res = await app.inject({ method: "GET", url: `/oauth/${id}/login` });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toContain("openrouter.ai");
    expect(res.headers.location).toContain(encodeURIComponent(id));
  });

  it("GET /oauth/:profileId/login rejects non-OAuth profiles", async () => {
    const create = await app.inject({
      method: "POST",
      url: "/v1/profiles",
      payload: { name: "C", kind: "custom", settings: { base_url: "http://x.test", api_key: "k" } },
    });
    const { id } = JSON.parse(create.body);
    const res = await app.inject({ method: "GET", url: `/oauth/${id}/login` });
    expect(res.statusCode).toBe(400);
  });

  it("callback rejects state without profile id", async () => {
    const res = await app.inject({ method: "GET", url: "/oauth/openrouter/callback?code=abc&state=nocolon" });
    expect(res.statusCode).toBe(400);
  });
});
