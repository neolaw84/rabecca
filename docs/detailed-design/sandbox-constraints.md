# Detailed Design: Sandbox Constraints & Rollback

This document details the transactional sandbox execution runner that validates constraints (nesting depth, key counts, string lengths) and handles rollbacks on code crash or validation errors.

Refer to the onboarding index in [docs/ai-index.md](docs/ai-index.md) and design specifications in [docs/design.md](docs/design.md) for more details.

### Implementation: `packages/core/src/sandbox.ts`

```typescript
export function runSafeSandbox(options: {
  state: Record<string, any>;
  hiddenState: Record<string, any>;
  codeRunner: (state: Record<string, any>, hiddenState: Record<string, any>) => void;
  config: SandboxConfig;
}): { success: boolean; error?: string } {
  const backupState = JSON.parse(JSON.stringify(options.state));
  const backupHiddenState = JSON.parse(JSON.stringify(options.hiddenState));

  try {
    options.codeRunner(options.state, options.hiddenState);
    validateStateConstraints(options.state, options.config);
    validateStateConstraints(options.hiddenState, options.config);
    return { success: true };
  } catch (err: any) {
    // Restore states on validation failure or runtime crash
    Object.assign(options.state, backupState);
    Object.assign(options.hiddenState, backupHiddenState);
    return { success: false, error: err.message };
  }
}
```
