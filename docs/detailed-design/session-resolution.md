# Detailed Design: Session Resolution Hierarchy

This document contains the core code implementation logic for resolving session IDs from incoming request payloads.

Refer to the high-level onboarding index in [docs/ai-index.md](docs/ai-index.md) and specifications in [docs/specifications.md](docs/specifications.md) for details.

### Implementation: `packages/core/src/session.ts`

```typescript
export function resolveSessionId(options: {
  urlPath?: string;
  queryParams?: Record<string, string>;
  messages?: ChatMessage[];
}): string {
  // 1. Explicit query param or URL path session
  if (options.queryParams?.session_id) return options.queryParams.session_id;
  
  // 2. Scan message history for [session:X] pattern (newest to oldest)
  if (options.messages) {
    const oocRegex = /\[session:\s*([a-zA-Z0-9_\-]+)\]/i;
    for (let i = options.messages.length - 1; i >= 0; i--) {
      const match = options.messages[i].content?.match(oocRegex);
      if (match?.[1]) return match[1];
    }
  }

  // 3. Scan history for [proxy: session=X turn=Y] annotation (newest to oldest)
  // 4. Fallback: Concatenate Suffix of system/assistant message + Username, strip space, MD5 hash
  // ...
  return "unknown-session";
}
```
