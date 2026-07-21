/**
 * Electron preload script — minimal, context-isolated bridge.
 * Exposes app metadata to the renderer without leaking Node APIs.
 */

import { contextBridge } from "electron";

contextBridge.exposeInMainWorld("rabecca", {
  platform: process.platform,
  versions: {
    electron: process.versions.electron,
    node: process.versions.node,
  },
});
