import { describe, it, expect } from "vitest";
import { executeToolCall } from "./executor.js";
import type { ToolExecutionContext } from "./executor.js";

function createMockContext(): ToolExecutionContext {
  return {
    state: {
      state: { hp: 100, gold: 50, level: 3 },
      plan: [
        { id: 1, description: "Find the sword", status: "to-do" },
        { id: 2, description: "Defeat dragon", status: "in-progress" },
      ],
      summary: "The hero entered the cave.",
    },
    metadata: {
      last_summary_turn: 0,
      last_plan_turn: 0,
      last_cleanup_turn: 0,
    },
    currentTurn: 5,
    sandboxConfig: { timeout_seconds: 5 },
  };
}

describe("executeToolCall", () => {
  it("execute_code_sandbox: modifies state", () => {
    const ctx = createMockContext();
    const result = executeToolCall(
      "execute_code_sandbox",
      { code: "state.gold += 100;" },
      ctx,
    );

    const parsed = JSON.parse(result);
    expect(parsed.success).toBe(true);
    expect(ctx.state.state.gold).toBe(150);
  });

  it("execute_code_sandbox: returns error for missing code", () => {
    const ctx = createMockContext();
    const result = executeToolCall("execute_code_sandbox", {}, ctx);

    const parsed = JSON.parse(result);
    expect(parsed.error).toContain("Missing required parameter: code");
  });

  it("execute_code_sandbox: returns exception on guardrail violation", () => {
    const ctx = createMockContext();
    const result = executeToolCall(
      "execute_code_sandbox",
      { code: `state.long = "${"a".repeat(100)}";` },
      ctx,
    );

    const parsed = JSON.parse(result);
    expect(parsed.success).toBe(false);
    expect(parsed.exception).toContain("guardrail");
  });

  it("roll_xdy: returns dice rolls", () => {
    const ctx = createMockContext();
    const result = executeToolCall(
      "roll_xdy",
      { num_dice: 2, num_sides: 6 },
      ctx,
    );

    const parsed = JSON.parse(result);
    expect(parsed.notation).toBe("2d6");
    expect(parsed.rolls).toHaveLength(2);
    expect(parsed.total).toBeGreaterThanOrEqual(2);
    expect(parsed.total).toBeLessThanOrEqual(12);
  });

  it("roll_xdy: returns error for missing parameters", () => {
    const ctx = createMockContext();
    const result = executeToolCall("roll_xdy", {}, ctx);

    const parsed = JSON.parse(result);
    expect(parsed.error).toContain("Missing required parameters");
  });

  it("random_int: returns value in range", () => {
    const ctx = createMockContext();
    const result = executeToolCall(
      "random_int",
      { min_val: 1, max_val: 100 },
      ctx,
    );

    const parsed = JSON.parse(result);
    expect(parsed.result).toBeGreaterThanOrEqual(1);
    expect(parsed.result).toBeLessThanOrEqual(100);
  });

  it("random_int: returns error for missing parameters", () => {
    const ctx = createMockContext();
    const result = executeToolCall("random_int", {}, ctx);

    const parsed = JSON.parse(result);
    expect(parsed.error).toContain("Missing required parameters");
  });

  it("update_plan: replaces plan and updates metadata", () => {
    const ctx = createMockContext();
    const result = executeToolCall(
      "update_plan",
      { checklist: ["New quest", "Another quest"] },
      ctx,
    );

    const parsed = JSON.parse(result);
    expect(parsed.success).toBe(true);
    expect(ctx.state.plan).toHaveLength(2);
    expect(ctx.metadata.last_plan_turn).toBe(5);
  });

  it("update_plan: returns error for missing checklist", () => {
    const ctx = createMockContext();
    const result = executeToolCall("update_plan", {}, ctx);

    const parsed = JSON.parse(result);
    expect(parsed.error).toContain("Missing required parameter: checklist");
  });

  it("update_plan_status: updates specific item status", () => {
    const ctx = createMockContext();
    const result = executeToolCall(
      "update_plan_status",
      { updates: [{ id: 1, status: "completed" }] },
      ctx,
    );

    const parsed = JSON.parse(result);
    expect(parsed.success).toBe(true);
    expect(parsed.updated_count).toBe(1);
    expect(ctx.state.plan[0].status).toBe("completed");
  });

  it("update_plan_status: matches string IDs to numeric IDs", () => {
    const ctx = createMockContext();
    const result = executeToolCall(
      "update_plan_status",
      { updates: [{ id: "1", status: "completed" }] },
      ctx,
    );

    const parsed = JSON.parse(result);
    expect(parsed.success).toBe(true);
    expect(parsed.updated_count).toBe(1);
    expect(ctx.state.plan[0].status).toBe("completed");
  });

  it("update_plan_status: returns error for missing updates", () => {
    const ctx = createMockContext();
    const result = executeToolCall("update_plan_status", {}, ctx);

    const parsed = JSON.parse(result);
    expect(parsed.error).toContain("Missing required parameter: updates");
  });

  it("append_summary: appends to existing summary", () => {
    const ctx = createMockContext();
    const result = executeToolCall(
      "append_summary",
      { text: "The hero found a magic ring." },
      ctx,
    );

    const parsed = JSON.parse(result);
    expect(parsed.success).toBe(true);
    expect(ctx.state.summary).toContain("The hero entered the cave.");
    expect(ctx.state.summary).toContain("The hero found a magic ring.");
    expect(ctx.metadata.last_summary_turn).toBe(5);
  });

  it("append_summary: initializes summary when empty", () => {
    const ctx = createMockContext();
    ctx.state.summary = "";
    const result = executeToolCall(
      "append_summary",
      { text: "The hero found a magic ring." },
      ctx,
    );

    const parsed = JSON.parse(result);
    expect(parsed.success).toBe(true);
    expect(ctx.state.summary).toBe("The hero found a magic ring.");
  });

  it("append_summary: returns error for missing text", () => {
    const ctx = createMockContext();
    const result = executeToolCall("append_summary", {}, ctx);

    const parsed = JSON.parse(result);
    expect(parsed.error).toContain("Missing required parameter: text");
  });

  it("returns error for unknown tool", () => {
    const ctx = createMockContext();
    const result = executeToolCall("nonexistent_tool", {}, ctx);

    const parsed = JSON.parse(result);
    expect(parsed.error).toContain("Unknown tool");
  });
});
