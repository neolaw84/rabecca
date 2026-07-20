/**
 * Orchestration graph engine (Section 4).
 *
 * Implements the node-based state machine that replaces standard single-shot
 * completions with plan updates, summary compilations, and state cleanups.
 *
 * Flow: Start → [SummaryNode] → [PlanNode] → [CleanupNode] → LLMNode ↔ ToolsNode → Done
 */

import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import type { RabeccaConfig } from "../types/config.js";
import type { StateBundle, SessionMetadata } from "../types/session.js";
import type { BaseSessionStorage } from "../storage/base.js";
import { LLMClient, assembleSystemPrompt } from "../llm/index.js";
import { getRoleplayTools, executeToolCall } from "../tools/index.js";
import { calculateTriggers } from "../core/triggers.js";
import type { ToolExecutionContext } from "../tools/executor.js";

export interface OrchestrationInput {
  sessionId: string;
  turnKey: string;
  turnNumber: number;
  messages: ChatCompletionMessageParam[];
  storage: BaseSessionStorage;
  beforeState: StateBundle;
  beforeMetadata: SessionMetadata;
  config: RabeccaConfig;
  llmClient: LLMClient;
}

export interface OrchestrationResult {
  assistantContent: string;
  afterState: StateBundle;
  afterMetadata: SessionMetadata;
}

/**
 * Run the full orchestration graph for a single turn.
 */
export async function orchestrateTurn(
  input: OrchestrationInput,
): Promise<OrchestrationResult> {
  const {
    turnKey,
    turnNumber,
    messages,
    storage,
    beforeState,
    beforeMetadata,
    config,
    llmClient,
  } = input;

  // Working copies (mutable throughout the turn)
  const state = structuredClone(beforeState);
  const metadata = structuredClone(beforeMetadata);

  const { plan, summary, cleanup } = config.orchestration;

  // Calculate triggers
  const triggers = calculateTriggers({
    turnNumber,
    planOffset: plan.plan_offset,
    planInterval: plan.interval_turns,
    summaryGap: summary.plan_summary_gap,
    summaryInterval: summary.interval_turns,
    cleanupGap: cleanup.plan_cleanup_gap,
    cleanupInterval: cleanup.interval_turns,
  });

  // ── Standalone Nodes (pre-LLM) ────────────────────────────────────────────

  if (!summary.bundle_llm && triggers.summaryTriggered && summary.trigger_type !== "disabled") {
    await runSummaryNode(state, metadata, turnNumber, config, llmClient);
  }

  if (!plan.bundle_llm && triggers.planTriggered && plan.trigger_type !== "disabled") {
    await runPlanNode(state, metadata, turnNumber, config, llmClient);
  }

  if (!cleanup.bundle_llm && triggers.cleanupTriggered && cleanup.trigger_type !== "disabled") {
    await runCleanupNode(state, metadata, turnNumber, config, llmClient);
  }

  // ── Main LLM Node with Tool Loop ──────────────────────────────────────────

  const bundleLlm = plan.bundle_llm || summary.bundle_llm;
  const tools = getRoleplayTools(bundleLlm);

  let iterationCount = 0;
  const maxIterations = config.orchestration.max_iterations;

  // Sanitize messages (strip proxy annotations)
  const sanitizedMessages = LLMClient.sanitizeMessages(messages);

  // Build tool context
  const toolCtx: ToolExecutionContext = {
    state,
    metadata,
    currentTurn: turnNumber,
    sandboxConfig: config.sandbox,
  };

  let assistantContent = "";

  while (iterationCount < maxIterations) {
    iterationCount++;

    // If budget exhausted, hide tools to force final text response
    const availableTools = iterationCount >= maxIterations ? undefined : tools;

    // Assemble system prompt
    const systemPrompt = assembleSystemPrompt({
      coreInstructions: getSystemInstructions(sanitizedMessages),
      stateBundle: state,
      remainingIterations: maxIterations - iterationCount,
      maxIterations,
      bundleLlm,
    });

    // Build messages array with dynamic system prompt
    const llmMessages: ChatCompletionMessageParam[] = [
      { role: "system", content: systemPrompt },
      ...sanitizedMessages.filter((m) => m.role !== "system"),
    ];

    // Call LLM
    const response = await llmClient.createCompletion({
      messages: llmMessages,
      tools: availableTools,
    });

    const choice = response.choices?.[0];
    if (!choice) {
      throw new Error("LLM returned no choices");
    }

    // If no tool calls, we're done
    if (!choice.message.tool_calls || choice.message.tool_calls.length === 0) {
      assistantContent = choice.message.content ?? "";
      break;
    }

    // Execute tool calls
    const toolResults: Array<{
      tool_call_id: string;
      role: "tool";
      content: string;
    }> = [];

    for (const toolCall of choice.message.tool_calls) {
      const args = JSON.parse(toolCall.function.arguments) as Record<string, unknown>;
      const output = executeToolCall(toolCall.function.name, args, toolCtx);
      toolResults.push({
        tool_call_id: toolCall.id,
        role: "tool",
        content: output,
      });
    }

    // Add assistant message with tool calls and tool results to conversation
    sanitizedMessages.push({
      role: "assistant",
      content: choice.message.content,
      tool_calls: choice.message.tool_calls,
    } as ChatCompletionMessageParam);

    for (const result of toolResults) {
      sanitizedMessages.push({
        role: "tool",
        tool_call_id: result.tool_call_id,
        content: result.content,
      } as ChatCompletionMessageParam);
    }
  }

  // Save state
  await storage.saveTurn(turnKey, beforeState, state, metadata);

  return {
    assistantContent,
    afterState: state,
    afterMetadata: metadata,
  };
}

// ─── Standalone Node Implementations ──────────────────────────────────────────

async function runSummaryNode(
  state: StateBundle,
  metadata: SessionMetadata,
  turnNumber: number,
  config: RabeccaConfig,
  llmClient: LLMClient,
): Promise<void> {
  const summaryConfig = config.orchestration.summary;

  const prompt = [
    "You are a narrative summarizer for a text-based RPG.",
    `Current summary:\n${state.summary || "(empty)"}`,
    "",
    `Write a ${summaryConfig.summary_target_words}-word narrative summary extension covering recent story events.`,
    "Output ONLY the new summary paragraph text. Do not include headers or meta-commentary.",
  ].join("\n");

  const response = await llmClient.createCompletion({
    messages: [{ role: "user", content: prompt }],
    model: summaryConfig.llm.model,
    temperature: summaryConfig.llm.temperature,
  });

  const newContent = response.choices?.[0]?.message?.content;
  if (newContent) {
    state.summary = state.summary
      ? `${state.summary}\n\n${newContent}`
      : newContent;
    metadata.last_summary_turn = turnNumber;
  }
}

async function runPlanNode(
  state: StateBundle,
  metadata: SessionMetadata,
  turnNumber: number,
  config: RabeccaConfig,
  llmClient: LLMClient,
): Promise<void> {
  const planConfig = config.orchestration.plan;

  const prompt = [
    "You are a narrative planning assistant for a text-based RPG.",
    `Current plan:\n${JSON.stringify(state.plan, null, 2)}`,
    "",
    "Review the current plan and update it based on story progression.",
    'Output a JSON array where each item has: { "id": number, "description": string, "status": "to-do"|"in-progress"|"completed", "remark"?: string }.',
    "Output ONLY the JSON array, no other text.",
  ].join("\n");

  const response = await llmClient.createCompletion({
    messages: [{ role: "user", content: prompt }],
    model: planConfig.llm.model,
    temperature: planConfig.llm.temperature,
  });

  const newContent = response.choices?.[0]?.message?.content;
  if (newContent) {
    try {
      const parsed = JSON.parse(newContent);
      if (Array.isArray(parsed)) {
        state.plan = parsed;
        metadata.last_plan_turn = turnNumber;
      }
    } catch {
      // LLM output was not valid JSON — skip plan update
    }
  }
}

async function runCleanupNode(
  _state: StateBundle,
  metadata: SessionMetadata,
  turnNumber: number,
  _config: RabeccaConfig,
  _llmClient: LLMClient,
): Promise<void> {
  // TODO: Implement cleanup — should generate and run a consistency-check
  // script in the sandbox to prune stale or contradictory state keys.
  // Track progress in the project issue tracker before shipping v1.0.
  console.warn(
    `[RABECCA] CleanupNode fired at turn ${turnNumber} but is not yet implemented. ` +
      "State cleanup will NOT occur this turn.",
  );
  metadata.last_cleanup_turn = turnNumber;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function getSystemInstructions(messages: ChatCompletionMessageParam[]): string {
  const systemMsg = messages.find((m) => m.role === "system");
  if (systemMsg && typeof systemMsg.content === "string") {
    return systemMsg.content;
  }
  return "You are a creative RPG Game Master. Narrate the story, describe the world, and respond to the player's actions.";
}
