/**
 * LLM client wrapper.
 *
 * Wraps the OpenAI SDK to handle:
 * - Provider-specific request formatting
 * - Deep-reasoning format translation (Section 5.2)
 * - Proxy annotation stripping before forwarding
 */

import OpenAI from "openai";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import type { LLMConfig } from "../types/config.js";
import { stripProxyAnnotations } from "../core/session-resolver.js";

export interface LLMClientOptions {
  apiKey: string;
  config: LLMConfig;
}

export class LLMClient {
  private client: OpenAI;
  private config: LLMConfig;

  constructor(options: LLMClientOptions) {
    this.config = options.config;
    this.client = new OpenAI({
      apiKey: options.apiKey,
      baseURL: options.config.base_url,
    });
  }

  /**
   * Create a non-streaming chat completion.
   */
  async createCompletion(params: {
    messages: ChatCompletionMessageParam[];
    model?: string;
    tools?: OpenAI.ChatCompletionTool[];
    temperature?: number;
  }): Promise<OpenAI.ChatCompletion> {
    const model = params.model ?? this.config.default_model;

    return this.client.chat.completions.create({
      model,
      messages: params.messages,
      tools: params.tools,
      temperature: params.temperature,
      ...this.getReasoningParams(model),
    }) as Promise<OpenAI.ChatCompletion>;
  }

  /**
   * Create a streaming chat completion.
   */
  async createStreamCompletion(params: {
    messages: ChatCompletionMessageParam[];
    model?: string;
    tools?: OpenAI.ChatCompletionTool[];
    temperature?: number;
  }): Promise<AsyncIterable<OpenAI.ChatCompletionChunk>> {
    const model = params.model ?? this.config.default_model;

    return this.client.chat.completions.create({
      model,
      messages: params.messages,
      tools: params.tools,
      temperature: params.temperature,
      stream: true,
      ...this.getReasoningParams(model),
    }) as Promise<AsyncIterable<OpenAI.ChatCompletionChunk>>;
  }

  /**
   * Strip proxy annotations from all messages before forwarding to LLM.
   * This is the "Downstream Stripping" constraint from Section 2.4.3.
   */
  static sanitizeMessages(
    messages: ChatCompletionMessageParam[],
  ): ChatCompletionMessageParam[] {
    return messages.map((msg) => {
      if (msg.role === "assistant" && typeof msg.content === "string") {
        return { ...msg, content: stripProxyAnnotations(msg.content) };
      }
      return msg;
    });
  }

  /**
   * Get provider-specific reasoning/thinking parameters (Section 5.2).
   */
  private getReasoningParams(model: string): Record<string, unknown> {
    if (!this.config.include_reasoning) return {};

    const format = this.config.reasoning_format.toLowerCase();

    if (format === "open-router" || model.includes("openrouter")) {
      return { extra_body: { include_reasoning: true } };
    }

    if (model.startsWith("o1") || model.startsWith("o3")) {
      return { reasoning_effort: "medium" };
    }

    if (model.includes("gemini")) {
      return { thinking_config: { thinking_budget: -1 } };
    }

    if (model.includes("claude")) {
      return { thinking: { type: "enabled", budget_tokens: 1024 } };
    }

    return {};
  }
}
