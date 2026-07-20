/**
 * Chat completions route (Section 6.1).
 *
 * POST /v1/chat/completions
 * POST /v1/:session_id/chat/completions
 *
 * Intercepts standard OpenAI-compatible completion requests, runs the
 * orchestration graph, and returns the assistant response.
 */

import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import type { RabeccaConfig } from "../../types/config.js";
import { resolveSessionId, generateTurnKey, extractPreviousTurnKey, formatProxyAnnotation } from "../../core/session-resolver.js";
import { createStorage } from "../../storage/factory.js";
import { createEmptyState } from "../../storage/base.js";
import { LLMClient } from "../../llm/client.js";
import { orchestrateTurn } from "../../orchestration/graph.js";
import type { SessionMetadata } from "../../types/session.js";
import type { ChatCompletionRequest } from "../types.js";

const EMPTY_METADATA: SessionMetadata = {
  last_summary_turn: 0,
  last_plan_turn: 0,
  last_cleanup_turn: 0,
};

export async function registerChatCompletionRoutes(
  app: FastifyInstance,
  config: RabeccaConfig,
  apiKey: string,
): Promise<void> {
  // LLM client (shared)
  const llmClient = new LLMClient({
    apiKey,
    config: config.llm,
  });

  /**
   * POST /v1/chat/completions
   * POST /v1/:session_id/chat/completions
   */
  async function handleCompletion(
    request: FastifyRequest<{ Params?: { session_id?: string }; Querystring?: { session_id?: string } }>,
    reply: FastifyReply,
  ): Promise<void> {
    const body = request.body as ChatCompletionRequest;

    // Resolve session ID
    const sessionId = resolveSessionId({
      explicitSessionId:
        request.params?.session_id ?? request.query?.session_id,
      messages: body.messages ?? [],
    });

    // Generate turn key
    const turnKey = generateTurnKey(sessionId);

    // Create storage and load previous state
    const storage = createStorage({
      engine: config.session.storage_engine,
      sessionId,
      storageDir: config.session.storage_dir,
      maxSize: config.session.num_states_to_track,
    });

    const prevTurnKey = extractPreviousTurnKey(body.messages ?? []);

    let beforeState;
    let beforeMetadata = structuredClone(EMPTY_METADATA);

    try {
      beforeState = await storage.getBeforeState(prevTurnKey);
    } catch {
      // Cache miss — cold start
      beforeState = createEmptyState();
    }

    // Determine turn number (approximate from turn history)
    const allTurns = await storage.getAllTurns();
    const turnNumber = Object.keys(allTurns).length + 1;

    // Run orchestration
    const result = await orchestrateTurn({
      sessionId,
      turnKey,
      turnNumber,
      messages: body.messages as unknown as import("openai/resources/chat/completions").ChatCompletionMessageParam[],
      storage,
      beforeState,
      beforeMetadata,
      config,
      llmClient,
    });

    // Format response with proxy annotation prefix
    const annotatedContent =
      formatProxyAnnotation(sessionId, turnKey) + result.assistantContent;

    // Build OpenAI-compatible response
    if (body.stream) {
      // SSE streaming response
      reply.raw.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });

      // First chunk: proxy annotation
      const annotationChunk = {
        choices: [{ delta: { content: formatProxyAnnotation(sessionId, turnKey) } }],
      };
      reply.raw.write(`data: ${JSON.stringify(annotationChunk)}\n\n`);

      // Second chunk: actual content
      const contentChunk = {
        choices: [{ delta: { content: result.assistantContent } }],
      };
      reply.raw.write(`data: ${JSON.stringify(contentChunk)}\n\n`);

      // Final chunk
      reply.raw.write(`data: [DONE]\n\n`);
      reply.raw.end();
    } else {
      // Non-streaming response
      reply.send({
        id: `chatcmpl-${turnKey}`,
        object: "chat.completion",
        created: Math.floor(Date.now() / 1000),
        model: body.model ?? config.llm.default_model,
        choices: [
          {
            index: 0,
            message: {
              role: "assistant",
              content: annotatedContent,
            },
            finish_reason: "stop",
          },
        ],
        usage: {
          prompt_tokens: 0,
          completion_tokens: 0,
          total_tokens: 0,
        },
      });
    }
  }

  app.post("/v1/chat/completions", handleCompletion);
  app.post("/v1/:session_id/chat/completions", handleCompletion);
}
