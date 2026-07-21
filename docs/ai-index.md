# RABECCA: AI Onboarding & Project Guide

Welcome! This document provides key architectural context, setup guides, and validation workflows for RABECCA. Please trust these instructions and only perform general repository searches if the information here is incomplete or found to be in error.

---

## 1. High-Level Overview

**RABECCA (RPG Agent BEhind Chat Completion API)** is a stateful middleware proxy written in TypeScript. It sits between text-based RPG frontends (e.g., SillyTavern, JanitorAI) and LLM completion backends (e.g., OpenRouter, OpenAI, Gemini).

### Key Project Metadata
- **Project Type:** Node.js backend API (Fastify) with a static Admin SPA dashboard (`client/`).
- **Target Runtime:** Node.js v18+.
- **Languages:** TypeScript, JavaScript, HTML/CSS (Vanilla).
- **Core Frameworks & Tools:** Fastify, Vitest (Testing), Zod (Validation), Better-SQLite3, Pg (PostgreSQL client), node:vm.
- **Project Size:** Small/Medium (~3,000 lines of TS/JS code).

---

## 2. Setup, Build & Validation Instructions

Follow these exact command sequences to set up, build, and validate code changes.

### Environment & Preconditions
Create a `.env` file from the template before running or testing:
```bash
cp .env.example .env
```
Ensure that `RPG_AGENT_PROXY_KEY` is set inside your `.env` file (e.g., `RPG_AGENT_PROXY_KEY=your-secret-key-here`). This key guards the proxy API and admin panel only. Upstream LLM credentials come from connection profiles (see `/v1/profiles` in the admin dashboard); if no profiles exist, `RABECCA_UPSTREAM_KEY` (or `RPG_AGENT_PROXY_KEY` as a last resort) acts as a fallback upstream key.

### Command Workflows
Always execute commands from the project root directory.

1. **Bootstrap (Dependency Installation):**
   ```bash
   npm install
   ```
   *Note: Always run `npm install` first. Native modules like `better-sqlite3` require correct compilation/linking.*

2. **Build Project:**
   ```bash
   npm run build
   ```
   *Compiles TypeScript source code (`src/`) to output directory (`dist/`).*

3. **Type-Checking:**
   ```bash
   npm run typecheck
   ```
   *Runs `tsc --noEmit` to verify type safety without writing output.*

4. **Linting:**
   ```bash
   npm run lint
   ```
   *Runs ESLint on `src/`. If there are auto-fixable errors, run `npm run lint:fix`.*

5. **Testing:**
   ```bash
   npm test
   ```
   *Runs the Vitest suite synchronously. All 161 tests must pass.*

6. **Local Development (Hot Reload):**
   ```bash
   npm run dev
   ```
   *Runs the API server using `tsx` and watches for source file changes.*

7. **Production Run:**
   ```bash
   npm run build && npm start
   ```

8. **Docker Support:**
   ```bash
   docker compose up --build
   ```

---

## 3. Project Architecture & Layout

### Codebase Organization

- `configs.yaml` - Default configuration parameters for session storage, sandbox timeouts, triggers, and LLM providers.
- `src/` - Primary TypeScript codebase:
  - [src/index.ts](src/index.ts) - Entry point. Sets up the server and hooks graceful shutdown signals.
  - [src/api/](src/api/) - Fastify server creation, authentication middleware, and API routes (`/v1/chat/completions`, `/v1/sessions`, `/oauth`).
  - [src/core/](src/core/) - Core functionality:
    - [config.ts](src/core/config.ts) - Loads and parses `configs.yaml`.
    - [sandbox.ts](src/core/sandbox.ts) - Safe JavaScript sandbox using Node `node:vm` with CSPNG randomizers and strict guardrails.
    - [session-resolver.ts](src/core/session-resolver.ts) - Resolves campaigns based on headers, annotations, OOC tags, or MD5 fallback hashes.
    - [triggers.ts](src/core/triggers.ts) - Staggered periodic node firing formulas based on turn offsets.
  - [src/storage/](src/storage/) - State persistence abstraction layers (`json`, `sqlite`, and `postgres` engines).
  - [src/llm/](src/llm/) - Handles LLM API connections and dynamic prompt assembly.
    - [src/llm/providers/](src/llm/providers/) - Credential provider abstraction (Strategy + Registry): `preset`, `custom`, `openrouter-oauth` (PKCE), and `rabecca-credit` (stub for the separate billing project).
  - [src/orchestration/](src/orchestration/) - Node-based Langgraph-like state machine coordinating turn flow, planning, summaries, and tools.
  - [src/tools/](src/tools/) - Standard OpenAI-compatible tool definitions and execution dispatchers.
  - [src/types/](src/types/) - Shared configuration and session TypeScript types and Zod schemas.
- `electron/` - Electron desktop target: `main.ts` (spawns Fastify on 127.0.0.1, per-install proxy key, sqlite storage in userData) and `preload.ts`. Build with `npm run electron:build`; package installers with `npm run electron:dist:{win,mac,linux}` (electron-builder → `release/`).
- `client/` - Admin SPA HTML interface for diagnostic monitoring, session audits, and LLM connection profile management.

### Development Guardrails
- **Branching Turn Isolation:** State updates are saved using a `turn_key` hash. Standard client swipes do not corrupt state because RABECCA fetches the previous `turn_key` state and starts a clean sub-branch.
- **Sandbox Guardrails:** State mutations in the sandbox are rolled back if they violate:
  - Object Nesting Depth > 4
  - Sub-object Width > 32 keys/items
  - String Length > 80 characters
- **Continuous Integration Validation Checklist:**
  Before checking in changes or opening a PR, always run:
  1. `npm run lint`
  2. `npm run typecheck`
  3. `npm test`
