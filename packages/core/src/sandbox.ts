import { SandboxConfig, SandboxInterpreter, SandboxResult } from "./types.js";

/**
 * Validates a state object recursively against size, depth, and string length limits.
 * Throws an error if any limit is exceeded.
 */
export function validateStateConstraints(
  obj: any,
  config: SandboxConfig,
  depth = 1,
  path = "state"
): void {
  if (depth > config.maxDepth) {
    throw new Error(
      `State nesting depth limit exceeded at '${path}' (depth: ${depth}, max allowed: ${config.maxDepth}).`
    );
  }

  if (typeof obj === "string") {
    if (obj.length > config.maxStringLength) {
      throw new Error(
        `String length limit exceeded at '${path}' (${obj.length} characters, max allowed: ${config.maxStringLength}). ` +
        `AVOID storing narrative logs, dialogue history, or story details in state/hidden_state. ` +
        `Use the 'append_summary' or 'update_plan' tools for text narratives.`
      );
    }
    return;
  }

  if (obj === null || typeof obj !== "object") {
    return;
  }

  if (Array.isArray(obj)) {
    if (obj.length > config.maxWidth) {
      throw new Error(
        `State width limit exceeded at '${path}' (${obj.length} elements, max allowed: ${config.maxWidth}).`
      );
    }
    obj.forEach((item, index) => {
      validateStateConstraints(item, config, depth + 1, `${path}[${index}]`);
    });
  } else {
    const keys = Object.keys(obj);
    if (keys.length > config.maxWidth) {
      throw new Error(
        `State width limit exceeded at '${path}' (${keys.length} keys, max allowed: ${config.maxWidth}).`
      );
    }
    for (const key of keys) {
      validateStateConstraints(obj[key], config, depth + 1, `${path}.${key}`);
    }
  }
}

/**
 * Rolls back all keys in `target` to those in `backup`.
 * Mutates `target` in place — deletes all current keys, then restores from backup.
 */
function restoreFromBackup(target: Record<string, any>, backup: Record<string, any>): void {
  Object.keys(target).forEach(key => delete target[key]);
  Object.assign(target, backup);
}

/**
 * Runs a SandboxInterpreter execution in a safe transaction.
 *
 * This function orchestrates:
 * 1. Deep-cloning state and hiddenState for rollback.
 * 2. Delegating execution to the provided SandboxInterpreter.
 * 3. Running post-execution constraint validation with path tracking.
 * 4. Rolling back all mutations on any failure.
 *
 * @param interpreter - Platform-specific sandbox implementation.
 * @param code - JavaScript code string to execute.
 * @param state - Mutable public game state (mutated in place on success, rolled back on failure).
 * @param hiddenState - Mutable hidden game state (mutated in place on success, rolled back on failure).
 * @param config - Sandbox constraints configuration.
 * @returns SandboxResult with success flag, optional error string, and any captured logs.
 */
export async function runSandboxTransaction(
  interpreter: SandboxInterpreter,
  code: string,
  state: Record<string, any>,
  hiddenState: Record<string, any>,
  config: SandboxConfig
): Promise<SandboxResult> {
  // Deep clone for rollback support
  const backupState = JSON.parse(JSON.stringify(state));
  const backupHiddenState = JSON.parse(JSON.stringify(hiddenState));

  let result: SandboxResult;

  try {
    result = await interpreter.run(code, state, hiddenState, config);
  } catch (err: any) {
    // Interpreter itself threw — treat as execution failure
    restoreFromBackup(state, backupState);
    restoreFromBackup(hiddenState, backupHiddenState);
    return {
      success: false,
      error: `Interpreter error: ${err instanceof Error ? err.message : String(err)}`
    };
  }

  if (!result.success) {
    // Interpreter reported failure — rollback any partial mutations
    restoreFromBackup(state, backupState);
    restoreFromBackup(hiddenState, backupHiddenState);
    return result;
  }

  // Validate the modified states against structural constraints
  try {
    validateStateConstraints(state, config, 1, "state");
    validateStateConstraints(hiddenState, config, 1, "hidden_state");
  } catch (err: any) {
    restoreFromBackup(state, backupState);
    restoreFromBackup(hiddenState, backupHiddenState);

    const validationErrorMsg =
      `\n--- Sandbox Validation Error ---\n${err instanceof Error ? err.message : String(err)}\n` +
      `Notice: You have wasted one tool call due to this validation failure. Please adjust your state modifications.`;

    return {
      success: false,
      error: validationErrorMsg,
      logs: result.logs
    };
  }

  return result;
}

/**
 * A concrete SandboxInterpreter for use in unit tests and in-process execution.
 *
 * Accepts a synchronous function that receives `state` and `hiddenState` directly.
 * This avoids the overhead of a VM or Web Worker during testing, while still
 * conforming to the SandboxInterpreter contract.
 *
 * NOTE: This interpreter does NOT enforce timeoutMs — it is intentionally
 * synchronous and for testing/in-process use only. Production targets must
 * use platform-specific sandboxed interpreters (NodeVmSandbox, WebWorkerSandbox, etc.)
 */
export class FunctionSandboxInterpreter implements SandboxInterpreter {
  private fn: (state: Record<string, any>, hiddenState: Record<string, any>) => void;
  private capturedLogs: string[] = [];

  constructor(fn: (state: Record<string, any>, hiddenState: Record<string, any>) => void) {
    this.fn = fn;
  }

  async run(
    _code: string,
    state: Record<string, any>,
    hiddenState: Record<string, any>,
    _config: SandboxConfig
  ): Promise<SandboxResult> {
    this.capturedLogs = [];
    try {
      this.fn(state, hiddenState);
      return { success: true, logs: this.capturedLogs };
    } catch (err: any) {
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
        logs: this.capturedLogs
      };
    }
  }
}

// ---------------------------------------------------------------------------
// Legacy synchronous API — kept for backward compatibility with existing tests.
// New code should use runSandboxTransaction with a SandboxInterpreter instead.
// ---------------------------------------------------------------------------

/**
 * @deprecated Use `runSandboxTransaction` with a `SandboxInterpreter` instead.
 *
 * Executes a sandbox runner function in a safe transaction.
 * If the runner throws or the output violates constraints, rolls back the
 * state to the original and returns an error.
 */
export function runSafeSandbox(options: {
  state: Record<string, any>;
  hiddenState: Record<string, any>;
  codeRunner: (state: Record<string, any>, hiddenState: Record<string, any>) => void;
  config: SandboxConfig;
}): { success: boolean; error?: string } {
  // Deep clone for rollback support
  const backupState = JSON.parse(JSON.stringify(options.state));
  const backupHiddenState = JSON.parse(JSON.stringify(options.hiddenState));

  try {
    // Run the code
    options.codeRunner(options.state, options.hiddenState);

    // Validate the modified states
    validateStateConstraints(options.state, options.config);
    validateStateConstraints(options.hiddenState, options.config);

    return { success: true };
  } catch (err: any) {
    // Rollback changes on failure
    restoreFromBackup(options.state, backupState);
    restoreFromBackup(options.hiddenState, backupHiddenState);

    return {
      success: false,
      error: err instanceof Error ? err.message : String(err)
    };
  }
}
