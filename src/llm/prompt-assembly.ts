/**
 * Dynamic system prompt assembly (Section 5.1).
 *
 * Compiles the five core contextual segments into a single system prompt
 * that is injected into every main roleplay LLM call.
 */

import type { StateBundle, PlanItem } from "../types/session.js";

export interface PromptAssemblyOptions {
  /** User-defined character details, narrative goals, style guidelines. */
  coreInstructions: string;
  /** Current game state bundle. */
  stateBundle: StateBundle;
  /** Remaining tool-calling iterations for this turn. */
  remainingIterations: number;
  /** Maximum iterations allowed. */
  maxIterations: number;
  /** Whether plan/summary tools are available in this call. */
  bundleLlm: boolean;
}

const DIVIDER = "=".repeat(80);

/**
 * Assemble the dynamic system prompt from the five core segments.
 */
export function assembleSystemPrompt(options: PromptAssemblyOptions): string {
  const {
    coreInstructions,
    stateBundle,
    remainingIterations,
    maxIterations,
  } = options;

  const segments: string[] = [
    DIVIDER,
    "SYSTEM PROMPT — RABECCA",
    DIVIDER,
    "",
    // Segment 1: Core story & roleplay instructions
    "[1. CORE STORY & ROLEPLAY INSTRUCTIONS]",
    coreInstructions,
    "",
    // Segment 2: State memory compartments
    "[2. SYSTEM STATE MEMORY COMPARTMENTS]",
    "",
    "Current Game State variables:",
    formatJson(stateBundle.state),
    "",
    "Current Narrative Summary:",
    stateBundle.summary || "(No summary yet)",
    "",
    "Active Narrative Checklist / Plan:",
    formatPlan(stateBundle.plan),
    "",
    // Segment 3: State mutation rules
    "[3. STATE MUTATION RULES & SANDBOX EXPR SYNTAX]",
    "To read or write numeric game parameters, you MUST call the tool 'execute_code_sandbox'.",
    "- Your code runs in an isolated JS environment with access to a global mutable 'state' object.",
    '- Modifying \'state\' updates values permanently. Do not redeclare state (e.g. no \'const state = ...\').',
    "- You have access to: roll_xdy(x, y) and random_int(min, max).",
    "- Restrictions: sub-properties cannot exceed depth of 4, width of 32, or string lengths > 80.",
    "",
    // Segment 4: Runtime budget
    "[4. RUNTIME BUDGET & ITERATION WARNING]",
    `Remaining tool calling iterations for this turn: ${remainingIterations} of ${maxIterations}.`,
    "If remaining iterations is 0, do not make any further tool calls; compile your final response.",
    "",
    // Segment 5: Secret narrative compliance
    "[5. SECRET NARRATIVE COMPLIANCE GUIDELINES]",
    "Do not output raw json blocks in chat. Always weave results of dice rolls and mathematical",
    "calculations organically into the storytelling. Never expose raw code snippets to the user.",
    DIVIDER,
  ];

  return segments.join("\n");
}

// ─── Formatting Helpers ───────────────────────────────────────────────────────

function formatJson(obj: Record<string, unknown>): string {
  return JSON.stringify(obj, null, 2);
}

function formatPlan(plan: PlanItem[]): string {
  if (!plan || plan.length === 0) return "(No plan items)";

  return plan
    .map((item) => {
      const checkbox =
        item.status === "completed"
          ? "[x]"
          : item.status === "in-progress"
            ? "[/]"
            : "[ ]";
      const remark = item.remark ? ` — ${item.remark}` : "";
      return `${checkbox} ${item.description}${remark}`;
    })
    .join("\n");
}
