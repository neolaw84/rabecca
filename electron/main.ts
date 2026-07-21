/**
 * RABECCA Electron main process.
 *
 * Boots the Fastify server on 127.0.0.1 with an ephemeral port, then opens
 * the admin SPA in a BrowserWindow. Storage (sqlite) and profiles live in
 * the OS userData directory.
 */

import { app, BrowserWindow } from "electron";
import path from "node:path";
import crypto from "node:crypto";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let server: { app: { close: () => Promise<void> } } | null = null;

/** Read (or generate and persist) the per-install proxy key. */
function getOrCreateProxyKey(userDataDir: string): string {
  const keyFile = path.join(userDataDir, "proxy-key");
  try {
    return fs.readFileSync(keyFile, "utf-8").trim();
  } catch {
    const key = crypto.randomBytes(24).toString("base64url");
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.writeFileSync(keyFile, key, { mode: 0o600 });
    return key;
  }
}

async function startBackend(proxyKey: string, userDataDir: string): Promise<number> {
  // Configure environment before importing server modules that read it
  process.env.RPG_AGENT_PROXY_KEY = proxyKey;
  process.env.HOST = "127.0.0.1";
  process.env.PORT = "0"; // ephemeral

  const { loadConfig } = await import("../dist/core/config.js");
  const { createServer } = await import("../dist/api/server.js");

  const config = loadConfig();
  config.session.storage_engine = "sqlite";
  config.session.storage_dir = path.join(userDataDir, "states");

  const result = await createServer({
    config,
    apiKey: proxyKey,
    port: 0,
    host: "127.0.0.1",
  });
  server = result;

  const address = result.app.server.address();
  if (typeof address === "string" || !address) {
    throw new Error("Failed to determine server port");
  }
  return address.port;
}

async function createWindow(port: number): Promise<void> {
  const win = new BrowserWindow({
    width: 1280,
    height: 840,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.removeMenu();
  await win.loadURL(`http://127.0.0.1:${port}/`);
}

// Single-instance lock: focus existing window instead of a second server
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const [win] = BrowserWindow.getAllWindows();
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  void app.whenReady().then(async () => {
    const userDataDir = app.getPath("userData");
    const proxyKey = getOrCreateProxyKey(userDataDir);
    const port = await startBackend(proxyKey, userDataDir);
    await createWindow(port);

    app.on("activate", async () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        await createWindow(port);
      }
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });

  app.on("before-quit", async () => {
    if (server) await server.app.close();
  });
}
