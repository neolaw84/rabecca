# RABECCA Core Engine Development Plan

**Date:** July 16, 2026

This document outlines the step-by-step coding plan to fully implement and validate the business logic inside the `@rabecca/core` package. The plan is divided into 4 focused sessions.

---

## Session 1: Sandbox Interpreter Abstractions & Adapters

*   **Focus:** Define the sandbox boundary and run target environment JavaScript script execution on the game state objects.
*   **Tasks:**
    *   Solidify `SandboxInterpreter` and `SandboxConfig` interfaces in [types.ts](packages/core/src/types.ts).
    *   Refine [sandbox.ts](packages/core/src/sandbox.ts) to interface with these abstractions.
    *   Implement standard runtime constraints checks (nesting depth, object width, string value lengths).
    *   Write unit tests verifying that sandbox execution fails when constraints are violated and rolls back state.
*   **Deliverable:** A fully tested transactional state runner that accepts any platform sandbox adapter.

---

## 2. Session 2: The Node-Graph Execution Loop

*   **Focus:** Build the routing engine and state machine logic inside the graph.
*   **Tasks:**
    *   Enhance [graph.ts](packages/core/src/graph.ts) to manage state machine transitions.
    *   Implement the node execution flow: `start` $\rightarrow$ standalone periodic nodes (`summary`, `plan`, `cleanup`) $\rightarrow$ `llm` $\rightarrow$ `tools` $\rightarrow$ `llm` $\rightarrow$ `end`.
    *   Enforce recursion bounds (budget checks).
    *   Write tests validating node traversal sequences (e.g., verifying that if `bundleLlm` is active, it skips standalone nodes).
*   **Deliverable:** A functional state-machine router that drives turn orchestration.

---

## Session 3: The Orchestration Runner (`RabeccaCoreEngine`)

*   **Focus:** Tie all core elements (crypto, session, prompt, graph, sandbox) into a single orchestration class.
*   **Tasks:**
    *   Create a main engine class (e.g., `RabeccaCoreEngine` or `OrchestrationPipeline`) in a new file `packages/core/src/engine.ts`.
    *   Implement the request handler:
        1. Resolve session ID and current turn key.
        2. Identify the parent turn key and load its state via `StorageEngine.loadState`.
        3. Assemble the dynamic system prompt.
        4. Execute the Node Graph, calling the injected `LlmClient` and running tool calls in the sandbox.
        5. Persist the final state via `StorageEngine.saveState`.
        6. Append turn metadata annotations to the assistant response text.
    *   **Implement Architectural Specifications:**
        *   **Granular `bundleLlm` Toggles:** Refactor `GraphConfig` to separate `bundleLlm` into task-specific toggles: `bundleLlm.plan`, `bundleLlm.summary`, and `bundleLlm.cleanup`.
        *   **Staggered Periodic Triggers:** Update trigger calculations to match the staggered execution timeline:
            *   *Plan* runs at Turn 1 and every `interval * x + 1` turn (Formula: `(turnNumber - 1) % interval === 0`).
            *   *Summary* runs at Turn `interval * x - 1` (Formula: `(turnNumber + 1) % interval === 0`).
            *   *Cleanup* runs at Turn `interval * x` (Formula: `turnNumber % interval === 0`).
        *   **Budget Exhaustion Policy:** If `iterationsUsed` reaches `maxIterations`, invoke the LLM on the final call without any tools bound to the request (omitting the `tools` parameter) and strip the plan/summary/cleanup prompts to optimize tokens and force a dialogue-only output.
*   **Deliverable:** The complete `@rabecca/core` API surface, ready for consumer targets to import.

---

## Session 4: Turn Branching & Error Integration Testing

*   **Focus:** Edge-cases, branching scenarios, and error rollback.
*   **Tasks:**
    *   Write end-to-end integration tests using mock storage and mock LLM calls.
    *   **Swipe/Retry test:** Run a turn, record state changes, simulate a client swipe (resending the same input without the annotated assistant turn key), and verify the engine successfully rolls back to the previous save-state.
    *   **Sandbox Failure test:** Simulate the LLM executing syntax errors or boundary violations in a script, and verify that the engine rolls back variables and passes the error output back to the LLM.
    *   **Integration Verification of Specifications:**
        *   Verify that staggered periodic nodes trigger correctly across sequence boundaries (e.g., Turn 1, Turn 9, Turn 10, Turn 11).
        *   Verify that `maxIterations` budget exhaustion strips tools and task prompts, yielding a clean dialogue-only response.
*   **Deliverable:** 100% test coverage for the orchestrator, validating turn-key cryptographic isolation.

