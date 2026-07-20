import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Fastify from "fastify";
import { registerOAuthRoutes } from "./oauth.js";
import fastifyCookie from "@fastify/cookie";

describe("OAuth routes", () => {
  let app: Fastify.FastifyInstance;

  beforeEach(async () => {
    app = Fastify();
    await app.register(fastifyCookie, { secret: "test-secret" });
    await registerOAuthRoutes(app);
  });

  afterEach(async () => {
    await app.close();
    vi.restoreAllMocks();
  });

  it("GET /oauth/login redirects to OpenRouter", async () => {
    vi.stubEnv("OPENROUTER_CLIENT_ID", "test-client-id");

    const response = await app.inject({
      method: "GET",
      url: "/oauth/login",
    });

    expect(response.statusCode).toBe(302);
    const location = response.headers.location as string;
    expect(location).toContain("https://openrouter.ai/api/v1/auth/authorization");
    expect(location).toContain("client_id=test-client-id");
    expect(location).toContain("code_challenge_method=S256");

    vi.unstubAllEnvs();
  });

  it("GET /oauth/callback rejects missing code or state", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/oauth/callback",
    });

    expect(response.statusCode).toBe(400);
    const body = JSON.parse(response.body);
    expect(body.error).toContain("Missing code or state");
  });

  it("GET /oauth/callback rejects invalid state", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/oauth/callback?code=abc&state=invalid-state",
    });

    expect(response.statusCode).toBe(400);
    const body = JSON.parse(response.body);
    expect(body.error).toContain("Invalid or expired state");
  });

  it("GET /oauth/callback exchanges code + verifier for token successfully", async () => {
    vi.stubEnv("OPENROUTER_CLIENT_ID", "test-client-id");

    // Mock global fetch
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ access_token: "mock-access-token-123" }),
    });
    vi.stubGlobal("fetch", mockFetch);

    // 1. Initiate login to generate and store code verifier in pendingChallenges
    const loginResponse = await app.inject({
      method: "GET",
      url: "/oauth/login",
    });
    expect(loginResponse.statusCode).toBe(302);
    const redirectUrl = new URL(loginResponse.headers.location as string);
    const state = redirectUrl.searchParams.get("state")!;
    expect(state).toBeDefined();

    // 2. Trigger callback with generated state
    const callbackResponse = await app.inject({
      method: "GET",
      url: `/oauth/callback?code=mock-code&state=${state}`,
    });

    expect(callbackResponse.statusCode).toBe(200);
    const body = JSON.parse(callbackResponse.body);
    expect(body.success).toBe(true);
    expect(body.message).toContain("Authenticated with OpenRouter");

    // 3. Verify cookie was set
    const cookies = callbackResponse.cookies;
    const authCookie = cookies.find((c) => c.name === "rabecca_or_token");
    expect(authCookie).toBeDefined();
    expect(authCookie!.value).toBe("mock-access-token-123");

    // 4. Verify fetch parameters
    expect(mockFetch).toHaveBeenCalledWith(
      "https://openrouter.ai/api/v1/auth/token",
      expect.objectContaining({
        method: "POST",
        body: expect.stringContaining('"code":"mock-code"'),
      }),
    );

    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });
});
