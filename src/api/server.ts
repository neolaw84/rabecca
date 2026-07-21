/**
 * Fastify server factory.
 *
 * Assembles the complete RABECCA HTTP server with all routes,
 * middleware, CORS, static file serving, and graceful shutdown.
 */

import Fastify from "fastify";
import cors from "@fastify/cors";
import fastifyCookie from "@fastify/cookie";
import fastifyStatic from "@fastify/static";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { RabeccaConfig } from "../types/config.js";
import { createAuthMiddleware } from "./middleware/index.js";
import {
  registerChatCompletionRoutes,
  registerAdminRoutes,
  registerProfileRoutes,
} from "./routes/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export interface ServerOptions {
  config: RabeccaConfig;
  apiKey: string;
  port?: number;
  host?: string;
}

/**
 * Create and configure the Fastify server instance.
 */
export async function createServer(options: ServerOptions) {
  const { config, apiKey, port = 3000, host = "0.0.0.0" } = options;

  const app = Fastify({
    logger: {
      level: process.env.NODE_ENV === "production" ? "info" : "debug",
    },
  });

  // ── Plugins ─────────────────────────────────────────────────────────────────

  await app.register(cors, {
    origin: true,
    credentials: true,
  });

  await app.register(fastifyCookie, {
    secret: apiKey, // used for signed cookies
  });

  // Serve admin SPA from client/ directory
  const clientDir = path.resolve(__dirname, "../../client");
  try {
    await app.register(fastifyStatic, {
      root: clientDir,
      prefix: "/",
      decorateReply: false,
    });
  } catch {
    app.log.warn("Admin SPA client directory not found — admin panel disabled");
  }

  // ── Authentication ──────────────────────────────────────────────────────────

  const authGuard = createAuthMiddleware(apiKey);

  // Apply auth to all /v1/* routes (except status which is public)
  app.addHook("onRequest", async (request, reply) => {
    // Skip auth for public routes
    const url = request.url;
    if (
      url === "/" ||
      url.startsWith("/assets/") ||
      url === "/health" ||
      url.startsWith("/oauth/") // OAuth login/callback must be reachable pre-auth
    ) {
      return;
    }
    await authGuard(request, reply);
  });

  // ── Routes ──────────────────────────────────────────────────────────────────

  await registerChatCompletionRoutes(app, config);
  await registerAdminRoutes(app, config);
  await registerProfileRoutes(app, config);

  // ── Health check ────────────────────────────────────────────────────────────

  app.get("/health", async () => ({ status: "ok" }));

  return { app, port, host };
}
