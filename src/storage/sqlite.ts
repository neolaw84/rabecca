/**
 * SQLite sharded storage engine (Section 7.3).
 *
 * One `.db` file per session/campaign. Designed for desktop clients
 * and Electron environments where players can back up or share
 * a single `.db` file containing their entire campaign history.
 */

import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { BaseSessionStorage, createEmptyState, normalizePlan } from "./base.js";
import type { StateBundle, SessionMetadata, TurnRecord } from "../types/session.js";

interface SessionRow {
  turn_key: string;
  before_state: string;
  after_state: string;
  metadata: string;
  accessed_at: string;
}

export class SqliteStorage extends BaseSessionStorage {
  private dbPath: string;
  private db: Database.Database | null = null;

  constructor(
    sessionId: string,
    storageDir: string = "data/states",
    maxSize: number = 32,
  ) {
    super(sessionId, maxSize);
    this.dbPath = path.join(storageDir, `${sessionId}.db`);
  }

  async getBeforeState(prevTurnKey: string | null): Promise<StateBundle> {
    if (prevTurnKey === null) return createEmptyState();

    const db = this.getDb();
    const row = db
      .prepare("SELECT after_state FROM session_turns WHERE turn_key = ?")
      .get(prevTurnKey) as SessionRow | undefined;

    if (!row) {
      throw new Error(`Turn key not found: ${prevTurnKey}`);
    }

    return JSON.parse(row.after_state) as StateBundle;
  }

  async saveTurn(
    turnKey: string,
    beforeState: StateBundle,
    afterState: StateBundle,
    metadata: SessionMetadata,
  ): Promise<void> {
    const db = this.getDb();

    db.prepare(
      `INSERT OR REPLACE INTO session_turns (turn_key, before_state, after_state, metadata, accessed_at)
       VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)`,
    ).run(
      turnKey,
      JSON.stringify(beforeState),
      JSON.stringify(afterState),
      JSON.stringify(metadata),
    );

    // LRU pruning: keep only the most recent maxSize turns
    db.prepare(
      `DELETE FROM session_turns WHERE turn_key NOT IN (
        SELECT turn_key FROM session_turns ORDER BY accessed_at DESC LIMIT ?
      )`,
    ).run(this.maxSize);
  }

  async reset(): Promise<void> {
    const db = this.getDb();
    db.prepare("DELETE FROM session_turns").run();
  }

  async delete(): Promise<void> {
    this.close();
    if (fs.existsSync(this.dbPath)) {
      fs.unlinkSync(this.dbPath);
    }
  }

  async importData(rawData: Record<string, unknown>): Promise<void> {
    const db = this.getDb();

    const insert = db.prepare(
      `INSERT OR REPLACE INTO session_turns (turn_key, before_state, after_state, metadata, accessed_at)
       VALUES (?, ?, ?, ?, ?)`,
    );

    const importMany = db.transaction((entries: Array<[string, string, string, string, string]>) => {
      for (const [key, before, after, meta, accessed] of entries) {
        insert.run(key, before, after, meta, accessed);
      }
    });

    const entries: Array<[string, string, string, string, string]> = [];

    for (const [key, value] of Object.entries(rawData)) {
      if (typeof value !== "object" || value === null) continue;
      const turn = value as Record<string, unknown>;

      const before = (turn.before as StateBundle) ?? createEmptyState();
      const after = (turn.after as StateBundle) ?? createEmptyState();

      const normalizedBefore: StateBundle = {
        state: before.state ?? {},
        plan: normalizePlan(before.plan ?? []),
        summary: typeof before.summary === "string" ? before.summary : "",
      };
      const normalizedAfter: StateBundle = {
        state: after.state ?? {},
        plan: normalizePlan(after.plan ?? []),
        summary: typeof after.summary === "string" ? after.summary : "",
      };

      entries.push([
        key,
        JSON.stringify(normalizedBefore),
        JSON.stringify(normalizedAfter),
        JSON.stringify(
          (turn.metadata as SessionMetadata) ?? {
            last_summary_turn: 0,
            last_plan_turn: 0,
            last_cleanup_turn: 0,
          },
        ),
        (turn.accessed_at as string) ?? new Date().toISOString(),
      ]);
    }

    importMany(entries);
  }

  async getAllTurns(): Promise<Record<string, TurnRecord>> {
    const db = this.getDb();
    const rows = db
      .prepare("SELECT * FROM session_turns ORDER BY accessed_at ASC")
      .all() as SessionRow[];

    const result: Record<string, TurnRecord> = {};
    for (const row of rows) {
      result[row.turn_key] = {
        turn_key: row.turn_key,
        before: JSON.parse(row.before_state) as StateBundle,
        after: JSON.parse(row.after_state) as StateBundle,
        metadata: JSON.parse(row.metadata) as SessionMetadata,
        accessed_at: row.accessed_at,
      };
    }
    return result;
  }

  /**
   * List all session IDs from sharded `.db` files in the storage directory.
   */
  static async listSessions(storageDir: string = "data/states"): Promise<string[]> {
    if (!fs.existsSync(storageDir)) return [];

    return fs
      .readdirSync(storageDir)
      .filter((f) => f.endsWith(".db") && !f.endsWith(".db-journal"))
      .map((f) => f.replace(/\.db$/, ""));
  }

  // ─── Private Helpers ──────────────────────────────────────────────────────────

  private getDb(): Database.Database {
    if (this.db) return this.db;

    const dir = path.dirname(this.dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    this.db = new Database(this.dbPath);
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("synchronous = NORMAL");

    // Create table if not exists
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS session_turns (
        turn_key VARCHAR(24) NOT NULL PRIMARY KEY,
        before_state TEXT NOT NULL,
        after_state TEXT NOT NULL,
        metadata TEXT NOT NULL,
        accessed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_accessed_at ON session_turns(accessed_at DESC);
    `);

    return this.db;
  }

  private close(): void {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }
}
