/**
 * Tool execution handler.
 *
 * Dispatches tool calls from the LLM to the appropriate RABECCA subsystem
 * (sandbox, dice roller, plan manager, summary manager).
 */

import type { StateBundle, PlanItem, SessionMetadata } from "../types/session.js";
import { executeSandbox, secureRandomInt } from "../core/sandbox.js";
import { normalizePlan } from "../storage/base.js";
import type { SandboxConfig } from "../types/config.js";

export interface ToolCallResult {
  tool_call_id: string;
  output: string;
}

export interface ToolExecutionContext {
  state: StateBundle;
  metadata: SessionMetadata;
  currentTurn: number;
  sandboxConfig: SandboxConfig;
}

/**
 * Execute a single tool call and return the result string.
 */
export function executeToolCall(
  toolName: string,
  args: Record<string, unknown>,
  ctx: ToolExecutionContext,
): string {
  switch (toolName) {
    case "execute_code_sandbox":
      return handleExecuteCodeSandbox(args, ctx);
    case "roll_xdy":
      return handleRollXdy(args);
    case "random_int":
      return handleRandomInt(args);
    case "update_plan":
      return handleUpdatePlan(args, ctx);
    case "update_plan_status":
      return handleUpdatePlanStatus(args, ctx);
    case "append_summary":
      return handleAppendSummary(args, ctx);
    default:
      return JSON.stringify({ error: `Unknown tool: ${toolName}` });
  }
}

// ─── Tool Handlers ────────────────────────────────────────────────────────────

function handleExecuteCodeSandbox(
  args: Record<string, unknown>,
  ctx: ToolExecutionContext,
): string {
  const code = args.code as string;
  if (!code) return JSON.stringify({ error: "Missing required parameter: code" });

  const result = executeSandbox(code, ctx.state.state, {
    timeoutMs: ctx.sandboxConfig.timeout_seconds * 1000,
  });

  if (result.exception) {
    return JSON.stringify({
      success: false,
      exception: result.exception,
      logs: result.logs,
    });
  }

  // Two-way binding: update the state
  ctx.state.state = result.updatedState;

  return JSON.stringify({
    success: true,
    logs: result.logs,
    state: result.updatedState,
  });
}

function handleRollXdy(args: Record<string, unknown>): string {
  const numDice = args.num_dice as number;
  const numSides = args.num_sides as number;

  if (!numDice || !numSides) {
    return JSON.stringify({ error: "Missing required parameters: num_dice, num_sides" });
  }

  const rolls: number[] = [];
  for (let i = 0; i < numDice; i++) {
    rolls.push(secureRandomInt(1, numSides));
  }
  const total = rolls.reduce((sum, r) => sum + r, 0);

  return JSON.stringify({
    notation: `${numDice}d${numSides}`,
    rolls,
    total,
  });
}

function handleRandomInt(args: Record<string, unknown>): string {
  const minVal = args.min_val as number;
  const maxVal = args.max_val as number;

  if (minVal === undefined || maxVal === undefined) {
    return JSON.stringify({ error: "Missing required parameters: min_val, max_val" });
  }

  const result = secureRandomInt(minVal, maxVal);
  return JSON.stringify({ result });
}

function handleUpdatePlan(
  args: Record<string, unknown>,
  ctx: ToolExecutionContext,
): string {
  const checklist = args.checklist as unknown[];
  if (!checklist) {
    return JSON.stringify({ error: "Missing required parameter: checklist" });
  }

  ctx.state.plan = normalizePlan(checklist) as PlanItem[];
  ctx.metadata.last_plan_turn = ctx.currentTurn;

  return JSON.stringify({
    success: true,
    plan: ctx.state.plan,
  });
}

function handleUpdatePlanStatus(
  args: Record<string, unknown>,
  ctx: ToolExecutionContext,
): string {
  const updates = args.updates as Array<{ id: number | string; status: string }>;
  if (!updates) {
    return JSON.stringify({ error: "Missing required parameter: updates" });
  }

  let updated = 0;
  for (const update of updates) {
    const item = ctx.state.plan.find(
      (p: PlanItem) => String(p.id) === String(update.id),
    );
    if (item) {
      item.status = update.status as PlanItem["status"];
      updated++;
    }
  }

  return JSON.stringify({ success: true, updated_count: updated });
}

function handleAppendSummary(
  args: Record<string, unknown>,
  ctx: ToolExecutionContext,
): string {
  const text = args.text as string;
  if (!text) {
    return JSON.stringify({ error: "Missing required parameter: text" });
  }

  if (ctx.state.summary) {
    ctx.state.summary += `\n\n${text}`;
  } else {
    ctx.state.summary = text;
  }

  ctx.metadata.last_summary_turn = ctx.currentTurn;

  return JSON.stringify({ success: true, summary_length: ctx.state.summary.length });
}
