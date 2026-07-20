/**
 * LLM function-calling tool definitions (Section 4.5).
 *
 * Registers the six core tools exposed to the LLM via the OpenAI-compatible
 * function-calling interface.
 */

import type OpenAI from "openai";

/**
 * The six core RABECCA tool definitions in OpenAI function-calling format.
 */
export const RABECCA_TOOLS: OpenAI.ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "execute_code_sandbox",
      description:
        "Executes a JavaScript code snippet inside the secure code execution sandbox to read or modify game metrics. " +
        "The code runs in an isolated JS environment with access to a global mutable 'state' object. " +
        "Modifying 'state' updates values permanently. You also have access to roll_xdy(x, y) and random_int(min, max). " +
        "Restrictions: sub-properties cannot exceed depth of 4, width of 32, or string lengths > 80.",
      parameters: {
        type: "object",
        properties: {
          code: {
            type: "string",
            description:
              "A string containing the sandboxed JavaScript expression or block " +
              "(e.g. 'state.gold += 50; console.log(\"Gained gold\");').",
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
      description:
        "Programmatically rolls x number of y-sided dice (e.g. 3d6) and returns a readable breakdown " +
        "of individual rolls and the final calculated total. Uses cryptographically secure randomness.",
      parameters: {
        type: "object",
        properties: {
          num_dice: {
            type: "integer",
            description: "The number of dice to roll (x).",
            minimum: 1,
          },
          num_sides: {
            type: "integer",
            description: "The number of sides on each die (y).",
            minimum: 1,
          },
        },
        required: ["num_dice", "num_sides"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "random_int",
      description:
        "Returns a random integer N such that min_val ≤ N ≤ max_val. " +
        "Uses cryptographically secure randomness with modulo bias elimination.",
      parameters: {
        type: "object",
        properties: {
          min_val: {
            type: "integer",
            description: "The inclusive lower boundary.",
          },
          max_val: {
            type: "integer",
            description: "The inclusive upper boundary.",
          },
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
        "Completely overwrites and replaces the active narrative planning roadmap checklist. " +
        "Each element can be a plaintext string (defaults to 'to-do' status) or a structured object " +
        "with id, description, status ('to-do', 'in-progress', 'completed'), and optional remark.",
      parameters: {
        type: "object",
        properties: {
          checklist: {
            type: "array",
            description: "The new plan checklist array.",
            items: {
              oneOf: [
                { type: "string" },
                {
                  type: "object",
                  properties: {
                    id: { oneOf: [{ type: "integer" }, { type: "string" }] },
                    description: { type: "string" },
                    status: { type: "string", enum: ["to-do", "in-progress", "completed"] },
                    remark: { type: "string" },
                  },
                  required: ["id", "description", "status"],
                },
              ],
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
        "Selectively updates the completion status of existing plan/checklist milestones by their " +
        "unique id without modifying other checklist attributes.",
      parameters: {
        type: "object",
        properties: {
          updates: {
            type: "array",
            description: "List of update instructions.",
            items: {
              type: "object",
              properties: {
                id: { oneOf: [{ type: "integer" }, { type: "string" }] },
                status: { type: "string" },
              },
              required: ["id", "status"],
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
        "Appends a new narrative paragraph to the active story summary, detailing events that " +
        "have occurred since the last summary checkpoint. Recommended 200–300 words.",
      parameters: {
        type: "object",
        properties: {
          text: {
            type: "string",
            description: "Plaintext describing the story progression delta.",
          },
        },
        required: ["text"],
      },
    },
  },
];

/**
 * Get the subset of tools available in bundled mode (all 6 tools).
 * In standalone mode, narrative tools (update_plan, update_plan_status, append_summary)
 * are hidden from the main roleplay LLM.
 */
export function getRoleplayTools(bundleLlm: boolean): OpenAI.ChatCompletionTool[] {
  if (bundleLlm) return RABECCA_TOOLS;

  // Standalone mode: only expose sandbox and random tools
  return RABECCA_TOOLS.filter((t) => {
    const name = t.function.name;
    return name === "execute_code_sandbox" || name === "roll_xdy" || name === "random_int";
  });
}

/**
 * Tool names that are RABECCA-managed (not forwarded to the LLM backend).
 */
export const RABECCA_TOOL_NAMES = new Set(RABECCA_TOOLS.map((t) => t.function.name));
