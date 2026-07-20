import { describe, it, expect } from "vitest";
import {
  secureRandomInt,
  secureRollXdy,
  executeSandbox,
} from "./sandbox.js";

describe("secureRandomInt", () => {
  it("returns a value within [min, max]", () => {
    for (let i = 0; i < 100; i++) {
      const result = secureRandomInt(1, 20);
      expect(result).toBeGreaterThanOrEqual(1);
      expect(result).toBeLessThanOrEqual(20);
    }
  });

  it("handles min === max", () => {
    expect(secureRandomInt(5, 5)).toBe(5);
  });

  it("throws when min > max", () => {
    expect(() => secureRandomInt(10, 1)).toThrow();
  });
});

describe("secureRollXdy", () => {
  it("rolls 3d6 within expected range", () => {
    for (let i = 0; i < 100; i++) {
      const result = secureRollXdy(3, 6);
      expect(result).toBeGreaterThanOrEqual(3);
      expect(result).toBeLessThanOrEqual(18);
    }
  });

  it("rolls 1d20 within expected range", () => {
    for (let i = 0; i < 100; i++) {
      const result = secureRollXdy(1, 20);
      expect(result).toBeGreaterThanOrEqual(1);
      expect(result).toBeLessThanOrEqual(20);
    }
  });

  it("throws for invalid dice", () => {
    expect(() => secureRollXdy(0, 6)).toThrow();
    expect(() => secureRollXdy(1, 0)).toThrow();
  });
});

describe("executeSandbox", () => {
  it("executes simple arithmetic on state", () => {
    const state = { hp: 100, gold: 50 };
    const result = executeSandbox("state.gold += 25;", state);

    expect(result.exception).toBeUndefined();
    expect(result.updatedState.gold).toBe(75);
    expect(result.updatedState.hp).toBe(100);
  });

  it("does not mutate the original state object", () => {
    const state = { hp: 100, gold: 50 };
    executeSandbox("state.gold += 25;", state);

    expect(state.gold).toBe(50);
  });

  it("provides roll_xdy and random_int globals", () => {
    const state = { roll_result: 0 };
    const result = executeSandbox(
      "state.roll_result = roll_xdy(2, 6);",
      state,
    );

    expect(result.exception).toBeUndefined();
    expect(result.updatedState.roll_result).toBeGreaterThanOrEqual(2);
    expect(result.updatedState.roll_result).toBeLessThanOrEqual(12);
  });

  it("provides random_int global", () => {
    const state = { result: 0 };
    const result = executeSandbox(
      "state.result = random_int(10, 20);",
      state,
    );

    expect(result.exception).toBeUndefined();
    expect(result.updatedState.result).toBeGreaterThanOrEqual(10);
    expect(result.updatedState.result).toBeLessThanOrEqual(20);
  });

  it("captures console.log output", () => {
    const state = {};
    const result = executeSandbox(
      'console.log("Hello", "World");',
      state,
    );

    expect(result.logs).toContain("Hello World");
  });

  it("captures console.log of objects", () => {
    const state = {};
    const result = executeSandbox(
      'console.log({ hp: 100, gold: 50 });',
      state,
    );

    expect(result.logs).toContain('{"hp":100,"gold":50}');
  });

  it("rolls back state on error", () => {
    const state = { hp: 100 };
    const result = executeSandbox("throw new Error('test error');", state);

    expect(result.exception).toContain("test error");
    expect(result.updatedState.hp).toBe(100);
  });

  it("rolls back state on syntax error", () => {
    const state = { hp: 100 };
    const result = executeSandbox("state.hp = 50; }", state);

    expect(result.exception).toBeDefined();
    expect(result.updatedState.hp).toBe(100);
  });

  it("rolls back state on guardrail violation (string length)", () => {
    const state = { name: "short" };
    const longString = "a".repeat(100);
    const result = executeSandbox(
      `state.name = "${longString}";`,
      state,
    );

    expect(result.exception).toContain("guardrail");
    expect(result.updatedState.name).toBe("short");
  });

  it("rolls back state on guardrail violation (nesting depth)", () => {
    const state = {};
    const result = executeSandbox(
      "state.a = { b: { c: { d: { e: 'too deep' } } } };",
      state,
    );

    expect(result.exception).toContain("guardrail");
  });

  it("respects timeout", () => {
    const state = {};
    const result = executeSandbox("while(true){}", state, { timeoutMs: 100 });

    expect(result.exception).toBeDefined();
  });

  it("rolls back state on guardrail violation (width)", () => {
    const state = {};
    // Create an object with 33 keys
    const code =
      "state.wide = {};\n" +
      Array.from({ length: 33 }, (_, i) => `state.wide.k${i} = ${i};`).join("\n");

    const result = executeSandbox(code, state);
    expect(result.exception).toContain("guardrail");
  });

  it("rolls back state on guardrail violation (array width)", () => {
    const state = {};
    const code = `state.arr = [${Array.from({ length: 33 }, (_, i) => i).join(", ")}];`;

    const result = executeSandbox(code, state);
    expect(result.exception).toContain("guardrail");
  });

  it("allows state at exactly the maximum nesting depth", () => {
    const state = {};
    const result = executeSandbox(
      "state.a = { b: { c: { d: 'exactly four deep' } } };",
      state,
    );

    expect(result.exception).toBeUndefined();
    expect(result.updatedState.a?.b?.c?.d).toBe("exactly four deep");
  });

  it("allows state at exactly the maximum width", () => {
    const state = {};
    const code =
      "state.wide = {};\n" +
      Array.from({ length: 32 }, (_, i) => `state.wide.k${i} = ${i};`).join("\n");

    const result = executeSandbox(code, state);
    expect(result.exception).toBeUndefined();
    expect(Object.keys(result.updatedState.wide as object)).toHaveLength(32);
  });

  it("allows strings at exactly the maximum length", () => {
    const state = {};
    const result = executeSandbox(
      `state.name = "${"a".repeat(80)}";`,
      state,
    );

    expect(result.exception).toBeUndefined();
    expect((result.updatedState.name as string).length).toBe(80);
  });
});
