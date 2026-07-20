/**
 * Abstract storage interface (Section 7).
 *
 * Defines the contract that all storage engines must implement.
 * RABECCA core remains completely agnostic to the specific database system.
 */

import type { StateBundle, SessionMetadata, TurnRecord, PlanItem, PlanStatus } from "../types/session.js";

export abstract class BaseSessionStorage {
  protected sessionId: string;
  protected maxSize: number;

  constructor(sessionId: string, maxSize: number = 32) {
    this.sessionId = sessionId;
    this.maxSize = maxSize;
  }

  /**
   * Retrieve the 'after' state of the previous turn.
   * If `prevTurnKey` is null, returns an empty state bundle (cold start).
   * If `prevTurnKey` is not found, throws an error.
   */
  abstract getBeforeState(prevTurnKey: string | null): Promise<StateBundle>;

  /**
   * Persist a completed turn's state, pruning oldest turns to enforce maxSize.
   */
  abstract saveTurn(
    turnKey: string,
    beforeState: StateBundle,
    afterState: StateBundle,
    metadata: SessionMetadata,
  ): Promise<void>;

  /**
   * Wipe all turn history while keeping the session container.
   */
  abstract reset(): Promise<void>;

  /**
   * Completely delete the session and its storage container.
   */
  abstract delete(): Promise<void>;

  /**
   * Import raw state history, validating and normalizing its structure.
   */
  abstract importData(data: Record<string, unknown>): Promise<void>;

  /**
   * Return all turns as a raw dictionary (turn_key → { before, after, metadata }).
   */
  abstract getAllTurns(): Promise<Record<string, TurnRecord>>;

  /**
   * List all session IDs present in the storage medium.
   * Static method — concrete subclasses must implement this.
   */
  static listSessions(_storageConfig?: unknown): Promise<string[]> {
    throw new Error("Static listSessions method must be implemented by concrete subclass");
  }
}

/**
 * Create an empty state bundle for cold starts.
 */
export function createEmptyState(): StateBundle {
  return {
    state: {},
    plan: [],
    summary: "",
  };
}

/**
 * Normalize a plan array to ensure all items have proper structure.
 * Strings are converted to objects with status "to-do".
 */
export function normalizePlan(rawPlan: unknown[]): PlanItem[] {
  return rawPlan.map((item, index) => {
    if (typeof item === "string") {
      return { id: index + 1, description: item, status: "to-do" as PlanStatus };
    }
    if (typeof item === "object" && item !== null) {
      const obj = item as Record<string, unknown>;
      return {
        id: (obj.id as number | string) ?? index + 1,
        description: (obj.description as string) ?? "",
        status: (obj.status as PlanStatus) ?? "to-do",
        ...(obj.remark !== undefined ? { remark: obj.remark as string } : {}),
      };
    }
    return { id: index + 1, description: String(item), status: "to-do" as PlanStatus };
  });
}
