/**
 * Integration tests for the RABECCA server auth hook and public-route bypass
 * (src/api/server.ts).
 *
 * Verifies that:
 * - Public routes (/, /oauth/login, /oauth/callback) are reachable without auth.
 * - All /v1/* routes enforce Bearer token authentication.
 * - The correct HTTP status codes are returned on missing / invalid credentials.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createServer } from "./server.js";
import { LLMClient } from "../llm/client.js";
import type { RabeccaConfig } from "../types/config.js";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const API_KEY = "test-server-api-key";

const TEST_CONFIG: RabeccaConfig = {
  session: {
    num_states_to_track: 5,
    storage_dir: "",      // overridden in beforeEach
    storage_engine: "json",
  },
  sandbox: { timeout_seconds: 5 },
  orchestration: {
    max_iterations: 5,
    plan: {
      trigger_type: "periodic",
      interval_turns: 10,
      plan_offset: 0,
      bundle_llm: true,
      llm: {
        model: "google/gemini-2.5-flash",
        base_url: "https://openrouter.ai/api/v1/chat/completions",
        temperature: 0.2,
      },
    },
    summary: {
      trigger_type: "periodic",
      interval_turns: 10,
      plan_summary_gap: 5,
      bundle_llm: true,
      summary_target_words: 250,
      llm: {
        model: "google/gemini-2.5-flash",
        base_url: "https://openrouter.ai/api/v1/chat/completions",
        temperature: 0.3,
      },
    },
    cleanup: {
      trigger_type: "periodic",
      interval_turns: 15,
      plan_cleanup_gap: 7,
      bundle_llm: false,
      llm: {
        model: "google/gemini-2.5-flash",
        base_url: "https://openrouter.ai/api/v1/chat/completions",
        temperature: 0.1,
      },
    },
  },
  llm: {
    default_model: "google/gemini-2.5-flash",
    base_url: "https://openrouter.ai/api/v1/chat/completions",
    include_reasoning: false,
    reasoning_format: "Open-Router",
  },
};

describe("Server auth guard and public-route bypass", () => {
  let app: Awaited<ReturnType<typeof createServer>>["app"];
  let tempDir: string;

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "rabecca-server-test-"));

    const config: RabeccaConfig = {
      ...TEST_CONFIG,
      session: { ...TEST_CONFIG.session, storage_dir: tempDir },
    };

    // Prevent actual LLM calls during server setup / any test-triggered route
    vi.spyOn(LLMClient.prototype, "createCompletion").mockResolvedValue({
      id: "mock-id",
      object: "chat.completion",
      created: 0,
      model: "google/gemini-2.5-flash",
      choices: [
        {
          index: 0,
          message: { role: "assistant", content: "ok" },
          finish_reason: "stop",
        },
      ],
      usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
    });

    ({ app } = await createServer({ config, apiKey: API_KEY }));
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await app.close();
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  });

  // ── Public routes ─────────────────────────────────────────────────────────────

  it("GET /oauth/:profileId/login is public — does not require auth header", async () => {
    const res = await app.inject({ method: "GET", url: "/oauth/some-profile-id/login" });

    // 404 (unknown profile) proves the request passed the auth guard
    expect(res.statusCode).toBe(404);
    expect(res.statusCode).not.toBe(401);
    expect(res.statusCode).not.toBe(403);
  });

  it("GET /oauth/openrouter/callback is public — returns 400 (missing state) not 401/403", async () => {
    const res = await app.inject({ method: "GET", url: "/oauth/openrouter/callback" });

    expect(res.statusCode).toBe(400);
    const body = JSON.parse(res.body);
    expect(body.error).toContain("Missing profile id in state");
  });

  // ── Protected routes — no credentials ────────────────────────────────────────

  it("GET /v1/status without auth header returns 401", async () => {
    const res = await app.inject({ method: "GET", url: "/v1/status" });
    expect(res.statusCode).toBe(401);
  });

  it("GET /v1/sessions without auth header returns 401", async () => {
    const res = await app.inject({ method: "GET", url: "/v1/sessions" });
    expect(res.statusCode).toBe(401);
  });

  it("GET /v1/chat/completions without auth header returns 401", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/chat/completions",
      payload: {},
    });
    expect(res.statusCode).toBe(401);
  });

  // ── Protected routes — wrong credentials ─────────────────────────────────────

  it("GET /v1/status with wrong Bearer token returns 403", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/v1/status",
      headers: { authorization: "Bearer wrong-key" },
    });
    expect(res.statusCode).toBe(403);
  });

  it("GET /v1/status with non-bearer scheme returns 401", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/v1/status",
      headers: { authorization: `Basic ${API_KEY}` },
    });
    expect(res.statusCode).toBe(401);
  });

  // ── Protected routes — correct credentials ───────────────────────────────────

  it("GET /v1/status with correct Bearer token returns 200", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/v1/status",
      headers: { authorization: `Bearer ${API_KEY}` },
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.status).toBe("ok");
  });

  it("GET /v1/sessions with correct Bearer token returns 200", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/v1/sessions",
      headers: { authorization: `Bearer ${API_KEY}` },
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(Array.isArray(body.sessions)).toBe(true);
  });
});
