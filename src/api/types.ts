/**
 * API type definitions for the RABECCA HTTP server.
 */

import type { SessionMetadata, TurnRecord } from "../types/session.js";

// ─── Request Types ────────────────────────────────────────────────────────────

/** Standard OpenAI Chat Completions request payload. */
export interface ChatCompletionRequest {
  model: string;
  messages: Array<{
    role: "system" | "user" | "assistant";
    content: string | null;
    name?: string;
  }>;
  stream?: boolean;
  temperature?: number;
  max_tokens?: number;
  tools?: unknown[];
}

/** Session import payload. */
export interface SessionImportRequest {
  turns: Record<string, unknown>;
}

// ─── Response Types ───────────────────────────────────────────────────────────

export interface SessionsListResponse {
  sessions: string[];
  count: number;
}

export interface SessionDetailResponse {
  session_id: string;
  current_state: {
    state: Record<string, unknown>;
    plan: unknown[];
    summary: string;
  };
  metadata: SessionMetadata;
  turns: Record<string, TurnRecord>;
}

export interface StatusResponse {
  status: "ok" | "error";
  sandbox_engine: string;
  storage_engine: string;
  active_sessions: number;
  uptime_seconds: number;
  version: string;
}

export interface ErrorResponse {
  error: string;
  details?: string;
}
