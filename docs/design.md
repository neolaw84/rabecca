# RABECCA Component Level Design Document

This document provides a detailed component-level design of the **RABECCA** proxy system, applying **SOLID principles** and software engineering best practices. It defines the abstract interfaces, component interactions, and execution pipelines that allow RABECCA to target three different environments: **GitHub Pages (Browser)**, **Electron (Desktop)**, and **Google Cloud Run (Serverless Container)**.

---

## 1. Architectural Overview & System Block Diagram

At a system level, RABECCA decouples core game loop logic from target-specific runtime environments using dependency inversion.

```mermaid
graph TD
    Client[Client App: JanitorAI / SillyTavern / UI] -->|HTTP / IPC| Router[Hono Router / IPC Handler]
    Router -->|1. Resolve Session| SessionMgr[Session Resolver]
    Router -->|2. Dispatch Request| Orchestrator[Orchestration Pipeline]
    
    Orchestrator -->|3. Load save-state| Storage[Storage Engine Interface]
    Orchestrator -->|4. Execute turn graph| Graph[Node Execution Router]
    Orchestrator -->|5. Run code blocks| Sandbox[Sandbox Interpreter Interface]
    Orchestrator -->|6. Request completions| LlmClient[LLM Client Interface]
    
    %% Target-specific Adaptations
    Storage -.->|Browser| IndexedDbStore[IndexedDB Storage]
    Storage -.->|Desktop| SqliteStore[SQLite / FS Storage]
    Storage -.->|Cloud Run| PostgresStore[PostgreSQL Storage]
    
    Sandbox -.->|Browser| WebWorkerSandbox[Web Worker / Iframe]
    Sandbox -.->|Desktop| NodeVmSandbox[Node.js VM Sandbox]
    Sandbox -.->|Cloud Run| NodeVmOrWasmSandbox[Node.js VM Sandbox]
    
    LlmClient -.->|Browser/Desktop| ByokClient[Direct BYOK Client]
    LlmClient -.->|Cloud Run| BillingProxyClient[Metered Billing Proxy]
```

---

## 2. SOLID Principles Application

RABECCA’s architecture is structured around the five SOLID principles:

### 2.1 Single Responsibility Principle (SRP)
Each module performs exactly one role:
*   **`SessionResolver`** (`packages/core/src/session.ts`): Responsible solely for identifying the active session ID based on the 4-level fallback hierarchy.
*   **`TurnKeyGenerator`** (`packages/core/src/crypto.ts`): Responsible only for turn-key cryptographic isolation.
*   **`PromptConstructor`** (`packages/core/src/prompt.ts`): Responsible for constructing the dynamic prompt block and sanitizing annotation metadata.
*   **`SandboxEngine`** (`packages/core/src/sandbox.ts`): Responsible for validating state width, nesting depth, and string lengths, and enforcing state rollbacks. It delegates the actual execution of JS strings to a platform-specific interpreter.

### 2.2 Open/Closed Principle (OCP)
The orchestrator pipeline is open for extension but closed for modification. For instance, the orchestration pipeline relies on abstract interfaces for storage, sandboxing, and LLM access. If a new target environment is added (e.g. Hugging Face Spaces static pages), we can introduce a new implementation of `StorageEngine` and `SandboxInterpreter` without modifying the core `OrchestrationPipeline` code.

### 2.3 Liskov Substitution Principle (LSP)
All concrete implementations of system abstractions must adhere to the contract defined by their parent interfaces:
*   `IndexedDbStore`, `SqliteStore`, and `PostgresStore` implement `StorageEngine` and behave identically regarding transaction boundaries, state formats, and return values (e.g., throwing a standard `SessionNotFoundError` instead of platform-specific SQLite/Postgres errors).
*   All `SandboxInterpreter` implementations must run scripts asynchronously, enforce the same memory/time boundaries, and return a standardized result structure.

### 2.5 Interface Segregation Principle (ISP)
Interfaces are kept granular. Rather than a monolithic `ProxyService` interface, the system splits behaviors:
*   `StorageEngine`: Handles CRUD for state sessions.
*   `SandboxInterpreter`: Evaluates code strings.
*   `LlmClient`: Manages prompt completions and streaming.
*   `UserBillingManager` (Cloud Run-specific): Segregated from standard proxy loops, preventing browser/desktop runtimes from carrying unnecessary billing or database schema logic.

### 2.6 Dependency Inversion Principle (DIP)
High-level orchestration logic does not import or depend directly on low-level database drivers, Node.js system APIs, or edge configurations. Instead, the orchestrator depends on interfaces (`StorageEngine`, `SandboxInterpreter`, `LlmClient`), which are injected into the orchestrator during application startup.

---

## 3. Core Interface Definitions

The following TypeScript interfaces define the boundary between the Core Proxy system and its concrete target environments.

### 3.1 Game State Types & Configuration
[packages/core/src/types.ts](packages/core/src/types.ts)

```typescript
export interface GameState {
  state: Record<string, any>;
  plan: Array<Record<string, any>>;
  summary: string;
  hidden_state: Record<string, any>;
}
```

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

### 3.2 Storage Engine Interface
Decouples the persistence layer. All targets must implement this interface to support session saving, turn history lookup, reset, and export/import operations.

```typescript
export interface StorageEngine {
  /**
   * Loads the game state corresponding to a specific session and turn key.
   * If the turnKey is not found, returns null (triggering best-effort rollback/rebuild).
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

### 3.3 Sandbox Interpreter Interface
Isolates JavaScript execution depending on available platform primitives.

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

### 3.4 LLM Client Interface
Supports flexible LLM routing and custom reasoning capture.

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

---

## 4. Component Implementation Details

### 4.1 Session ID Resolution Pipeline
Located in [packages/core/src/session.ts](packages/core/src/session.ts).
The pipeline resolves sessions using a strict 3-tier checks:

```
            Incoming Request Payload (URL, Query, Messages)
                            │
                            ├─► 1. Query Params / Path Match?
                            │      ├── Query: ?session_id=X
                            │      └── Path: /v1/:session_id/chat/completions
                            │      └── YES: Return 'X'
                            │
                            ├─► 2. Scan chat messages for [session: Y] OOC tag (Newest to Oldest)
                            │      └── YES: Return 'Y'
                            │
                            └─► 3. Extract last 300 chars of System message + Last User Name
                                   ├── system_suffix = strip_whitespace(system.content[-300:])
                                   ├── suffix_hash = MD5(system_suffix)
                                   ├── username = parse_username_prefix(last_user_message)
                                   ├── YES: Return `${suffix_hash}__${username}`
                                   └── NO: Return "unknown-session"
```

### 4.2 Turn Key Cryptography & Isolation
The Turn Key ensures safe branching (such as swipes or message edits).
1.  **Generation:** Before processing a user message, a unique turn key is generated:
    $$\text{turn\_key} = \text{SHA-256}[:24]\big(\text{session\_id} + \text{"\textbackslash 0"} + \text{last\_user\_message} + \text{"\textbackslash 0"} + \text{penultimate\_assistant\_message}\big)$$
2.  **Rehydration:** The proxy parses the client's past message history. It scans for the most recent `[proxy: session=X turn=Y]` annotation in the assistant messages. It uses this previous turn key $Y$ to pull the `after` state from the database.
3.  **Branching / Swipe handling:**
    *   If the user does a **swipe (retry)**, the last user message and the penultimate assistant message remain identical. However, the last assistant message (with its annotation containing the current turn key) is removed by the client app before submitting the new request.
    *   The orchestrator matches the same previous turn key $Y$ to load the state, discarding any changes made during the swiped turn. This automatically guarantees rollback of numerical values (like HP or coins) to the exact pre-turn state.

### 4.3 Sandbox Execution & Validation Loop
Located in [packages/core/src/sandbox.ts](packages/core/src/sandbox.ts).
Enforces transactional properties on code blocks:

```
             Clone state & hiddenState (JSON serialization)
                            │
                            ▼
              Execute code block on variables
                            │
             ┌──────────────┴──────────────┐
             │                             │
             ▼ (Success)                   ▼ (Crash / Timeout)
    Validate Constraints              Restore Backup Clones
    - nesting depth <= maxDepth       Return error output to LLM
    - width (keys/items) <= maxWidth
    - string length <= maxStringLength
             │
     ┌───────┴───────┐
     │               │
     ▼ (Pass)        ▼ (Fail)
Commit State    Restore Backup Clones
                Return Validation error
```

### 4.4 Dynamic System Prompt Assembly
Located in [packages/core/src/prompt.ts](packages/core/src/prompt.ts).
*   **Prompt Sanitization:** Core strips any `[proxy: session=X turn=Y]` tag from history before forwarding it to the LLM.
*   **System Prompt Injection:** Injects the game state block, active plans, rules, and budget metrics directly under designated headers, so the LLM is always contextualized without leaking system coordinates.

---

## 5. Platform-Specific Target Implementations

### 5.1 GitHub Pages Target (Browser-Only)
*   **Storage Implementation:** `IndexedDbStorage` using `idb` or `localForage`. Session metadata is queried index-by-index locally.
*   **Sandbox Implementation:** `WebWorkerSandbox`.
    *   Spawns an iframe with a restricted sandbox attribute: `sandbox="allow-scripts"`.
    *   Runs the code execution inside a Web Worker spawned from the iframe to prevent infinite loops from locking up the browser UI thread.
    *   Message passing uses serialized parameters sent via `window.postMessage`.
*   **Authentication & Networking:** Direct client-side HTTP calls to OpenRouter. Implements PKCE authentication flows to retrieve credentials without a server backend.

### 5.2 Electron Target (Desktop)
*   **Storage Implementation:** `SqliteStorage` (via `better-sqlite3`). Local transactions run on a database stored inside `app.getPath('userData')`.
*   **Sandbox Implementation:** `NodeVmSandbox`.
    *   Uses Node's native `vm` module inside the Main Process.
    *   Implements strict limits: `vm.runInContext(code, context, { timeout: config.timeoutMs })`.
*   **Secure API Storage:** API keys are encrypted on the user's hard drive using Electron's native `safeStorage` API before saving to config files.

### 5.3 Google Cloud Run Target (Serverless Container)
*   **Storage Implementation:** `PostgresStorage` querying Neon Serverless Postgres.
*   **Sandbox Implementation:** `NodeVmSandbox` executing code using Node's native `vm` module inside the container.
*   **Billing & Metering Module:**
    *   Maintains a `billing_records` table in PostgreSQL.
    *   For every `/chat/completions` request, checks user credit bounds.
    *   Runs graph, completes response, counts inputs/outputs, and deducts prepaid amounts according to model margins from the database.

---

## 6. Storage Schema & Data Models

### 6.1 Relational Schema (SQLite & PostgreSQL)

```sql
-- Represents an RPG user account
CREATE TABLE users (
    user_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT UNIQUE NOT NULL,
    balance_credits NUMERIC(10, 4) NOT NULL DEFAULT 0.0000,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- User API Keys
CREATE TABLE api_keys (
    key_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    key_hash TEXT UNIQUE NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- Represents an RPG roleplay session
CREATE TABLE sessions (
    user_id UUID NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    session_id TEXT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, session_id)
);

-- Turn ledger containing states for each unique Turn Key
CREATE TABLE session_turns (
    user_id UUID NOT NULL,
    session_id TEXT NOT NULL,
    turn_key TEXT NOT NULL,
    parent_turn_key TEXT,
    state JSONB NOT NULL,          -- JSONB block of public metrics
    plan JSONB NOT NULL,           -- JSONB block of checklist
    summary TEXT NOT NULL,         -- Text representing the narrative rollup
    hidden_state JSONB NOT NULL,   -- JSONB block of secrets
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, session_id, turn_key),
    FOREIGN KEY (user_id, session_id) REFERENCES sessions(user_id, session_id) ON DELETE CASCADE
);
```

### 6.2 Key-Value / Document Store (IndexedDB)
IndexedDB uses a single Object Store named `turns` containing the index:
*   `key`: `[sessionId, turnKey]` (Compound Key)
*   `value`:
    ```json
    {
      "sessionId": "string",
      "turnKey": "string",
      "parentTurnKey": "string",
      "gameState": {
        "state": {},
        "plan": [],
        "summary": "",
        "hidden_state": {}
      },
      "createdAt": 1721112344
    }
    ```

---

## 7. System Sequence Diagrams

### 7.1 Happy Path Lifecycle

```mermaid
sequenceDiagram
    autonumber
    actor Client as Chat Client
    participant Proxy as RABECCA Proxy
    participant DB as Storage Engine
    participant Sandbox as Sandbox Engine
    participant LLM as OpenRouter API
    
    Client->>Proxy: POST /v1/chat/completions (with turn annotations)
    Proxy->>Proxy: Resolve Session ID & current Turn Key
    Proxy->>Proxy: Identify prior turn key from past assistant message annotations
    Proxy->>DB: loadState(session, parent_turn_key)
    DB-->>Proxy: GameState (HP=20, Gold=5)
    Proxy->>Proxy: Strip proxy annotations from message history
    Proxy->>Proxy: Assemble System Prompt with dynamic GameState
    Proxy->>LLM: Call Completion API (with Tools definition)
    LLM-->>Proxy: Choice: Request Tool call (execute_code_sandbox "state.HP -= 5;")
    Proxy->>Sandbox: run("state.HP -= 5;", state, hidden_state)
    Sandbox->>Sandbox: Execute code & validate limits
    Sandbox-->>Proxy: Sandbox success (modified state: HP=15)
    Proxy->>LLM: Send tool result (success)
    LLM-->>Proxy: Choice: Narrative assistant response ("You got hit for 5 damage.")
    Proxy->>DB: saveState(session, current_turn_key, new_state)
    Proxy->>Proxy: Add proxy annotations (session, current_turn_key) to text
    Proxy-->>Client: Streamed response: "[proxy: session=X turn=Y] You got hit for 5 damage."
```

### 7.2 Swipe / Retry Flow
Demonstrates how Turn Key isolation protects state database from duplicate operations.

```mermaid
sequenceDiagram
    autonumber
    actor Client as Chat Client
    participant Proxy as RABECCA Proxy
    participant DB as Storage Engine
    
    Note over Client, Proxy: Swipe / Retry: Client sends same message payload again, removing the last assistant response.
    
    Client->>Proxy: POST /v1/chat/completions (same user message, previous turn removed)
    Proxy->>Proxy: Calculate current turn_key
    Note over Proxy: The calculation matches the original turn key since last user & penultimate assistant are identical.
    Proxy->>Proxy: Extract previous turn key (prior turn)
    Proxy->>DB: loadState(session, parent_turn_key)
    DB-->>Proxy: GameState (HP=20, Gold=5)
    Note over Proxy: The failed/swiped turn's saved state is bypassed, preserving original variables.
    Proxy->>Proxy: Continues with clean state...
```

### 7.3 Sandbox Error Rollback Flow
Shows transaction rollback when LLM-generated code crashes or violates size boundaries.

```mermaid
sequenceDiagram
    autonumber
    actor Client as Chat Client
    participant Proxy as RABECCA Proxy
    participant Sandbox as Sandbox Engine
    participant LLM as OpenRouter API

    Proxy->>LLM: Request completions...
    LLM-->>Proxy: Tool call: execute_code_sandbox("state.HP = 'A'*999;")
    Proxy->>Sandbox: run("state.HP = 'A'*999;", state, hidden_state)
    Sandbox->>Sandbox: Execute code...
    Sandbox->>Sandbox: Validate: maxStringLength exceeded (999 > 80)
    Sandbox->>Sandbox: Discard changes & restore backup state clones
    Sandbox-->>Proxy: Return failure: "State validation error: String length exceeds..."
    Proxy->>LLM: Send tool failure details
    LLM-->>Proxy: Adjust actions or narrate fallback...
```

---

## 8. Frontend Chat UI Architecture: Shared Client Strategy Pattern

To avoid code duplication between browser-only environments (**GitHub Pages**) and server-oriented environments (**Electron Desktop** & **Cloud Run serverless API proxy**), the Single Page Application (SPA) uses the **Strategy Pattern** to decouple layout/views from the underlying proxy engine.

### 8.1 The Strategy Interface (`RabeccaClient`)

All UI components (chat feed, session list, state inspector, settings dashboard) interact with the RABECCA engine exclusively through a unified client interface.

```typescript
export interface RabeccaClient {
  /**
   * Executes a turn-based roleplay completion.
   */
  chatCompletion(options: ChatCompletionRequest): Promise<ChatCompletionResponse>;

  /**
   * Lists all active session IDs.
   */
  listSessions(): Promise<string[]>;

  /**
   * Retrieves the current state and history ledger for a session.
   */
  getSessionDetails(sessionId: string): Promise<SessionDetails>;

  /**
   * Wipes turn history of a session.
   */
  resetSession(sessionId: string): Promise<void>;

  /**
   * Permanently deletes a session.
   */
  deleteSession(sessionId: string): Promise<void>;

  /**
   * Exports the entire session history tree.
   */
  exportSession(sessionId: string): Promise<Record<string, any>>;

  /**
   * Imports a session history tree.
   */
  importSession(sessionId: string, data: Record<string, any>): Promise<void>;
}
```

### 8.2 In-Memory Strategy (`InMemoryRabeccaClient`)
Used in **GitHub Pages** (Client-Only Mode). The proxy engine runs directly inside the client's browser window.

*   **Bundling:** Imports the compiler output of `@rabecca/core` directly into the UI bundle.
*   **Orchestration:** Executes the graph orchestrator, builds system prompts, and handles tools in the browser thread.
*   **Adapters:**
    *   **Storage:** Instantiates `IndexedDbStorageEngine` utilizing Browser IndexedDB.
    *   **Sandbox:** Spawns a `WebWorkerSandbox` running code inside a sandboxed `<iframe>` Web Worker to execute JS metrics modifications.
    *   **Networking:** Fires direct HTTPS requests to LLM providers (e.g. OpenRouter) with the user's local API keys.

```typescript
export class InMemoryRabeccaClient implements RabeccaClient {
  private storage: StorageEngine;
  private sandbox: SandboxInterpreter;
  private llmClient: LlmClient;

  constructor() {
    this.storage = new IndexedDbStorageEngine();
    this.sandbox = new WebWorkerSandbox();
    this.llmClient = new ByokLlmClient();
  }

  async chatCompletion(options: ChatCompletionRequest): Promise<ChatCompletionResponse> {
    // 1. Resolve session ID using session.ts
    // 2. Load previous turn's state from IndexedDB
    // 3. Assemble dynamic system prompt using prompt.ts
    // 4. Invoke LLM client directly via HTTPS
    // 5. If LLM triggers tool, run WebWorkerSandbox and loop
    // 6. Save updated state under current turn key to IndexedDB
    // 7. Prepend proxy turn annotations to output text and return
  }
  // ...other CRUD methods mapping directly to IndexedDbStorageEngine...
}
```

### 8.3 HTTP/API Proxy Strategy (`HttpRabeccaClient`)
Used in **Electron** (Server Mode) and **Cloud Run serverless API proxy**. The UI functions as a dashboard that delegates all logic to a running proxy server backend.

*   **Action:** Translates method calls to standard HTTP request calls targeting `/v1/chat/completions` and `/v1/sessions` API endpoints.
*   **Decoupling:** Enables third-party apps (e.g., SillyTavern, JanitorAI) to utilize the proxy server endpoint on `localhost`, while the built-in Electron UI uses this class to read, update, or inspect sessions.

```typescript
export class HttpRabeccaClient implements RabeccaClient {
  private apiBaseUrl: string;

  constructor(apiBaseUrl: string) {
    this.apiBaseUrl = apiBaseUrl;
  }

  async chatCompletion(options: ChatCompletionRequest): Promise<ChatCompletionResponse> {
    const response = await fetch(`${this.apiBaseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${this.getApiKey()}`
      },
      body: JSON.stringify(options)
    });
    return response.json();
  }
  // ...other methods delegate directly to API endpoints via fetch...
}
```

### 8.4 Strategy Injection at Startup
 
On application bootstrap, the SPA determines which strategy to load based on environment variables or current window location context:
 
```typescript
export function bootstrapRabeccaClient(): RabeccaClient {
  // Check build target mode (e.g. injected by Vite during compilation)
  if (import.meta.env.VITE_RUN_MODE === "browser-only") {
    return new InMemoryRabeccaClient();
  }
  
  // Otherwise, default to server-proxy mode pointing to local or remote API URL
  const serverUrl = import.meta.env.VITE_API_SERVER_URL || "http://localhost:3000";
  return new HttpRabeccaClient(serverUrl);
}
```

### 8.5 Admin Dashboard vs Player Chat UI Separation

RABECCA distinguishes between the **Player Chat UI** (used to interactively play the RPG) and the **Administrative SPA Dashboard** (used to configure API keys, monitor usage, list active sessions, and inspect historical session turns).

*   **GitHub Pages & Electron Targets:** Serve a unified interface containing **both** the Chat UI and the Administrative Dashboard features.
*   **Cloud Run Target:** Excludes the Chat UI completely. It serves **only** the Administrative SPA Dashboard from the root path (`/`). This aligns with the serverless container model where players connect third-party client apps (e.g. SillyTavern) to the proxy, utilizing the dashboard strictly for billing, API keys, and session diagnostics.

To handle this cleanly, the frontend codebase utilizes feature flags (`VITE_UI_TYPE`) during bundling:

```mermaid
graph TD
    SPA[Unified SPA Codebase] -->|Build Target Resolution| TargetCheck{VITE_UI_TYPE}
    
    TargetCheck -->|'full'| Both[GitHub Pages / Electron Build]
    TargetCheck -->|'admin-only'| Edge[Cloud Run Static Asset Build]
    
    Both --> Panel1[Admin SPA Dashboard]
    Both --> Panel2[Player Chat UI]
    
    Edge --> Panel1
    Edge -.->|Excluded| Panel2
```

In the routing layer or primary entry point, the Chat UI components are loaded conditionally:

```typescript
// router.ts
export const routes = [
  {
    path: "/admin",
    component: AdminDashboardPanel
  },
  // Only register the interactive roleplay screen if chat capability is enabled
  ...(import.meta.env.VITE_UI_TYPE !== "admin-only" ? [{
    path: "/chat",
    component: ChatUIPanel
  }] : [])
];
```


