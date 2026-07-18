import { Hono } from "hono";
import { resolveSessionId } from "rabecca-core";

type Bindings = {
  DB: {
    prepare(query: string): any;
  };
};

const app = new Hono<{ Bindings: Bindings }>();

// Auth Middleware
app.use("*", async (c, next) => {
  const authHeader = c.req.header("Authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return c.json({ error: "Unauthorized" }, 401);
  }
  await next();
});

// GET Status
app.get("/v1/status", (c) => {
  return c.json({
    status: "ok",
    engine: "RABECCA Edge Proxy",
    storage: "Cloudflare D1",
    sandbox: "QuickJS WASM"
  });
});

// POST Chat Completions
app.post("/v1/chat/completions", async (c) => {
  try {
    const body = await c.req.json();
    const messages = body.messages || [];
    
    // Resolve session ID using Core engine
    const url = new URL(c.req.url);
    const queryParams: Record<string, string> = {};
    url.searchParams.forEach((val, key) => {
      queryParams[key] = val;
    });

    const sessionId = resolveSessionId({
      urlPath: url.pathname,
      queryParams,
      messages
    });

    // In full implementation, we load from DB, execute graph, send to LLM, save to DB, deduct balance, etc.
    return c.json({
      id: "chatcmpl-" + Math.random().toString(36).substring(2),
      object: "chat.completion",
      created: Math.floor(Date.now() / 1000),
      model: body.model || "gpt-3.5-turbo",
      choices: [
        {
          index: 0,
          message: {
            role: "assistant",
            content: `[proxy: session=${sessionId} turn=mockturnkey123456789012]\n\nHello from RABECCA Cloudflare Worker! Session identified: ${sessionId}`
          },
          finish_reason: "stop"
        }
      ]
    });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

// GET Sessions list
app.get("/v1/sessions", (c) => {
  return c.json({ sessions: [], count: 0 });
});

// GET Session Details
app.get("/v1/sessions/:id", (c) => {
  const sessionId = c.req.param("id");
  return c.json({ sessionId, history: [] });
});

// POST Reset Session
app.post("/v1/sessions/:id/reset", (c) => {
  const sessionId = c.req.param("id");
  return c.json({ success: true, message: `Session ${sessionId} reset` });
});

// DELETE Session
app.delete("/v1/sessions/:id", (c) => {
  const sessionId = c.req.param("id");
  return c.json({ success: true, message: `Session ${sessionId} deleted` });
});

export default app;
