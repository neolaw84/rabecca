"use strict";
/**
 * Electron preload script — minimal, context-isolated bridge.
 * Exposes app metadata to the renderer without leaking Node APIs.
 */
Object.defineProperty(exports, "__esModule", { value: true });
var electron_1 = require("electron");
electron_1.contextBridge.exposeInMainWorld("rabecca", {
    platform: process.platform,
    versions: {
        electron: process.versions.electron,
        node: process.versions.node,
    },
});
