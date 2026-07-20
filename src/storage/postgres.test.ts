import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import pg from "pg";
import { PostgresStorage } from "./postgres.js";
import type { StateBundle, SessionMetadata } from "../types/session.js";

describe("PostgresStorage", () => {
  let storage: PostgresStorage;
  let querySpy: any;
  let connectSpy: any;
  let mockClient: any;

  beforeEach(async () => {
    // Reset pool in PostgresStorage so a new pool is initialized if needed
    await PostgresStorage.closePool();

    storage = new PostgresStorage("test-postgres-session", 5, "postgresql://localhost/test");

    // Create a mock client for transaction tests
    mockClient = {
      query: vi.fn().mockResolvedValue({ rows: [] }),
      release: vi.fn(),
    };

    // Spy on pg.Pool.prototype methods
    querySpy = vi.spyOn(pg.Pool.prototype, "query").mockResolvedValue({ rows: [] });
    connectSpy = vi.spyOn(pg.Pool.prototype, "connect").mockResolvedValue(mockClient);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await PostgresStorage.closePool();
  });

  it("returns empty state for cold start (null key)", async () => {
    const state = await storage.getBeforeState(null);
    expect(state).toEqual({ state: {}, plan: [], summary: "" });
  });

  it("retrieves before state from database on success", async () => {
    const mockState: StateBundle = {
      state: { hp: 90 },
      plan: [],
      summary: "Some summary",
    };

    querySpy.mockResolvedValueOnce({
      rows: [{ after_state: mockState }],
    });

    const result = await storage.getBeforeState("turn001");
    expect(result.state.hp).toBe(90);
    expect(result.summary).toBe("Some summary");

    expect(querySpy).toHaveBeenCalledWith(
      expect.stringContaining("SELECT after_state FROM session_turns"),
      ["test-postgres-session", "turn001"],
    );
  });

  it("throws error when turn key is not found in database", async () => {
    querySpy.mockResolvedValueOnce({
      rows: [],
    });

    await expect(storage.getBeforeState("nonexistent")).rejects.toThrow("Turn key not found");
  });

  it("saves a turn and executes transaction with LRU pruning", async () => {
    const before: StateBundle = { state: { hp: 100 }, plan: [], summary: "" };
    const after: StateBundle = { state: { hp: 85 }, plan: [], summary: "Took damage" };
    const metadata: SessionMetadata = {
      last_summary_turn: 1,
      last_plan_turn: 0,
      last_cleanup_turn: 0,
    };

    await storage.saveTurn("turn002", before, after, metadata);

    // Verify transaction block is run on the connect client
    expect(mockClient.query).toHaveBeenNthCalledWith(1, "BEGIN");
    expect(mockClient.query).toHaveBeenNthCalledWith(2, expect.stringContaining("INSERT INTO"), expect.any(Array));
    expect(mockClient.query).toHaveBeenNthCalledWith(3, expect.stringContaining("DELETE FROM"), expect.any(Array));
    expect(mockClient.query).toHaveBeenNthCalledWith(4, "COMMIT");
    expect(mockClient.release).toHaveBeenCalled();
  });

  it("rolls back transaction on saveTurn error", async () => {
    const before: StateBundle = { state: {}, plan: [], summary: "" };
    const after: StateBundle = { state: {}, plan: [], summary: "" };
    const metadata: SessionMetadata = {
      last_summary_turn: 0,
      last_plan_turn: 0,
      last_cleanup_turn: 0,
    };

    // Make insert query throw an error
    mockClient.query.mockImplementation((sql: string) => {
      if (sql.includes("INSERT")) {
        throw new Error("DB Error");
      }
      return Promise.resolve({ rows: [] });
    });

    await expect(storage.saveTurn("turn003", before, after, metadata)).rejects.toThrow("DB Error");

    expect(mockClient.query).toHaveBeenCalledWith("ROLLBACK");
    expect(mockClient.release).toHaveBeenCalled();
  });

  it("resets session history", async () => {
    await storage.reset();

    expect(querySpy).toHaveBeenCalledWith(
      "DELETE FROM session_turns WHERE session_id = $1",
      ["test-postgres-session"],
    );
  });

  it("lists all session IDs", async () => {
    querySpy.mockResolvedValueOnce({
      rows: [
        { session_id: "campaign-1" },
        { session_id: "campaign-2" },
      ],
    });

    const sessions = await PostgresStorage.listSessions("postgresql://localhost/test");
    expect(sessions).toEqual(["campaign-1", "campaign-2"]);
    expect(querySpy).toHaveBeenCalledWith(expect.stringContaining("SELECT DISTINCT session_id FROM session_turns"));
  });
});
