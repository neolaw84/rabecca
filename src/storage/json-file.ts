/**
 * JSON file-backed storage engine (Section 7.2).
 *
 * Saves each session as an individual `<session_id>.json` file in a
 * dedicated `data/states` directory. Designed for local development
 * and tech-savvy self-hosting users.
 */

import fs from "node:fs";
import path from "node:path";
import { BaseSessionStorage, createEmptyState, normalizePlan } from "./base.js";
import type { StateBundle, SessionMetadata, TurnRecord } from "../types/session.js";

interface StoredTurn {
  before: StateBundle;
  after: StateBundle;
  metadata: SessionMetadata;
  accessed_at: string;
}

interface SessionFile {
  turns: Record<string, StoredTurn>;
}

export class JsonFileStorage extends BaseSessionStorage {
  private filePath: string;

  constructor(
    sessionId: string,
    storageDir: string = "data/states",
    maxSize: number = 32,
  ) {
    super(sessionId, maxSize);
    this.filePath = path.join(storageDir, `${sessionId}.json`);
  }

  async getBeforeState(prevTurnKey: string | null): Promise<StateBundle> {
    if (prevTurnKey === null) return createEmptyState();

    const data = this.readSessionFile();
    const turn = data.turns[prevTurnKey];
    if (!turn) {
      throw new Error(`Turn key not found: ${prevTurnKey}`);
    }
    return structuredClone(turn.after);
  }

  async saveTurn(
    turnKey: string,
    beforeState: StateBundle,
    afterState: StateBundle,
    metadata: SessionMetadata,
  ): Promise<void> {
    const data = this.readSessionFile();

    data.turns[turnKey] = {
      before: structuredClone(beforeState),
      after: structuredClone(afterState),
      metadata: structuredClone(metadata),
      accessed_at: new Date().toISOString(),
    };

    // LRU pruning: keep only the most recent maxSize turns
    const keys = Object.keys(data.turns);
    if (keys.length > this.maxSize) {
      // Sort by accessed_at ascending, remove oldest
      const sorted = keys.sort(
        (a, b) =>
          new Date(data.turns[a]!.accessed_at).getTime() -
          new Date(data.turns[b]!.accessed_at).getTime(),
      );
      const toRemove = sorted.slice(0, keys.length - this.maxSize);
      for (const key of toRemove) {
        delete data.turns[key];
      }
    }

    this.writeSessionFile(data);
  }

  async reset(): Promise<void> {
    this.writeSessionFile({ turns: {} });
  }

  async delete(): Promise<void> {
    if (fs.existsSync(this.filePath)) {
      fs.unlinkSync(this.filePath);
    }
  }

  async importData(rawData: Record<string, unknown>): Promise<void> {
    const data: SessionFile = { turns: {} };

    for (const [key, value] of Object.entries(rawData)) {
      if (typeof value !== "object" || value === null) continue;
      const turn = value as Record<string, unknown>;

      const before = (turn.before as StateBundle) ?? createEmptyState();
      const after = (turn.after as StateBundle) ?? createEmptyState();

      data.turns[key] = {
        before: {
          state: before.state ?? {},
          plan: normalizePlan(before.plan ?? []),
          summary: typeof before.summary === "string" ? before.summary : "",
        },
        after: {
          state: after.state ?? {},
          plan: normalizePlan(after.plan ?? []),
          summary: typeof after.summary === "string" ? after.summary : "",
        },
        metadata: (turn.metadata as SessionMetadata) ?? {
          last_summary_turn: 0,
          last_plan_turn: 0,
          last_cleanup_turn: 0,
        },
        accessed_at: (turn.accessed_at as string) ?? new Date().toISOString(),
      };
    }

    this.writeSessionFile(data);
  }

  async getAllTurns(): Promise<Record<string, TurnRecord>> {
    const data = this.readSessionFile();
    const result: Record<string, TurnRecord> = {};

    for (const [key, turn] of Object.entries(data.turns)) {
      result[key] = {
        turn_key: key,
        before: turn.before,
        after: turn.after,
        metadata: turn.metadata,
        accessed_at: turn.accessed_at,
      };
    }

    return result;
  }

  /**
   * List all session IDs stored as JSON files in the storage directory.
   */
  static async listSessions(storageDir: string = "data/states"): Promise<string[]> {
    if (!fs.existsSync(storageDir)) return [];

    return fs
      .readdirSync(storageDir)
      .filter((f) => f.endsWith(".json"))
      .map((f) => f.replace(/\.json$/, ""));
  }

  // ─── Private Helpers ──────────────────────────────────────────────────────────

  private readSessionFile(): SessionFile {
    if (!fs.existsSync(this.filePath)) {
      return { turns: {} };
    }
    try {
      const raw = fs.readFileSync(this.filePath, "utf-8");
      return JSON.parse(raw) as SessionFile;
    } catch {
      return { turns: {} };
    }
  }

  private writeSessionFile(data: SessionFile): void {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    // Atomic write using temp file
    const tmpPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), "utf-8");
    fs.renameSync(tmpPath, this.filePath);
  }
}
