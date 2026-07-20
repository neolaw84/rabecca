/**
 * Chat completions route (Section 6.1).
 *
 * POST /v1/chat/completions
 * POST /v1/:session_id/chat/completions
 *
 * Intercepts standard OpenAI-compatible completion requests, runs the
 * orchestration graph, and returns the assistant response.
 */

import { z } from "zod";
import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import type { RabeccaConfig } from "../../types/config.js";
import { resolveSessionId, generateTurnKey, extractPreviousTurnKey, formatProxyAnnotation } from "../../core/session-resolver.js";
import { createStorage } from "../../storage/factory.js";
import { createEmptyState } from "../../storage/base.js";
import { LLMClient } from "../../llm/client.js";
import { orchestrateTurn } from "../../orchestration/graph.js";
import type { SessionMetadata, StateBundle } from "../../types/session.js";

const EMPTY_METADATA: SessionMetadata = {
  last_summary_turn: 0,
  last_plan_turn: 0,
  last_cleanup_turn: 0,
};

/** Zod schema for validating incoming chat completion request bodies. */
const ChatCompletionBodySchema = z.object({
  model: z.string().optional(),
  messages: z
    .array(
      z.object({
        role: z.enum(["system", "user", "assistant"]),
        content: z.union([z.string(), z.null()]),
        name: z.string().optional(),
      }),
    )
    .min(1, "messages must contain at least one message"),
  stream: z.boolean().optional(),
  temperature: z.number().optional(),
  max_tokens: z.number().optional(),
  tools: z.array(z.unknown()).optional(),
});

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
    // Validate request body
    const parseResult = ChatCompletionBodySchema.safeParse(request.body);
    if (!parseResult.success) {
      reply.code(400).send({
        error: "Invalid request body",
        details: parseResult.error.issues.map((i) => i.message).join("; "),
      });
      return;
    }
    const body = parseResult.data;

    // Resolve session ID
    const sessionId = resolveSessionId({
      explicitSessionId:
        request.params?.session_id ?? request.query?.session_id,
      messages: body.messages,
    });

    // Generate turn key
    const turnKey = generateTurnKey(sessionId);

    // Create storage
    const storage = createStorage({
      engine: config.session.storage_engine,
      sessionId,
      storageDir: config.session.storage_dir,
      maxSize: config.session.num_states_to_track,
    });

    const prevTurnKey = extractPreviousTurnKey(body.messages);

    // Derive turn number from message history — counts user messages, which
    // equals the number of completed player turns (stable across LRU pruning).
    const turnNumber = Math.max(1, body.messages.filter((m) => m.role === "user").length);

    // Load previous state
    let beforeState: StateBundle;
    try {
      beforeState = await storage.getBeforeState(prevTurnKey);
    } catch {
      // Cache miss — cold start
      beforeState = createEmptyState();
    }

    // Load previous metadata from the stored turn record so that orchestration
    // counters (last_summary_turn, last_plan_turn, etc.) survive across requests.
    const allTurns = await storage.getAllTurns();
    const prevTurnRecord = prevTurnKey ? allTurns[prevTurnKey] : null;
    const beforeMetadata: SessionMetadata = prevTurnRecord?.metadata
      ? structuredClone(prevTurnRecord.metadata)
      : structuredClone(EMPTY_METADATA);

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
