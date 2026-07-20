import { describe, it, expect } from "vitest";
import { LLMClient } from "./client.js";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";

describe("LLMClient.sanitizeMessages", () => {
  it("strips proxy annotations from assistant messages", () => {
    const messages: ChatCompletionMessageParam[] = [
      {
        role: "assistant",
        content: "[proxy: session=abc turn=deadbeefdeadbeefdeadbeef]\n\nHello!",
      },
      { role: "user", content: "Hi there" },
    ];

    const sanitized = LLMClient.sanitizeMessages(messages);
    expect((sanitized[0] as { content: string }).content).toBe("Hello!");
    expect((sanitized[1] as { content: string }).content).toBe("Hi there");
  });

  it("preserves non-assistant messages unchanged", () => {
    const messages: ChatCompletionMessageParam[] = [
      { role: "system", content: "You are a GM." },
      { role: "user", content: "[proxy: session=abc turn=deadbeef]" },
    ];

    const sanitized = LLMClient.sanitizeMessages(messages);
    expect((sanitized[0] as { content: string }).content).toBe("You are a GM.");
    expect((sanitized[1] as { content: string }).content).toBe(
      "[proxy: session=abc turn=deadbeef]",
    );
  });

  it("handles array content and non-string content without error", () => {
    const messages: ChatCompletionMessageParam[] = [
      {
        role: "assistant",
        content: [
          { type: "text", text: "[proxy: session=abc turn=deadbeef]\n\nHello" },
        ],
      },
    ];

    const sanitized = LLMClient.sanitizeMessages(messages);
    expect(sanitized).toHaveLength(1);
  });
});

describe("LLMClient reasoning params", () => {
  it("returns OpenRouter extra_body when reasoning format is Open-Router", () => {
    const client = new LLMClient({
      apiKey: "test",
      config: {
        default_model: "google/gemini-2.5-flash",
        base_url: "https://openrouter.ai/api/v1/chat/completions",
        include_reasoning: true,
        reasoning_format: "Open-Router",
      },
    });

    // @ts-expect-error accessing private method for testing
    const params = client.getReasoningParams("openrouter/model");
    expect(params).toEqual({ extra_body: { include_reasoning: true } });
  });

  it("returns reasoning_effort for o-series models", () => {
    const client = new LLMClient({
      apiKey: "test",
      config: {
        default_model: "google/gemini-2.5-flash",
        base_url: "https://openrouter.ai/api/v1/chat/completions",
        include_reasoning: true,
        reasoning_format: "OpenAI",
      },
    });

    // @ts-expect-error accessing private method for testing
    const params = client.getReasoningParams("o3-mini");
    expect(params).toEqual({ reasoning_effort: "medium" });
  });

  it("returns thinking_config for Gemini models", () => {
    const client = new LLMClient({
      apiKey: "test",
      config: {
        default_model: "google/gemini-2.5-flash",
        base_url: "https://openrouter.ai/api/v1/chat/completions",
        include_reasoning: true,
        reasoning_format: "Gemini",
      },
    });

    // @ts-expect-error accessing private method for testing
    const params = client.getReasoningParams("google/gemini-2.5-flash");
    expect(params).toEqual({ thinking_config: { thinking_budget: -1 } });
  });

  it("returns thinking params for Claude models", () => {
    const client = new LLMClient({
      apiKey: "test",
      config: {
        default_model: "anthropic/claude-3-7-sonnet",
        base_url: "https://openrouter.ai/api/v1/chat/completions",
        include_reasoning: true,
        reasoning_format: "Anthropic",
      },
    });

    // @ts-expect-error accessing private method for testing
    const params = client.getReasoningParams("anthropic/claude-3-7-sonnet");
    expect(params).toEqual({
      thinking: { type: "enabled", budget_tokens: 1024 },
    });
  });

  it("returns empty object when reasoning is disabled", () => {
    const client = new LLMClient({
      apiKey: "test",
      config: {
        default_model: "google/gemini-2.5-flash",
        base_url: "https://openrouter.ai/api/v1/chat/completions",
        include_reasoning: false,
        reasoning_format: "Open-Router",
      },
    });

    // @ts-expect-error accessing private method for testing
    const params = client.getReasoningParams("openrouter/model");
    expect(params).toEqual({});
  });
});
