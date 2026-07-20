import { describe, it, expect, beforeEach } from "vitest";
import { JsonFileStorage } from "./json-file.js";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

function createTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "rabecca-test-"));
}

describe("JsonFileStorage", () => {
  let tempDir: string;
  let storage: JsonFileStorage;

  beforeEach(() => {
    tempDir = createTempDir();
    storage = new JsonFileStorage("test-session", tempDir, 5);
  });

  it("returns empty state for cold start (null key)", async () => {
    const state = await storage.getBeforeState(null);
    expect(state).toEqual({ state: {}, plan: [], summary: "" });
  });

  it("saves and retrieves a turn", async () => {
    const before = { state: { hp: 100 }, plan: [], summary: "" };
    const after = { state: { hp: 85 }, plan: [], summary: "Took damage." };
    const metadata = {
      last_summary_turn: 1,
      last_plan_turn: 0,
      last_cleanup_turn: 0,
    };

    await storage.saveTurn("turn001", before, after, metadata);

    const retrieved = await storage.getBeforeState("turn001");
    expect(retrieved.state.hp).toBe(85);
    expect(retrieved.summary).toBe("Took damage.");
  });

  it("throws for missing turn key", async () => {
    await expect(storage.getBeforeState("nonexistent")).rejects.toThrow(
      "Turn key not found",
    );
  });

  it("prunes old turns beyond maxSize", async () => {
    for (let i = 0; i < 10; i++) {
      await storage.saveTurn(
        `turn${i.toString().padStart(3, "0")}`,
        { state: {}, plan: [], summary: "" },
        { state: { turn: i }, plan: [], summary: "" },
        { last_summary_turn: 0, last_plan_turn: 0, last_cleanup_turn: 0 },
      );
    }

    const turns = await storage.getAllTurns();
    expect(Object.keys(turns).length).toBeLessThanOrEqual(5);
  });

  it("resets session", async () => {
    await storage.saveTurn(
      "turn001",
      { state: {}, plan: [], summary: "" },
      { state: { hp: 50 }, plan: [], summary: "" },
      { last_summary_turn: 0, last_plan_turn: 0, last_cleanup_turn: 0 },
    );

    await storage.reset();

    const turns = await storage.getAllTurns();
    expect(Object.keys(turns)).toHaveLength(0);
  });

  it("lists sessions", async () => {
    // Save a turn so the file is created
    await storage.saveTurn(
      "turn001",
      { state: {}, plan: [], summary: "" },
      { state: {}, plan: [], summary: "" },
      { last_summary_turn: 0, last_plan_turn: 0, last_cleanup_turn: 0 },
    );

    // Create another session file
    const storage2 = new JsonFileStorage("other-session", tempDir, 5);
    await storage2.saveTurn(
      "turn001",
      { state: {}, plan: [], summary: "" },
      { state: {}, plan: [], summary: "" },
      { last_summary_turn: 0, last_plan_turn: 0, last_cleanup_turn: 0 },
    );

    const sessions = await JsonFileStorage.listSessions(tempDir);
    expect(sessions).toContain("test-session");
    expect(sessions).toContain("other-session");
  });

  it("deletes session file", async () => {
    await storage.saveTurn(
      "turn001",
      { state: {}, plan: [], summary: "" },
      { state: {}, plan: [], summary: "" },
      { last_summary_turn: 0, last_plan_turn: 0, last_cleanup_turn: 0 },
    );

    await storage.delete();

    const sessions = await JsonFileStorage.listSessions(tempDir);
    expect(sessions).not.toContain("test-session");
  });

  it("imports and retrieves data", async () => {
    const data = {
      turn001: {
        before: { state: { hp: 100 }, plan: [], summary: "" },
        after: { state: { hp: 85 }, plan: ["Defeated goblin"], summary: "Victory" },
        metadata: { last_summary_turn: 1, last_plan_turn: 0, last_cleanup_turn: 0 },
        accessed_at: "2026-01-01T00:00:00.000Z",
      },
    };

    await storage.importData(data);

    const turns = await storage.getAllTurns();
    expect(turns["turn001"]).toBeDefined();
    expect(turns["turn001"].after.state.hp).toBe(85);
  });

  it("normalizes plan arrays during import", async () => {
    const data = {
      turn001: {
        before: { state: {}, plan: [], summary: "" },
        after: { state: {}, plan: ["Plain task"], summary: "" },
        metadata: { last_summary_turn: 0, last_plan_turn: 0, last_cleanup_turn: 0 },
      },
    };

    await storage.importData(data);

    const turns = await storage.getAllTurns();
    expect(turns["turn001"].after.plan[0]).toEqual({
      id: 1,
      description: "Plain task",
      status: "to-do",
    });
  });
});
