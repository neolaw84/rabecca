import { GameState, SandboxConfig, ChatMessage } from "./types.js";

// ---------------------------------------------------------------------------
// Main Roleplay Prompt Assembly
// ---------------------------------------------------------------------------

/**
 * Assembles the dynamic system prompt injected into every main LLM call.
 * Contains game state, roleplay guidelines, sandbox rules, and remaining budget.
 *
 * When bundledTasks are active, appends explicit instruction blocks so the LLM
 * performs maintenance tasks (plan update, summary, cleanup) inline.
 * On the final budget iteration these blocks are omitted to keep the prompt lean.
 */
export function assembleSystemPrompt(options: {
  baseSystemPrompt: string;
  gameState: GameState;
  remainingBudget: number;
  sandboxConfig: SandboxConfig;
  /** Which maintenance tasks (if any) are bundled into this call. Omit on final iteration. */
  bundledTasks?: {
    summary?: boolean;
    plan?: boolean;
    cleanup?: boolean;
  };
}): string {
  const { state, plan, summary, hidden_state } = options.gameState;
  const { maxDepth, maxWidth, maxStringLength } = options.sandboxConfig;

  let bundledInstructions = "";
  if (options.bundledTasks?.plan) {
    bundledInstructions += `

## Updating Plan
Review the recent story events and update the active plan checklist using the \`update_plan\` or \`update_plan_status\` tools.
Mark completed objectives, add new ones based on recent developments, and remove stale items.`;
  }
  if (options.bundledTasks?.summary) {
    bundledInstructions += `

## Creating Summary to Append
After progressing the story, call \`append_summary\` with a concise paragraph summarizing the key narrative events of this session.`;
  }
  if (options.bundledTasks?.cleanup) {
    bundledInstructions += `

## Storage Cleanup Required
Use \`execute_code_sandbox\` to remove expired flags, zero-out consumed counters, and trim any string fields in \`state\` or \`hidden_state\` that approach the ${maxStringLength}-character limit.`;
  }

  return `${options.baseSystemPrompt}

### CURRENT GAME STATE
State (Public Metrics):
\`\`\`json
${JSON.stringify(state, null, 2)}
\`\`\`

Hidden State (Secrets - DO NOT reveal raw keys or values to the player; translate them into organic narrative):
\`\`\`json
${JSON.stringify(hidden_state, null, 2)}
\`\`\`

Active Plan:
\`\`\`json
${JSON.stringify(plan, null, 2)}
\`\`\`

Rolling Narrative Summary:
${summary || "(No summary yet)"}

### SYSTEM RULES & SANDBOX CONSTRAINTS
- You can modify state metrics deterministically by generating JS code blocks via \`execute_code_sandbox\`.
- Sandbox constraints: max nesting depth is ${maxDepth}, max object keys/array elements is ${maxWidth}, max string length is ${maxStringLength}.
- Do not attempt to calculate rolls or math in plain text. Use \`roll_xdy\` or \`random_int\` tools.

### EXECUTION STATUS
Remaining Tool Call Budget: ${options.remainingBudget} iteration(s).${bundledInstructions}
`;
}

// ---------------------------------------------------------------------------
// Proxy Annotation Helpers
// ---------------------------------------------------------------------------

/**
 * Strips the [proxy: session=X turn=Y] annotation block from the front of
 * an assistant message, so the LLM does not see the proxy metadata.
 */
export function stripProxyAnnotations(content: string): string {
  const proxyRegex = /^\[proxy:\s*session=[a-zA-Z0-9_\-]+\s+turn=[a-fA-F0-9]+\]\s*\n*/;
  return content.replace(proxyRegex, "");
}

/**
 * Prepends the [proxy: session=X turn=Y] annotation to the assistant response
 * so the client carries it forward in subsequent requests.
 */
export function addProxyAnnotation(
  content: string,
  sessionId: string,
  turnKey: string
): string {
  return `[proxy: session=${sessionId} turn=${turnKey}]\n\n${content}`;
}

// ---------------------------------------------------------------------------
// Middle-Out History Compression (for Standalone Nodes)
// ---------------------------------------------------------------------------

/**
 * Compresses a message array to keep only the first N and last N messages,
 * replacing the elided middle with a single placeholder system message.
 *
 * Used exclusively by standalone (non-bundled) preprocessing nodes so they
 * receive a focused slice of history rather than the full context, reducing
 * input token count for dedicated summary/plan/cleanup LLM calls.
 *
 * @param messages - Full message history (stripped of proxy annotations).
 * @param retainFirst - Number of earliest messages to keep (default: 1).
 * @param retainLast - Number of most recent messages to keep (default: 6).
 */
export function buildMiddleOutMessages(
  messages: ChatMessage[],
  retainFirst: number = 1,
  retainLast: number = 6
): ChatMessage[] {
  if (messages.length <= retainFirst + retainLast) {
    return messages;
  }
  const firstMessages = messages.slice(0, retainFirst);
  const lastMessages = messages.slice(messages.length - retainLast);
  const omittedCount = messages.length - retainFirst - retainLast;

  const placeholder: ChatMessage = {
    role: "system",
    content: `\n<omitted for brevity — ${omittedCount} earlier messages condensed>\n`,
  };
  return [...firstMessages, placeholder, ...lastMessages];
}

// ---------------------------------------------------------------------------
// Standalone Node Prompt Builders
// ---------------------------------------------------------------------------

/**
 * Builds a focused system prompt for a standalone preprocessing node.
 * These prompts are NOT the main roleplay prompt — they target a single
 * maintenance task and expose only the minimal relevant tool(s).
 */
export function buildStandalonePrompt(
  task: "summary" | "plan" | "cleanup",
  gameState: GameState,
  sandboxConfig: SandboxConfig
): string {
  switch (task) {
    case "summary":
      return `You are a narrative summarizer for an ongoing roleplay story.
Your sole task is to append a new summary paragraph capturing the most recent story events.

### CURRENT ROLLING SUMMARY
${gameState.summary || "(No summary yet — write the first entry)"}

### CURRENT GAME STATE
\`\`\`json
${JSON.stringify(gameState.state, null, 2)}
\`\`\`

### INSTRUCTIONS
- Review the recent conversation history provided below.
- Append a concise paragraph (3-5 sentences) capturing the key events, character actions, and narrative developments.
- Focus on story progression — not numeric state changes.
- Call the \`append_summary\` tool with your summary text.
- Do not include raw state values in the summary.`;

    case "plan":
      return `You are a quest planner for an ongoing roleplay story.
Your sole task is to review and update the active plan checklist based on recent story events.

### CURRENT ACTIVE PLAN
\`\`\`json
${JSON.stringify(gameState.plan, null, 2)}
\`\`\`

### CURRENT GAME STATE
\`\`\`json
${JSON.stringify(gameState.state, null, 2)}
\`\`\`

### INSTRUCTIONS
- Review the recent conversation history provided below.
- Update the plan checklist to reflect current quest status.
- Mark completed objectives, add new ones, and remove irrelevant items.
- Call \`update_plan\` with the revised checklist, or \`update_plan_status\` for small targeted updates.`;

    case "cleanup":
      return `You are a game state auditor for an ongoing roleplay.
Your sole task is to clean up stale, expired, or oversized entries in the game state.

### CURRENT GAME STATE
\`\`\`json
${JSON.stringify(gameState.state, null, 2)}
\`\`\`

### CURRENT HIDDEN STATE
\`\`\`json
${JSON.stringify(gameState.hidden_state, null, 2)}
\`\`\`

### SANDBOX CONSTRAINTS
- Maximum nesting depth: ${sandboxConfig.maxDepth}
- Maximum keys/elements per object or array: ${sandboxConfig.maxWidth}
- Maximum string value length: ${sandboxConfig.maxStringLength} characters

### INSTRUCTIONS
- Use \`execute_code_sandbox\` to remove expired flags, zero-out consumed counters, and trim strings that exceed limits.
- Only remove clearly stale data. Do not delete active gameplay variables.
- Make targeted, minimal mutations.`;
  }
}
