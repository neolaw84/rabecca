import { app, BrowserWindow, ipcMain } from "electron";
import * as path from "path";
import * as vm from "vm";
import { resolveSessionId } from "rabecca-core";

function createWindow() {
  const mainWindow = new BrowserWindow({
    width: 800,
    height: 600,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, "../index.html")).catch(() => {
    // If the file is not there, it's fine since we are in scaffolding phase
  });
}

app.whenReady().then(() => {
  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

// Demo IPC Handler for session resolution
ipcMain.handle("resolve-session", (event, payload) => {
  return resolveSessionId(payload);
});

// Demo VM sandbox runner
ipcMain.handle("run-sandbox", (event, code: string, state: any) => {
  try {
    const context = vm.createContext({ state });
    vm.runInContext(code, context, { timeout: 1000 });
    return { success: true, state: context.state };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});
