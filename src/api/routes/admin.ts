/**
 * Admin CRUD routes (Section 6.2).
 *
 * Provides session management endpoints for the admin panel.
 */

import type { FastifyInstance } from "fastify";
import type { RabeccaConfig } from "../../types/config.js";
import { createStorage, listAllSessions } from "../../storage/factory.js";

interface SessionParams {
  session_id: string;
}

export async function registerAdminRoutes(
  app: FastifyInstance,
  config: RabeccaConfig,
): Promise<void> {
  const storageOpts = {
    engine: config.session.storage_engine,
    storageDir: config.session.storage_dir,
    connectionString: process.env.DATABASE_URL,
  };

  /** GET /v1/sessions — List all sessions. */
  app.get("/v1/sessions", async (_request, reply) => {
    const sessions = await listAllSessions(storageOpts);
    reply.send({ sessions, count: sessions.length });
  });

  /** GET /v1/sessions/:session_id — Get session details. */
  app.get("/v1/sessions/:session_id", async (request, reply) => {
    const { session_id } = request.params as SessionParams;

    const storage = createStorage({
      ...storageOpts,
      sessionId: session_id,
      maxSize: config.session.num_states_to_track,
    });

    try {
      const turns = await storage.getAllTurns();
      const turnKeys = Object.keys(turns);
      const lastTurn = turnKeys.length > 0 ? turns[turnKeys[turnKeys.length - 1]!]! : null;

      reply.send({
        session_id,
        current_state: lastTurn?.after ?? { state: {}, plan: [], summary: "" },
        metadata: lastTurn?.metadata ?? {
          last_summary_turn: 0,
          last_plan_turn: 0,
          last_cleanup_turn: 0,
        },
        turns,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      reply.code(404).send({ error: "Session not found", details: message });
    }
  });

  /** POST /v1/sessions/:session_id/reset — Reset session history. */
  app.post("/v1/sessions/:session_id/reset", async (request, reply) => {
    const { session_id } = request.params as SessionParams;

    const storage = createStorage({
      ...storageOpts,
      sessionId: session_id,
      maxSize: config.session.num_states_to_track,
    });

    await storage.reset();
    reply.send({ success: true, message: `Session ${session_id} history reset` });
  });

  /** DELETE /v1/sessions/:session_id — Delete session. */
  app.delete("/v1/sessions/:session_id", async (request, reply) => {
    const { session_id } = request.params as SessionParams;

    const storage = createStorage({
      ...storageOpts,
      sessionId: session_id,
      maxSize: config.session.num_states_to_track,
    });

    await storage.delete();
    reply.send({ success: true, message: `Session ${session_id} deleted` });
  });

  /** GET /v1/sessions/:session_id/export — Export session data. */
  app.get("/v1/sessions/:session_id/export", async (request, reply) => {
    const { session_id } = request.params as SessionParams;

    const storage = createStorage({
      ...storageOpts,
      sessionId: session_id,
      maxSize: config.session.num_states_to_track,
    });

    const turns = await storage.getAllTurns();
    reply.send(turns);
  });

  /** POST /v1/sessions/:session_id/import — Import session data. */
  app.post("/v1/sessions/:session_id/import", async (request, reply) => {
    const { session_id } = request.params as SessionParams;
    const body = request.body as Record<string, unknown>;

    const storage = createStorage({
      ...storageOpts,
      sessionId: session_id,
      maxSize: config.session.num_states_to_track,
    });

    await storage.importData(body);
    reply.send({ success: true, message: `Session ${session_id} imported` });
  });

  /** GET /v1/status — System status. */
  app.get("/v1/status", async (_request, reply) => {
    const sessions = await listAllSessions(storageOpts);

    reply.send({
      status: "ok",
      sandbox_engine: "node:vm",
      storage_engine: config.session.storage_engine,
      active_sessions: sessions.length,
      uptime_seconds: Math.floor(process.uptime()),
      version: "0.1.0",
    });
  });
}
