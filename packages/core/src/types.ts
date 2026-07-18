export interface GameState {
  state: Record<string, any>;
  plan: Array<Record<string, any>>;
  summary: string;
  hidden_state: Record<string, any>;
}

export interface SessionInfo {
  sessionId: string;
  turnKey: string;
  gameState: GameState;
}

// ---------------------------------------------------------------------------
// Sandbox
// ---------------------------------------------------------------------------

/**
 * Configuration for the sandbox execution engine.
 * Controls the state shape constraints and execution timeout.
 */
export interface SandboxConfig {
  /** Maximum nesting depth of state objects/arrays. Default: 4 */
  maxDepth: number;
  /** Maximum number of keys in any object or elements in any array. Default: 32 */
  maxWidth: number;
  /** Maximum length of any string value. Default: 80 */
  maxStringLength: number;
  /** Maximum execution time in milliseconds before the sandbox is terminated. Default: 1000 */
  timeoutMs: number;
}

/** Default sandbox configuration matching specification requirements. */
export const DEFAULT_SANDBOX_CONFIG: SandboxConfig = {
  maxDepth: 4,
  maxWidth: 32,
  maxStringLength: 80,
  timeoutMs: 1000,
};

/**
 * The result returned by a SandboxInterpreter after attempting to execute code.
 */
export interface SandboxResult {
  /** Whether execution and all post-execution constraint validations passed. */
  success: boolean;
  /** Human-readable error message if execution or validation failed. */
  error?: string;
  /** Any console.log output captured from within the sandbox. */
  logs?: string[];
}

/**
 * Abstraction for platform-specific JavaScript execution engines.
 *
 * Concrete implementations:
 * - WebWorkerSandbox  (github-pages: iframe + postMessage)
 * - NodeVmSandbox     (electron: Node.js vm module)
 * - QuickJsWasmSandbox (cloudflare: compiled WASM QuickJS engine)
 */
export interface SandboxInterpreter {
  /**
   * Executes a code string in an isolated environment.
   * The code receives `state` and `hiddenState` as mutable variables.
   * Must NOT redeclare them and must NOT use `return` statements.
   */
  run(
    code: string,
    state: Record<string, any>,
    hiddenState: Record<string, any>,
    config: SandboxConfig
  ): Promise<SandboxResult>;
}

// ---------------------------------------------------------------------------
// LLM Tool Call Types  (used in both graph routing and ChatMessage)
// ---------------------------------------------------------------------------

/**
 * Represents a single tool call issued by the LLM in a turn.
 */
export interface LlmToolCall {
  /** The unique call ID assigned by the LLM provider. */
  id: string;
  /** The tool name (e.g., "execute_code_sandbox", "roll_xdy"). */
  name: string;
  /** Raw JSON argument string from the LLM. */
  arguments: string;
}

/**
 * The result of executing a single tool call.
 */
export interface ToolCallResult {
  /** Matches the LlmToolCall.id this result is responding to. */
  id: string;
  /** The tool name that was executed. */
  name: string;
  /** The output string returned to the LLM. */
  output: string;
}

/**
 * Describes whether a periodic node should fire this turn and in what mode.
 */
export interface NodeTriggerResult {
  /** Whether the node should run this turn at all. */
  fires: boolean;
  /** Whether it fires as a standalone node (true) or bundled into the LLM prompt (false). */
  isStandalone: boolean;
}

// ---------------------------------------------------------------------------
// LLM Client Interfaces
// ---------------------------------------------------------------------------

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  name?: string;
  /** Tool call result target ID (for role: "tool" messages). */
  tool_call_id?: string;
  /** Tool calls issued by the assistant (for role: "assistant" messages). */
  tool_calls?: LlmToolCall[];
}

export interface ToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, any>;
  };
}

export interface CompletionOptions {
  model: string;
  messages: ChatMessage[];
  /** Omit to disable tool calling (used on final budget iteration). */
  tools?: ToolDefinition[];
  temperature?: number;
  max_tokens?: number;
}

export interface CompletionResponse {
  content: string;
  reasoningContent?: string;
  toolCalls?: LlmToolCall[];
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
}

/**
 * Abstraction for calling LLM completion providers.
 * Implementations: direct BYOK HTTP client, metered billing proxy, etc.
 */
export interface LlmClient {
  complete(options: CompletionOptions): Promise<CompletionResponse>;
}

// ---------------------------------------------------------------------------
// Storage Engine
// ---------------------------------------------------------------------------

/**
 * Wraps a GameState with the turn number for the session history.
 * The turn number is required for staggered periodic trigger calculations.
 */
export interface SessionTurnState {
  gameState: GameState;
  turnNumber: number;
}

/**
 * Abstraction for persisting session history across turns.
 *
 * Concrete implementations:
 * - IndexedDbStorage  (github-pages)
 * - SqliteStorage     (electron)
 * - D1Storage         (cloudflare)
 */
export interface StorageEngine {
  /**
   * Loads the game state and turn number for a specific session turn.
   * Returns null on cache miss (swipe/edit with cleared history).
   */
  loadState(sessionId: string, turnKey: string): Promise<SessionTurnState | null>;

  /** Persists the completed turn state keyed by its turn key. */
  saveState(sessionId: string, turnKey: string, state: SessionTurnState): Promise<void>;

  /** Wipes all turn history for a session while keeping the session record intact. */
  resetSession(sessionId: string): Promise<void>;

  /** Permanently deletes a session and all its history. */
  deleteSession(sessionId: string): Promise<void>;

  /** Returns a list of all active session IDs. */
  listSessions(): Promise<string[]>;

  /** Exports the full turn history tree for a session (for backup/import). */
  exportSession(sessionId: string): Promise<Record<string, SessionTurnState>>;

  /** Imports a previously exported turn history tree. */
  importSession(sessionId: string, data: Record<string, SessionTurnState>): Promise<void>;
}

// ---------------------------------------------------------------------------
// Graph Config  (per-task bundleLlm + staggered intervals)
// ---------------------------------------------------------------------------

export interface GraphConfig {
  /** Maximum number of LLM calls per turn before the loop is forced to end. Default: 6 */
  maxIterations: number;
  /**
   * Per-task bundling flags.
   * When true for a task, the task is injected as an instruction block into the main
   * roleplay LLM prompt rather than being run as a separate pre-processing LLM call.
   */
  bundleLlm: {
    summary: boolean;
    plan: boolean;
    cleanup: boolean;
  };
  /**
   * Periodic intervals for each maintenance task.
   * The staggered trigger formulas offset firing turns within the same cycle:
   *   - plan:    (turnNumber - 1) % interval === 0  → fires at T=1, interval+1, 2*interval+1...
   *   - summary: (turnNumber + 1) % interval === 0  → fires at T=interval-1, 2*interval-1...
   *   - cleanup: turnNumber % interval === 0         → fires at T=interval, 2*interval...
   * Set interval to 0 to disable a task entirely.
   */
  periodicIntervals: {
    summary: number;
    plan: number;
    cleanup: number;
  };
}

/** Default graph config for a 10-turn cycle: plan at T=1, summary at T=9, cleanup at T=10. */
export const DEFAULT_GRAPH_CONFIG: GraphConfig = {
  maxIterations: 6,
  bundleLlm: {
    summary: false,
    plan: false,
    cleanup: false,
  },
  periodicIntervals: {
    summary: 10,
    plan: 10,
    cleanup: 10,
  },
};

// ---------------------------------------------------------------------------
// Engine Interfaces
// ---------------------------------------------------------------------------

export interface EngineConfig {
  graphConfig: GraphConfig;
  sandboxConfig: SandboxConfig;
  /** Model name used for main roleplay LLM calls. */
  mainModel: string;
  /**
   * Model name for standalone preprocessing nodes (summary, plan, cleanup).
   * Falls back to mainModel if not set. Can be a cheaper/faster model.
   */
  standaloneModel?: string;
}

export interface EngineRequest {
  /** Raw messages from the incoming chat completion payload (including any proxy annotations). */
  messages: ChatMessage[];
  /** URL path for session ID resolution (e.g., "/v1/my-session/chat/completions"). */
  urlPath?: string;
  /** Query parameters for session ID resolution. */
  queryParams?: Record<string, string>;
}

export interface EngineResponse {
  /** Final assistant response content with the [proxy: ...] annotation prepended. */
  content: string;
  /** Reasoning/thinking tokens from the LLM, if captured. */
  reasoningContent?: string;
  /** The resolved session ID for this request. */
  sessionId: string;
  /** The turn key uniquely identifying this completed turn. */
  turnKey: string;
}
