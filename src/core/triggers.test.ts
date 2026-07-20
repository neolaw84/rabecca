import { describe, it, expect } from "vitest";
import { calculateTriggers } from "./triggers.js";

describe("calculateTriggers", () => {
  it("fires plan at turn 1 when offset=0", () => {
    const result = calculateTriggers({
      turnNumber: 1,
      planOffset: 0,
      planInterval: 10,
      summaryGap: 5,
      summaryInterval: 10,
      cleanupGap: 7,
      cleanupInterval: 15,
    });
    expect(result.planTriggered).toBe(true);
  });

  it("fires plan at interval when offset=0", () => {
    const result = calculateTriggers({
      turnNumber: 10,
      planOffset: 0,
      planInterval: 10,
      summaryGap: 5,
      summaryInterval: 10,
      cleanupGap: 7,
      cleanupInterval: 15,
    });
    expect(result.planTriggered).toBe(true);
  });

  it("does not fire plan between intervals", () => {
    const result = calculateTriggers({
      turnNumber: 7,
      planOffset: 0,
      planInterval: 10,
      summaryGap: 5,
      summaryInterval: 10,
      cleanupGap: 7,
      cleanupInterval: 15,
    });
    expect(result.planTriggered).toBe(false);
  });

  it("fires plan at offset with custom offset", () => {
    const result = calculateTriggers({
      turnNumber: 3,
      planOffset: 3,
      planInterval: 10,
      summaryGap: 5,
      summaryInterval: 10,
      cleanupGap: 7,
      cleanupInterval: 15,
    });
    expect(result.planTriggered).toBe(true);
  });

  it("does not fire plan before offset", () => {
    const result = calculateTriggers({
      turnNumber: 2,
      planOffset: 3,
      planInterval: 10,
      summaryGap: 5,
      summaryInterval: 10,
      cleanupGap: 7,
      cleanupInterval: 15,
    });
    expect(result.planTriggered).toBe(false);
  });

  it("staggered dry run: plans on [3,13,23,33], summaries on [8,18,28,38]", () => {
    const ctx = {
      planOffset: 3,
      planInterval: 10,
      summaryGap: 5,
      summaryInterval: 10,
      cleanupGap: 7,
      cleanupInterval: 15,
    };

    const planTurns: number[] = [];
    const summaryTurns: number[] = [];

    for (let t = 1; t <= 40; t++) {
      const { planTriggered, summaryTriggered } = calculateTriggers({
        ...ctx,
        turnNumber: t,
      });
      if (planTriggered) planTurns.push(t);
      if (summaryTriggered) summaryTurns.push(t);
    }

    expect(planTurns).toEqual([3, 13, 23, 33]);
    expect(summaryTurns).toEqual([8, 18, 28, 38]);
  });

  it("does not fire summary before threshold", () => {
    const result = calculateTriggers({
      turnNumber: 4,
      planOffset: 3,
      planInterval: 10,
      summaryGap: 5,
      summaryInterval: 10,
      cleanupGap: 7,
      cleanupInterval: 15,
    });
    expect(result.summaryTriggered).toBe(false);
  });

  it("fires cleanup at configured gap", () => {
    const result = calculateTriggers({
      turnNumber: 10,
      planOffset: 3,
      planInterval: 10,
      summaryGap: 5,
      summaryInterval: 10,
      cleanupGap: 7,
      cleanupInterval: 15,
    });
    expect(result.cleanupTriggered).toBe(true);
  });

  it("does not fire cleanup before threshold", () => {
    const result = calculateTriggers({
      turnNumber: 9,
      planOffset: 3,
      planInterval: 10,
      summaryGap: 5,
      summaryInterval: 10,
      cleanupGap: 7,
      cleanupInterval: 15,
    });
    expect(result.cleanupTriggered).toBe(false);
  });

  it("cleanup dry run: fires on [10,25,40] with offset=3, gap=7, interval=15", () => {
    const cleanupTurns: number[] = [];
    for (let t = 1; t <= 50; t++) {
      const { cleanupTriggered } = calculateTriggers({
        turnNumber: t,
        planOffset: 3,
        planInterval: 10,
        summaryGap: 5,
        summaryInterval: 10,
        cleanupGap: 7,
        cleanupInterval: 15,
      });
      if (cleanupTriggered) cleanupTurns.push(t);
    }

    expect(cleanupTurns).toEqual([10, 25, 40]);
  });

  it("no triggers fire at turn 0", () => {
    const result = calculateTriggers({
      turnNumber: 0,
      planOffset: 0,
      planInterval: 10,
      summaryGap: 5,
      summaryInterval: 10,
      cleanupGap: 7,
      cleanupInterval: 15,
    });
    expect(result.planTriggered).toBe(false);
    expect(result.summaryTriggered).toBe(false);
    expect(result.cleanupTriggered).toBe(false);
  });
});
