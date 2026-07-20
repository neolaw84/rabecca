/**
 * OAuth PKCE routes (Section 6.3).
 *
 * Handles OpenRouter OAuth authentication flow:
 * - GET /oauth/login — Initiate PKCE flow
 * - GET /oauth/callback — Handle OAuth callback
 */

import crypto from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";

/** In-memory store for pending PKCE challenges. Keyed by state UUID. */
const pendingChallenges = new Map<string, { codeVerifier: string; createdAt: number }>();

export async function registerOAuthRoutes(app: FastifyInstance): Promise<void> {
  // Clean up stale PKCE challenges every 10 minutes.
  // The interval is cleared via onClose so it does not leak in tests.
  const cleanupInterval = setInterval(() => {
    const cutoff = Date.now() - 10 * 60 * 1000;
    for (const [key, val] of pendingChallenges) {
      if (val.createdAt < cutoff) pendingChallenges.delete(key);
    }
  }, 10 * 60 * 1000);

  app.addHook("onClose", async () => {
    clearInterval(cleanupInterval);
  });
  /** GET /oauth/login — Initialize OpenRouter OAuth PKCE flow. */
  app.get("/oauth/login", async (_request, reply) => {
    // Generate code verifier (high-entropy string)
    const codeVerifier = crypto.randomBytes(32).toString("base64url");

    // Compute code challenge (SHA-256, Base64URL-encoded)
    const codeChallenge = crypto
      .createHash("sha256")
      .update(codeVerifier)
      .digest("base64url");

    // State UUID to tie the challenge to the callback
    const state = crypto.randomUUID();

    pendingChallenges.set(state, {
      codeVerifier,
      createdAt: Date.now(),
    });

    const clientId = process.env.OPENROUTER_CLIENT_ID ?? "";
    const redirectUri = `${getBaseUrl(_request)}/oauth/callback`;

    const authUrl = new URL("https://openrouter.ai/api/v1/auth/authorization");
    authUrl.searchParams.set("client_id", clientId);
    authUrl.searchParams.set("code_challenge", codeChallenge);
    authUrl.searchParams.set("code_challenge_method", "S256");
    authUrl.searchParams.set("redirect_uri", redirectUri);
    authUrl.searchParams.set("state", state);

    reply.redirect(authUrl.toString());
  });

  /** GET /oauth/callback — Handle OpenRouter OAuth callback. */
  app.get(
    "/oauth/callback",
    async (request: FastifyRequest<{ Querystring: { code?: string; state?: string } }>, reply) => {
      const { code, state } = request.query;

      if (!code || !state) {
        reply.code(400).send({ error: "Missing code or state parameter" });
        return;
      }

      const challenge = pendingChallenges.get(state);
      if (!challenge) {
        reply.code(400).send({ error: "Invalid or expired state" });
        return;
      }

      pendingChallenges.delete(state);

      // Exchange code + verifier for token
      try {
        const tokenResponse = await fetch("https://openrouter.ai/api/v1/auth/token", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            code,
            code_verifier: challenge.codeVerifier,
            client_id: process.env.OPENROUTER_CLIENT_ID ?? "",
            redirect_uri: `${getBaseUrl(request)}/oauth/callback`,
          }),
        });

        if (!tokenResponse.ok) {
          const errText = await tokenResponse.text();
          reply.code(500).send({ error: "Token exchange failed", details: errText });
          return;
        }

        const tokenData = (await tokenResponse.json()) as { access_token?: string };

        if (!tokenData.access_token) {
          reply.code(500).send({ error: "No access token received" });
          return;
        }

        // Store the token (in production, use secure storage)
        // For now, set as a secure httpOnly cookie
        reply.setCookie("rabecca_or_token", tokenData.access_token, {
          path: "/",
          httpOnly: true,
          secure: true,
          sameSite: "lax",
          maxAge: 60 * 60 * 24 * 30, // 30 days
        });

        reply.send({ success: true, message: "Authenticated with OpenRouter" });
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        reply.code(500).send({ error: "OAuth callback error", details: message });
      }
    },
  );
}

function getBaseUrl(request: FastifyRequest): string {
  const proto = request.headers["x-forwarded-proto"] ?? request.protocol;
  const host = request.headers.host ?? "localhost:3000";
  return `${proto}://${host}`;
}
