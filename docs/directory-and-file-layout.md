# RABECCA Directory and File Layout

This document provides a comprehensive map of the RABECCA repository, describing the purpose of each file and directory across the monorepo.

---

## 1. Monorepo Configuration & Root Files

The root workspace contains configuration files for package management, code style, global rules, and unit testing workspace routing.

*   `package.json`: Main workspace configuration defining dependency links for all 4 packages under `packages/*` and common workspace commands.
*   `tsconfig.json`: Base TypeScript compiler options extended by all sub-packages.
*   `vitest.workspace.ts`: Configures Vitest to run unit tests in each sub-workspace.
*   `README.md`: Short introduction to the repository.
*   `LICENSE`: Standard software license configuration.
*   `AGENTS.md` / `GEMINI.md` / `CLAUDE.md`: Onboarding guidelines and instructions for AI agents.

---

## 2. Documentation (`docs/`)

The documentation directory serves as the onboarding index and reference repository for the system's design and features.

*   [ai-index.md](docs/ai-index.md): Entry point and index for AI agents onboarding onto the project.
*   [specifications.md](docs/specifications.md): Core functional specifications, reverse-engineered behaviors, state shapes, and API definitions.
*   [design.md](docs/design.md): Architectural design doc outlining SOLID usage, data flows, and platform-specific target strategies.
*   [findings-from-throwaway-prototype.md](docs/findings-from-throwaway-prototype.md): Design lessons, tools metadata, prompt assembly styles, and message history optimization parsed from the throwaway Python prototype.
*   [philosophies.md](docs/philosophies.md): Core engineering, product, and deployment philosophies guiding RABECCA's architecture.
*   [directory-and-file-layout.md](docs/directory-and-file-layout.md): (This file) Complete folder structure map for the project.
*   **`plans/`** (Roadmaps and schedules):
    *   [core-development-plan-260716.md](docs/plans/core-development-plan-260716.md): Step-by-step developer roadmap split into 4 logical work sessions.
*   **`detailed-design/`** (Low-level implementation code snippets and database schema structures):
    *   [session-resolution.md](docs/detailed-design/session-resolution.md): Code snippet resolving session IDs.
    *   [turn-key-crypto.md](docs/detailed-design/turn-key-crypto.md): Code snippet calculating turn keys.
    *   [sandbox-constraints.md](docs/detailed-design/sandbox-constraints.md): Code snippet running transactional JavaScript sandboxes.
    *   [core-interfaces.md](docs/detailed-design/core-interfaces.md): Interface definitions for storage, LLM, and sandbox engines.
    *   [database-schemas.md](docs/detailed-design/database-schemas.md): Relational tables DDL and IndexedDB model definitions.
    *   [client-strategies.md](docs/detailed-design/client-strategies.md): Frontend strategy pattern abstractions and classes.

---

## 3. Packages (`packages/`)

The repository uses npm workspaces to isolate core libraries from runtime-specific environments.

### 3.1 Core Engine (`packages/core/`)
The library containing pure platform-agnostic business logic, state machines, prompt generation, cryptography, and sandbox transaction adapters.

*   `package.json`: Library metadata exporting CJS, ESM, and DTS declarations using `tsup`.
*   `tsconfig.json`: Compiler options targeting ES2022 output.
*   `src/index.ts`: Unified entry point exporting all core modules.
*   `src/types.ts`: Game state contracts (`GameState`, `SessionInfo`), and interface declarations (`SandboxConfig`, `SandboxInterpreter`, `GraphConfig`, `GraphState`, etc.).
*   `src/crypto.ts`: Pure JavaScript implementations of MD5 and SHA-256 (used for level-3 session resolution and turn-pair encryption keys).
*   `src/session.ts`: The session resolver resolving IDs via path, query parameters, OOC tags, or suffix hashes.
*   `src/prompt.ts`: Injects dynamic state blocks into base instructions and handles `[proxy: ...]` annotation cleaning.
*   `src/graph.ts`: State machine orchestrator evaluating transitions, periodic trigger logic, and recursion budget boundaries.
*   `src/sandbox.ts`: State constraints check (width, depth, string lengths) and transactional rollback/commit wrapper.
*   `test/core.test.ts`: Complete unit testing suite verifying all logic in `@rabecca/core`.

---

### 3.2 Target Applications & Runtimes

#### GitHub Pages Static Web App (`packages/github-pages/`)
The static frontend application delivering RABECCA client-side in the browser.
*   `index.html`: Client-side interface entry.
*   `vite.config.ts`: Configuration for Vite development and static production builds.
*   `src/main.ts`: Initializes the client browser script, integrating core library routines.

#### Electron Desktop Target (`packages/electron/`)
Desktop application wrapping the core loop with native OS APIs and a local server interface.
*   `src/main.ts`: Main process running Electron initialization and managing IPC communication.
*   `src/preload.ts`: Exposes secure renderer processes bindings.

#### Cloud Run Serverless Endpoint (`packages/cloudflare/`)
Serverless container runtime delivering the metered reselling proxy API.
*   `src/index.ts`: Implements request routing, billing logic, and PostgreSQL database interactions.
