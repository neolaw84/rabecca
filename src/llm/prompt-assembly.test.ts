import { describe, it, expect } from "vitest";
import { assembleSystemPrompt } from "./prompt-assembly.js";

describe("assembleSystemPrompt", () => {
  it("includes all five segments", () => {
    const prompt = assembleSystemPrompt({
      coreInstructions: "You are a pirate GM.",
      stateBundle: {
        state: { hp: 100, gold: 50 },
        plan: [
          { id: 1, description: "Find treasure", status: "to-do" },
          { id: 2, description: "Defeat kraken", status: "in-progress" },
        ],
        summary: "The party set sail at dawn.",
      },
      remainingIterations: 3,
      maxIterations: 5,
      bundleLlm: true,
    });

    expect(prompt).toContain("CORE STORY & ROLEPLAY INSTRUCTIONS");
    expect(prompt).toContain("You are a pirate GM.");
    expect(prompt).toContain('"hp": 100');
    expect(prompt).toContain("The party set sail at dawn.");
    expect(prompt).toContain("[ ] Find treasure");
    expect(prompt).toContain("[/] Defeat kraken");
    expect(prompt).toContain("STATE MUTATION RULES");
    expect(prompt).toContain("3 of 5");
    expect(prompt).toContain("NARRATIVE COMPLIANCE");
  });

  it("handles empty state", () => {
    const prompt = assembleSystemPrompt({
      coreInstructions: "GM instructions",
      stateBundle: { state: {}, plan: [], summary: "" },
      remainingIterations: 5,
      maxIterations: 5,
      bundleLlm: false,
    });

    expect(prompt).toContain("(No summary yet)");
    expect(prompt).toContain("(No plan items)");
  });

  it("renders completed plan items with [x]", () => {
    const prompt = assembleSystemPrompt({
      coreInstructions: "GM instructions",
      stateBundle: {
        state: {},
        plan: [{ id: 1, description: "Done task", status: "completed" }],
        summary: "",
      },
      remainingIterations: 5,
      maxIterations: 5,
      bundleLlm: false,
    });

    expect(prompt).toContain("[x] Done task");
  });

  it("renders plan item remarks", () => {
    const prompt = assembleSystemPrompt({
      coreInstructions: "GM instructions",
      stateBundle: {
        state: {},
        plan: [
          {
            id: 1,
            description: "Task with remark",
            status: "to-do",
            remark: "Important note",
          },
        ],
        summary: "",
      },
      remainingIterations: 5,
      maxIterations: 5,
      bundleLlm: false,
    });

    expect(prompt).toContain("[ ] Task with remark — Important note");
  });

  it("includes iteration warning with remaining count", () => {
    const prompt = assembleSystemPrompt({
      coreInstructions: "GM instructions",
      stateBundle: { state: {}, plan: [], summary: "" },
      remainingIterations: 0,
      maxIterations: 5,
      bundleLlm: false,
    });

    expect(prompt).toContain("0 of 5");
  });

  // ─── Extended coverage ────────────────────────────────────────────────────────

  it("contains all five numbered section headers", () => {
    const prompt = assembleSystemPrompt({
      coreInstructions: "",
      stateBundle: { state: {}, plan: [], summary: "" },
      remainingIterations: 1,
      maxIterations: 5,
      bundleLlm: false,
    });
    expect(prompt).toContain("[1. CORE STORY & ROLEPLAY INSTRUCTIONS]");
    expect(prompt).toContain("[2. SYSTEM STATE MEMORY COMPARTMENTS]");
    expect(prompt).toContain("[3. STATE MUTATION RULES & SANDBOX EXPR SYNTAX]");
    expect(prompt).toContain("[4. RUNTIME BUDGET & ITERATION WARNING]");
    expect(prompt).toContain("[5. SECRET NARRATIVE COMPLIANCE GUIDELINES]");
  });

  it("budget section contains 'do not make any further tool calls' when remaining is 0", () => {
    const prompt = assembleSystemPrompt({
      coreInstructions: "",
      stateBundle: { state: {}, plan: [], summary: "" },
      remainingIterations: 0,
      maxIterations: 5,
      bundleLlm: false,
    });
    expect(prompt).toContain("do not make any further tool calls");
  });

  it("renders multiple plan items in insertion order", () => {
    const prompt = assembleSystemPrompt({
      coreInstructions: "",
      stateBundle: {
        state: {},
        plan: [
          { id: 1, description: "First step", status: "completed" },
          { id: 2, description: "Second step", status: "in-progress" },
          { id: 3, description: "Third step", status: "to-do" },
        ],
        summary: "",
      },
      remainingIterations: 2,
      maxIterations: 5,
      bundleLlm: false,
    });
    const pos1 = prompt.indexOf("[x] First step");
    const pos2 = prompt.indexOf("[/] Second step");
    const pos3 = prompt.indexOf("[ ] Third step");
    expect(pos1).toBeLessThan(pos2);
    expect(pos2).toBeLessThan(pos3);
  });

  it("serialises multi-key state object as formatted JSON", () => {
    const prompt = assembleSystemPrompt({
      coreInstructions: "",
      stateBundle: { state: { hp: 42, level: 7 }, plan: [], summary: "" },
      remainingIterations: 1,
      maxIterations: 5,
      bundleLlm: false,
    });
    expect(prompt).toContain('"hp": 42');
    expect(prompt).toContain('"level": 7');
  });
});

