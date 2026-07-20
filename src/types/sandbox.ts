/**
 * Sandbox execution types.
 */

/** Result returned from sandbox code execution. */
export interface SandboxResult {
  /** The mutated state object after execution (or original on error). */
  updatedState: Record<string, unknown>;
  /** Captured console.log output from the sandbox. */
  logs: string[];
  /** Present only if execution failed. */
  exception?: string;
}

/** Options for configuring sandbox execution. */
export interface SandboxOptions {
  /** Maximum execution time in milliseconds (default: 2000). */
  timeoutMs: number;
}
