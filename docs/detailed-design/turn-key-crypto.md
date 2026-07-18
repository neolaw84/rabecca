# Detailed Design: Turn Key Cryptography

This document details the unique turn key generation logic used for turn-based state isolation and branching (retry/swipe) handling.

Refer to the onboarding index in [docs/ai-index.md](docs/ai-index.md) and design specifications in [docs/design.md](docs/design.md) for more context.

### Implementation: `packages/core/src/crypto.ts`

```typescript
export function calculateTurnKey(
  sessionId: string,
  lastUserMessage: string,
  penultimateAssistantMessage: string
): string {
  const content = `${sessionId}\0${lastUserMessage}\0${penultimateAssistantMessage}`;
  return sha256_24(content); // Returns 24-character SHA-256 hex slice
}
```
