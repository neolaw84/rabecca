import { describe, it, expect, vi } from "vitest";
import { createAuthMiddleware } from "./auth.js";
import type { FastifyRequest, FastifyReply } from "fastify";

describe("createAuthMiddleware", () => {
  it("allows requests with valid bearer token", async () => {
    const authGuard = createAuthMiddleware("secret-key");
    const request = {
      headers: { authorization: "Bearer secret-key" },
    } as FastifyRequest;
    const reply = {
      code: vi.fn().mockReturnThis(),
      send: vi.fn().mockReturnThis(),
    } as unknown as FastifyReply;

    await authGuard(request, reply);

    expect(reply.code).not.toHaveBeenCalled();
    expect(reply.send).not.toHaveBeenCalled();
  });

  it("rejects missing authorization header", async () => {
    const authGuard = createAuthMiddleware("secret-key");
    const request = { headers: {} } as FastifyRequest;
    const reply = {
      code: vi.fn().mockReturnThis(),
      send: vi.fn().mockReturnThis(),
    } as unknown as FastifyReply;

    await authGuard(request, reply);

    expect(reply.code).toHaveBeenCalledWith(401);
    expect(reply.send).toHaveBeenCalledWith(
      expect.objectContaining({ error: expect.stringContaining("Missing") }),
    );
  });

  it("rejects invalid bearer token with 403", async () => {
    const authGuard = createAuthMiddleware("secret-key");
    const request = {
      headers: { authorization: "Bearer wrong-key" },
    } as FastifyRequest;
    const reply = {
      code: vi.fn().mockReturnThis(),
      send: vi.fn().mockReturnThis(),
    } as unknown as FastifyReply;

    await authGuard(request, reply);

    expect(reply.code).toHaveBeenCalledWith(403);
    expect(reply.send).toHaveBeenCalledWith(
      expect.objectContaining({ error: "Invalid API key" }),
    );
  });

  it("rejects non-bearer authorization header", async () => {
    const authGuard = createAuthMiddleware("secret-key");
    const request = {
      headers: { authorization: "Basic secret-key" },
    } as FastifyRequest;
    const reply = {
      code: vi.fn().mockReturnThis(),
      send: vi.fn().mockReturnThis(),
    } as unknown as FastifyReply;

    await authGuard(request, reply);

    expect(reply.code).toHaveBeenCalledWith(401);
  });
});
