# RABECCA Design and Deployment Brainstorming Session

**Date:** July 19, 2026

This document summarizes the architectural refinements, CORS handling strategy, and deployment hosting evaluations discussed during our design review session.

---

## 1. Core Architectural Refinement: The Packaging Paradigm

Our core mental model decouples the system into distinct layers: **GUI**, **Stateful Orchestration**, **Stateless Agent**, and **LLM** layers. For different target platforms (GitHub Pages, Electron Desktop, Cloudflare Workers), the distribution is strictly a packaging and component composition issue.

```
┌────────────────────────────────────────────────────────┐
│                       GUI Layer                        │
│             [Chat UI]          [Admin Panel]           │
└───────────────────────────┬────────────────────────────┘
                            ▼
┌────────────────────────────────────────────────────────┐
│              Stateful Orchestration Layer              │
│     [Storage Engine (DB)]  <──>  [Orchestrator Engine] │
└───────────────────────────┬────────────────────────────┘
                            ▼
┌────────────────────────────────────────────────────────┐
│                  Stateless Agent Layer                 │
│     [Multi-node Graph]     <──>  [Code Sandbox]        │
└───────────────────────────┬────────────────────────────┘
                            ▼
┌────────────────────────────────────────────────────────┐
│                       LLM Layer                        │
│    [BYOK (Local/Remote)]   or   [PAYG Reseller Proxy]  │
└────────────────────────────────────────────────────────┘
```

### Key Decisions:
1. **Shared `ByokLlmClient`:** Instead of writing different LLM clients per target environment, we will implement a single, unified `ByokLlmClient` in `@rabecca/core/src/llm.ts` using standard `globalThis.fetch`. This works natively in both web browsers and Node.js environments.
2. **Execution Contexts:**
   * **GitHub Pages:** Executes the entire Orchestration, Graph, and LLM loop directly inside the **browser tab thread**.
   * **Electron:** Executes the loop inside the **Node.js Main Process** backend to serve local client proxy queries on `localhost:3000`.

---

## 2. CORS Handling for Web Clients (GitHub Pages Target)

Because direct browser fetches are blocked by many LLM provider APIs (e.g., OpenAI, Anthropic, Gemini, DeepSeek), we require different strategies based on the provider:

| Provider | Browser CORS Support | Strategy for RABECCA |
| :--- | :--- | :--- |
| **OpenRouter** | **Supported** (`*`) | Connect directly (No proxy required). |
| **OpenAI / Anthropic / Gemini / DeepSeek** | **Blocked** | Prepend requests with a CORS proxy prefix. |
| **Localhost (Ollama, LM Studio)** | **Config Dependent** | Direct connection (requires starting Ollama with `OLLAMA_ORIGINS=*`). |

### Resolution:
* We will implement a **User-Configured CORS Proxy Prefix** in the Admin UI settings.
* When configured, the shared `ByokLlmClient` will automatically prepend this URL (e.g., `https://my-cors-proxy.com/`) to all non-CORS endpoints before making the fetch request.
* Electron desktop users bypass this entirely since Node.js does not enforce CORS.

---

## 3. Serverless Container Deployments (Pay-As-You-Go/Reseller Target)

We evaluated hosting solutions to support sequential, multi-node agentic loops that wait on external LLM responses (averaging **30 to 60 seconds** per user turn).

### Platform Comparison (< 1,000 Subscribers):

1. **Cloudflare Workers (Bypassed for Stateful Loop):**
   * *Problem:* Free tier has a strict **10s wall-clock time limit** (30s on paid tier). Sequential agentic loops waiting on LLM APIs will frequently timeout and crash. 
   * *Verdict:* Unsuitable for stateful orchestration, but remains a great free option for hosting a stateless, lightweight **CORS Proxy**.
2. **Hugging Face Spaces ($0 to $9 / month):**
   * *Pros:* Free tier includes 2 vCPUs and 16GB RAM running 24/7. Upgrades cost $9/month.
   * *Cons:* Not designed for high-availability scaling (no auto-scaling, load balancing, or DDoS mitigation).
3. **Render ($7 / month):**
   * *Pros:* Persistent container that never sleeps, with daily DB backups.
   * *Cons:* Manual horizontal scaling only; requires minimum $7/mo baseline.
4. **Google Cloud Run (Recommended - $0 to Scale):**
   * *Pros:* 
     * **Generous Free Tier:** 2M requests, 180k vCPU-seconds, and 100 GB network egress free per month (meaning **$0/mo** during early and development stages).
     * **Request Timeout:** Configurable up to **60 minutes**.
     * **Scale-to-Zero:** Auto-scales down to zero instances when inactive.
     * **Auto-Scaling:** Seamlessly scales up horizontally to thousands of instances under load.

---

## 4. Serverless Database Strategies (Cloud Run Deployments)

Because Google Cloud Run containers are ephemeral and scale to zero, we **cannot** use local filesystem SQLite database files. We evaluated managed/serverless remote databases:

1. **Render Free PostgreSQL (Not Recommended):**
   * Automatically deletes databases after **90 days** of creation.
2. **Google Cloud SQL (Not Recommended for Startups):**
   * Does not scale to zero; minimum cost of ~**$10–$12/month** for a micro instance 24/7.
3. **Neon Serverless PostgreSQL (Recommended - Free Tier):**
   * Serverless Postgres that autoscales compute and scales to zero when idle.
   * Generous free tier: **10 GB storage** and unlimited network transfer.

### Cross-Cloud Network Cost Analysis (GCP Cloud Run $\leftrightarrow$ Neon AWS):
* **GCP Egress to Neon:** Free under GCP's 100 GB/month egress quota.
* **Neon Ingress:** Free.
* **Neon Egress to GCP:** Free (unlimited on Neon Free Tier; 50 GB free on Paid plans).
* **GCP Ingress:** Free.

**Verdict:** The combination of **Google Cloud Run + Neon Serverless Postgres** results in a **$0.00 operating cost** for low-volume and early stages, while providing enterprise-grade auto-scaling infrastructure.

---

## 5. Finalized Database & Authentication Decisions (Grill Alignments)

### A. Database User Tenancy
We will enforce **Strict User Ownership** across all sessions. 
* Every session and turn record belongs to a specific `userId`.
* The core `StorageEngine` interface signatures will be updated to require `userId` as the first parameter:
  ```typescript
  loadState(userId: string, sessionId: string, turnKey: string): Promise<SessionTurnState | null>;
  saveState(userId: string, sessionId: string, turnKey: string, state: SessionTurnState): Promise<void>;
  listSessions(userId: string): Promise<string[]>;
  ```
* Local single-user distributions (browser IndexedDB, local desktop SQLite) will pass a hardcoded `"local"` string for `userId`.

### B. Database Performance & Caching (Phase 1)
To keep the launch stack simple, lightweight, and cost-free:
* **No Caching:** We will not deploy a Redis or memory-cache layer in Phase 1. 
* We will rely entirely on Neon's fast indexed SQL queries (which execute in $< 1\text{ ms}$) until the platform scales past 10,000 active concurrent users.

### C. Unified Authentication Middleware
The Hono backend API on Cloud Run will support a hybrid validation model:
* **Header Bearer Auth:** External client apps (SillyTavern, JanitorAI) will authenticate using static API keys sent via standard headers: `Authorization: Bearer sk_rabecca_...`. The backend will lookup the key hash in the database to resolve the `userId`.
* **Cookie/JWT Auth:** The native Chat UI (hosted on the same domain/CDN) will authenticate using secure, HTTP-only session cookies. The middleware will extract the `userId` directly from the decoded JWT session token, bypassing the API key lookup database query.

### D. User ID vs. Persona Name ("Username")
To prevent design confusion:
* **`userId`:** The unique database identifier (e.g. UUID) of the authenticated account who owns the API keys and the roleplay session states.
* **`personaName` (formerly "username"):** The character persona prefix extracted from the chat messages (e.g., `"Shan Yu"` in `"Shan Yu: I draw my sword"`).
* **Clarification:** The `personaName` is purely used inside the Level 4 session resolution fallback hierarchy to build the unique session hash. It is **not** the same as the authenticated `userId` and must not be used for access control or billing validations. (Note: The regex and string-matching extraction logic in the codebase remains unchanged).


