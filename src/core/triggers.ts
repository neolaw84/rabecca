/**
 * Node trigger calculation engine (Section 4.3).
 *
 * Determines whether SummaryNode, PlanNode, or CleanupNode should fire
 * for a given turn number, using the staggered periodic scheduling equations
 * anchored relative to PLAN_OFFSET.
 */

export interface TriggerContext {
  turnNumber: number;
  planOffset: number;
  planInterval: number;
  summaryGap: number;
  summaryInterval: number;
  cleanupGap: number;
  cleanupInterval: number;
}

export interface TriggerResult {
  planTriggered: boolean;
  summaryTriggered: boolean;
  cleanupTriggered: boolean;
}

/**
 * Calculate which orchestration nodes should fire for the current turn.
 *
 * Implements the equations from Section 4.3:
 * - Plan:    turn >= offset AND (turn - offset) % interval === 0
 *            (special case: offset=0 also fires at turn 1)
 * - Summary: turn >= (offset + gap) AND (turn - offset - gap) % interval === 0
 * - Cleanup: turn >= (offset + cleanupGap) AND (turn - offset - cleanupGap) % interval === 0
 */
export function calculateTriggers(ctx: TriggerContext): TriggerResult {
  const {
    turnNumber,
    planOffset,
    planInterval,
    summaryGap,
    summaryInterval,
    cleanupGap,
    cleanupInterval,
  } = ctx;

  // Plan trigger
  let planTriggered = false;
  if (planOffset > 0) {
    planTriggered =
      turnNumber >= planOffset && (turnNumber - planOffset) % planInterval === 0;
  } else {
    // offset=0: fire at turn 1 and at every interval boundary
    planTriggered =
      turnNumber === 1 || (turnNumber > 0 && turnNumber % planInterval === 0);
  }

  // Summary trigger
  const summaryThreshold = planOffset + summaryGap;
  const summaryTriggered =
    turnNumber >= summaryThreshold &&
    (turnNumber - summaryThreshold) % summaryInterval === 0;

  // Cleanup trigger
  const cleanupThreshold = planOffset + cleanupGap;
  const cleanupTriggered =
    turnNumber >= cleanupThreshold &&
    (turnNumber - cleanupThreshold) % cleanupInterval === 0;

  return { planTriggered, summaryTriggered, cleanupTriggered };
}
