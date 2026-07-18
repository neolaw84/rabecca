import {
  GameState,
  LlmToolCall,
  ToolDefinition,
  SandboxConfig,
  SandboxInterpreter,
} from "./types.js";
import { runSandboxTransaction } from "./sandbox.js";

// ---------------------------------------------------------------------------
// Plan Item Normalization
// ---------------------------------------------------------------------------

interface PlanItem {
  id: string;
  description: string;
  status: "pending" | "in_progress" | "completed" | "failed";
  remark?: string;
}

function normalizePlanItem(raw: any): PlanItem {
  const id = raw.id != null
    ? String(raw.id)
    : Math.random().toString(36).slice(2, 10);

  return {
    id,
    description: String(raw.description ?? raw.title ?? raw.name ?? ""),
    status: ["pending", "in_progress", "completed", "failed"].includes(raw.status)
      ? raw.status
      : "pending",
    remark: raw.remark ?? raw.note ?? raw.comment,
  };
}

// ---------------------------------------------------------------------------
// Tool Definitions Exposed to the LLM
// ---------------------------------------------------------------------------

/** Full tool suite exposed during the main roleplay LLM call. */
export const RABECCA_TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "execute_code_sandbox",
      description:
        "Execute JavaScript code to read or modify game state metrics. " +
        "Code has direct access to `state` and `hidden_state` objects. " +
        "Do NOT re-declare them (no `let state = ...`) and do NOT use `return` statements.",
      parameters: {
        type: "object",
        properties: {
          code: {
            type: "string",
            description: "JavaScript code to execute against state and hidden_state.",
          },
        },
        required: ["code"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "roll_xdy",
      description: "Roll X dice with Y sides and return the individual rolls and total.",
      parameters: {
        type: "object",
        properties: {
          num_dice: { type: "integer", description: "Number of dice to roll (>= 1)." },
          num_sides: { type: "integer", description: "Number of sides on each die (>= 2)." },
        },
        required: ["num_dice", "num_sides"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "random_int",
      description: "Generate a uniformly random integer between min_val and max_val (inclusive).",
      parameters: {
        type: "object",
        properties: {
          min_val: { type: "integer", description: "Minimum value (inclusive)." },
          max_val: { type: "integer", description: "Maximum value (inclusive)." },
        },
        required: ["min_val", "max_val"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "update_plan",
      description:
        "Overwrite the full active plan checklist with a new list of tasks. " +
        "Use this to create or revise the quest log.",
      parameters: {
        type: "object",
        properties: {
          checklist: {
            type: "array",
            description: "New plan items. Each item needs at minimum a description.",
            items: {
              type: "object",
              properties: {
                id: { type: "string" },
                description: { type: "string" },
                status: {
                  type: "string",
                  enum: ["pending", "in_progress", "completed", "failed"],
                },
                remark: { type: "string" },
              },
              required: ["description"],
            },
          },
        },
        required: ["checklist"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "update_plan_status",
      description:
        "Update the status and/or remark of one or more existing plan items by their ID. " +
        "Use this to mark goals as completed or add notes without rewriting the whole plan.",
      parameters: {
        type: "object",
        properties: {
          updates: {
            type: "array",
            description: "List of item updates, each identifying an item by id.",
            items: {
              type: "object",
              properties: {
                id: { type: ["string", "integer"] },
                status: {
                  type: "string",
                  enum: ["pending", "in_progress", "completed", "failed"],
                },
                remark: { type: "string" },
              },
              required: ["id"],
            },
          },
        },
        required: ["updates"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "append_summary",
      description:
        "Append a new narrative paragraph to the rolling story summary. " +
        "The text is added verbatim after the existing summary.",
      parameters: {
        type: "object",
        properties: {
          text: {
            type: "string",
            description: "Summary text to append (plain prose, not JSON).",
          },
        },
        required: ["text"],
      },
    },
  },
];

// ---------------------------------------------------------------------------
// Standalone Node Tool Subsets
// Each standalone node only exposes the specific tool(s) it needs.
// ---------------------------------------------------------------------------

/** Restricted tool subsets exposed during standalone preprocessing calls. */
export const STANDALONE_TOOLS: Record<"summary" | "plan" | "cleanup", ToolDefinition[]> = {
  summary: [RABECCA_TOOL_DEFINITIONS.find(t => t.function.name === "append_summary")!],
  plan: [
    RABECCA_TOOL_DEFINITIONS.find(t => t.function.name === "update_plan")!,
    RABECCA_TOOL_DEFINITIONS.find(t => t.function.name === "update_plan_status")!,
  ],
  cleanup: [RABECCA_TOOL_DEFINITIONS.find(t => t.function.name === "execute_code_sandbox")!],
};

// ---------------------------------------------------------------------------
// Tool Execution Handler
// ---------------------------------------------------------------------------

/**
 * Executes a named built-in tool against the live game state.
 *
 * Returns a plain-text string result that the engine sends back to the LLM
 * as a tool result message.
 *
 * @param name - The tool name (must match one of the RABECCA_TOOL_DEFINITIONS names).
 * @param args - Parsed JSON argument object.
 * @param gameState - Mutable game state. Mutated in place on success.
 * @param sandbox - Platform-specific JavaScript execution engine.
 * @param sandboxConfig - Constraint configuration for the sandbox.
 */
export async function executeBuiltinTool(
  name: string,
  args: Record<string, any>,
  gameState: GameState,
  sandbox: SandboxInterpreter,
  sandboxConfig: SandboxConfig
): Promise<string> {
  switch (name) {
    case "execute_code_sandbox": {
      const { code } = args;
      if (typeof code !== "string" || !code.trim()) {
        return "Error: code must be a non-empty string.";
      }
      const result = await runSandboxTransaction(
        sandbox,
        code,
        gameState.state,
        gameState.hidden_state,
        sandboxConfig
      );
      if (result.success) {
        const logs = result.logs?.length ? `\nOutput:\n${result.logs.join("\n")}` : "";
        return `Code executed successfully.${logs}`;
      }
      return result.error ?? "Execution failed.";
    }

    case "roll_xdy": {
      const { num_dice, num_sides } = args;
      if (!Number.isInteger(num_dice) || num_dice < 1) {
        return "Error: num_dice must be a positive integer.";
      }
      if (!Number.isInteger(num_sides) || num_sides < 2) {
        return "Error: num_sides must be an integer >= 2.";
      }
      const rolls: number[] = Array.from(
        { length: num_dice },
        () => Math.floor(Math.random() * num_sides) + 1
      );
      const total = rolls.reduce((a, b) => a + b, 0);
      return `Rolled ${num_dice}d${num_sides}: [${rolls.join(", ")}] = ${total}`;
    }

    case "random_int": {
      const { min_val, max_val } = args;
      if (!Number.isInteger(min_val) || !Number.isInteger(max_val)) {
        return "Error: min_val and max_val must be integers.";
      }
      if (min_val > max_val) {
        return `Error: min_val (${min_val}) must be <= max_val (${max_val}).`;
      }
      const result = Math.floor(Math.random() * (max_val - min_val + 1)) + min_val;
      return String(result);
    }

    case "update_plan": {
      const { checklist } = args;
      if (!Array.isArray(checklist)) {
        return "Error: checklist must be an array.";
      }
      gameState.plan = checklist.map(normalizePlanItem);
      return `Plan updated with ${gameState.plan.length} item(s).`;
    }

    case "update_plan_status": {
      const { updates } = args;
      if (!Array.isArray(updates)) {
        return "Error: updates must be an array.";
      }
      let updatedCount = 0;
      for (const update of updates) {
        const item = gameState.plan.find(p => String(p.id) === String(update.id));
        if (item) {
          if (update.status) (item as any).status = update.status;
          if (update.remark !== undefined) (item as any).remark = update.remark;
          updatedCount++;
        }
      }
      return `Updated ${updatedCount} of ${updates.length} plan item(s).`;
    }

    case "append_summary": {
      const { text } = args;
      if (typeof text !== "string" || !text.trim()) {
        return "Error: text must be a non-empty string.";
      }
      const separator = gameState.summary ? "\n\n" : "";
      gameState.summary = gameState.summary + separator + text.trim();
      return `Summary appended. Total length: ${gameState.summary.length} characters.`;
    }

    default:
      return `Error: Unknown tool "${name}". Valid tools: execute_code_sandbox, roll_xdy, random_int, update_plan, update_plan_status, append_summary.`;
  }
}
