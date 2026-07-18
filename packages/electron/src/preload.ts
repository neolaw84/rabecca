import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("rabeccaAPI", {
  resolveSession: (payload: any) => ipcRenderer.invoke("resolve-session", payload),
  runSandbox: (code: string, state: any) => ipcRenderer.invoke("run-sandbox", code, state)
});
