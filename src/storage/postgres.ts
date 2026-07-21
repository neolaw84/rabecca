/**
 * PostgreSQL multi-tenant storage engine (Section 7.4).
 *
 * Uses a single centralized database table with session_id partitioning.
 * Designed for scalable cloud deployments (GCP + Neon PostgreSQL).
 */

import pg from "pg";
import { BaseSessionStorage, createEmptyState, normalizePlan } from "./base.js";
import type { StateBundle, SessionMetadata, TurnRecord } from "../types/session.js";

const { Pool } = pg;

/** Shared connection pool — initialized once and reused across all PostgresStorage instances. */
let _pool: pg.Pool | null = null;

function getPool(connectionString?: string): pg.Pool {
  if (!_pool) {
    const poolConfig: pg.PoolConfig = {
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
    };

    const connStr = connectionString ?? process.env.DATABASE_URL;
    if (connStr) {
      poolConfig.connectionString = connStr;
    } else {
      // Pattern 3: If no connectionString is present, let pg.Pool resolve standard environment variables
      // (PGHOST, PGUSER, PGPASSWORD, PGDATABASE, PGPORT).
      // Enable SSL automatically if explicitly requested or if targeting a Neon instance.
      if (
        process.env.PGSSLMODE === "require" ||
        process.env.PGSSLMODE === "true" ||
        process.env.PGHOST?.includes("neon.tech")
      ) {
        poolConfig.ssl = { rejectUnauthorized: false };
      }
    }

    _pool = new Pool(poolConfig);
  }
  return _pool;
}

export class PostgresStorage extends BaseSessionStorage {
  private connectionString?: string;

  constructor(
    sessionId: string,
    maxSize: number = 32,
    connectionString?: string,
  ) {
    super(sessionId, maxSize);
    this.connectionString = connectionString;
  }

  async getBeforeState(prevTurnKey: string | null): Promise<StateBundle> {
    if (prevTurnKey === null) return createEmptyState();

    const pool = getPool(this.connectionString);
    const result = await pool.query(
      "SELECT after_state FROM session_turns WHERE session_id = $1 AND turn_key = $2",
      [this.sessionId, prevTurnKey],
    );

    if (result.rows.length === 0) {
      throw new Error(`Turn key not found: ${prevTurnKey}`);
    }

    return result.rows[0].after_state as StateBundle;
  }

  async saveTurn(
    turnKey: string,
    beforeState: StateBundle,
    afterState: StateBundle,
    metadata: SessionMetadata,
  ): Promise<void> {
    const pool = getPool(this.connectionString);
    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      // Upsert turn
      await client.query(
        `INSERT INTO session_turns (session_id, turn_key, before_state, after_state, metadata, accessed_at)
         VALUES ($1, $2, $3, $4, $5, CURRENT_TIMESTAMP)
         ON CONFLICT (session_id, turn_key) DO UPDATE SET
           before_state = EXCLUDED.before_state,
           after_state = EXCLUDED.after_state,
           metadata = EXCLUDED.metadata,
           accessed_at = CURRENT_TIMESTAMP`,
        [this.sessionId, turnKey, beforeState, afterState, metadata],
      );

      // LRU pruning
      await client.query(
        `DELETE FROM session_turns
         WHERE session_id = $1 AND turn_key NOT IN (
           SELECT turn_key FROM session_turns
           WHERE session_id = $1
           ORDER BY accessed_at DESC
           LIMIT $2
         )`,
        [this.sessionId, this.maxSize],
      );

      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  async reset(): Promise<void> {
    const pool = getPool(this.connectionString);
    await pool.query("DELETE FROM session_turns WHERE session_id = $1", [this.sessionId]);
  }

  async delete(): Promise<void> {
    await this.reset();
  }

  async importData(rawData: Record<string, unknown>): Promise<void> {
    const pool = getPool(this.connectionString);
    const client = await pool.connect();

    try {
      await client.query("BEGIN");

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

        await client.query(
          `INSERT INTO session_turns (session_id, turn_key, before_state, after_state, metadata, accessed_at)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (session_id, turn_key) DO NOTHING`,
          [
            this.sessionId,
            key,
            normalizedBefore,
            normalizedAfter,
            (turn.metadata as SessionMetadata) ?? {
              last_summary_turn: 0,
              last_plan_turn: 0,
              last_cleanup_turn: 0,
            },
            (turn.accessed_at as string) ?? new Date().toISOString(),
          ],
        );
      }

      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  async getAllTurns(): Promise<Record<string, TurnRecord>> {
    const pool = getPool(this.connectionString);
    const result = await pool.query(
      "SELECT turn_key, before_state, after_state, metadata, accessed_at FROM session_turns WHERE session_id = $1 ORDER BY accessed_at ASC",
      [this.sessionId],
    );

    const turns: Record<string, TurnRecord> = {};
    for (const row of result.rows) {
      turns[row.turn_key] = {
        turn_key: row.turn_key,
        before: row.before_state as StateBundle,
        after: row.after_state as StateBundle,
        metadata: row.metadata as SessionMetadata,
        accessed_at: row.accessed_at,
      };
    }
    return turns;
  }

  /**
   * List all session IDs in the PostgreSQL database.
   */
  static async listSessions(connectionString?: string): Promise<string[]> {
    const pool = getPool(connectionString);
    const result = await pool.query(
      "SELECT DISTINCT session_id FROM session_turns ORDER BY session_id",
    );
    return result.rows.map((row: { session_id: string }) => row.session_id);
  }

  /**
   * Ensure the session_turns table and indexes exist.
   * Call this once during application startup for the Postgres engine.
   */
  static async ensureSchema(connectionString?: string): Promise<void> {
    const pool = getPool(connectionString);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS session_turns (
        session_id VARCHAR(255) NOT NULL,
        turn_key VARCHAR(24) NOT NULL,
        before_state JSONB NOT NULL,
        after_state JSONB NOT NULL,
        metadata JSONB NOT NULL,
        accessed_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (session_id, turn_key)
      );
      CREATE INDEX IF NOT EXISTS idx_session_turns_accessed
      ON session_turns (session_id, accessed_at DESC);
    `);
  }

  /**
   * Close the shared connection pool (for graceful shutdown).
   */
  static async closePool(): Promise<void> {
    if (_pool) {
      await _pool.end();
      _pool = null;
    }
  }
}
