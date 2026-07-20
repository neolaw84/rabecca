import { describe, it, expect, beforeEach, afterEach } from "vitest";
import Fastify from "fastify";
import { registerAdminRoutes } from "./admin.js";
import type { RabeccaConfig } from "../../types/config.js";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const TEST_CONFIG: RabeccaConfig = {
  session: {
    num_states_to_track: 5,
    storage_dir: "data/states",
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
    include_reasoning: true,
    reasoning_format: "Open-Router",
  },
};

describe("Admin routes", () => {
  let app: Fastify.FastifyInstance;
  let tempDir: string;

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "rabecca-admin-test-"));
    const config = {
      ...TEST_CONFIG,
      session: {
        ...TEST_CONFIG.session,
        storage_dir: tempDir,
      },
    };
    app = Fastify();
    await registerAdminRoutes(app, config);
  });

  afterEach(() => {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  });

  it("GET /v1/status returns system status", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/v1/status",
    });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body.status).toBe("ok");
    expect(body.sandbox_engine).toBe("node:vm");
    expect(body.storage_engine).toBe("json");
    expect(body.active_sessions).toBeDefined();
    expect(body.uptime_seconds).toBeDefined();
    expect(body.version).toBe("0.1.0");
  });

  it("GET /v1/sessions returns sessions list", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/v1/sessions",
    });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(Array.isArray(body.sessions)).toBe(true);
    expect(typeof body.count).toBe("number");
  });

  it("GET /v1/sessions/:session_id returns session details", async () => {
    // 1. Cold start should return empty state
    const response1 = await app.inject({
      method: "GET",
      url: "/v1/sessions/campaign_new",
    });

    expect(response1.statusCode).toBe(200);
    const body1 = JSON.parse(response1.body);
    expect(body1.session_id).toBe("campaign_new");
    expect(body1.current_state).toEqual({ state: {}, plan: [], summary: "" });
    expect(body1.turns).toEqual({});

    // 2. Import some data, then verify it is retrieved
    const data = {
      turn001: {
        before: { state: { hp: 100 }, plan: [], summary: "" },
        after: { state: { hp: 80 }, plan: ["Survive the night"], summary: "Survived." },
        metadata: { last_summary_turn: 1, last_plan_turn: 0, last_cleanup_turn: 0 },
      },
    };

    const importResponse = await app.inject({
      method: "POST",
      url: "/v1/sessions/campaign_new/import",
      payload: data,
    });
    expect(importResponse.statusCode).toBe(200);

    const response2 = await app.inject({
      method: "GET",
      url: "/v1/sessions/campaign_new",
    });
    expect(response2.statusCode).toBe(200);
    const body2 = JSON.parse(response2.body);
    expect(body2.current_state.state.hp).toBe(80);
    expect(body2.current_state.plan[0].description).toBe("Survive the night");
    expect(body2.turns.turn001).toBeDefined();
  });

  it("POST /v1/sessions/:session_id/reset wipes turn history", async () => {
    // Import some data
    const data = {
      turn001: {
        before: { state: {}, plan: [], summary: "" },
        after: { state: { gold: 100 }, plan: [], summary: "" },
        metadata: { last_summary_turn: 0, last_plan_turn: 0, last_cleanup_turn: 0 },
      },
    };
    await app.inject({
      method: "POST",
      url: "/v1/sessions/campaign_reset/import",
      payload: data,
    });

    // Reset session
    const resetResponse = await app.inject({
      method: "POST",
      url: "/v1/sessions/campaign_reset/reset",
    });
    expect(resetResponse.statusCode).toBe(200);
    expect(JSON.parse(resetResponse.body).success).toBe(true);

    // Verify detail is now empty
    const detailResponse = await app.inject({
      method: "GET",
      url: "/v1/sessions/campaign_reset",
    });
    const body = JSON.parse(detailResponse.body);
    expect(body.turns).toEqual({});
  });

  it("DELETE /v1/sessions/:session_id purges session entirely", async () => {
    const data = {
      turn001: {
        before: { state: {}, plan: [], summary: "" },
        after: { state: {}, plan: [], summary: "" },
        metadata: { last_summary_turn: 0, last_plan_turn: 0, last_cleanup_turn: 0 },
      },
    };
    await app.inject({
      method: "POST",
      url: "/v1/sessions/campaign_del/import",
      payload: data,
    });

    // Check list
    const listResponse1 = await app.inject({
      method: "GET",
      url: "/v1/sessions",
    });
    expect(JSON.parse(listResponse1.body).sessions).toContain("campaign_del");

    // Delete session
    const delResponse = await app.inject({
      method: "DELETE",
      url: "/v1/sessions/campaign_del",
    });
    expect(delResponse.statusCode).toBe(200);

    // Check list again
    const listResponse2 = await app.inject({
      method: "GET",
      url: "/v1/sessions",
    });
    expect(JSON.parse(listResponse2.body).sessions).not.toContain("campaign_del");
  });

  it("GET /v1/sessions/:session_id/export exports turn dictionary", async () => {
    const data = {
      turn001: {
        before: { state: {}, plan: [], summary: "" },
        after: { state: { score: 10 }, plan: [], summary: "" },
        metadata: { last_summary_turn: 0, last_plan_turn: 0, last_cleanup_turn: 0 },
      },
    };
    await app.inject({
      method: "POST",
      url: "/v1/sessions/campaign_export/import",
      payload: data,
    });

    // Export
    const exportResponse = await app.inject({
      method: "GET",
      url: "/v1/sessions/campaign_export/export",
    });
    expect(exportResponse.statusCode).toBe(200);
    const body = JSON.parse(exportResponse.body);
    expect(body.turn001).toBeDefined();
    expect(body.turn001.after.state.score).toBe(10);
  });
});
