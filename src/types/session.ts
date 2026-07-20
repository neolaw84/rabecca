/**
 * Session state types for RABECCA's three-element architecture:
 * state (mutable game parameters), plan (narrative roadmap), summary (rolling narrative).
 */

/** Status values for individual plan items. */
export type PlanStatus = "to-do" | "in-progress" | "completed";

/** A single item in the narrative planning checklist. */
export interface PlanItem {
  id: number | string;
  description: string;
  status: PlanStatus;
  remark?: string;
}

/**
 * The three-element state bundle persisted per turn.
 *
 * - `state`: Dynamic, numeric, structural game parameters (HP, gold, inventory).
 * - `plan`: Narrative checklist of active quests and milestones.
 * - `summary`: Rolling narrative compilation of storyline history.
 */
export interface StateBundle {
  state: Record<string, unknown>;
  plan: PlanItem[];
  summary: string;
}

/** Orchestrator internal tracking metadata (hidden from LLM and sandbox). */
export interface SessionMetadata {
  last_summary_turn: number;
  last_plan_turn: number;
  last_cleanup_turn: number;
  [key: string]: unknown;
}

/** A single persisted turn record with before/after states. */
export interface TurnRecord {
  turn_key: string;
  before: StateBundle;
  after: StateBundle;
  metadata: SessionMetadata;
  accessed_at?: string;
}

/** Parsed proxy annotation block embedded in assistant messages. */
export interface ProxyAnnotation {
  session_id: string;
  turn_key: string;
}
