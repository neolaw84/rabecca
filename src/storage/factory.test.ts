import { describe, it, expect } from "vitest";
import { createStorage, listAllSessions } from "./factory.js";
import { JsonFileStorage } from "./json-file.js";
import { SqliteStorage } from "./sqlite.js";
import { PostgresStorage } from "./postgres.js";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

function createTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "rabecca-factory-test-"));
}

describe("createStorage", () => {
  it("creates JsonFileStorage for json engine", () => {
    const tempDir = createTempDir();
    const storage = createStorage({
      engine: "json",
      sessionId: "factory-test",
      storageDir: tempDir,
      maxSize: 5,
    });

    expect(storage).toBeInstanceOf(JsonFileStorage);
  });

  it("creates SqliteStorage for sqlite engine", () => {
    const tempDir = createTempDir();
    const storage = createStorage({
      engine: "sqlite",
      sessionId: "factory-test",
      storageDir: tempDir,
      maxSize: 5,
    });

    expect(storage).toBeInstanceOf(SqliteStorage);

    try {
      storage.delete();
    } catch {
      // ignore cleanup errors
    }
  });

  it("creates PostgresStorage for postgres engine", () => {
    const storage = createStorage({
      engine: "postgres",
      sessionId: "factory-test",
      maxSize: 5,
      connectionString: "postgresql://localhost/test",
    });

    expect(storage).toBeInstanceOf(PostgresStorage);
  });

  it("throws for unknown engine", () => {
    expect(() =>
      createStorage({
        engine: "unknown" as "json",
        sessionId: "factory-test",
      }),
    ).toThrow("Unknown storage engine");
  });
});

describe("listAllSessions", () => {
  it("lists sessions for json engine", async () => {
    const tempDir = createTempDir();
    const storage = createStorage({
      engine: "json",
      sessionId: "listable-session",
      storageDir: tempDir,
      maxSize: 5,
    });

    await storage.saveTurn(
      "turn001",
      { state: {}, plan: [], summary: "" },
      { state: {}, plan: [], summary: "" },
      { last_summary_turn: 0, last_plan_turn: 0, last_cleanup_turn: 0 },
    );

    const sessions = await listAllSessions({
      engine: "json",
      storageDir: tempDir,
    });

    expect(sessions).toContain("listable-session");
  });
});
