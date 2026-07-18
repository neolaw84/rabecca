# RABECCA AI Onboarding Index

This document is compiled for AI Coding Agents to understand the architecture, layout, build scripts, and development guidelines of the RABECCA repository. 

> [!IMPORTANT]
> **Trust Directive:** You should trust the instructions in this index as the source of truth. Only search the codebase if the information below is incomplete or if you encounter errors during build/test execution.

---

## 1. Project Overview & High-Level Details
- **Description:** RABECCA (RPG Agent BEhind Chat Completion API) is a stateful proxy interface between front-end text adventure/RPG clients (like JanitorAI, SillyTavern, or its own UI) and LLM Completion providers (e.g., OpenRouter).
- **Core Features:** Cryptographic turn-key isolation to prevent state drift/retries corrupting data; 4-level session ID resolution; dynamic prompt assembly; safe sandbox state modifications with strict limits and rollback on failure.
- **Repository Type:** Monorepo using standard **npm workspaces** containing four packages.
- **Languages & Frameworks:** Pure TypeScript, Node.js, Vite, Hono, Electron, and Vitest.
- **Runtimes Supported:** Web browser (IndexedDB & iframe/web-worker), Node.js/Desktop (SQLite/file & VM module), and Google Cloud Run serverless container runtime (PostgreSQL & Node.js/V8 VM).
 
 ---
 
 ## 2. Project Layout & Architecture
 
 For a detailed walkthrough of all directories and files across the monorepo, refer to the [directory-and-file-layout.md](docs/directory-and-file-layout.md) map.

> [!NOTE]
> **Documentation Path Policy:** All file and directory links in the documentation must use paths relative to the repository root (e.g., `docs/design.md` or `packages/core/src/types.ts`). Absolute paths (e.g., `file:///home/USER/...` or absolute local directories) are strictly prohibited.

---
 
 ## 3. Build & Validation Commands
 Always run the commands in the order listed. If dependencies are updated, run `npm run clean` first.
 
 | Action | Command | Scope |
 | :--- | :--- | :--- |
 | **Bootstrap** | `npm install` | Installs dependencies and links workspaces |
 | **Clean** | `npm run clean` | Removes node_modules and output directories |
 | **Build Core** | `npm run build -w packages/core` | Compiles core TS to ESM & CommonJS targets |
 | **Build Pages** | `npm run build -w packages/github-pages` | Bundles static pages with Vite into `dist/` |
 | **Build Electron** | `npm run build -w packages/electron` | Compiles Electron main process scripts into `dist/` |
 | **Build Cloud Run** | `npm run build -w packages/cloudflare` | Performs type-checking on the serverless backend |
| **Build All** | `npm run build` | Compiles all targets in dependency order |
| **Run Tests** | `npm run test` | Executes Vitest on all workspaces |
| **Test Watch** | `npm run test:watch` | Runs Vitest in watch mode |

### Validation Pipelines & Pre-Commit Checks
Before submitting a PR, ensure the following pass:
1. `npm run build` exits with code `0`.
2. `npm run test` exits with code `0` (runs all unit tests in `core`).

---

## 4. Key Source Code Implementations

Detailed source code implementation documentation and code blocks are isolated in dedicated design files to keep this onboarding index high-level:

*   **Session Resolution Hierarchy (`packages/core/src/session.ts`):** Scans URL, query parameters, OOC tags, or metadata annotations to resolve the active session ID. Refer to [docs/detailed-design/session-resolution.md](docs/detailed-design/session-resolution.md).
*   **Turn Key Cryptography (`packages/core/src/crypto.ts`):** Computes unique SHA-256 slice turn keys to isolate state branches and swiping. Refer to [docs/detailed-design/turn-key-crypto.md](docs/detailed-design/turn-key-crypto.md).
*   **State Sandbox Constraints & Rollback (`packages/core/src/sandbox.ts`):** Validates game state width, depth, and length limits, rolling back variables on run crash. Refer to [docs/detailed-design/sandbox-constraints.md](docs/detailed-design/sandbox-constraints.md).
