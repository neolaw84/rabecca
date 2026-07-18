import { GraphConfig, GameState, LlmToolCall, NodeTriggerResult } from "./types.js";

// ---------------------------------------------------------------------------
// Node Types
// ---------------------------------------------------------------------------

export type NodeType = "start" | "summary" | "plan" | "cleanup" | "llm" | "tools" | "end";

// ---------------------------------------------------------------------------
// Graph State
// ---------------------------------------------------------------------------

/**
 * Tracks the full mutable state of a single graph execution turn.
 *
 * The executor mutates this object across the orchestration loop:
 *   start → [summary] → [plan] → [cleanup] → llm ⇄ tools → end
 */
export interface GraphState {
  /** The node the graph is currently at. */
  currentNode: NodeType;
  /** The 1-indexed turn number (incremented per user message). Used for periodic triggers. */
  turnNumber: number;
  /** Number of LLM iterations consumed in this turn (capped at GraphConfig.maxIterations). */
  iterationsUsed: number;
  /** The live game state that nodes may read or mutate. */
  gameState: GameState;
  /** Pending tool calls from the last LLM response. Empty array means no tool calls. */
  pendingToolCalls: LlmToolCall[];
  /**
   * Flags tracking whether each standalone node has already been visited in this turn.
   * Once visited, a node will not be re-entered even if its interval fires again.
   */
  visited: {
    summary: boolean;
    plan: boolean;
    cleanup: boolean;
  };
  /**
   * Whether each task was fired as bundled (injected into the LLM system prompt)
   * rather than as a standalone preprocessing node.
   */
  bundled: {
    summary: boolean;
    plan: boolean;
    cleanup: boolean;
  };
}

// ---------------------------------------------------------------------------
// Graph Orchestrator
// ---------------------------------------------------------------------------

/**
 * Pure state-machine router for the RABECCA orchestration graph.
 *
 * The GraphOrchestrator is responsible for:
 * - Deciding which node to transition to based on current GraphState.
 * - Determining per-turn trigger decisions for summary, plan, and cleanup nodes.
 * - Enforcing the maxIterations budget cap.
 *
 * It is deliberately stateless — all mutable execution context is in GraphState.
 * Concrete node logic (LLM calls, sandbox execution) belongs in engine.ts.
 */
export class GraphOrchestrator {
  private config: GraphConfig;

  constructor(config: GraphConfig) {
    this.config = config;
  }

  /**
   * Returns true if the current iteration is the last one allowed this turn.
   *
   * When true, the engine MUST:
   * - Call the LLM without any tools bound (omit the `tools` parameter).
   * - Strip bundled task instruction blocks from the system prompt.
   * This forces the LLM to produce a clean dialogue-only final response.
   */
  public isFinalIteration(state: GraphState): boolean {
    return state.iterationsUsed >= this.config.maxIterations - 1;
  }

  /**
   * Evaluates the trigger decision for a periodic node in the current turn.
   *
   * Staggered trigger formulas (designed so nodes never fire on the same turn
   * when all three share the same interval):
   *   - plan:    (turnNumber - 1) % interval === 0  → fires at T=1, N+1, 2N+1...
   *   - summary: (turnNumber + 1) % interval === 0  → fires at T=N-1, 2N-1...
   *   - cleanup: turnNumber % interval === 0         → fires at T=N, 2N...
   *
   * Returns `fires: false` if interval <= 0 (disabled) or turnNumber <= 0 (invalid).
   *
   * Per-task bundleLlm:
   *   isStandalone = !this.config.bundleLlm[task]
   *   If bundled, the task fires but routes through the main LLM prompt instead.
   */
  public evaluateTrigger(
    task: "summary" | "plan" | "cleanup",
    turnNumber: number
  ): NodeTriggerResult {
    const interval = this.config.periodicIntervals[task];
    if (interval <= 0 || turnNumber <= 0) {
      return { fires: false, isStandalone: false };
    }

    let fires: boolean;
    switch (task) {
      case "plan":
        fires = (turnNumber - 1) % interval === 0;
        break;
      case "summary":
        fires = (turnNumber + 1) % interval === 0;
        break;
      case "cleanup":
        fires = turnNumber % interval === 0;
        break;
    }

    if (!fires) {
      return { fires: false, isStandalone: false };
    }

    const isStandalone = !this.config.bundleLlm[task];
    return { fires: true, isStandalone };
  }

  /**
   * Determines the next node to transition to given the current GraphState.
   *
   * Routing rules:
   *
   * [start]:
   *   - If summary fires standalone and not yet visited → summary
   *   - Else if plan fires standalone and not yet visited → plan
   *   - Else if cleanup fires standalone and not yet visited → cleanup
   *   - Else → llm
   *
   * [summary]: marks visited, then checks plan → cleanup → llm
   * [plan]: marks visited, then checks cleanup → llm
   * [cleanup]: marks visited, then → llm
   *
   * [llm]:
   *   - If iterationsUsed >= maxIterations → end (budget exhausted)
   *   - Else if pendingToolCalls.length > 0 → tools
   *   - Else → end (LLM gave final answer)
   *
   * [tools]: → llm (always loops back)
   * [end] / default: → end
   */
  public nextNode(state: GraphState): NodeType {
    switch (state.currentNode) {
      case "start": {
        const summaryTrigger = this.evaluateTrigger("summary", state.turnNumber);
        if (summaryTrigger.isStandalone && !state.visited.summary) {
          return "summary";
        }
        const planTrigger = this.evaluateTrigger("plan", state.turnNumber);
        if (planTrigger.isStandalone && !state.visited.plan) {
          return "plan";
        }
        const cleanupTrigger = this.evaluateTrigger("cleanup", state.turnNumber);
        if (cleanupTrigger.isStandalone && !state.visited.cleanup) {
          return "cleanup";
        }
        return "llm";
      }

      case "summary": {
        state.visited.summary = true;
        const planTrigger = this.evaluateTrigger("plan", state.turnNumber);
        if (planTrigger.isStandalone && !state.visited.plan) {
          return "plan";
        }
        const cleanupTrigger = this.evaluateTrigger("cleanup", state.turnNumber);
        if (cleanupTrigger.isStandalone && !state.visited.cleanup) {
          return "cleanup";
        }
        return "llm";
      }

      case "plan": {
        state.visited.plan = true;
        const cleanupTrigger = this.evaluateTrigger("cleanup", state.turnNumber);
        if (cleanupTrigger.isStandalone && !state.visited.cleanup) {
          return "cleanup";
        }
        return "llm";
      }

      case "cleanup": {
        state.visited.cleanup = true;
        return "llm";
      }

      case "llm": {
        if (state.iterationsUsed >= this.config.maxIterations) {
          return "end";
        }
        if (state.pendingToolCalls.length > 0) {
          return "tools";
        }
        return "end";
      }

      case "tools":
        return "llm";

      default:
        return "end";
    }
  }

  /**
   * Computes the full set of trigger decisions for a given turn number.
   * Useful for the engine to pre-calculate bundling flags at turn start.
   */
  public computeTurnTriggers(turnNumber: number): {
    summary: NodeTriggerResult;
    plan: NodeTriggerResult;
    cleanup: NodeTriggerResult;
  } {
    return {
      summary: this.evaluateTrigger("summary", turnNumber),
      plan: this.evaluateTrigger("plan", turnNumber),
      cleanup: this.evaluateTrigger("cleanup", turnNumber),
    };
  }

  /**
   * Creates an initial GraphState for a new turn.
   * Pre-computes bundled flags from trigger results so the engine
   * can assemble the system prompt with the correct task instructions.
   */
  public createInitialState(turnNumber: number, gameState: GameState): GraphState {
    const triggers = this.computeTurnTriggers(turnNumber);
    return {
      currentNode: "start",
      turnNumber,
      iterationsUsed: 0,
      gameState,
      pendingToolCalls: [],
      visited: {
        summary: false,
        plan: false,
        cleanup: false,
      },
      bundled: {
        summary: triggers.summary.fires && !triggers.summary.isStandalone,
        plan: triggers.plan.fires && !triggers.plan.isStandalone,
        cleanup: triggers.cleanup.fires && !triggers.cleanup.isStandalone,
      },
    };
  }
}
