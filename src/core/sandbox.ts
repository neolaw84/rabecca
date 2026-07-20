/**
 * V8 / node:vm sandbox engine.
 *
 * Executes LLM-generated JavaScript code in an isolated context with:
 * - Two-Way Mutable Binding on the `state` object
 * - Cryptographically secure `roll_xdy` and `random_int` globals
 * - Console redirection for log capture
 * - Post-execution state guardrail validation
 */

import vm from "node:vm";
import crypto from "node:crypto";
import type { SandboxResult, SandboxOptions } from "../types/sandbox.js";

// ─── State Guardrails (Section 3.3) ───────────────────────────────────────────

const MAX_NESTING_DEPTH = 4;
const MAX_WIDTH = 32;
const MAX_STRING_LENGTH = 80;

function validateStateGuardrails(state: Record<string, unknown>): string[] {
  const errors: string[] = [];

  function check(obj: unknown, depth: number, path: string): void {
    if (depth > MAX_NESTING_DEPTH) {
      errors.push(`Nesting depth ${depth} exceeds limit of ${MAX_NESTING_DEPTH} at path: ${path}`);
      return;
    }

    if (typeof obj === "string" && obj.length > MAX_STRING_LENGTH) {
      errors.push(
        `String length ${obj.length} exceeds limit of ${MAX_STRING_LENGTH} at path: ${path}`,
      );
      return;
    }

    if (obj !== null && typeof obj === "object" && !Array.isArray(obj)) {
      const keys = Object.keys(obj);
      if (keys.length > MAX_WIDTH) {
        errors.push(
          `Object width ${keys.length} exceeds limit of ${MAX_WIDTH} at path: ${path}`,
        );
      }
      for (const key of keys) {
        check((obj as Record<string, unknown>)[key], depth + 1, `${path}.${key}`);
      }
    }

    if (Array.isArray(obj)) {
      if (obj.length > MAX_WIDTH) {
        errors.push(
          `Array length ${obj.length} exceeds limit of ${MAX_WIDTH} at path: ${path}`,
        );
      }
      for (let i = 0; i < obj.length; i++) {
        check(obj[i], depth + 1, `${path}[${i}]`);
      }
    }
  }

  check(state, 0, "state");
  return errors;
}

// ─── Cryptographically Secure Helpers ─────────────────────────────────────────

/**
 * Generate a cryptographically secure random integer in [min, max] (inclusive).
 * Uses rejection sampling to eliminate modulo bias.
 */
export function secureRandomInt(min: number, max: number): number {
  if (min > max) throw new Error(`min (${min}) cannot exceed max (${max})`);
  if (min === max) return min;

  const range = max - min + 1;
  const bytesNeeded = Math.max(1, Math.ceil(Math.log2(range) / 8));
  const maxVal = Math.pow(256, bytesNeeded);

  // Rejection sampling to eliminate modulo bias
  const limit = maxVal - (maxVal % range);
  let val: number;
  do {
    const buffer = crypto.randomBytes(bytesNeeded);
    val = 0;
    for (let i = 0; i < bytesNeeded; i++) {
      val = (val << 8) + buffer[i]!;
    }
  } while (val >= limit);

  return min + (val % range);
}

/**
 * Roll x dice with y sides each. Returns the total sum.
 */
export function secureRollXdy(x: number, y: number): number {
  if (x < 1 || y < 1) throw new Error(`Invalid dice: ${x}d${y}`);
  let total = 0;
  for (let i = 0; i < x; i++) {
    total += secureRandomInt(1, y);
  }
  return total;
}

// ─── Sandbox Execution ───────────────────────────────────────────────────────

const DEFAULT_OPTIONS: SandboxOptions = {
  timeoutMs: 2000,
};

/**
 * Execute a JavaScript code snippet inside an isolated `node:vm` context.
 *
 * The sandbox exposes:
 * - `state` — a mutable object (two-way binding via pass-by-reference)
 * - `roll_xdy(x, y)` — cryptographically secure dice roller
 * - `random_int(min, max)` — cryptographically secure random integer
 * - `console.log(...)` — captured log output
 *
 * @param code - The JavaScript code to execute.
 * @param initialState - The game state object to bind.
 * @param options - Sandbox execution options.
 * @returns The execution result including mutated state, logs, and any error.
 */
export function executeSandbox(
  code: string,
  initialState: Record<string, unknown>,
  options: SandboxOptions = DEFAULT_OPTIONS,
): SandboxResult {
  const logs: string[] = [];

  // Deep copy state so we can rollback on failure
  const stateCopy = structuredClone(initialState);

  // Console redirection
  const sandboxedConsole = {
    log: (...args: unknown[]) => {
      logs.push(
        args
          .map((arg) => {
            if (arg === null) return "null";
            if (arg === undefined) return "undefined";
            if (typeof arg === "object") {
              try {
                return JSON.stringify(arg);
              } catch {
                return String(arg);
              }
            }
            return String(arg);
          })
          .join(" "),
      );
    },
  };

  const contextObject: Record<string, unknown> = {
    state: stateCopy,
    roll_xdy: secureRollXdy,
    random_int: secureRandomInt,
    console: sandboxedConsole,
  };

  const context = vm.createContext(contextObject);

  // Wrap in IIFE to prevent variable leaks or redeclarations of 'state'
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
    script.runInContext(context, { timeout: options.timeoutMs });

    const mutatedState = contextObject.state as Record<string, unknown>;

    // Validate state guardrails
    const guardrailErrors = validateStateGuardrails(mutatedState);
    if (guardrailErrors.length > 0) {
      return {
        updatedState: initialState, // Rollback
        logs: [...logs, "--- State Guardrail Violation ---", ...guardrailErrors],
        exception: `State guardrail violation: ${guardrailErrors.join("; ")}`,
      };
    }

    return {
      updatedState: mutatedState,
      logs,
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      updatedState: initialState, // Rollback on error
      logs: [...logs, "--- Execution Failed ---", message],
      exception: message,
    };
  }
}
