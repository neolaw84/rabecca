# RABECCA: RPG Agent BEhind Chat Completion API
## Technical & Architectural Specifications (TypeScript/JavaScript Implementation)

---

## 1. Introduction & Vision

### 1.1 The Core Problem in Text-Based LLM RPGs
When Large Language Models (LLMs) act as Game Masters (GMs), narrators, or non-player characters (NPCs) in text-based Role-Playing Games (RPGs) inside front-end chat clients (such as JanitorAI, SillyTavern, or custom interfaces), they encounter several critical operational limitations:

1. **Dice Rolling Hallucinations:** LLMs are text prediction engines. When asked to roll a d20 or d100, they do not simulate physical randomness; instead, they select integers that mathematically align with a pleasant or highly probable narrative progression, leading to "fudged" rolls and lack of tension.
2. **Mathematical & State Slips:** LLMs struggle with precise mathematical calculations over long conversations. They frequently miscalculate remaining hit points (HP), gold accumulation, inventory weights, and attribute modifiers, resulting in state drift.
3. **Context Decay & Blowup:** As conversations grow, character sheets, quest progressions, and past events are slowly pushed out of the LLM's active attention window, leading to amnesia or exceeding token limits.
4. **Retry & Swipe State Corruption:** Modern RPG frontends allow players to "swipe" (retry) AI responses or edit past messages. If the proxy mutates game variables (e.g., deducting 15 HP for taking damage) and the user retries the turn to get a different description, a standard stateful system will double-deduct damage, leading to permanent state corruption.

### 1.2 The RABECCA Solution
**RABECCA (RPG Agent BEhind Chat Completion API)** is a stateful, middleware proxy designed to bridge frontend chat applications with LLM completion backends. RABECCA intercepts standard chat completions requests to:
* **Resolve the active session** and load the exact save-state representing the active story branch.
* **Orchestrate sub-agent nodes** that update story plans, summarize narrative history, and execute code sandboxes.
* **Expose secure, deterministic tools** (such as cryptographically secure dice-rolling and mathematical state mutators) to the LLM.
* **Inject compiled game states** directly into the system prompt context, ensuring the GM model has access to clean, non-drifted data at all times.
* **Isolate branching turns** using a cryptographic branching turn-key mechanism, making swipes and edits completely safe and self-healing.

### 1.3 Key Architectural Principles
* **Headless-First Design:** RABECCA is completely headless. It exposes standard OpenAI-compatible API endpoints. Except for its administrative Single Page Application (SPA), it operates silently and without manual configuration.
* **Zero-Configuration Onboarding:** For non-technical players, RABECCA resolves sessions automatically based on message histories and usernames, allowing players to simply point their chat clients at RABECCA's endpoints and play instantly.
* **Separation of Concerns:** Client processes are responsible for defining their own custom state structures. RABECCA core remains completely agnostic to the specific game systems, handling the sandbox lifecycle, tool execution, and orchestration flow generically.

---

## 2. System Architecture & Core Mechanics

### 2.1 Technical Block Flow & Components

```mermaid
graph TD
    %% Clients
    Silly[SillyTavern Client] --> |POST /v1/chat/completions| Proxy
    Janitor[JanitorAI Client] --> |POST /v1/chat/completions| Proxy
    Custom[Custom UI Clients] --> |POST /v1/chat/completions| Proxy

    %% Admin SPA
    Admin[Admin Panel SPA] <--> |OAuth PKCE Redirect & CRUD Admin API| Proxy

    %% RABECCA Proxy Core
    subgraph Proxy [RABECCA Proxy Engine]
        API[API Router / Auth Gateway] <--> Resolv[Session ID & Turn Key Resolver]
        Resolv <--> Core[Orchestration Engine / Langgraph Loop]
        Core <--> Sandbox[V8 / VM Sandbox Engine]
        Core <--> Storage[Abstract Storage Interface]
    end

    %% Sandbox and External
    Sandbox --> |Executes Code| Globals[Global Injections: roll_xdy, random_int, state]
    Core <--> |Dynamic Prompt Assembly| LLM[LLM Provider: OpenRouter / OpenAI / Gemini]
    
    %% Storage Engines
    Storage <--> FileStore[JSON File Store]
    Storage <--> SQLiteStore[SQLite Session-Sharded Store]
    Storage <--> PostgresStore[PostgreSQL Multi-Tenant Store]
```

### 2.2 Three-Element State Architecture with Metadata Tracking
To ensure that RABECCA can maintain structural gameplay and narrative tracking without cluttering LLM instructions or causing token bloat, each session save-state is divided into three distinct core elements and one internal metadata block:

| Component | Target Use Case | Structure | Exposure to Sandbox | Exposure to LLM Prompt |
| :--- | :--- | :--- | :--- | :--- |
| **`state`** | Dynamic, numeric, and structural game parameters (HP, gold, inventory, character attributes). | JSON Object | Read/Write (Two-Way Mutable Binding) | Serialized JSON block in system context |
| **`plan`** | Narrative checklist (active quests, NPC intentions, upcoming plot milestones). | JSON Array of objects | Read-Only | Serialized JSON roadmap list |
| **`summary`** | A rolling narrative compilation of historic storyline milestones. | Text String | Read-Only | Plaintext story background context |
| **`metadata`** | Orchestrator internal tracking parameters (e.g. `last_summary_turn`, `last_plan_turn`, `last_cleanup_turn`). | JSON Object | Hidden | Hidden |

#### Architectural Isolation of `hidden_state`
While previous prototypes included a core `hidden_state` block to store secret LLM-only parameters, **RABECCA core officially excludes `hidden_state`**. Instead, RABECCA core remains lightweight, expecting the client process or custom prompt system to define its own sub-properties (e.g. `state.secrets` or `state.gm_notes`) if they wish to track mechanics hidden from the player.

---

### 2.3 Session ID Resolution Hierarchy
When a client sends a completion request to `/v1/chat/completions`, RABECCA must identify the campaign. It resolves the unique `session_id` using a strict **4-level resolution hierarchy** (highest priority to lowest):

1. **Explicit Session ID (Level 1):**
   * Resolved if the request path contains a session prefix: `POST /v1/{session_id}/chat/completions`
   * Or if a query parameter is provided: `POST /v1/chat/completions?session_id={session_id}`
2. **Out-of-Character (OOC) Tag (Level 2):**
   * RABECCA scans the list of incoming messages from **newest to oldest**.
   * It runs a regular expression search for: `\[session:\s*([a-zA-Z0-9_\-]+)\]` (case-insensitive).
   * If matched, the captured group becomes the active `session_id`. This allows users to manually switch campaigns directly inside their chat interface at any point.
3. **Proxy Annotation (Level 3):**
   * RABECCA scans the message history from **newest to oldest** for assistant messages carrying metadata annotations.
   * It parses the text using: `\[proxy:.*?session=([^\s\]]+)` (case-insensitive).
   * If a matching block is resolved, that session ID is adopted.
4. **Assistant Suffix Hash + Username Hash (Level 4 - Fallback):**
   * If no previous level resolves a session ID, RABECCA automatically constructs a stable, unique session identifier by concatenating two cryptographic fragments:
     * **First Assistant Suffix Hash:** RABECCA searches for the first assistant message (the character's greeting/opening message). It strips any active proxy annotations and matches all non-whitespace text. It extracts the last 300 characters of this text and computes its 16-character MD5 hash.
     * **Username Hash:** RABECCA searches for the last `user` message. Chat clients like JanitorAI prefix messages with the active persona name (e.g., `"Shan Yu: I draw my weapon"`). RABECCA matches the pattern `^([^:\n]{1,64}):\s` on the first line to extract the username (e.g. `"Shan Yu"`). It computes its 16-character MD5 hash.
     * **Combined Identifier Format:** `{assistant_suffix_hash}__{username_hash}`. This ensures that different characters or different users playing with the same character cards are automatically routed to completely isolated, independent sessions with zero manual configuration.

---

### 2.4 Turn Key Isolation

To isolate distinct turns and support branching (such as regeneration or "swipes"), RABECCA uses a unique **Turn Key** to identify the conversation's active state save-point.

#### 2.4.1 Turn Key Generation Formula
The `turn_key` is a 24-character lowercase hexadecimal hash computed from the session ID and the active request's system epoch time in milliseconds. It does not rely on message content, ensuring fast generation independent of chat history edits:

$$\text{turn\_key} = \text{SHA-256}\big(\text{session\_id} + \text{"\textbackslash 0"} + \text{request\_epoch\_timestamp\_ms}\big).substring(0, 24)$$

* **`session_id`**: The resolved session identifier.
* **`request_epoch_timestamp_ms`**: The current system time in milliseconds at the time the completion request is received (e.g. `Date.now().toString()`).
* **`\0`**: The null character (`NUL`) acting as a delimiter.

```
Incoming Request Payload ──► [Resolve Session ID]
                                      │
                                      ▼
             Get Current Request Epoch Time (Milliseconds)
                                      │
                                      ▼
             Compute SHA-256 with NUL delimiter
                                      │
                                      ▼
                     Extract first 24 characters ──► turn_key
```

#### 2.4.2 State Rehydration & LRU Cache Eviction
Before RABECCA runs the agent loop for the current turn, it performs **State Rehydration**:
1. It searches backwards through the messages list for the most recent assistant message carrying a proxy annotation block.
2. It extracts the `prev_turn_key` using the pattern: `\[proxy:.*?turn=([a-f0-9]{24})` (case-insensitive).
3. **Cache Hit:** RABECCA queries the storage layer for the state corresponding to `prev_turn_key`. If found, all elements of that saved state (`state`, `plan`, `summary`, `metadata`) are loaded as the `before` state of the current turn.
4. **Cache Miss / Cold Start:** If `prev_turn_key` is missing or not found in storage, RABECCA performs a cold start, fallback-migrating to an empty state: `{"state": {}, "plan": [], "summary": ""}` and empty metadata.
5. **State Commit:** Once the turn completes and a new assistant message is generated, the resulting `after` state (and any updated orchestrator `metadata`) is saved in the database indexed under the current turn's `turn_key`.
6. **LRU Eviction:** To prevent infinite storage growth, RABECCA enforces an LRU capacity limit (`num_states_to_track` / `max_size`, defaulting to 32). Once exceeded, the oldest turns for the session are deleted from storage.

#### 2.4.3 Message Annotation & Downstream Stripping
To ensure the client process transmits the turn context back to the server in subsequent API requests, RABECCA appends a plain-text annotation block to the top of the generated assistant response:

```text
[proxy: session={session_id} turn={turn_key}]

{actual assistant response text}
```

**Downstream Stripping constraint:** When RABECCA receives an API request, it **must** strip all `[proxy: ...]` annotation blocks (along with any trailing newlines) from *all* messages in the payload before forwarding them to the actual LLM completion endpoints. This prevents the LLM from seeing the metadata, avoiding hallucinations, formatting slips, or repeating the metadata block back in its chat response.

---

## 3. Code Execution Sandbox Engine

RABECCA runs arbitrary JavaScript code blocks generated by the LLM during tool calls to perform math, track rules, and calculate random parameters securely.

### 3.1 Node.js `node:vm` Execution with Two-Way Mutable Binding
In standard Node.js (Local Developer and Electron environments), RABECCA utilizes the built-in `node:vm` module to run scripts in a highly isolated, lightweight context. 

To achieve **Two-Way Mutable Binding**, the `state` object is passed directly into the VM context. Because JS objects inside Node.js are passed by reference, any modifications made by the sandboxed code to the properties of the global `state` object are mutated in-place and are immediately accessible back in the host Node.js runtime upon execution completion.

#### Reference Implementation Concept:
```typescript
import vm from 'node:vm';
import crypto from 'crypto';

export interface SandboxResult {
  updatedState: Record<string, any>;
  logs: string[];
  exception?: string;
}

export function executeSandbox(
  code: string,
  initialState: Record<string, any>,
  timeoutMs: number = 2000
): SandboxResult {
  const logs: string[] = [];
  const stateCopy = JSON.parse(JSON.stringify(initialState));

  // Cryptographically secure helper roll function
  const roll_xdy = (x: number, y: number): number => {
    let total = 0;
    for (let i = 0; i < x; i++) {
      total += random_int(1, y);
    }
    return total;
  };

  // Secure integer helper
  const random_int = (min: number, max: number): number => {
    const range = max - min + 1;
    const bytesNeeded = Math.ceil(Math.log2(range) / 8);
    const maxVal = Math.pow(256, bytesNeeded);
    const buffer = crypto.randomBytes(bytesNeeded);
    let val = 0;
    for (let i = 0; i < bytesNeeded; i++) {
      val = (val << 8) + buffer[i];
    }
    if (val >= maxVal - (maxVal % range)) {
      return random_int(min, max); // Re-roll to eliminate modulo bias
    }
    return min + (val % range);
  };

  // Console redirection wrapper
  const sandboxedConsole = {
    log: (...args: any[]) => {
      logs.push(args.map(arg => {
        if (arg === null) return "null";
        if (arg === undefined) return "undefined";
        if (typeof arg === 'object') {
          try { return JSON.stringify(arg); } catch { return String(arg); }
        }
        return String(arg);
      }).join(' '));
    }
  };

  const contextObject = {
    state: stateCopy,
    roll_xdy,
    random_int,
    console: sandboxedConsole
  };

  const context = vm.createContext(contextObject);
  
  // Wrap code inside an IIFE to prevent variable leaks or local redeclarations of 'state'
  const wrappedCode = `
    (function() {
      try {
        ${code}
      } catch (e) {
        console.log("--- Sandbox Exception ---");
        console.log(e.stack || e.toString());
        throw e;
      }
    })();
  `;

  try {
    const script = new vm.Script(wrappedCode);
    script.runInContext(context, { timeout: timeoutMs });
    return {
      updatedState: contextObject.state,
      logs
    };
  } catch (err: any) {
    return {
      updatedState: initialState, // Rollback state on error
      logs: [...logs, `--- Execution Failed ---`, err.message],
      exception: err.message
    };
  }
}
```

### 3.2 Predefined Sandbox Functions
The sandbox globally injects two core mechanical helper functions:
1. `roll_xdy(x, y)`: Simulates rolling $x$ number of $y$-sided dice (e.g. `roll_xdy(3, 6)`). It must use cryptographically secure random numbers to compute the results.
2. `random_int(min, max)`: Generates a cryptographically secure random integer between `min` and `max` (inclusive), strictly removing modulo bias.

### 3.3 Safe Execution Constraints (State Guardrails)
To prevent LLM-generated code from consuming excessive memory, causing infinite loops, leaking host environment details, or bloating state payloads, the mutated `state` object must be validated against the following limits immediately after sandbox execution:
1. **Nesting Depth Limit:** The maximum depth of any nested object or array inside `state` must not exceed **4**.
2. **Width Limit:** The maximum number of keys in any sub-object, or elements in any sub-array, must not exceed **32**.
3. **String Length Limit:** The maximum length of any string value inside `state` must not exceed **80 characters**. This constraint is critical to prevent the LLM from writing narrative history, long logs, or story events inside the numeric state container.

### 3.4 Rollback and Error Propagation
If sandbox execution encounters a compilation error, a runtime syntax exception, a timeout, or violates any of the state guardrails:
* **The state mutations are entirely discarded.** The proxy restores the pre-execution version of `state`.
* The full exception message and execution log array are formatted and returned to the LLM as the tool call's response. This allows the LLM to learn from its syntax or rule mistake and try a corrected sandbox execution in its next iteration.

### 3.5 QuickJS WebAssembly Sandbox Strategy (Edge / Browser Environments)
When running RABECCA in client-side static environments (such as GitHub Pages) or strict serverless environments where `node:vm` is unavailable, RABECCA uses a compiled **QuickJS WebAssembly** virtual machine.
* The QuickJS engine is initialized inside a Web Worker.
* The `state` object and global helper functions are serialized and passed to the WebAssembly engine via JSON strings.
* Code execution is capped by counting WebAssembly execution cycles (or terminating the worker thread on timeout), ensuring robust protection against infinite loops in serverless host threads.

---

## 4. Agent Orchestration Graph

RABECCA replaces standard single-shot completions with a node-based state machine that handles plan updates, summary compilations, and state cleanups recursively.

### 4.1 Orchestration State Machine Flow

```mermaid
stateDiagram-v2
    [*] --> Start
    Start --> SummaryNode : If summary triggered & bundle_llm = false
    Start --> PlanNode : If plan triggered & bundle_llm = false
    Start --> CleanupNode : If cleanup triggered & bundle_llm = false
    Start --> LLMNode : Otherwise (or once standalone nodes finish)
    
    SummaryNode --> PlanNode : If plan triggered & bundle_llm = false
    SummaryNode --> LLMNode : Otherwise
    
    PlanNode --> CleanupNode : If cleanup triggered & bundle_llm = false
    PlanNode --> LLMNode : Otherwise
    
    CleanupNode --> LLMNode
    
    LLMNode --> ToolsNode : If LLM calls tools & budget remaining
    ToolsNode --> LLMNode
    
    LLMNode --> [*] : If no tool calls OR budget exhausted
```

#### Graph Node Definitions:
* **`SummaryNode`:** Triggers a dedicated background LLM call to compile and extend the rolling story summary.
* **`PlanNode`:** Triggers a background LLM call to review current progress and update the checklist roadmap.
* **`CleanupNode`:** Compiles a specialized script using an LLM to evaluate consistency rules (e.g. checking if gold balances are correct) and runs the sandbox to perform automated cleanup.
* **`LLMNode` (Main Roleplay):** Generates the primary narrative roleplay completion, dynamically injecting the updated state, summary, and plan into its system prompt.
* **`ToolsNode`:** Executes any tool calls requested by the LLM (e.g., executing code in the sandbox, rolling dice) and feeds the output back into the loop.

### 4.2 Recursive Tool-calling Budget
To prevent the model from entering an infinite loop of tool execution (which incurs high API costs and latency), the proxy tracks the `iteration_count` for each turn.
* The loop is capped at `max_iterations` (default: **5**).
* Each visit to the `LLMNode` increments the counter.
* If `iteration_count >= max_iterations`, the proxy restricts the model's output by hiding tool definitions from the completion call, forcing a final narrative text response.

---

### 4.3 Node Trigger Calculations
RABECCA executes `SummaryNode`, `PlanNode`, and `CleanupNode` based on two trigger types configured in the orchestration schema. To prevent simultaneous, expensive background LLM calls and ensure processing loads are staggered, RABECCA designs its scheduling equations from first-principles, anchoring all staggers relative to the planning cycle's origin (`PLAN_OFFSET`):

#### 1. Periodic Triggers (`trigger_type = "periodic"`)
Fires when the conversation reaches a specific turn count. Rather than scheduling turn thresholds independently, RABECCA staggers summarization and consistency cleanups relative to the shifted plan cycle by incorporating `PLAN_OFFSET` into all staggering equations. This guarantees that configured gaps are perfectly preserved regardless of how the planning start turn is shifted:

* **Plan trigger (`PLAN_OFFSET` and `PLAN_INTERVAL_TURNS`):**
  * Determines the baseline milestones of the gameplay loop.
  * If `PLAN_OFFSET > 0`: Plan fires if `turn_number >= PLAN_OFFSET` AND `(turn_number - PLAN_OFFSET) % PLAN_INTERVAL_TURNS === 0`.
  * If `PLAN_OFFSET === 0`: Plan fires at `turn_number === 1` (game start) and thereafter if `turn_number % PLAN_INTERVAL_TURNS === 0`.
* **Summary trigger (`PLAN_SUMMARY_GAP` and `SUMMARY_INTERVAL_TURNS`):**
  * Fires at a configured gap relative to the planning baseline to ensure narrative recaps stagger cleanly between plan updates.
  * Fires if `turn_number >= (PLAN_OFFSET + PLAN_SUMMARY_GAP)` AND `(turn_number - PLAN_OFFSET - PLAN_SUMMARY_GAP) % SUMMARY_INTERVAL_TURNS === 0`.
  * *Dry run verification:* If `PLAN_OFFSET = 3`, `PLAN_INTERVAL = 10`, `PLAN_SUMMARY_GAP = 5`, and `SUMMARY_INTERVAL = 10`, Plans fire on turns `[3, 13, 23, 33]`, and Summaries fire on turns `[8, 18, 28, 38]`, maintaining a perfect, staggered 5-turn gap.
* **Cleanup trigger (`PLAN_CLEANUP_GAP` and `CLEANUP_INTERVAL_TURNS`):**
  * Fires if `turn_number >= (PLAN_OFFSET + PLAN_CLEANUP_GAP)` AND `(turn_number - PLAN_OFFSET - PLAN_CLEANUP_GAP) % CLEANUP_INTERVAL_TURNS === 0`.
  * This offsets rules-consistency cleanups securely from both plan revisions and summary updates, completely eliminating turn concurrency overlaps.

#### 2. Disabled (`trigger_type = "disabled"`)
The node is completely deactivated and never runs in standalone mode.

---

### 4.4 LLM Prompt Bundling vs Standalone Nodes
To give users granular control over operational speed and financial efficiency, each sub-agent node can be executed in one of two modes:

#### Standalone Mode (`bundle_llm = false`):
RABECCA fires isolated, fast background LLM requests to update the plan or summary *before* invoking the main roleplay LLM. This is highly accurate and uses small, targeted instructions, but adds network latency.

#### Bundled Mode (`bundle_llm = true`):
RABECCA appends the planning, summarization, and cleanup instructions inside the primary roleplay's system prompt. It exposes specific tools (`update_plan`, `append_summary`, `execute_code_sandbox`) to the main roleplay call. The primary GM model is expected to handle these updates inline during the single roleplay turn. This drastically reduces API costs and network roundtrips.

---

### 4.5 LLM Function-Calling Tools Specification

To allow the LLM to interact with RABECCA's state containers and update game/narrative states, the proxy registers and exposes six core function-calling tools to the LLM completion API.

#### 1. `execute_code_sandbox(code: string)`
* **Description:** Executes a JavaScript code snippet inside the secure code execution sandbox to read or modify game metrics.
* **Parameters:**
  * `code`: A string containing the sandboxed JavaScript expression or block (e.g. `state.gold += 50; console.log("Gained gold");`).
* **Behavior:** Operates with Two-Way Mutable Binding. Post-execution, the mutated `state` is validated against RABECCA's strict nesting, width, and string length guardrails (see **Section 3.3**). On failure, changes are rolled back, and validation errors are returned as tool feedback.

#### 2. `roll_xdy(num_dice: number, num_sides: number)`
* **Description:** Programmatically rolls $x$ number of $y$-sided dice (e.g. `3d6`) and returns a readable breakdown of individual rolls and the final calculated total.
* **Parameters:**
  * `num_dice`: Integer ($x$) representing the number of dice to roll.
  * `num_sides`: Integer ($y$) representing the number of sides on each die.
* **Behavior:** Uses a cryptographically secure random number generator (CSPNG) to produce deterministic random integer arrays, ensuring fair and non-hallucinated dice results.

#### 3. `random_int(min_val: number, max_val: number)`
* **Description:** Returns a random integer $N$ such that $\text{min\_val} \le N \le \text{max\_val}$.
* **Parameters:**
  * `min_val`: Integer representing the inclusive lower boundary.
  * `max_val`: Integer representing the inclusive upper boundary.
* **Behavior:** Employs CSPNG with modulo bias elimination to return unbiased random coordinates, combat multipliers, or random loot table indexes.

#### 4. `update_plan(checklist: Array<any>)`
* **Description:** Completely overwrites and replaces the active narrative planning roadmap checklist for the session.
* **Parameters:**
  * `checklist`: An array of items where each element can be a plaintext string (which automatically defaults to status `"to-do"`) or a detailed structured dictionary matching the plan schema: `{ id: number | string, description: string, status: "to-do" | "in-progress" | "completed", remark?: string }`.
* **Behavior:**
  * Normalizes the array to structural objects containing `id`, `description`, `status`, and `remark`.
  * Persists the normalized array to the active session's `plan` state.
  * **Metadata Update:** Updates the orchestrator's tracking metadata: `metadata.last_plan_turn = current_turn` (this value is checked during trigger calculations as described in **Section 4.3**).

#### 5. `update_plan_status(updates: Array<{ id: number | string, status: string }>)`
* **Description:** Selectively updates the completion status of existing plan/checklist milestones by their unique `id` without modifying other checklist attributes.
* **Parameters:**
  * `updates`: A list of update instructions where each object contains the `id` of the target plan item and its new `status` string (e.g. `[{"id": 1, "status": "completed"}]`).
* **Behavior:**
  * Iterates through the active `plan` checklist array.
  * Maps and resolves the specified `id` (using conversion fallbacks, e.g. matching string IDs to integer indices or vice versa).
  * Mutates the item status in-place to `"to-do"`, `"in-progress"`, or `"completed"`.

#### 6. `append_summary(text: string)`
* **Description:** Appends a new narrative paragraph to the active story summary, detailing events that have occurred since the last summary checkpoint.
* **Parameters:**
  * `text`: Plaintext describing the story progression delta (recommended to target 200–300 words).
* **Behavior:**
  * Reads the session's active `summary` text.
  * If an existing summary is present, it formats and appends the new text separated by two newlines (`\n\n`); otherwise, it initializes the summary with the provided text.
  * **Metadata Update:** Updates the orchestrator's tracking metadata: `metadata.last_summary_turn = current_turn` (this value is checked during trigger calculations as described in **Section 4.3**).

---

#### 💡 Architectural Integration in Bundled vs Standalone Nodes
As specified in **Section 4.4**, the visibility and trigger flow of these tools depend on the configured execution mode:
* **Bundled Mode (`bundle_llm = true`):** When plan/summary triggers are active, the main roleplay LLM (`LLMNode`) is dynamically injected with tasks inside its system prompt instructing it to execute updates. The tools `update_plan`, `update_plan_status`, and `append_summary` are exposed directly in the OpenAI-compatible completion tool definitions. The LLM must call these tools inline during the main turn.
* **Standalone Mode (`bundle_llm = false`):** These narrative-pacing tools are hidden from the primary roleplay LLM call. Instead, standalone background orchestration nodes (`PlanNode` and `SummaryNode`) run targeted background LLM calls. RABECCA uses the outputs of these background calls to perform the full plan rewrite or summary append behind the scenes, programmatically writing the values directly to storage and updating the relevant `metadata` markers just as if the tools had been invoked.

---

## 5. LLM Integration & Prompt Design

### 5.1 Dynamic System Prompt Assembly
The system prompt passed to the main roleplay LLM is dynamically compiled by RABECCA on every single request. It is appended to the system instructions block, consisting of five core contextual segments:

```text
================================================================================
                               SYSTEM PROMPT BLOCK
================================================================================
[1. CORE STORY & ROLEPLAY INSTRUCTIONS]
(User-defined character details, narrative goals, and style guidelines)

[2. SYSTEM STATE MEMORY COMPARTMENTS]
Current Game State variables:
{state_json}

Current Narrative Summary:
{summary_plaintext}

Active Narrative Checklist / Plan:
{plan_json}

[3. STATE MUTATION RULES & SANDBOX EXPR SYNTAX]
To read or write numeric game parameters, you MUST call the tool 'execute_code_sandbox'.
- Your code runs in an isolated JS environment with access to a global mutable 'state' object.
- Modifying 'state' updates values permanently. Do not redeclare state (e.g. no 'const state = ...').
- You have access to: roll_xdy(x, y) and random_int(min, max).
- Restrictions: sub-properties cannot exceed depth of 4, width of 32, or string lengths > 80.

[4. RUNTIME BUDGET & ITERATION WARNING]
Remaining tool calling iterations for this turn: {rem_iterations} of {max_iterations}.
If remaining iterations is 0, do not make any further tool calls; compile your final response.

[5. SECRET NARRATIVE COMPLIANCE GUIDELINES]
Do not output raw json blocks in chat. Always weave results of dice rolls and mathematical 
calculations organically into the storytelling. Never expose raw code snippets to the user.
================================================================================
```

---

### 5.2 Deep-Reasoning Format Translation
Models with specialized structured reasoning capabilities (such as DeepSeek-R1, Gemini, or Claude Thinking) output their thoughts in isolated blocks before the final narrative response. To preserve and leverage these reasoning thoughts, RABECCA intercepts, extracts, and delivers them cleanly:
* **Downstream Delivery:** RABECCA parses the API response, extracts the reasoning block, and populates the `reasoning_content` field in the OpenAI-compatible response object or streams it as standard SSE chunks.
* **Provider Extensions:** RABECCA translates reasoning requests into the correct API format based on the selected LLM provider:
  * **OpenRouter:** Intercepts `include_reasoning: true` and passes `{ "extra_body": { "include_reasoning": true } }`.
  * **OpenAI:** Passes `{ "reasoning_effort": "medium" }`.
  * **Gemini:** Passes `{ "thinking_config": { "thinking_budget": -1 } }`.
  * **Anthropic:** Passes `{ "thinking": { "type": "enabled", "budget_tokens": 1024 } }`.

---

## 6. API Specifications

RABECCA core is completely headless and acts as a standard REST API gateway. All API calls require authentication via the header: `Authorization: Bearer <RPG_AGENT_PROXY_KEY>`.

### 6.1 Chat Completions API
* **Endpoint:** `POST /v1/chat/completions` or `POST /v1/{session_id}/chat/completions`
* **Payload:** Standard OpenAI Chat Completions payload.

#### Server-Sent Events (SSE) Streaming Response
When `stream: true` is set, RABECCA processes the graph, executes tools, and streams the final narrative.
* **Annotation Header Injection:** RABECCA **must** inject the `[proxy: session=... turn=...]` annotation block as the **first SSE chunk** (`data: {"choices":[{"delta":{"content":"[proxy: ...]\n\n"}}]}`) immediately when the stream initiates.
* All subsequent stream chunks output the raw narrative text generated by the model.

---

### 6.2 Admin CRUD API

#### 1. List Sessions
* **Method/Path:** `GET /v1/sessions`
* **Response:**
  ```json
  {
    "sessions": ["campaign_01", "my-dd-world"],
    "count": 2
  }
  ```

#### 2. Get Session Details
* **Method/Path:** `GET /v1/sessions/{session_id}`
* **Response:** Returns current state and full turn history:
  ```json
  {
    "session_id": "campaign_01",
    "current_state": {
      "state": { "hp": 100, "gold": 50 },
      "plan": [ { "id": 1, "description": "Defeat dragon", "status": "to-do" } ],
      "summary": "The heroes gathered at the tavern."
    },
    "metadata": { "last_summary_turn": 5, "last_plan_turn": 5 },
    "turns": [
      {
        "turn_key": "9f83a4bd...",
        "before": { "state": { "hp": 100, "gold": 0 } },
        "after": { "state": { "hp": 100, "gold": 50 } }
      }
    ]
  }
  ```

#### 3. Reset Session History
* **Method/Path:** `POST /v1/sessions/{session_id}/reset`
* **Description:** Wipes all turns and history for the session, retaining the session container.

#### 4. Delete Session
* **Method/Path:** `DELETE /v1/sessions/{session_id}`
* **Description:** Completely purges the session data from the database.

#### 5. Export Session
* **Method/Path:** `GET /v1/sessions/{session_id}/export`
* **Response:** Returns the raw JSON dump of the session turns dictionary.

#### 6. Import Session
* **Method/Path:** `POST /v1/sessions/{session_id}/import`
* **Body:** The raw turns dictionary JSON object.
* **Description:** Validates structure, normalizes elements, and restores session history.

#### 7. Get System Status
* **Method/Path:** `GET /v1/status`
* **Response:** Performance metrics, sandbox engines, active session count, and system configurations.

---

### 6.3 LLM Connection Profiles & OAuth PKCE Authentication Flow

RABECCA resolves upstream LLM credentials through named **Connection Profiles**, managed via the admin dashboard or REST API. Each profile has a **provider kind**; kinds are implemented using a Strategy + Registry pattern (`src/llm/providers/`), so new credential sources can be added without touching chat or orchestration code.

#### Provider Kinds
| Kind | Purpose | Credentials |
|---|---|---|
| `preset` | Provider-specific setup (Google Gemini, OpenAI, Anthropic…) | API key; base URL pre-filled by preset |
| `custom` | Custom OpenAI-compatible endpoint (localhost LLMs, OpenRouter-by-key…) | User-supplied base URL + API key |
| `openrouter-oauth` | OpenRouter via PKCE OAuth flow | Access token obtained via OAuth, stored in the profile |
| `rabecca-credit` | Rabecca-hosted OpenRouter via credits (cloud) | **Stub** — tenancy/metering owned by the separate billing project |

#### Profile & OAuth Endpoints
* `GET /v1/providers` — list provider kinds, OAuth support flags, and presets.
* `GET /v1/profiles` / `POST /v1/profiles` / `PATCH /v1/profiles/:id` / `DELETE /v1/profiles/:id` — profile CRUD. Secrets (`api_key`, `access_token`) are redacted in all responses (`••••••••` + `*_present` flags).
* `POST /v1/profiles/:id/activate` — mark the profile used for subsequent chat requests.
* `GET /oauth/:profileId/login` — begin PKCE (OAuth-capable kinds only): generates verifier/challenge, encodes the profile id into `state`, redirects to OpenRouter.
* `GET /oauth/openrouter/callback` — exchanges code + verifier for the access token and stores it **in the profile record** (audit field `lastAuthAt` updated).

#### Credential Resolution & Auditing
* Per chat request, the active profile's provider resolves `{ apiKey, baseUrl }` and a fresh `LLMClient` is constructed. Profile usage is audited via `lastUsedAt`; OAuth authentications via `lastAuthAt`. Credential-resolution events are logged with profile id and kind only — **never the key material**.
* **Fallback:** when no profiles exist, `RABECCA_UPSTREAM_KEY` (or, failing that, `RPG_AGENT_PROXY_KEY`) acts as an implicit `custom` profile against `llm.base_url`. `RPG_AGENT_PROXY_KEY` is now strictly the proxy/admin auth key; the server warns if the two keys are equal.
* Profiles are stored in `<storage_dir>/profiles.json` (plaintext at rest in this pass — Electron `safeStorage` encryption is a planned decorator over the profile store).

---

## 7. Storage Abstraction Layer

To ensure database independence, RABECCA implements a unified Abstract Storage Interface. Adding a new database system is as simple as extending this class.

### 7.1 Abstract Storage Interface (TypeScript)
```typescript
export interface StateBundle {
  state: Record<string, any>;
  plan: Array<Record<string, any>>;
  summary: string;
}

export interface SessionMetadata {
  last_summary_turn: number;
  last_plan_turn: number;
  last_cleanup_turn: number;
  [key: string]: any;
}

export abstract class BaseSessionStorage {
  protected session_id: string;
  protected max_size: number;

  constructor(session_id: string, max_size: number = 32) {
    this.session_id = session_id;
    this.max_size = max_size;
  }

  /**
   * Retrieves the 'after' state of the previous turn.
   * If turn key is not found, throws a KeyError. If key is null, returns empty state structure.
   */
  abstract getBeforeState(prev_turn_key: string | null): Promise<StateBundle>;

  /**
   * Persists a completed turn's state, automatically pruning oldest turns to enforce max_size.
   */
  abstract saveTurn(
    turn_key: string,
    before_state: StateBundle,
    after_state: StateBundle,
    metadata: SessionMetadata
  ): Promise<void>;

  /**
   * Wipes history of the session while keeping the session record itself.
   */
  abstract reset(): Promise<void>;

  /**
   * Completely deletes the session storage container.
   */
  abstract delete(): Promise<void>;

  /**
   * Imports raw state history data, validating and normalising its structure.
   */
  abstract importData(data: Record<string, any>): Promise<void>;

  /**
   * Returns the raw turn dictionary (turn_key -> { before, after, metadata }).
   */
  abstract getAllTurns(): Promise<Record<string, any>>;

  /**
   * Static/Class method to list all session IDs present in the storage medium.
   */
  static listSessions(storageConfig?: any): Promise<string[]> {
    throw new Error("Static listSessions method must be implemented by concrete subclass");
  }
}
```

---

### 7.2 Storage Engine 1: JSON File-backed Storage
Designed for local development and tech-savvy users running RABECCA locally.
* **Storage Structure:** Saves each session as an individual, human-readable `<session_id>.json` file in a dedicated `data/states` directory.
* **Pruning Logic:** Loads the JSON object into memory, appends the new turn, slices the dictionary keys to maintain the `max_size` limit (removing the oldest entry), and writes the file back atomically using temp files to prevent corruption.

---

### 7.3 Storage Engine 2: SQLite Sharded Storage
Designed specifically for desktop clients and Electron environments.
* **File Sharding Architecture:** Rather than using a single database file, RABECCA shards storage at the **file level: one `.db` file per session/campaign** (e.g. `data/states/{session_id}.db`).
* **Benefits:** This provides absolute database isolation. Players can effortlessly delete, back up, copy, or email a single `.db` file to share their entire RPG campaign history.
* **Schema Definition (contained in each sharded database):**
  ```sql
  CREATE TABLE IF NOT EXISTS session_turns (
      turn_key VARCHAR(24) NOT NULL PRIMARY KEY,
      before_state TEXT NOT NULL,       -- JSON stringified
      after_state TEXT NOT NULL,        -- JSON stringified
      metadata TEXT NOT NULL,           -- JSON stringified
      accessed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_accessed_at ON session_turns(accessed_at DESC);
  ```
* **Pruning Logic:** Upon saving a turn, RABECCA executes a sub-query to delete rows where `turn_key` is not in the top `max_size` turns ordered by `accessed_at`.

---

### 7.4 Storage Engine 3: PostgreSQL Multi-Tenant Storage
Designed for scalable cloud deployments (GCP + Neon).
* **Multi-Tenant Schema:** Uses a single, centralized database table with robust indexing:
  ```sql
  CREATE TABLE IF NOT EXISTS session_turns (
      session_id VARCHAR(255) NOT NULL,
      turn_key VARCHAR(24) NOT NULL,
      before_state JSONB NOT NULL,
      after_state JSONB NOT NULL,
      metadata JSONB NOT NULL,
      accessed_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (session_id, turn_key)
  );

  -- Index optimized for fast history fetching and LRU pruning scans
  CREATE INDEX IF NOT EXISTS idx_session_turns_accessed 
  ON session_turns (session_id, accessed_at DESC);
  ```
* **Connection Pooling:** Connects to the serverless Neon PostgreSQL cluster using standard pools (e.g., `pg` pool) configured with connection limits and quick idle termination, keeping costs minimal in serverless Cloud Run scaling environments.

---

## 8. Admin Panel Single Page Application (SPA)

The RABECCA proxy serves a modern, administrative dashboard from its root directory (`/`). This interface is designed for real-time diagnostic monitoring and session editing.

### 8.1 Functional Requirements
* **Authentication Gateway:** Prompts for the `RPG_AGENT_PROXY_KEY` upon first load, securely storing it in the browser's `localStorage` to authorize subsequent API requests.
* **OpenRouter PKCE Assistant:** Features a prominent "Authenticate with OpenRouter" portal, guiding the user through the PKCE flow and logging them in.
* **Sessions Sidebar:** Displays a live, searchable index of all active sessions, showing the count of turns and last-active timestamps.
* **Credential Copyboard:** Exposes quick copy buttons for:
  * The local API address (`http://localhost:3000/v1`)
  * The Bearer token/key (masked with a visibility toggle).
* **Interactive Session Inspector:**
  * **Visual State Viewer:** Formats the active session's `state` object into a beautifully color-coded JSON tree.
  * **Story Progression Viewer:** Displays the plaintext `summary` block and renders the `plan` checklist as a visual checklist (complete with status checkboxes: to-do, in-progress, completed).
  * **Turn-by-Turn Auditor:** Displays an expandable timeline of past turns. Clicking a turn reveals a side-by-side comparative diff of how the `state` mutated before and after that specific turn was executed.
  * **CRUD Operations:** Exposes buttons to **Reset**, **Delete**, or **Export** the active session, or drag-and-drop a JSON file to **Import** a prior campaign state.

---

### 8.2 UI Wireframe & Styling Guidelines
The admin dashboard should adopt a clean, dark-mode styling (reminiscent of modern code editors) using clean monospace typography for technical states.

```
+------------------------------------------------------------------------------------+
| [RABECCA Admin Dashboard]                      Proxy Status: [OK]  Sandbox: [VM/V8]|
+------------------------------------+-----------------------------------------------+
| SESSIONS                           | SESSION: campaign_01                          |
| [ Search Sessions...       ]       +-------------------+---------------------------+
|                                    | [1. Current State]| [2. Story Summary & Plan] |
| * campaign_01     (12 turns, 1m)   | {                 |                           |
|   my-dd-world     (45 turns, 2h)   |   "hp": 85,       | Summary:                  |
|   solo-cyberpunk  (2 turns,  1d)   |   "gold": 120,    | The party entered the dark|
|                                    |   "level": 3      | cavern and met the goblin.|
|                                    | }                 |                           |
|                                    |                   | Plan:                     |
|                                    |                   | [x] Find cave entry       |
|                                    |                   | [/] Defeat cavern boss    |
|                                    |                   | [ ] Collect dragon egg    |
+------------------------------------+-------------------+---------------------------+
| CREDENTIALS                        | [3. Turn History Timeline]                    |
| API URL: [ http://localhost:3000 ] | > Turn key: 9f83a4bd... (Gained 50 gold)      |
| Bearer:  [ *************    ] (eye)| > Turn key: 3a2c51fd... (Lost 15 HP)          |
|                                    |   [Before State]        | [After State]       |
| [ Authenticate with OpenRouter ]   |   "hp": 100             | "hp": 85            |
+------------------------------------+-----------------------------------------------+
| Danger Zone:  [ RESET SESSION ]  [ DELETE SESSION ]  [ EXPORT JSON ] [ IMPORT JSON]|
+------------------------------------------------------------------------------------+
```

---

## 9. Build Targets & Production Delivery

RABECCA is engineered to deploy across three highly distinct delivery environments, utilizing target-specific modules.

### 9.1 Build Target 1: Vanilla Node/npm Local
* **Target Audience:** Developers, system administrators, and self-hosting enthusiasts.
* **Tech Stack:** Node.js (v18+), TypeScript, Express/Fastify framework, and standard NPM package management.
* **Storage Engine:** Default is **JSON File-backed Storage** saving states to the local folder `./data/states`, or SQLite.
* **Sandbox Engine:** Standard **`node:vm`** execution.

---

### 9.2 Build Target 2: Electron Desktop App
* **Target Audience:** General desktop players seeking a simple, installation-free offline experience.
* **Architecural Pipeline:**
  * **Main Process (Node.js backend):** `electron/main.ts` spins up the local RABECCA proxy server on `127.0.0.1` with an ephemeral port. It handles database persistence, executes sandbox calculations via `node:vm`, and orchestrates LLM API calls. A per-install proxy key is generated and stored in the userData directory (mode `0600`) on first run. A single-instance lock prevents duplicate servers.
  * **Renderer Process (Chromium UI):** a `BrowserWindow` loads the admin SPA from the local server. `electron/preload.ts` exposes a minimal, context-isolated bridge (`window.rabecca`) with platform/version metadata only.
* **Build & Packaging:** `npm run electron:build` compiles `src/` (tsc → `dist/`) and `electron/` (→ `dist-electron/`). `npm run electron:dist:{win,mac,linux}` packages cross-platform installers via **electron-builder** (NSIS / DMG / deb+AppImage; output in `release/`). Native modules (`better-sqlite3`) are rebuilt for the Electron ABI (`npmRebuild: true`).
* **Storage Engine:** **SQLite Sharded Storage** (one `.db` file per session) saved in the OS application data path (`app.getPath('userData')/states`); connection profiles in `userData/states/profiles.json`.
* **Secure Keyring (planned):** Electron's `safeStorage` API will encrypt profile credentials using OS-native credential vaults (Windows Credential Manager / macOS Keychain). The profile store is designed to accept an encrypting decorator without interface changes.

---

### 9.3 Build Target 3: GCP Cloud Run + Neon Cloud Deployment
* **Target Audience:** Mobile-first players utilizing cloud-hosted clients (such as JanitorAI) requiring a high-availability, highly scalable proxy.
* **Architectural Pipeline:**
  * **Dockerized Microservice:** RABECCA is packaged as a Docker container running Hono or Fastify and deployed on **Google Cloud Run**. The container automatically scales down to zero when inactive, keeping hosting costs non-existent.
  * **Multi-Tenant Gateway:** Validates custom proxy keys, verifies rate-limits, and isolates user sessions securely.
* **Storage Engine:** **PostgreSQL Multi-Tenant Storage** connecting to a serverless **Neon PostgreSQL** database. It utilizes pooled connections for lightning-fast edge queries.
* **OAuth Infrastructure:** Operates redirect endpoints (`/oauth/:profileId/login` and `/oauth/openrouter/callback`) to securely fetch and store OpenRouter keys in connection profiles. In the cloud target, profile storage moves to PostgreSQL and the `rabecca-credit` provider kind (currently a stub) will route requests through the Rabecca gateway — tenant identity, metering, and credit billing are owned by the separate billing project.

---

### 9.4 Future Roadmap: RAG Vector Tooling Interface
In future releases, RABECCA will introduce a native **RAG (Retrieval-Augmented Generation)** search tool to allow the LLM to search through extensive world lorebooks, character journals, and rules databases:
* **Storage abstraction extension:** The `BaseSessionStorage` will be expanded to define interfaces for storing, index-scanning, and deleting vector embedding indices.
* **In-Memory/Local Vector Database:** The local Node.js and Electron targets will utilize lightweight, embedded vector search modules (such as `hnswlib-node` or simple cosine-similarity matrix comparisons on raw floating-point arrays).
* **Cloud Vector Storage:** The GCP + Neon cloud target will leverage Neon's **`pgvector`** extension, enabling ultra-fast cosine similarity vector searches directly inside SQL queries.

---

## 10. Sensible Default Configurations

The operational parameters are managed using a central yaml file (`configs.yaml`). The following default settings provide a highly optimized balance of narrative pacing and resource usage:

```yaml
# ==============================================================================
# RABECCA System Configuration Defaults
# ==============================================================================

session:
  # Number of turn-history states retained per campaign (autosave slots)
  num_states_to_track: 32
  # Default directory path for JSON storage (if using file engine)
  storage_dir: "data/states"

sandbox:
  # Max execution time (seconds) for sandbox script execution
  timeout_seconds: 5.0

orchestration:
  # Maximum tool call loops allowed inside a single message turn
  max_iterations: 5

  # Standalone or inline LLM orchestration parameters
  plan:
    trigger_type: "periodic"
    interval_turns: 10
    plan_offset: 0
    # True makes the main roleplay LLM perform planning tasks via tools inline
    bundle_llm: true
    llm:
      model: "google/gemini-2.5-flash"
      base_url: "https://openrouter.ai/api/v1/chat/completions"
      temperature: 0.2

  summary:
    trigger_type: "periodic"
    interval_turns: 10
    plan_summary_gap: 5
    bundle_llm: true
    summary_target_words: 250
    llm:
      model: "google/gemini-2.5-flash"
      base_url: "https://openrouter.ai/api/v1/chat/completions"
      temperature: 0.3

  cleanup:
    trigger_type: "periodic"
    interval_turns: 15
    plan_cleanup_gap: 7
    bundle_llm: false # Cleanups run in dedicated isolated nodes for safety
    llm:
      model: "google/gemini-2.5-flash"
      base_url: "https://openrouter.ai/api/v1/chat/completions"
      temperature: 0.1

llm:
  # Fallback model used if the chat client does not request a specific model
  default_model: "google/gemini-2.5-flash"
  base_url: "https://openrouter.ai/api/v1/chat/completions"
  include_reasoning: true
  reasoning_format: "Open-Router"
