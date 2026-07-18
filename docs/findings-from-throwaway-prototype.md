# Findings from Throwaway Python Prototype

This document aggregates the key findings, design patterns, prompt structures, and implementation specifications extracted from the throwaway Python prototype (`rpg-agent-behind-chat-completion`). These findings serve as the baseline blueprint for implementing the TypeScript port in `@rabecca/core` and target runtimes.

---

## 1. Core Architecture & Orchesration Flow

The Python prototype uses a **LangGraph-style execution state machine** to process each chat completion request. The flow splits processing into separate concerns:

```text
               [Request Start]
                      │
            Route Start Decision
           /          |          \
          ▼           ▼           ▼
      [Summary]    [Plan]     [Cleanup]  <-- Standalone Nodes (if not bundled)
          \           |          /
           ▼          ▼         ▼
                 [LLM Node]
                /          \
               ▼            ▼
            (Tool Calls?)  (No Tool Calls)
             /        \            \
            ▼          ▼            ▼
     [execute_code]  [RNG/Dice]   [End]
            \          /
             ▼        ▼
            [LLM Node]  <-- Loop until budget exhausted
```

### Key Elements:
*   **Orchestrator State (`AgentState`)**: Tracks message history (`messages`), current state objects (`rpg_state`), sandbox timeout bounds, and `iteration_count` to prevent infinite tool-calling loops.
*   **Decoupled Triggers**:
    *   Fires standalone or bundled nodes (`summary`, `plan`, `cleanup`) based on intervals or probabilities.
    *   Toggles *standalone* vs *bundled* logic using config fields (`PLAN_BUNDLE_LLM`, `SUMMARY_BUNDLE_LLM`, `CLEANUP_BUNDLE_LLM`).
    *   For example, if plan trigger is probabilistic or periodic, it either schedules a standalone preprocessing node (running a separate LLM call before the main character roleplay prompt) or bundles the task as a system command inside the main roleplay prompt.

---

## 2. Analysis of Prompt Design (`prompt_constants.py` & `prompts.py`)

The prompt engineering files are the core of the proxy's instruction-following capabilities.

### 2.1 Dynamic System Prompt Construction
The system instruction sent to the LLM is assembled dynamically using the `SYSTEM_INSTRUCTION_TEMPLATE` with the following key components:
1.  **Task Blocks**: Lists active tasks dynamically (e.g., `- Task 1 of 2: Call the update_plan tool...`, `- Task 2 of 2: Progress the story...`). This leverages modern instruction-following techniques by listing ordinal tasks.
2.  **Current Variables Block**: Formats the active game state:
    *   Public State (`state`) is rendered as a clean JSON block.
    *   Hidden State (`hidden_state`) is rendered as a JSON block with strict warning guidelines (never reveal raw hidden keys/values to the player; translate them into organic narrative description).
    *   Rolling summary and active plan array are injected directly.
3.  **Roleplay & Secrecy Guidelines**: Enforces hidden state privacy and advises the LLM on statelessness (must save variables to `state` or `hidden_state` to retain variables across turns).
4.  **Sandbox Syntax & Constraints**: Injects guidelines tailored to the code sandbox language engine:
    *   JavaScript/V8 rules: Direct property mutations (e.g., `state.hp -= 10`), no re-declaration of variables (e.g., no `let state = ...`), and no `return` statements.
    *   Nesting limits, width thresholds, and string length boundaries are explicitly printed to instruct the LLM's code generation behavior.
5.  **Remaining Budget Notice**: Alerts the LLM on remaining iterations, forcing final response generation if budget is near depletion.
6.  **H2 Instruction Blocks**: If a task is bundled, the system prompt appends full guidelines containing explicit instruction blocks (`## Updating Plan`, `## Creating Summary to Append`, `## Storage Cleanup Required`).

### 2.2 Middle-Out History Compression
To prevent context window blowup and token bloat from long chat histories, the prototype implements `middle_out_messages`.

> [!IMPORTANT]
> **Standalone Exclusivity**: In the prototype, this middle-out compression is applied **only** to the standalone (non-bundled) planning (`plan`) and summary (`summary`) nodes. The main roleplay/LLM node (`llm`) receives the full message history to maintain immediate narrative flow.

*   **Mechanism**: Retains the very first message (often the initial setup/scenario) and the most recent messages (determined by the turns since the last summary or plan update).
*   **Condensation**: Compresses the middle portion of the message history into a single System message placeholder:
    ```text
    {first_message_repr}

    <omitted for brevity>

    {last_prefix_message_repr}
    ```
*   This pattern ensures that the planning and summary LLM nodes only parse the specific segment of history that has occurred since their respective last updates, saving significant input tokens and focusing the extraction task.

---

## 3. Tool Suite & State Validation Constraints (`tools.py`)

The prototype exposes 6 primary tools to the LLM during orchestration:

| Tool Name | Arguments | Description |
| :--- | :--- | :--- |
| `execute_code_sandbox` | `code: str` | Executes code against the state objects. Supported parameters differ based on JS/V8 or Python engines. |
| `roll_xdy` | `num_dice: int, num_sides: int` | Generates a deterministic dice roll string (e.g., `"Rolled 2d6: [3, 5] = 8"`). |
| `random_int` | `min_val: int, max_val: int` | Returns a random integer between min and max inclusive. |
| `update_plan` | `checklist: list` | Overwrites the plan with a normalized list of tasks (normalizing schemas for `id`, `description`, `status`, `remark`). |
| `update_plan_status` | `updates: list[dict]` | Modifies specific plan items by mapping inputs to existing plan IDs (handling string/integer ID type coercion). |
| `append_summary` | `text: str` | Appends a text narrative block directly onto the rolling summary. |

### Sandbox Transaction Safety & Rollback:
When the LLM calls `execute_code_sandbox`:
1.  A deep clone of the pre-execution game state is taken.
2.  The code runs inside the sandbox with a strict execution timeout.
3.  Post-execution validation checks enforce constraints:
    *   **Nesting depth** (e.g., maximum depth of 4 levels).
    *   **Object/List width** (e.g., max 32 keys/elements).
    *   **String length** (e.g., max 80 characters for any string value).
4.  **Error Recovery**: If validation throws a `ValueError` or the script crashes, the original state is restored. The error message returned to the LLM explicitly contains:
    `Notice: You have wasted one tool call due to this validation failure. Please adjust your state modifications.`
    This provides self-correction instructions back to the agent.

---

## 4. Reasoning & Payload Configuration (`reasoning_formats.py`)

To invoke deep-reasoning and reasoning-capture models correctly, the prototype aggregates model parameters for major endpoints:

```python
REASONING_FORMATS = {
    "Open-Router": { "extra_body": { "include_reasoning": True } },
    "OpenAI": { "reasoning_effort": "medium" },
    "Gemini": { "extra_body": { "thinking_config": { "thinking_budget": -1 } } },
    "Anthropic": { "thinking": { "type": "enabled", "budget_tokens": 1024 } },
    "X.AI": { "reasoning_effort": "high" },
    "Z.AI": { "thinking": { "type": "enabled" }, "reasoning_effort": "max" },
    "DeepSeek": { "extra_body": { "thinking": { "type": "enabled" } } }
}
```

---

## 5. Streaming & Event Queue Architecture

The proxy supports real-time token streaming to client applications. During LLM execution, response chunks are categorized and queued:
1.  **Reasoning Chunks (`reasoning`)**: Captures thinking tokens emitted by models (like DeepSeek R1 or Gemini Thinking). These are streamed first or concurrently.
2.  **Tool Chunks (`tool_log`)**: Intercepts tool calls and streams tool execution logs (e.g., `Calling tool: execute_code_sandbox with args: ...`) to keep the user updated.
3.  **Content Chunks (`content`)**: Streams final assistant narrative output text chunks.

---

## 6. Action Items for TypeScript Core Port (`@rabecca/core`)

To align our TypeScript implementation with the verified patterns from the throwaway prototype:

1.  **Implement Middle-Out Logic**: Add a helper function matching `middle_out_messages` in core formatting helpers to handle message history truncation before prompt assembly.
2.  **System Prompt Customization**: Integrate the specific constants from `prompt_constants.py` into [prompt.ts](packages/core/src/prompt.ts), allowing dynamic task template compilation.
3.  **Add Shared Tools & Schemas**: Implement the shared tool definitions (`roll_xdy`, `random_int`, `update_plan`, `update_plan_status`, `append_summary`) in TypeScript to match parameter specifications.
4.  **Extend Sandbox Self-Correction Error**: Update the rollback validation catch block in [sandbox.ts](packages/core/src/sandbox.ts) to append the self-correction warning message to help the LLM correct its state updates in subsequent tool iterations.
