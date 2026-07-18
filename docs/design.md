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

The boundary between the Core Proxy system (`@rabecca/core`) and the concrete target environments is defined using abstract TypeScript interfaces. This enables complete platform decoupling (e.g. swapping the storage engine or Javascript sandbox interpreter without changing the core game loop).

Detailed type definitions and interface blocks are located in [docs/detailed-design/core-interfaces.md](docs/detailed-design/core-interfaces.md).

*   **Game State & Configs:** Abstract structures for public state, secret/hidden state, narrative plan, and rolling summaries, plus execution timeout configurations.
*   **Storage Engine:** Decouples the persistence layer. Any target environment (indexedDB for web, SQLite for desktop, Postgres for Cloud Run) must implement standard CRUD, reset, and backup methods.
*   **Sandbox Interpreter:** Abstract runner for evaluating JavaScript snippets.
*   **LLM Client:** Interfaces with external completions endpoints (supporting direct client calls or metered billing proxies) and handles structured thinking blocks.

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

RABECCA structures its persistent storage models depending on the underlying database capability of the target environment.

Detailed schema files and DDL scripts are located in [docs/detailed-design/database-schemas.md](docs/detailed-design/database-schemas.md).

*   **Relational Schema (SQLite & PostgreSQL):** Table structures for users, API keys, sessions, and turn ledgers using standard timestamp and `JSONB` columns, enforcing strict user ownership.
*   **Document Store / Key-Value Schema (IndexedDB):** Browser-native local storage format saving sessions inside structured objects under compound keys.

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

Detailed client implementation strategies, factory bootstrapper routines, and routing files are located in [docs/detailed-design/client-strategies.md](docs/detailed-design/client-strategies.md).

*   **The Strategy Interface (`RabeccaClient`):** Defines standard CRUD, completions, and export/import operations for the GUI panels.
*   **In-Memory Strategy (`InMemoryRabeccaClient`):** Bundles the `@rabecca/core` engine directly in the browser thread, executing loops over IndexedDB and Web Workers.
*   **HTTP/API Proxy Strategy (`HttpRabeccaClient`):** Forwards actions to a running proxy server backend on `/v1/chat/completions`.
*   **Admin Dashboard vs Player Chat UI Separation:** The UI uses feature flags (`VITE_UI_TYPE`) to toggle between `full` (displaying both Chat UI and Admin Panel) and `admin-only` (excluding Chat UI on Cloud Run).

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


