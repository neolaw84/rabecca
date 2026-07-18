# Detailed Design: Core Types & Interfaces

This document contains the abstract types and core interface definitions for RABECCA, defining the architectural boundaries between `@rabecca/core` and the target platforms.

Refer to the high-level components in [docs/design.md](docs/design.md) for context.

### 1. Game State Schema & Configuration

```typescript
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

export interface SandboxConfig {
  maxDepth: number;        // Default: 4
  maxWidth: number;        // Default: 32
  maxStringLength: number; // Default: 80
  timeoutMs: number;       // Default: 1000ms
}
```

### 2. Storage Engine Adapter

```typescript
export interface StorageEngine {
  /**
   * Loads the game state corresponding to a specific session and turn key.
   * If the turnKey is not found, returns null.
   */
  loadState(sessionId: string, turnKey: string): Promise<GameState | null>;

  /**
   * Saves the game state for the completed turn.
   */
  saveState(sessionId: string, turnKey: string, state: GameState): Promise<void>;

  /**
   * Wipes turn history for a session but keeps the session record itself.
   */
  resetSession(sessionId: string): Promise<void>;

  /**
   * Permanently deletes session storage.
   */
  deleteSession(sessionId: string): Promise<void>;

  /**
   * Returns a list of active session IDs.
   */
  listSessions(): Promise<string[]>;

  /**
   * Exports the entire state history tree (all turns) for backup.
   */
  exportSession(sessionId: string): Promise<Record<string, GameState>>;

  /**
   * Imports a state history tree, validating its consistency.
   */
  importSession(sessionId: string, data: Record<string, GameState>): Promise<void>;
}
```

### 3. Sandbox Interpreter Adapter

```typescript
export interface SandboxInterpreter {
  /**
   * Executes code on state objects in a target runtime.
   * Modifies the inputs in place or returns modified copies.
   */
  run(
    code: string,
    state: Record<string, any>,
    hiddenState: Record<string, any>,
    config: SandboxConfig
  ): Promise<{ success: boolean; error?: string }>;
}
```

### 4. LLM Chat & Completion Client

```typescript
export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  name?: string;
  tool_calls?: any[];
}

export interface CompletionOptions {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  max_tokens?: number;
  extra_body?: Record<string, any>;
  thinking?: {
    type: "enabled" | "disabled";
    budget_tokens?: number;
  };
}

export interface CompletionResponse {
  content: string;
  reasoningContent?: string;
  toolCalls?: any[];
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
}

export interface LlmClient {
  complete(options: CompletionOptions): Promise<CompletionResponse>;
  completeStream(options: CompletionOptions): AsyncIterable<Partial<CompletionResponse>>;
}
```
