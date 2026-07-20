/**
 * Authentication middleware.
 *
 * Validates the Authorization: Bearer <key> header against RPG_AGENT_PROXY_KEY.
 */

import type { FastifyRequest, FastifyReply } from "fastify";

export function createAuthMiddleware(proxyKey: string) {
  return async function authGuard(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<void> {
    const authHeader = request.headers.authorization;

    if (!authHeader?.startsWith("Bearer ")) {
      reply.code(401).send({
        error: "Missing or invalid Authorization header. Expected: Bearer <key>",
      });
      return;
    }

    const token = authHeader.slice(7);
    if (token !== proxyKey) {
      reply.code(403).send({ error: "Invalid API key" });
      return;
    }
  };
}
