import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Fastify from "fastify";
import { registerChatCompletionRoutes } from "./chat.js";
import { LLMClient } from "../../llm/client.js";
import type { RabeccaConfig } from "../../types/config.js";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import fastifyCookie from "@fastify/cookie";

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

describe("Chat routes", () => {
  let app: Fastify.FastifyInstance;
  let tempDir: string;
  let createCompletionSpy: any;

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "rabecca-chat-test-"));
    const config = {
      ...TEST_CONFIG,
      session: {
        ...TEST_CONFIG.session,
        storage_dir: tempDir,
      },
    };
    app = Fastify();
    await app.register(fastifyCookie, { secret: "test" });
    // Env fallback key lets the chat route resolve credentials without profiles
    vi.stubEnv("RABECCA_UPSTREAM_KEY", "test-upstream-key");
    await registerChatCompletionRoutes(app, config);

    // Spy on the createCompletion of LLMClient
    createCompletionSpy = vi.spyOn(LLMClient.prototype, "createCompletion").mockResolvedValue({
      id: "mock-llm-id",
      object: "chat.completion",
      created: 1234567,
      model: "google/gemini-2.5-flash",
      choices: [
        {
          index: 0,
          message: {
            role: "assistant",
            content: "The dragon breathes fire!",
          },
          finish_reason: "stop",
        },
      ],
      usage: {
        prompt_tokens: 10,
        completion_tokens: 5,
        total_tokens: 15,
      },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  });

  it("POST /v1/chat/completions: handles a standard non-streaming request and prepends proxy annotation", async () => {
    const payload = {
      model: "google/gemini-2.5-flash",
      messages: [
        { role: "assistant", content: "Welcome traveler!" },
        { role: "user", content: "Shan Yu: I look around" },
      ],
    };

    const response = await app.inject({
      method: "POST",
      url: "/v1/chat/completions",
      payload,
    });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);

    expect(body.choices[0].message.content).toContain("[proxy: session=");
    expect(body.choices[0].message.content).toContain("The dragon breathes fire!");
    expect(createCompletionSpy).toHaveBeenCalled();
  });

  it("POST /v1/:session_id/chat/completions: respects path parameter session_id", async () => {
    const payload = {
      model: "google/gemini-2.5-flash",
      messages: [{ role: "user", content: "Hello" }],
    };

    const response = await app.inject({
      method: "POST",
      url: "/v1/custom_path_session_123/chat/completions",
      payload,
    });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body.choices[0].message.content).toContain("[proxy: session=custom_path_session_123");
  });

  it("POST /v1/chat/completions?session_id=query_session_abc: respects query parameter session_id", async () => {
    const payload = {
      model: "google/gemini-2.5-flash",
      messages: [{ role: "user", content: "Hello" }],
    };

    const response = await app.inject({
      method: "POST",
      url: "/v1/chat/completions?session_id=query_session_abc",
      payload,
    });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body.choices[0].message.content).toContain("[proxy: session=query_session_abc");
  });

  it("POST /v1/chat/completions (stream=true): handles streaming response and injects annotation chunk first", async () => {
    const payload = {
      model: "google/gemini-2.5-flash",
      messages: [{ role: "user", content: "Hello streaming" }],
      stream: true,
    };

    const response = await app.inject({
      method: "POST",
      url: "/v1/chat/completions?session_id=stream_test",
      payload,
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("text/event-stream");

    // Extract events
    const lines = response.body.split("\n").filter((line) => line.startsWith("data: "));
    expect(lines.length).toBeGreaterThanOrEqual(2);

    // First event should contain proxy annotation chunk
    const firstChunk = JSON.parse(lines[0]!.replace("data: ", ""));
    expect(firstChunk.choices[0].delta.content).toContain("[proxy: session=stream_test");

    // Second event should contain actual content chunk
    const secondChunk = JSON.parse(lines[1]!.replace("data: ", ""));
    expect(secondChunk.choices[0].delta.content).toBe("The dragon breathes fire!");
  });
});
