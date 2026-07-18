import {
  GameState,
  ChatMessage,
  CompletionResponse,
  EngineConfig,
  EngineRequest,
  EngineResponse,
  StorageEngine,
  LlmClient,
  SandboxInterpreter,
  SessionTurnState,
} from "./types.js";
import { GraphOrchestrator, GraphState } from "./graph.js";
import { resolveSessionId } from "./session.js";
import { calculateTurnKey } from "./crypto.js";
import {
  assembleSystemPrompt,
  stripProxyAnnotations,
  addProxyAnnotation,
  buildMiddleOutMessages,
  buildStandalonePrompt,
} from "./prompt.js";
import { runSandboxTransaction } from "./sandbox.js";
import { executeBuiltinTool, RABECCA_TOOL_DEFINITIONS, STANDALONE_TOOLS } from "./tools.js";

// ---------------------------------------------------------------------------
// Internal Turn Context
// ---------------------------------------------------------------------------

/**
 * Execution context created at the start of a turn and passed through the
 * graph loop. Keeps the mutable GraphState clean (routing-only) while
 * accumulating the within-turn conversation (assistant tool calls + results).
 */
interface TurnContext {
  sessionId: string;
  turnKey: string;
  turnNumber: number;
  /** Extracted base system prompt (character card / system instruction). */
  baseSystemPrompt: string;
  /** Full history stripped of proxy annotations, excluding the system message. */
  cleanMessages: ChatMessage[];
  /**
   * Messages accumulated within this turn's tool loop.
   * Includes assistant messages that have tool_calls and the subsequent tool results.
   * These are appended to the history for each subsequent LLM call within the turn.
   */
  inTurnMessages: ChatMessage[];
}

// ---------------------------------------------------------------------------
// RabeccaCoreEngine
// ---------------------------------------------------------------------------

/**
 * The main orchestration pipeline of the RABECCA proxy.
 *
 * Ties together:
 * - Session ID resolution (`session.ts`)
 * - Turn key cryptographic isolation (`crypto.ts`)
 * - Dynamic prompt assembly (`prompt.ts`)
 * - Node graph routing (`graph.ts`)
 * - Sandbox tool execution (`sandbox.ts`, `tools.ts`)
 * - State persistence (`StorageEngine`)
 * - LLM call dispatching (`LlmClient`)
 *
 * Usage:
 * ```ts
 * const engine = new RabeccaCoreEngine(config, storage, llm, sandbox);
 * const response = await engine.processRequest(request);
 * ```
 */
export class RabeccaCoreEngine {
  private config: EngineConfig;
  private storage: StorageEngine;
  private llmClient: LlmClient;
  private sandbox: SandboxInterpreter;
  private orchestrator: GraphOrchestrator;

  constructor(
    config: EngineConfig,
    storage: StorageEngine,
    llmClient: LlmClient,
    sandbox: SandboxInterpreter
  ) {
    this.config = config;
    this.storage = storage;
    this.llmClient = llmClient;
    this.sandbox = sandbox;
    this.orchestrator = new GraphOrchestrator(config.graphConfig);
  }

  // ---------------------------------------------------------------------------
  // Main Entry Point
  // ---------------------------------------------------------------------------

  /**
   * Processes an incoming chat completion request through the full RABECCA pipeline.
   *
   * Flow:
   * 1. Resolve session ID and previous turn key from message annotations.
   * 2. Load previous turn state from storage (for rollback isolation).
   * 3. Calculate the current turn key (SHA-256 of session + last user msg + penultimate assistant msg).
   * 4. Execute the graph loop (standalone nodes → main LLM → tools → final LLM → end).
   * 5. Save the resulting game state under the current turn key.
   * 6. Return the annotated assistant response.
   */
  async processRequest(request: EngineRequest): Promise<EngineResponse> {
    // 1. Resolve session ID
    const sessionId = resolveSessionId({
      urlPath: request.urlPath,
      queryParams: request.queryParams,
      messages: request.messages,
    });

    // 2. Extract prev turn key from proxy annotations in raw messages (before stripping)
    const prevTurnKey = this.extractPrevTurnKey(request.messages);

    // 3. Strip proxy annotations + separate system prompt from history
    const allClean: ChatMessage[] = request.messages.map(msg =>
      msg.role === "assistant"
        ? { ...msg, content: stripProxyAnnotations(msg.content), tool_calls: undefined }
        : msg
    );
    const baseSystemPrompt = allClean.find(m => m.role === "system")?.content ?? "";
    const cleanMessages = allClean.filter(m => m.role !== "system");

    // 4. Load previous game state from storage
    let prevState: SessionTurnState | null = null;
    if (prevTurnKey) {
      prevState = await this.storage.loadState(sessionId, prevTurnKey);
    }
    const gameState: GameState = JSON.parse(
      JSON.stringify(
        prevState?.gameState ?? {
          state: {},
          plan: [],
          summary: "",
          hidden_state: {},
        }
      )
    );
    const turnNumber = (prevState?.turnNumber ?? 0) + 1;

    // 5. Calculate current turn key
    const userMessages = cleanMessages.filter(m => m.role === "user");
    const assistantMessages = cleanMessages.filter(m => m.role === "assistant");
    const lastUserMessage = userMessages[userMessages.length - 1]?.content ?? "";
    const penultimateAssistantMessage = assistantMessages[assistantMessages.length - 2]?.content ?? "";
    const turnKey = calculateTurnKey(sessionId, lastUserMessage, penultimateAssistantMessage);

    // 6. Initialize graph and turn context
    const graphState = this.orchestrator.createInitialState(turnNumber, gameState);
    const ctx: TurnContext = {
      sessionId,
      turnKey,
      turnNumber,
      baseSystemPrompt,
      cleanMessages,
      inTurnMessages: [],
    };

    // 7. Execute graph loop
    let finalResponse = "";
    let finalReasoning: string | undefined;

    while (graphState.currentNode !== "end") {
      const nextNode = this.orchestrator.nextNode(graphState);
      graphState.currentNode = nextNode;

      if (nextNode === "summary" || nextNode === "plan" || nextNode === "cleanup") {
        await this.processStandaloneNode(nextNode, graphState, ctx);
      } else if (nextNode === "llm") {
        const result = await this.processLlmNode(graphState, ctx);
        finalResponse = result.content;
        finalReasoning = result.reasoningContent;
        graphState.iterationsUsed++;
      } else if (nextNode === "tools") {
        await this.processToolsNode(graphState, ctx);
      }
      // "end" and "start" are caught by the while condition / unreachable
    }

    // 8. Save final game state
    await this.storage.saveState(sessionId, turnKey, {
      gameState: graphState.gameState,
      turnNumber,
    });

    // 9. Return annotated response
    return {
      content: addProxyAnnotation(finalResponse, sessionId, turnKey),
      reasoningContent: finalReasoning,
      sessionId,
      turnKey,
    };
  }

  // ---------------------------------------------------------------------------
  // Node Processors
  // ---------------------------------------------------------------------------

  /**
   * Runs a standalone preprocessing node (summary, plan, or cleanup).
   *
   * - Uses middle-out compressed message history to minimise input tokens.
   * - Calls the LLM with a focused task prompt and only the relevant tool(s).
   * - Executes any returned tool calls to mutate the game state directly.
   * - Uses `standaloneModel` if configured (may be a cheaper model than main).
   */
  private async processStandaloneNode(
    task: "summary" | "plan" | "cleanup",
    graphState: GraphState,
    ctx: TurnContext
  ): Promise<void> {
    const compressedMessages = buildMiddleOutMessages(ctx.cleanMessages, 1, 6);
    const standaloneSystemPrompt = buildStandalonePrompt(
      task,
      graphState.gameState,
      this.config.sandboxConfig
    );
    const model = this.config.standaloneModel ?? this.config.mainModel;

    const response = await this.llmClient.complete({
      model,
      messages: [
        { role: "system", content: standaloneSystemPrompt },
        ...compressedMessages,
      ],
      tools: STANDALONE_TOOLS[task],
    });

    if (response.toolCalls && response.toolCalls.length > 0) {
      for (const toolCall of response.toolCalls) {
        try {
          const args = JSON.parse(toolCall.arguments);
          await executeBuiltinTool(
            toolCall.name,
            args,
            graphState.gameState,
            this.sandbox,
            this.config.sandboxConfig
          );
        } catch {
          // Standalone node errors are non-fatal; the main LLM call proceeds.
        }
      }
    }
  }

  /**
   * Runs the main roleplay LLM node.
   *
   * Budget exhaustion policy:
   * - If this is the final allowed iteration (`isFinalIteration`), the call is
   *   made WITHOUT tools and WITHOUT bundled task instruction blocks.
   * - This forces the LLM to produce a clean dialogue-only response.
   *
   * Tool call results from prior iterations are injected via `ctx.inTurnMessages`.
   */
  private async processLlmNode(
    graphState: GraphState,
    ctx: TurnContext
  ): Promise<CompletionResponse> {
    const isFinal = this.orchestrator.isFinalIteration(graphState);
    const remainingBudget = this.config.graphConfig.maxIterations - graphState.iterationsUsed;

    // Bundled task instructions are stripped on the final iteration
    const bundledTasks = isFinal
      ? undefined
      : {
          summary: graphState.bundled.summary,
          plan: graphState.bundled.plan,
          cleanup: graphState.bundled.cleanup,
        };

    const systemPrompt = assembleSystemPrompt({
      baseSystemPrompt: ctx.baseSystemPrompt,
      gameState: graphState.gameState,
      remainingBudget,
      sandboxConfig: this.config.sandboxConfig,
      bundledTasks,
    });

    const llmMessages: ChatMessage[] = [
      { role: "system", content: systemPrompt },
      ...ctx.cleanMessages,
      ...ctx.inTurnMessages,
    ];

    // Tools are omitted on the final iteration to force a plain response
    const tools = isFinal ? undefined : RABECCA_TOOL_DEFINITIONS;

    const response = await this.llmClient.complete({
      model: this.config.mainModel,
      messages: llmMessages,
      tools,
    });

    // Update pending tool calls. On final iteration, force empty (toolless call).
    graphState.pendingToolCalls = isFinal ? [] : (response.toolCalls ?? []);

    // If the LLM issued tool calls, record the assistant message for the next iteration
    if (graphState.pendingToolCalls.length > 0) {
      ctx.inTurnMessages.push({
        role: "assistant",
        content: response.content ?? "",
        tool_calls: graphState.pendingToolCalls,
      });
    }

    return response;
  }

  /**
   * Executes all pending tool calls from the last LLM response.
   *
   * For each tool call:
   * - Parses the JSON arguments.
   * - Dispatches to the appropriate built-in handler via `executeBuiltinTool`.
   * - Appends the result as a `tool` role message to `ctx.inTurnMessages`.
   *
   * After all tools execute, clears `graphState.pendingToolCalls` so the
   * graph can re-evaluate routing on the next iteration.
   */
  private async processToolsNode(
    graphState: GraphState,
    ctx: TurnContext
  ): Promise<void> {
    for (const toolCall of graphState.pendingToolCalls) {
      let result: string;
      try {
        const args = JSON.parse(toolCall.arguments);
        result = await executeBuiltinTool(
          toolCall.name,
          args,
          graphState.gameState,
          this.sandbox,
          this.config.sandboxConfig
        );
      } catch (err: any) {
        result = `Error executing tool "${toolCall.name}": ${err?.message ?? "Unknown error"}`;
      }

      ctx.inTurnMessages.push({
        role: "tool",
        tool_call_id: toolCall.id,
        name: toolCall.name,
        content: result,
      });
    }

    graphState.pendingToolCalls = [];
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  /**
   * Scans the raw (un-stripped) message list from newest to oldest for the
   * most recent `[proxy: session=X turn=Y]` annotation in an assistant message.
   * Returns the turn key `Y` if found, or null if this is the first turn.
   */
  private extractPrevTurnKey(messages: ChatMessage[]): string | null {
    for (let i = messages.length - 1; i >= 0; i--) {
      const msg = messages[i];
      if (msg.role === "assistant" && msg.content) {
        const match = msg.content.match(
          /^\[proxy:\s*session=[a-zA-Z0-9_\-]+\s+turn=([a-fA-F0-9]+)\]/
        );
        if (match?.[1]) {
          return match[1];
        }
      }
    }
    return null;
  }
}
