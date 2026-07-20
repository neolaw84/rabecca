# RABECCA — Code Review
**Date:** 2026-07-20  
**Reviewer:** Senior Software Engineer (AI Review)  
**Scope:** Full source code review of `src/` (~3,000 LOC TypeScript)  
**Review ref:** `docs/reviews/code-review-260720.md`

---

## Executive Summary

RABECCA is a well-structured, domain-coherent project with clear architectural intent. The codebase is well-documented, the module boundaries are mostly clean, and the core logic (sandbox, session resolution, storage) is solid. Several issues are present that would warrant attention before a `v1.0` release or before this project expands significantly in team size or feature surface. The most pressing concerns are: **incomplete test coverage**, a **stub `CleanupNode` implementation** that silently does nothing, **security issues** in the OAuth flow and CORS configuration, and **moderate violations of the Single Responsibility Principle** in the orchestration graph.

---

## 1. SOLID Principles

### 1.1 Single Responsibility Principle (SRP)

| Location | Finding | Severity |
|---|---|---|
| `src/orchestration/graph.ts` | `orchestrateTurn` (280 LOC file) handles triggers, pre-LLM nodes, the main LLM tool loop *and* state persistence in a single function. | **Medium** |
| `src/api/routes/chat.ts` | `handleCompletion` creates storage, loads prior state, determines turn number, runs orchestration, and formats the SSE/JSON response — all in one handler. | **Medium** |
| `src/api/routes/admin.ts` | `storageOpts` is assembled inline in *every* route handler repetitively; a factory helper would reduce this duplication. | **Low** |

**Recommendation:** Extract the main tool-loop into its own function (e.g., `runLLMToolLoop`), and split the `handleCompletion` handler into a coordination function + a dedicated response-formatter.

---

### 1.2 Open/Closed Principle (OCP)

| Location | Finding | Severity |
|---|---|---|
| `src/tools/executor.ts` — `executeToolCall` | Uses a `switch` statement to dispatch tool calls. Adding a new tool requires modifying this file rather than registering a new handler. | **Low** |
| `src/llm/client.ts` — `getReasoningParams` | Provider-specific branches (`open-router`, `o1/o3`, `gemini`, `claude`) are hard-coded with string matching. Adding a new provider requires modifying the method body. | **Low** |

**Recommendation:** For `executeToolCall`, consider a handler registry: `const handlers: Record<string, ToolHandler> = { execute_code_sandbox: ..., roll_xdy: ... }`. For `getReasoningParams`, a provider-config map would make it data-driven rather than imperative.

---

### 1.3 Liskov Substitution Principle (LSP)

| Location | Finding | Severity |
|---|---|---|
| `src/storage/base.ts` — `BaseSessionStorage.listSessions` | The static `listSessions` method on the abstract base class throws `new Error(...)` as its body. This is not polymorphic (static methods are not inherited in TypeScript) and exists only to document a contract, but it misleads callers into thinking a safe default exists. | **Low** |
| `src/storage/postgres.ts` — `delete()` | `PostgresStorage.delete()` calls `this.reset()`, while all other storage engines physically delete their backing store (file/db file). The semantics diverge: Postgres sessions are never truly deleted from the table. | **Medium** |

**Recommendation:** Remove the static method from `BaseSessionStorage` (or replace it with a JSDoc-only contract note). Fix `PostgresStorage.delete()` to add a hard-delete path that removes the session's rows rather than merely clearing them.

---

### 1.4 Interface Segregation Principle (ISP)

The `BaseSessionStorage` interface is appropriate in size. No ISP violations found.

---

### 1.5 Dependency Inversion Principle (DIP)

| Location | Finding | Severity |
|---|---|---|
| `src/api/routes/chat.ts` | `LLMClient` is constructed directly inside `registerChatCompletionRoutes`, binding the route registration to a concrete implementation. | **Low** |
| `src/index.ts` | `PostgresStorage` is imported and used directly at startup. The entry point is aware of a concrete storage class rather than the abstract interface. | **Low** |

**Recommendation:** Inject pre-built `LLMClient` and storage instances into the route registration functions, rather than constructing them inside. This would also make the routes significantly easier to unit-test without mocking module-level imports.

---

## 2. Test Coverage

### 2.1 Coverage Baseline

There is **no enforced coverage threshold** in `vitest.config.ts`. The coverage configuration defines reporters (`text`, `lcov`) but sets no `thresholds` key. This means the CI checklist (lint → typecheck → test) can pass even if coverage drops to 0%.

```ts
// vitest.config.ts — missing thresholds block
coverage: {
  provider: "v8",
  reporter: ["text", "lcov"],
  include: ["src/**/*.ts"],
  exclude: ["src/**/*.test.ts", "src/**/*.d.ts"],
  // No thresholds configured
},
```

**Recommendation:** Add `thresholds: { lines: 80, functions: 80, branches: 70, statements: 80 }` to enforce the 80% minimum.

---

### 2.2 Files Without Test Coverage

The following source files have **no corresponding test file**:

| File | LOC | Risk |
|---|---|---|
| `src/index.ts` | 68 | Low (entry point wiring) |
| `src/api/server.ts` | 97 | **Medium** — auth hook bypass logic (the URL whitelist) is untested |
| `src/api/types.ts` | 59 | Low (type-only) |
| `src/llm/prompt-assembly.ts` | 102 | **High** — critical prompt injection logic with zero branch coverage |
| `src/tools/definitions.ts` | 187 | **Medium** — `getRoleplayTools()` filter logic is untested |
| `src/types/config.ts` | 136 | Low (Zod schemas validated indirectly) |
| `src/types/session.ts` | 52 | Low (type-only) |
| `src/types/sandbox.ts` | ~10 | Low (type-only) |

**Highest priority gaps:**

- **`src/llm/prompt-assembly.ts`**: `assembleSystemPrompt` builds the system prompt that is injected into every LLM call. The correctness of segment ordering, plan formatting (`formatPlan`), and the iteration-budget display are entirely untested. A regression here could silently corrupt all roleplay context.
- **`src/api/server.ts`**: The auth bypass allowlist (`/`, `/assets/`, `/oauth/login`, `/oauth/callback`) is pure conditional logic with no coverage. A path-comparison bug could expose admin routes publicly.
- **`src/tools/definitions.ts`**: `getRoleplayTools(bundleLlm: boolean)` filters tools based on a boolean flag; the `false` branch (standalone mode) returns a subset. This is untested.

---

### 2.3 Gaps in Existing Test Files

| File | Missing Cases |
|---|---|
| `src/core/config.test.ts` | `deepMerge` partial-override logic is not tested (e.g., overriding only `llm.model` should preserve other keys). `resetConfig` with a mocked YAML file path is not tested. |
| `src/orchestration/graph.test.ts` | `runPlanNode` with invalid JSON LLM output (the silent `catch` branch) is not covered. `runCleanupNode` is not tested (it is a stub — see §4). The case where LLM returns zero choices (`throw new Error("LLM returned no choices")`) is not covered. |
| `src/api/routes/oauth.test.ts` | The token-exchange error path (`tokenResponse.ok === false`) and the missing-`access_token` path are not covered. |
| `src/storage/postgres.test.ts` | `importData`, `getAllTurns`, `delete`, and `ensureSchema` are not tested. |
| `src/api/routes/chat.test.ts` | The `catch` branch of `storage.getBeforeState` (cold-start fallback) is not directly asserted. Turn number calculation (via `getAllTurns`) is not verified. |
| `src/tools/executor.test.ts` | The unknown tool name fallback in `executeToolCall` is not tested. |

---

## 3. Lines of Code (LOC) Guidelines

**Recommended thresholds for a TypeScript backend project:**
- File: ≤ 300 LOC (soft limit), ≤ 400 LOC (hard limit)
- Function/Method: ≤ 60 LOC
- Class: ≤ 200 LOC

| File | LOC | Status |
|---|---|---|
| `src/orchestration/graph.ts` | 280 | Approaching soft limit |
| `src/storage/postgres.ts` | 226 | Acceptable |
| `src/storage/sqlite.ts` | 208 | Acceptable |
| `src/core/sandbox.ts` | 208 | Acceptable |
| `src/core/session-resolver.ts` | 187 | Acceptable |
| `src/tools/definitions.ts` | 187 | Acceptable |
| All other files | ≤ 179 | Good |

No files exceed the hard limit of 400 LOC. `src/orchestration/graph.ts` is approaching the soft limit and is the most likely candidate to exceed it once `runCleanupNode` is fully implemented.

**Function LOC:**

| Function | LOC | Status |
|---|---|---|
| `orchestrateTurn` in `graph.ts` | ~145 (L40–L185) | Exceeds 60-LOC guideline |
| `handleCompletion` in `chat.ts` | ~105 (L42–L147) | Exceeds 60-LOC guideline |
| `importData` in `sqlite.ts` | ~50 (L89–L139) | Borderline acceptable |
| `importData` in `postgres.ts` | ~50 (L111–L162) | Borderline acceptable |

---

## 4. Incomplete / Stub Implementations

### 4.1 `runCleanupNode` is a No-Op

```ts
// src/orchestration/graph.ts:259–269
async function runCleanupNode(
  _state: StateBundle,        // prefixed with _ — unused
  metadata: SessionMetadata,
  turnNumber: number,
  _config: RabeccaConfig,     // prefixed with _ — unused
  _llmClient: LLMClient,      // prefixed with _ — unused
): Promise<void> {
  // Cleanup generates a consistency-check script and runs it in the sandbox
  // For now, update the metadata tracker
  metadata.last_cleanup_turn = turnNumber;
}
```

This function only updates a metadata counter. The comment says "for now" but there is no tracking issue, TODO ticket reference, or deprecation marker. The config YAML exposes `cleanup` as a fully configurable node (with its own LLM, interval, and offset settings), and the trigger system correctly fires it — but the actual cleanup logic has never been implemented. This is a **silent functional gap**: users enabling `cleanup` in their config will see `last_cleanup_turn` advancing but no actual state cleanup occurring.

**Recommendation:** Add a `// TODO(issue-#):` annotation, or throw `new Error("CleanupNode not yet implemented")` in non-production environments to make the gap explicit.

---

### 4.2 `createStreamCompletion` is Unused (Dead Code)

`LLMClient.createStreamCompletion` is defined in `src/llm/client.ts` but never called. The actual streaming response in `src/api/routes/chat.ts` is a fake implementation that buffers the full response and writes two SSE chunks manually — it does not actually stream from the upstream LLM. This means:
1. Clients requesting `stream: true` receive a **simulated** stream, not a true one.
2. The upstream LLM call is still synchronous and blocking.
3. `createStreamCompletion` is dead code.

**Recommendation:** Either implement true streaming via `createStreamCompletion`, or clearly document that streaming is simulated and remove the unused method to avoid confusion.

---

## 5. Security Concerns

### 5.1 CORS — Wildcard `origin: true`

```ts
// src/api/server.ts:45–48
await app.register(cors, {
  origin: true,       // Reflects any origin
  credentials: true,
});
```

`origin: true` reflects the request's `Origin` header back verbatim. Combined with `credentials: true`, this effectively allows any website to make credentialed cross-origin requests to the RABECCA admin API. This is a well-known CORS misconfiguration.

**Recommendation:** Restrict `origin` to a known allowlist (e.g., `["http://localhost:3000"]` in development, configurable via env in production). At a minimum, do not combine `origin: true` with `credentials: true`.

---

### 5.2 OAuth Token Storage

```ts
// src/api/routes/oauth.ts:101–109
// Store the token (in production, use secure storage)
// For now, set as a secure httpOnly cookie
reply.setCookie("rabecca_or_token", tokenData.access_token, { ... });
```

The `// in production, use secure storage` comment has been present since the file was created. Issues:
- The cookie is signed with `apiKey` (the proxy key), which is also the application's authentication secret. Key rotation would invalidate all active OAuth sessions simultaneously.
- The token stored in the cookie is **never subsequently read anywhere** in the codebase. The entire OAuth flow stores a credential that has no consumer.

**Recommendation:** Clarify the intended use of this token, implement the consumer code, or remove the flow until it is ready.

---

### 5.3 Module-Level `setInterval` in `oauth.ts`

```ts
// src/api/routes/oauth.ts:16–21
setInterval(() => {
  const cutoff = Date.now() - 10 * 60 * 1000;
  for (const [key, val] of pendingChallenges) {
    if (val.createdAt < cutoff) pendingChallenges.delete(key);
  }
}, 10 * 60 * 1000);
```

This `setInterval` is created at module load time, not inside `registerOAuthRoutes`. It cannot be cleared because no reference is exported, and it will leak in test environments — every test that imports `oauth.ts` starts a background timer that prevents Node.js from exiting cleanly.

**Recommendation:** Move the interval setup inside `registerOAuthRoutes` and hook it into the Fastify `onClose` lifecycle so it is cleared on server shutdown.

---

### 5.4 No Request Body Validation on `chat.ts`

The `handleCompletion` handler does:
```ts
const body = request.body as ChatCompletionRequest;
```

It casts the raw body without any Zod or Fastify schema validation. A malformed request (e.g., missing `messages` field, non-array `messages`) would propagate and cause a runtime crash in `resolveSessionId` or `orchestrateTurn` rather than a clean `400 Bad Request`.

**Recommendation:** Add a Fastify route schema (JSON Schema) or a Zod parse step to validate `body` before use.

---

### 5.5 MD5 Usage for Session Fingerprinting

```ts
// src/core/session-resolver.ts:166,181
return crypto.createHash("md5").update(suffix).digest("hex").substring(0, 16);
```

MD5 is used for the Level-4 session fallback hash. While session IDs are not security secrets in this context, using MD5 normalises it as "acceptable" in the codebase. In a project that also uses `sha256` elsewhere in the same file, it creates inconsistency and may flag in future security audits.

**Recommendation:** Replace with `sha256(...).substring(0, 16)` for consistency. The performance difference is negligible.

---

## 6. Code Quality & Maintainability

### 6.1 Magic Numbers and Hard-Coded Strings

| Location | Issue |
|---|---|
| `src/index.ts:53` | Version string `"RABECCA v0.1.0"` is hard-coded; should reference `package.json` |
| `src/api/routes/admin.ts:129` | `version: "0.1.0"` is also hard-coded (duplicated) |
| `src/llm/prompt-assembly.ts:23` | `const DIVIDER = "=".repeat(80)` — the `80` is a magic number with no named constant |
| `src/core/sandbox.ts:17–19` | `MAX_NESTING_DEPTH`, `MAX_WIDTH`, `MAX_STRING_LENGTH` are file-level constants but not exported or configurable from `SandboxConfig`; the config type has `timeout_seconds` but not the guardrail bounds |

---

### 6.2 Type Safety Gaps

| Location | Issue | Severity |
|---|---|---|
| `src/orchestration/graph.test.ts:35` | `async getAllTurns(): Promise<Record<string, any>>` — `any` in test mock leaks into comparisons | Low |
| `src/orchestration/graph.test.ts:100,101` | `let mockLlmClient: any` — defeats type checking on `LLMClient` interface at the boundary | Low |
| `src/api/routes/chat.ts:87` | `messages: body.messages as unknown as import("openai/...").ChatCompletionMessageParam[]` — double-cast through `unknown` suggests a type alignment issue that should be resolved at the type definition layer | **Medium** |
| `src/storage/postgres.test.ts:8,9` | Multiple `any` types in test setup (`querySpy: any`, `mockClient: any`) | Low |
| `src/api/routes/admin.ts:33,64,78,92,107` | `request.params as SessionParams` — unsafe cast without validation | Low |

**Note:** `@typescript-eslint/no-explicit-any` is set to `"warn"` rather than `"error"` in `eslint.config.js`. Elevating this to `"error"` would surface and force resolution of the `any` usages above.

---

### 6.3 Error Handling Inconsistencies

| Location | Issue |
|---|---|
| `src/orchestration/graph.ts:252–255` | `runPlanNode` silently swallows JSON parse errors from the LLM with an empty `catch {}` block and no log. Operators cannot diagnose plan update failures. |
| `src/storage/json-file.ts:162–164` | `readSessionFile` silently returns `{ turns: {} }` on any parse error, masking file corruption. |
| `src/api/routes/chat.ts:72–76` | `getBeforeState` errors are caught silently; only the cold-start case is intentional. Other error types (e.g., storage I/O failures) should be re-thrown or logged. |

---

### 6.4 `TEST_CONFIG` Duplication

The full `RabeccaConfig` object is duplicated verbatim in:
- `src/api/routes/chat.test.ts` (lines 11–61)
- `src/api/routes/admin.test.ts` (lines 9–59)

This is ~50 lines of identical boilerplate copied between two test files. A shared test fixture in `src/__tests__/fixtures.ts` or a `createTestConfig()` factory (already implemented in `graph.test.ts`) should be extracted and reused.

---

### 6.5 LLM JSON Output Fragility in `runPlanNode`

In `runPlanNode`, the response is expected to be pure JSON. If the LLM wraps the JSON in a markdown code block (`` ```json ... ``` ``), the `JSON.parse(newContent)` call will fail silently. The error is swallowed by the empty `catch {}`. A regex strip for code fences would improve robustness.

```ts
// Before JSON.parse, strip potential markdown code fences:
const stripped = newContent.replace(/^```(?:json)?\n?/, "").replace(/\n?```$/, "");
const parsed = JSON.parse(stripped);
```

---

## 7. Architecture Observations

### 7.1 `beforeMetadata` is Never Loaded from Storage (Functional Bug)

In `src/api/routes/chat.ts:69`:
```ts
const beforeMetadata = structuredClone(EMPTY_METADATA);
```

`beforeMetadata` is always initialised to the zero-value `EMPTY_METADATA`. The `TurnRecord` type does store `metadata`, and `saveTurn` persists it — but there is no corresponding load step. This means that across any request for a pre-existing session, the metadata counters (`last_summary_turn`, `last_plan_turn`, `last_cleanup_turn`) are reset to 0. As a result, periodic triggers will never correctly account for previous node fire times — they will re-trigger based on the turn number alone, not on when they last actually ran.

This is likely a **functional bug**: on a resumed session, the plan/summary nodes may fire more aggressively than intended, or may not correctly implement the "gap" logic.

**Recommendation:** Load metadata from `storage.getBeforeState()` alongside state, or add a `storage.getMetadata(prevTurnKey)` method, and pass the persisted metadata as `beforeMetadata`.

---

### 7.2 Turn Number Calculation is Approximate and Breaks After LRU Pruning

In `src/api/routes/chat.ts:79–80`:
```ts
const allTurns = await storage.getAllTurns();
const turnNumber = Object.keys(allTurns).length + 1;
```

`getAllTurns()` is called to infer the turn number, which involves a full read of all stored turns. More importantly, because storage applies LRU pruning, turn keys are evicted — so turn #35 might be computed as `8 + 1 = 9` if only 8 turns remain after pruning. This breaks the trigger system's periodic calculations (`turnNumber % planInterval === 0` will fire at wrong turns).

**Recommendation:** Persist the turn number in `SessionMetadata` and load it from storage rather than inferring it from stored key count.

---

### 7.3 Missing `@vitest/coverage-v8` Dependency

Running `npm run test:coverage` requires `@vitest/coverage-v8` as a dev dependency. It is not listed in `package.json`. The coverage command will fail for a fresh install.

```json
// package.json devDependencies — missing:
"@vitest/coverage-v8": "^2.x"
```

---

## 8. Summary Scorecard

| Category | Rating | Key Issue |
|---|---|---|
| **Architecture** | Good with concerns | Metadata not persisted across turns; turn count approximation |
| **SOLID** | Good | SRP violations in `orchestrateTurn` and `handleCompletion` |
| **Test Coverage** | Needs Work | No thresholds enforced; `prompt-assembly.ts` has zero coverage |
| **Security** | Needs Work | CORS wildcard + credentials, unused OAuth token, no body validation |
| **Code Quality** | Good | Silent catch blocks, duplicated test fixtures, `any` usage |
| **LOC Compliance** | Acceptable | No files exceed hard limit; `orchestrateTurn` function is long |
| **Completeness** | Needs Work | `CleanupNode` is a stub; streaming is simulated; metadata not loaded |

---

## 9. Prioritised Action Items

### P0 — Must Fix Before Production

1. **[BUG]** Load `beforeMetadata` from storage in `chat.ts` instead of always defaulting to `EMPTY_METADATA`. (§7.1)
2. **[BUG]** Fix turn number calculation to use a persisted counter, not LRU-pruned key count. (§7.2)
3. **[SECURITY]** Restrict CORS `origin` — remove the `origin: true` + `credentials: true` combination. (§5.1)
4. **[COVERAGE]** Add Vitest coverage thresholds (`lines: 80`) to `vitest.config.ts`. (§2.1)

### P1 — High Priority

5. Add `@vitest/coverage-v8` to `devDependencies`. (§7.3)
6. Add Zod/Fastify schema validation to `handleCompletion` body. (§5.4)
7. Write tests for `src/llm/prompt-assembly.ts`. (§2.2)
8. Write tests for `src/api/server.ts` auth bypass logic. (§2.2)
9. Fix `setInterval` lifecycle leak in `oauth.ts`. (§5.3)
10. Mark `runCleanupNode` stub explicitly with a `TODO(#issue)` and log a warning. (§4.1)

### P2 — Should Fix

11. Replace `MD5` with `SHA-256` for session fingerprinting. (§5.5)
12. Replace `any` in test files with proper types; promote `no-explicit-any` to `"error"`. (§6.2)
13. Extract shared `TEST_CONFIG` fixture from duplicate test files. (§6.4)
14. Log (but do not swallow) errors in `runPlanNode` catch block. (§6.3)
15. Fix `PostgresStorage.delete()` semantics to be a hard-delete. (§1.3)
16. Remove or implement `createStreamCompletion` — do not leave dead code. (§4.2)
17. Source version string from `package.json` instead of hard-coding it. (§6.1)

### P3 — Nice to Have

18. Refactor `executeToolCall` switch to a handler registry. (§1.2)
19. Refactor `getReasoningParams` to a data-driven provider map. (§1.2)
20. Extract `runLLMToolLoop` from `orchestrateTurn`. (§1.1)
21. Add code-fence stripping before `JSON.parse(newContent)` in `runPlanNode`. (§6.5)
22. Make sandbox guardrail bounds (`MAX_NESTING_DEPTH` etc.) part of the configurable `SandboxConfig`. (§6.1)
