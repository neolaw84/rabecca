/**
 * Session ID resolution hierarchy (Section 2.3).
 *
 * Implements the 4-level resolution:
 *   1. Explicit session ID (path param or query param)
 *   2. OOC Tag: [session: <id>]
 *   3. Proxy Annotation: [proxy:...session=<id>]
 *   4. Assistant suffix hash + username hash (fallback)
 */

import crypto from "node:crypto";
import type { ProxyAnnotation } from "../types/session.js";

// ─── Regex Patterns ───────────────────────────────────────────────────────────

/** Level 2: OOC session tag in message content. */
const OOC_SESSION_RE = /\[session:\s*([a-zA-Z0-9_-]+)\]/i;

/** Level 3: Proxy annotation with session ID. */
const PROXY_SESSION_RE = /\[proxy:.*?session=([^\s\]]+)/i;

/** Level 3: Proxy annotation with turn key. */
const PROXY_TURN_RE = /\[proxy:.*?turn=([a-f0-9]{24})/i;

/** Level 4: Username extraction from first line of a user message. */
const USERNAME_RE = /^([^:\n]{1,64}):\s/;

/** Full proxy annotation block (used for stripping). */
const PROXY_ANNOTATION_RE = /\[proxy:[^\]]*\]\n*/g;

// ─── Session ID Resolution ────────────────────────────────────────────────────

export interface CompletionMessage {
  role: "system" | "user" | "assistant";
  content: string | null;
  name?: string;
}

export interface ResolveSessionOptions {
  /** Level 1: Explicit session ID from path or query. */
  explicitSessionId?: string;
  /** The full message array from the completion request. */
  messages: CompletionMessage[];
}

/**
 * Resolve the session ID using the 4-level hierarchy.
 *
 * @returns The resolved session ID string.
 */
export function resolveSessionId(options: ResolveSessionOptions): string {
  const { explicitSessionId, messages } = options;

  // Level 1: Explicit session ID
  if (explicitSessionId) return explicitSessionId;

  // Scan messages newest-to-oldest for Levels 2 and 3
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i]!;
    const content = msg.content ?? "";

    // Level 2: OOC Tag
    const oocMatch = content.match(OOC_SESSION_RE);
    if (oocMatch?.[1]) return oocMatch[1];

    // Level 3: Proxy Annotation
    if (msg.role === "assistant") {
      const proxyMatch = content.match(PROXY_SESSION_RE);
      if (proxyMatch?.[1]) return proxyMatch[1];
    }
  }

  // Level 4: Fallback hash-based resolution
  return computeFallbackSessionId(messages);
}

// ─── Turn Key Generation (Section 2.4.1) ──────────────────────────────────────

/**
 * Generate a 24-character hex turn key from session ID and request timestamp.
 *
 * Formula: SHA-256(session_id + "\0" + epoch_ms).substring(0, 24)
 */
export function generateTurnKey(sessionId: string, epochMs?: number): string {
  const timestamp = epochMs ?? Date.now();
  const input = `${sessionId}\0${timestamp}`;
  return crypto.createHash("sha256").update(input).digest("hex").substring(0, 24);
}

// ─── State Rehydration (Section 2.4.2) ────────────────────────────────────────

/**
 * Extract the previous turn key from the most recent assistant message
 * containing a proxy annotation. Used for state rehydration.
 *
 * @returns The previous turn key, or null if not found.
 */
export function extractPreviousTurnKey(messages: CompletionMessage[]): string | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i]!;
    if (msg.role !== "assistant") continue;

    const content = msg.content ?? "";
    const match = content.match(PROXY_TURN_RE);
    if (match?.[1]) return match[1];
  }
  return null;
}

// ─── Annotation Parsing ───────────────────────────────────────────────────────

/**
 * Parse a proxy annotation block from an assistant message.
 */
export function parseProxyAnnotation(content: string): ProxyAnnotation | null {
  const sessionMatch = content.match(PROXY_SESSION_RE);
  const turnMatch = content.match(PROXY_TURN_RE);

  if (sessionMatch?.[1] && turnMatch?.[1]) {
    return {
      session_id: sessionMatch[1],
      turn_key: turnMatch[1],
    };
  }
  return null;
}

/**
 * Strip all proxy annotation blocks from a message string (Section 2.4.3).
 * Used before forwarding messages to the LLM backend.
 */
export function stripProxyAnnotations(content: string): string {
  return content.replace(PROXY_ANNOTATION_RE, "").trimStart();
}

/**
 * Create a proxy annotation prefix to prepend to assistant responses.
 */
export function formatProxyAnnotation(sessionId: string, turnKey: string): string {
  return `[proxy: session=${sessionId} turn=${turnKey}]\n\n`;
}

// ─── Internal Helpers ─────────────────────────────────────────────────────────

/**
 * Level 4 fallback: compute session ID from assistant suffix hash + username hash.
 */
function computeFallbackSessionId(messages: CompletionMessage[]): string {
  const assistantHash = computeFirstAssistantSuffixHash(messages);
  const usernameHash = computeUsernameHash(messages);
  return `${assistantHash}__${usernameHash}`;
}

/**
 * Find the first assistant message, extract last 300 chars, hash them.
 */
function computeFirstAssistantSuffixHash(messages: CompletionMessage[]): string {
  const assistantMsg = messages.find((m) => m.role === "assistant");
  if (!assistantMsg?.content) return "0".repeat(16);

  // Strip proxy annotations before hashing
  const cleaned = stripProxyAnnotations(assistantMsg.content);
  const nonWhitespace = cleaned.replace(/\s+/g, "");
  const suffix = nonWhitespace.slice(-300);

  return crypto.createHash("md5").update(suffix).digest("hex").substring(0, 16);
}

/**
 * Find the last user message, extract the username prefix, hash it.
 */
function computeUsernameHash(messages: CompletionMessage[]): string {
  // Search backwards for the last user message
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i]!;
    if (msg.role !== "user" || !msg.content) continue;

    const firstLine = msg.content.split("\n")[0] ?? "";
    const match = firstLine.match(USERNAME_RE);
    if (match?.[1]) {
      return crypto.createHash("md5").update(match[1]).digest("hex").substring(0, 16);
    }
  }

  return "0".repeat(16);
}
