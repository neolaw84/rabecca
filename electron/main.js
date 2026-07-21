"use strict";
/**
 * RABECCA Electron main process.
 *
 * Boots the Fastify server on 127.0.0.1 with an ephemeral port, then opens
 * the admin SPA in a BrowserWindow. Storage (sqlite) and profiles live in
 * the OS userData directory.
 */
var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
var __generator = (this && this.__generator) || function (thisArg, body) {
    var _ = { label: 0, sent: function() { if (t[0] & 1) throw t[1]; return t[1]; }, trys: [], ops: [] }, f, y, t, g = Object.create((typeof Iterator === "function" ? Iterator : Object).prototype);
    return g.next = verb(0), g["throw"] = verb(1), g["return"] = verb(2), typeof Symbol === "function" && (g[Symbol.iterator] = function() { return this; }), g;
    function verb(n) { return function (v) { return step([n, v]); }; }
    function step(op) {
        if (f) throw new TypeError("Generator is already executing.");
        while (g && (g = 0, op[0] && (_ = 0)), _) try {
            if (f = 1, y && (t = op[0] & 2 ? y["return"] : op[0] ? y["throw"] || ((t = y["return"]) && t.call(y), 0) : y.next) && !(t = t.call(y, op[1])).done) return t;
            if (y = 0, t) op = [op[0] & 2, t.value];
            switch (op[0]) {
                case 0: case 1: t = op; break;
                case 4: _.label++; return { value: op[1], done: false };
                case 5: _.label++; y = op[1]; op = [0]; continue;
                case 7: op = _.ops.pop(); _.trys.pop(); continue;
                default:
                    if (!(t = _.trys, t = t.length > 0 && t[t.length - 1]) && (op[0] === 6 || op[0] === 2)) { _ = 0; continue; }
                    if (op[0] === 3 && (!t || (op[1] > t[0] && op[1] < t[3]))) { _.label = op[1]; break; }
                    if (op[0] === 6 && _.label < t[1]) { _.label = t[1]; t = op; break; }
                    if (t && _.label < t[2]) { _.label = t[2]; _.ops.push(op); break; }
                    if (t[2]) _.ops.pop();
                    _.trys.pop(); continue;
            }
            op = body.call(thisArg, _);
        } catch (e) { op = [6, e]; y = 0; } finally { f = t = 0; }
        if (op[0] & 5) throw op[1]; return { value: op[0] ? op[1] : void 0, done: true };
    }
};
Object.defineProperty(exports, "__esModule", { value: true });
var electron_1 = require("electron");
var node_path_1 = require("node:path");
var node_crypto_1 = require("node:crypto");
var node_fs_1 = require("node:fs");
var node_url_1 = require("node:url");
var __dirname = node_path_1.default.dirname((0, node_url_1.fileURLToPath)(import.meta.url));
var server = null;
/** Read (or generate and persist) the per-install proxy key. */
function getOrCreateProxyKey(userDataDir) {
    var keyFile = node_path_1.default.join(userDataDir, "proxy-key");
    try {
        return node_fs_1.default.readFileSync(keyFile, "utf-8").trim();
    }
    catch (_a) {
        var key = node_crypto_1.default.randomBytes(24).toString("base64url");
        node_fs_1.default.mkdirSync(userDataDir, { recursive: true });
        node_fs_1.default.writeFileSync(keyFile, key, { mode: 384 });
        return key;
    }
}
function startBackend(proxyKey, userDataDir) {
    return __awaiter(this, void 0, void 0, function () {
        var loadConfig, createServer, config, result, address;
        return __generator(this, function (_a) {
            switch (_a.label) {
                case 0:
                    // Configure environment before importing server modules that read it
                    process.env.RPG_AGENT_PROXY_KEY = proxyKey;
                    process.env.HOST = "127.0.0.1";
                    process.env.PORT = "0"; // ephemeral
                    return [4 /*yield*/, Promise.resolve().then(function () { return require("../dist/core/config.js"); })];
                case 1:
                    loadConfig = (_a.sent()).loadConfig;
                    return [4 /*yield*/, Promise.resolve().then(function () { return require("../dist/api/server.js"); })];
                case 2:
                    createServer = (_a.sent()).createServer;
                    config = loadConfig();
                    config.session.storage_engine = "sqlite";
                    config.session.storage_dir = node_path_1.default.join(userDataDir, "states");
                    return [4 /*yield*/, createServer({
                            config: config,
                            apiKey: proxyKey,
                            port: 0,
                            host: "127.0.0.1",
                        })];
                case 3:
                    result = _a.sent();
                    server = result;
                    address = result.app.server.address();
                    if (typeof address === "string" || !address) {
                        throw new Error("Failed to determine server port");
                    }
                    return [2 /*return*/, address.port];
            }
        });
    });
}
function createWindow(port) {
    return __awaiter(this, void 0, void 0, function () {
        var win;
        return __generator(this, function (_a) {
            switch (_a.label) {
                case 0:
                    win = new electron_1.BrowserWindow({
                        width: 1280,
                        height: 840,
                        webPreferences: {
                            preload: node_path_1.default.join(__dirname, "preload.js"),
                            contextIsolation: true,
                            nodeIntegration: false,
                        },
                    });
                    win.removeMenu();
                    return [4 /*yield*/, win.loadURL("http://127.0.0.1:".concat(port, "/"))];
                case 1:
                    _a.sent();
                    return [2 /*return*/];
            }
        });
    });
}
// Single-instance lock: focus existing window instead of a second server
var gotLock = electron_1.app.requestSingleInstanceLock();
if (!gotLock) {
    electron_1.app.quit();
}
else {
    electron_1.app.on("second-instance", function () {
        var win = electron_1.BrowserWindow.getAllWindows()[0];
        if (win) {
            if (win.isMinimized())
                win.restore();
            win.focus();
        }
    });
    void electron_1.app.whenReady().then(function () { return __awaiter(void 0, void 0, void 0, function () {
        var userDataDir, proxyKey, port;
        return __generator(this, function (_a) {
            switch (_a.label) {
                case 0:
                    userDataDir = electron_1.app.getPath("userData");
                    proxyKey = getOrCreateProxyKey(userDataDir);
                    return [4 /*yield*/, startBackend(proxyKey, userDataDir)];
                case 1:
                    port = _a.sent();
                    return [4 /*yield*/, createWindow(port)];
                case 2:
                    _a.sent();
                    electron_1.app.on("activate", function () { return __awaiter(void 0, void 0, void 0, function () {
                        return __generator(this, function (_a) {
                            switch (_a.label) {
                                case 0:
                                    if (!(electron_1.BrowserWindow.getAllWindows().length === 0)) return [3 /*break*/, 2];
                                    return [4 /*yield*/, createWindow(port)];
                                case 1:
                                    _a.sent();
                                    _a.label = 2;
                                case 2: return [2 /*return*/];
                            }
                        });
                    }); });
                    return [2 /*return*/];
            }
        });
    }); });
    electron_1.app.on("window-all-closed", function () {
        if (process.platform !== "darwin")
            electron_1.app.quit();
    });
    electron_1.app.on("before-quit", function () { return __awaiter(void 0, void 0, void 0, function () {
        return __generator(this, function (_a) {
            switch (_a.label) {
                case 0:
                    if (!server) return [3 /*break*/, 2];
                    return [4 /*yield*/, server.app.close()];
                case 1:
                    _a.sent();
                    _a.label = 2;
                case 2: return [2 /*return*/];
            }
        });
    }); });
}
