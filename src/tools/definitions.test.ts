import { describe, it, expect } from "vitest";
import { RABECCA_TOOLS, getRoleplayTools, RABECCA_TOOL_NAMES } from "./definitions.js";

describe("RABECCA_TOOLS", () => {
  it("exposes exactly six core tools", () => {
    expect(RABECCA_TOOLS).toHaveLength(6);
    const names = RABECCA_TOOLS.map((t) => t.function.name);
    expect(names).toEqual([
      "execute_code_sandbox",
      "roll_xdy",
      "random_int",
      "update_plan",
      "update_plan_status",
      "append_summary",
    ]);
  });

  it("execute_code_sandbox requires code parameter", () => {
    const tool = RABECCA_TOOLS.find((t) => t.function.name === "execute_code_sandbox");
    expect(tool).toBeDefined();
    expect(tool!.function.parameters.required).toContain("code");
  });

  it("roll_xdy requires num_dice and num_sides", () => {
    const tool = RABECCA_TOOLS.find((t) => t.function.name === "roll_xdy");
    expect(tool).toBeDefined();
    expect(tool!.function.parameters.required).toEqual(["num_dice", "num_sides"]);
  });

  it("random_int requires min_val and max_val", () => {
    const tool = RABECCA_TOOLS.find((t) => t.function.name === "random_int");
    expect(tool).toBeDefined();
    expect(tool!.function.parameters.required).toEqual(["min_val", "max_val"]);
  });

  it("update_plan requires checklist", () => {
    const tool = RABECCA_TOOLS.find((t) => t.function.name === "update_plan");
    expect(tool).toBeDefined();
    expect(tool!.function.parameters.required).toContain("checklist");
  });

  it("update_plan_status requires updates", () => {
    const tool = RABECCA_TOOLS.find((t) => t.function.name === "update_plan_status");
    expect(tool).toBeDefined();
    expect(tool!.function.parameters.required).toContain("updates");
  });

  it("append_summary requires text", () => {
    const tool = RABECCA_TOOLS.find((t) => t.function.name === "append_summary");
    expect(tool).toBeDefined();
    expect(tool!.function.parameters.required).toContain("text");
  });
});

describe("getRoleplayTools", () => {
  it("returns all six tools in bundled mode", () => {
    const tools = getRoleplayTools(true);
    expect(tools).toHaveLength(6);
  });

  it("hides narrative tools in standalone mode", () => {
    const tools = getRoleplayTools(false);
    const names = tools.map((t) => t.function.name);
    expect(names).toContain("execute_code_sandbox");
    expect(names).toContain("roll_xdy");
    expect(names).toContain("random_int");
    expect(names).not.toContain("update_plan");
    expect(names).not.toContain("update_plan_status");
    expect(names).not.toContain("append_summary");
  });
});

describe("RABECCA_TOOL_NAMES", () => {
  it("contains all six tool names", () => {
    expect(RABECCA_TOOL_NAMES.size).toBe(6);
    expect(RABECCA_TOOL_NAMES.has("execute_code_sandbox")).toBe(true);
    expect(RABECCA_TOOL_NAMES.has("roll_xdy")).toBe(true);
    expect(RABECCA_TOOL_NAMES.has("random_int")).toBe(true);
    expect(RABECCA_TOOL_NAMES.has("update_plan")).toBe(true);
    expect(RABECCA_TOOL_NAMES.has("update_plan_status")).toBe(true);
    expect(RABECCA_TOOL_NAMES.has("append_summary")).toBe(true);
  });
});
