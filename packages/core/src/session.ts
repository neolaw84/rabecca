import { md5 } from "./crypto.js";
import { ChatMessage } from "./types.js";

/**
 * Resolves the session_id from a request based on the 4-level hierarchy:
 * 1. Explicit Session ID (URL path or query parameter)
 * 2. OOC (Out-Of-Character) tag [session:X] in message history (newest to oldest)
 * 3. Proxy Annotation [proxy: session=X turn=Y] in assistant messages (newest to oldest)
 * 4. Suffix Hash + Username Fallback (MD5 of concatenated suffix of system/assistant message + username prefix, stripped of whitespace)
 * Fallback: "unknown-session"
 */
export function resolveSessionId(options: {
  urlPath?: string;
  queryParams?: Record<string, string>;
  messages?: ChatMessage[];
}): string {
  // Level 1: Explicit Session ID
  // Check Query Parameter
  if (options.queryParams && options.queryParams.session_id) {
    return options.queryParams.session_id;
  }
  // Check URL path (e.g., /v1/session-123/chat/completions)
  if (options.urlPath) {
    const match = options.urlPath.match(/\/v1\/([a-zA-Z0-9_\-]+)\/chat\/completions/);
    if (match && match[1]) {
      return match[1];
    }
  }

  // Level 2: OOC Tag in history (newest to oldest)
  if (options.messages && options.messages.length > 0) {
    const oocRegex = /\[session:\s*([a-zA-Z0-9_\-]+)\]/i;
    for (let i = options.messages.length - 1; i >= 0; i--) {
      const msg = options.messages[i];
      if (msg.content) {
        const match = msg.content.match(oocRegex);
        if (match && match[1]) {
          return match[1];
        }
      }
    }
  }

  // Level 3: Proxy Annotation in assistant messages (newest to oldest)
  if (options.messages && options.messages.length > 0) {
    for (let i = options.messages.length - 1; i >= 0; i--) {
      const msg = options.messages[i];
      if (msg.role === "assistant" && msg.content) {
        const match = msg.content.match(
          /^\[proxy:\s*session=([a-zA-Z0-9_\-]+)\s+turn=[a-fA-F0-9]+\]/
        );
        if (match && match[1]) {
          return match[1];
        }
      }
    }
  }

  // Level 4: Suffix Hash + Username Fallback
  if (options.messages && options.messages.length > 0) {
    // 1. Get raw 300 characters suffix of the system prompt (or first assistant message)
    let msgSource = options.messages.find(m => m.role === "system");
    if (!msgSource) {
      msgSource = options.messages.find(m => m.role === "assistant");
    }

    let suffix = "";
    if (msgSource && msgSource.content) {
      const content = msgSource.content;
      suffix = content.substring(Math.max(0, content.length - 300));
    }

    // 2. Fish out username prefix from last user message
    const userMessages = options.messages.filter(m => m.role === "user");
    let username = "";
    if (userMessages.length > 0) {
      const lastUserMsg = userMessages[userMessages.length - 1];
      if (lastUserMsg.content) {
        const firstLine = lastUserMsg.content.split("\n")[0] || "";
        const usernameMatch = firstLine.match(/^([^:\n]{1,64}):\s/);
        if (usernameMatch && usernameMatch[1]) {
          username = usernameMatch[1];
        }
      }
    }

    // 3. Concatenate and 4. strip all whitespace
    const concatenated = suffix + username;
    const stripped = concatenated.replace(/\s+/g, "");

    // 5. MD5 of stripped content
    if (stripped) {
      return md5(stripped);
    }
  }

  return "unknown-session";
}
