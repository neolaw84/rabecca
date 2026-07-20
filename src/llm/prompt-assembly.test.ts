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
});
