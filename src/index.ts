/**
 * RABECCA — RPG Agent BEhind Chat Completion API
 *
 * Main entry point. Loads configuration, validates environment,
 * and starts the Fastify server.
 */

import { loadConfig } from "./core/config.js";
import { createServer } from "./api/server.js";
import { PostgresStorage } from "./storage/postgres.js";

async function main(): Promise<void> {
  // Load and validate configuration
  const config = loadConfig();

  // Read proxy auth key from environment
  const apiKey = process.env.RPG_AGENT_PROXY_KEY;
  if (!apiKey) {
    console.error("Fatal: RPG_AGENT_PROXY_KEY environment variable is required.");
    console.error("Set it in your .env file or export it in your shell.");
    process.exit(1);
  }

  // Upstream LLM credentials come from connection profiles (see
  // /v1/profiles). For back-compat, RABECCA_UPSTREAM_KEY (or, failing that,
  // RPG_AGENT_PROXY_KEY) acts as an implicit fallback profile.
  if (process.env.RABECCA_UPSTREAM_KEY && process.env.RABECCA_UPSTREAM_KEY === apiKey) {
    console.warn(
      "Warning: RABECCA_UPSTREAM_KEY equals RPG_AGENT_PROXY_KEY. " +
      "Use separate keys so proxy auth and upstream LLM credentials can be rotated independently.",
    );
  }

  // If using Postgres, ensure the schema exists
  if (config.session.storage_engine === "postgres") {
    console.log("PostgreSQL storage engine selected — ensuring schema...");
    await PostgresStorage.ensureSchema(process.env.DATABASE_URL);
  }

  // Create and start server
  const port = parseInt(process.env.PORT ?? "3000", 10);
  const host = process.env.HOST ?? "0.0.0.0";

  const { app } = await createServer({ config, apiKey, port, host });

  // Graceful shutdown
  const shutdown = async (signal: string) => {
    console.log(`\nReceived ${signal} — shutting down gracefully...`);
    await app.close();
    if (config.session.storage_engine === "postgres") {
      await PostgresStorage.closePool();
    }
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  try {
    await app.listen({ port, host });
    console.log(`
╔══════════════════════════════════════════════════════════════╗
║                  RABECCA v0.1.0 — Running                   ║
╠══════════════════════════════════════════════════════════════╣
║  API:     http://${host}:${port}/v1/chat/completions${" ".repeat(Math.max(0, 16 - String(port).length))}║
║  Admin:   http://${host}:${port}/${" ".repeat(Math.max(0, 39 - String(port).length))}║
║  Status:  http://${host}:${port}/v1/status${" ".repeat(Math.max(0, 29 - String(port).length))}║
║  Storage: ${config.session.storage_engine.padEnd(50)}║
╚══════════════════════════════════════════════════════════════╝
    `);
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}

main();
