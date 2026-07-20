import { describe, it, expect } from "vitest";
import {
  resolveSessionId,
  generateTurnKey,
  extractPreviousTurnKey,
  parseProxyAnnotation,
  stripProxyAnnotations,
  formatProxyAnnotation,
} from "./session-resolver.js";
import type { CompletionMessage } from "./session-resolver.js";

describe("resolveSessionId", () => {
  it("Level 1: returns explicit session ID", () => {
    const result = resolveSessionId({
      explicitSessionId: "my-campaign",
      messages: [],
    });
    expect(result).toBe("my-campaign");
  });

  it("Level 1: explicit session ID overrides other levels", () => {
    const messages: CompletionMessage[] = [
      { role: "user", content: "Hello [session: campaign_01]" },
      {
        role: "assistant",
        content: "[proxy: session=abc123 turn=deadbeef]\n\nHello!",
      },
    ];
    const result = resolveSessionId({
      explicitSessionId: "explicit-campaign",
      messages,
    });
    expect(result).toBe("explicit-campaign");
  });

  it("Level 2: extracts OOC session tag", () => {
    const messages: CompletionMessage[] = [
      { role: "user", content: "Hello [session: campaign_01] let's play" },
    ];
    const result = resolveSessionId({ messages });
    expect(result).toBe("campaign_01");
  });

  it("Level 2: scans messages newest-to-oldest", () => {
    const messages: CompletionMessage[] = [
      { role: "user", content: "Earlier [session: older_session]" },
      { role: "user", content: "Hello [session: newest_session]" },
    ];
    const result = resolveSessionId({ messages });
    expect(result).toBe("newest_session");
  });

  it("Level 2: OOC tag is case-insensitive", () => {
    const messages: CompletionMessage[] = [
      { role: "user", content: "[SESSION: CASE_TEST]" },
    ];
    const result = resolveSessionId({ messages });
    expect(result).toBe("CASE_TEST");
  });

  it("Level 3: extracts proxy annotation session", () => {
    const messages: CompletionMessage[] = [
      {
        role: "assistant",
        content: "[proxy: session=abc123 turn=deadbeef]\n\nHello traveler!",
      },
    ];
    const result = resolveSessionId({ messages });
    expect(result).toBe("abc123");
  });

  it("Level 3: proxy annotation only matches assistant messages", () => {
    const messages: CompletionMessage[] = [
      { role: "user", content: "[proxy: session=user_session turn=deadbeef]" },
      {
        role: "assistant",
        content: "[proxy: session=assistant_session turn=deadbeef]\n\nHello!",
      },
    ];
    const result = resolveSessionId({ messages });
    expect(result).toBe("assistant_session");
  });

  it("Level 4: falls back to hash-based ID", () => {
    const messages: CompletionMessage[] = [
      {
        role: "assistant",
        content: "Welcome brave adventurer to the tavern!",
      },
      { role: "user", content: "Shan Yu: I draw my weapon" },
    ];
    const result = resolveSessionId({ messages });
    expect(result).toMatch(/^[a-f0-9]{16}__[a-f0-9]{16}$/);
  });

  it("Level 4: produces stable hashes for same input", () => {
    const messages: CompletionMessage[] = [
      { role: "assistant", content: "Welcome to the tavern!" },
      { role: "user", content: "Shan Yu: Hello" },
    ];
    const result1 = resolveSessionId({ messages });
    const result2 = resolveSessionId({ messages });
    expect(result1).toBe(result2);
  });

  it("Level 4: different assistant content produces different hashes", () => {
    const messages1: CompletionMessage[] = [
      { role: "assistant", content: "Welcome to the tavern!" },
      { role: "user", content: "Shan Yu: Hello" },
    ];
    const messages2: CompletionMessage[] = [
      { role: "assistant", content: "Greetings traveler!" },
      { role: "user", content: "Shan Yu: Hello" },
    ];
    const result1 = resolveSessionId({ messages: messages1 });
    const result2 = resolveSessionId({ messages: messages2 });
    expect(result1).not.toBe(result2);
  });

  it("Level 4: different usernames produce different hashes", () => {
    const messages1: CompletionMessage[] = [
      { role: "assistant", content: "Welcome to the tavern!" },
      { role: "user", content: "Shan Yu: Hello" },
    ];
    const messages2: CompletionMessage[] = [
      { role: "assistant", content: "Welcome to the tavern!" },
      { role: "user", content: "Mulan: Hello" },
    ];
    const result1 = resolveSessionId({ messages: messages1 });
    const result2 = resolveSessionId({ messages: messages2 });
    expect(result1).not.toBe(result2);
  });

  it("Level 4: strips proxy annotations before hashing assistant suffix", () => {
    const messagesWithoutProxy: CompletionMessage[] = [
      { role: "assistant", content: "Welcome to the tavern!" },
      { role: "user", content: "Shan Yu: Hello" },
    ];
    const messagesWithProxy: CompletionMessage[] = [
      {
        role: "assistant",
        content: "[proxy: turn=deadbeefdeadbeefdeadbeef]\n\nWelcome to the tavern!",
      },
      { role: "user", content: "Shan Yu: Hello" },
    ];

    const resultWithoutProxy = resolveSessionId({ messages: messagesWithoutProxy });
    const resultWithProxy = resolveSessionId({ messages: messagesWithProxy });

    expect(resultWithProxy).toMatch(/^[a-f0-9]{16}__[a-f0-9]{16}$/);
    expect(resultWithProxy).toBe(resultWithoutProxy);
  });

  it("Level 4: falls back when assistant message has only proxy annotation", () => {
    const messages: CompletionMessage[] = [
      {
        role: "assistant",
        content: "[proxy: turn=deadbeefdeadbeefdeadbeef]\n\n",
      },
      { role: "user", content: "Shan Yu: Hello" },
    ];
    const result = resolveSessionId({ messages });
    expect(result).toMatch(/^[a-f0-9]{16}__[a-f0-9]{16}$/);
  });
});

describe("generateTurnKey", () => {
  it("generates a 24-char hex string", () => {
    const key = generateTurnKey("session123", 1000000);
    expect(key).toHaveLength(24);
    expect(key).toMatch(/^[a-f0-9]{24}$/);
  });

  it("produces deterministic output for same inputs", () => {
    const key1 = generateTurnKey("session123", 1000000);
    const key2 = generateTurnKey("session123", 1000000);
    expect(key1).toBe(key2);
  });

  it("produces different output for different inputs", () => {
    const key1 = generateTurnKey("session123", 1000000);
    const key2 = generateTurnKey("session123", 1000001);
    expect(key1).not.toBe(key2);
  });
});

describe("extractPreviousTurnKey", () => {
  it("extracts turn key from proxy annotation", () => {
    const messages: CompletionMessage[] = [
      {
        role: "assistant",
        content: "[proxy: session=abc turn=abcdef1234567890abcdef12]\n\nHello!",
      },
    ];
    expect(extractPreviousTurnKey(messages)).toBe("abcdef1234567890abcdef12");
  });

  it("returns null when no annotation found", () => {
    const messages: CompletionMessage[] = [
      { role: "assistant", content: "Hello traveler!" },
    ];
    expect(extractPreviousTurnKey(messages)).toBeNull();
  });

  it("uses the most recent assistant message", () => {
    const messages: CompletionMessage[] = [
      {
        role: "assistant",
        content: "[proxy: session=abc turn=aaaaaaaaaaaaaaaaaaaaaaaa]\n\nOlder",
      },
      {
        role: "assistant",
        content: "[proxy: session=abc turn=zzzzzzzzzzzzzzzzzzzzzz]\n\nRecent",
      },
    ];
    expect(extractPreviousTurnKey(messages)).toBe("aaaaaaaaaaaaaaaaaaaaaaaa");
  });

  it("ignores non-assistant messages", () => {
    const messages: CompletionMessage[] = [
      { role: "user", content: "[proxy: session=abc turn=abcdef1234567890abcdef12]" },
    ];
    expect(extractPreviousTurnKey(messages)).toBeNull();
  });
});

describe("stripProxyAnnotations", () => {
  it("removes proxy annotation block", () => {
    const input =
      "[proxy: session=abc turn=deadbeefdeadbeefdeadbeef]\n\nHello!";
    expect(stripProxyAnnotations(input)).toBe("Hello!");
  });

  it("removes multiple annotation blocks", () => {
    const input =
      "[proxy: session=abc turn=deadbeefdeadbeefdeadbeef]\n\n[proxy: session=xyz turn=feedfeedfeedfeedfeedfe]\n\nHello!";
    expect(stripProxyAnnotations(input)).toBe("Hello!");
  });

  it("preserves content without annotations", () => {
    expect(stripProxyAnnotations("Just normal text")).toBe("Just normal text");
  });

  it("trims leading whitespace after stripping", () => {
    const input = "[proxy: session=abc turn=deadbeefdeadbeefdeadbeef]\n\n\n\nHello!";
    expect(stripProxyAnnotations(input)).toBe("Hello!");
  });
});

describe("parseProxyAnnotation", () => {
  it("parses session and turn from annotation", () => {
    const result = parseProxyAnnotation(
      "[proxy: session=my_session turn=abcdef1234567890abcdef12]",
    );
    expect(result).toEqual({
      session_id: "my_session",
      turn_key: "abcdef1234567890abcdef12",
    });
  });

  it("returns null for missing annotation", () => {
    expect(parseProxyAnnotation("no annotation here")).toBeNull();
  });
});

describe("formatProxyAnnotation", () => {
  it("formats correctly", () => {
    const result = formatProxyAnnotation("sess1", "a".repeat(24));
    expect(result).toBe(`[proxy: session=sess1 turn=${"a".repeat(24)}]\n\n`);
  });
});
