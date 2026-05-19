import { createReadStream } from "node:fs";
import { access } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";

import { LocalUiBroker } from "./local-ui-broker.js";
import { resolveRuntimeRoot } from "../shared/runtime-root.js";
import { readJsonFile, writeJsonFile } from "../shared/json-file.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = resolveRuntimeRoot(import.meta.url);
const publicDir = path.join(projectRoot, "public");

const mimeTypes = new Map([
  [".html", "text/html; charset=utf-8"],
  [".js", "application/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".json", "application/json; charset=utf-8"]
]);

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8"
  });
  res.end(JSON.stringify(payload, null, 2));
}

function buildLocalWebSocketUrl(req) {
  const protocol = req.headers["x-forwarded-proto"] === "https" || req.socket.encrypted ? "wss" : "ws";
  return `${protocol}://${req.headers.host || "localhost"}/ws/local`;
}

async function serveStatic(res, pathname) {
  const relativePath =
    pathname === "/" || pathname === "/desktop"
      ? "/index.html"
      : pathname === "/m" || pathname === "/mobile"
        ? "/mobile.html"
        : pathname;
  const resolvedPath = path.normalize(path.join(publicDir, relativePath));

  if (!resolvedPath.startsWith(publicDir)) {
    sendJson(res, 400, {
      error: "Invalid path."
    });
    return;
  }

  try {
    await access(resolvedPath);
  } catch {
    sendJson(res, 404, {
      error: "Not found."
    });
    return;
  }

  res.writeHead(200, {
    "content-type": mimeTypes.get(path.extname(resolvedPath)) ?? "application/octet-stream"
  });
  createReadStream(resolvedPath).pipe(res);
}

export function startLocalUiServer(config, { log = console, sessionManager, remoteConnection, noteStore } = {}) {
  if (!config.ui?.enabled) {
    return null;
  }

  const broker = new LocalUiBroker({
    config,
    sessionManager,
    remoteConnection,
    noteStore,
    historyLimitBytes: config.historyLimitBytes,
    historyPreviewBytes: config.ui.historyPreviewBytes,
    historyPageBytes: config.ui.historyPageBytes,
    defaultCols: config.sessionDefaults.cols,
    defaultRows: config.sessionDefaults.rows,
    log
  });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

    if (url.pathname === "/api/health") {
      sendJson(res, 200, {
        ok: true,
        mode: "local-ui",
        serverUrl: config.server.url,
        remoteConnection: remoteConnection?.getSnapshot?.() ?? null,
        now: new Date().toISOString()
      });
      return;
    }

    if (url.pathname === "/config.js") {
      res.writeHead(200, {
        "content-type": "application/javascript; charset=utf-8"
      });
      res.end(
        `window.TCT_UI_CONFIG = ${JSON.stringify({
          wsUrl: buildLocalWebSocketUrl(req),
          apiBaseUrl: `http://${req.headers.host || "localhost"}`,
          mode: "local",
          machineId: config.machine.machineId,
          machinePlatform: process.platform,
          machineDisplayName: config.machine.displayName,
          maxOpenPanes: config.ui.maxOpenPanes,
          defaultCols: config.sessionDefaults.cols,
          defaultRows: config.sessionDefaults.rows
        })};`
      );
      return;
    }

    if (url.pathname === "/api/config/status") {
      // 检查配置是否完整（用于初始化向导）
      const rawConfig = readJsonFile(config.paths.configPath, {});
      const hasServerUrl = Boolean(rawConfig?.server?.url);
      const authMode = rawConfig?.auth?.mode || "auto";
      const hasBootstrapSecret = Boolean(rawConfig?.identity?.bootstrapSecret);
      const hasEmail = Boolean(rawConfig?.user?.email);
      // OTP模式需要邮箱，Bootstrap/Auto模式需要bootstrapSecret
      const authConfigured =
        authMode === "otp" ? hasEmail :
        authMode === "bootstrap" ? hasBootstrapSecret :
        authMode === "auto" ? (hasBootstrapSecret || hasEmail) : hasBootstrapSecret;

      sendJson(res, 200, {
        configured: hasServerUrl && authConfigured,
        needsServerUrl: !hasServerUrl,
        needsAuth: !authConfigured,
        authMode,
        hasBootstrapSecret,
        hasEmail
      });
      return;
    }

    if (url.pathname === "/api/config/reload") {
      // 触发配置热重载（仅本地模式支持）
      if (req.method !== "POST") {
        sendJson(res, 405, { error: "Method not allowed" });
        return;
      }
      try {
        // 通知 remoteConnection 重连
        if (remoteConnection?.reloadConfig) {
          remoteConnection.reloadConfig();
        }
        sendJson(res, 200, { ok: true, message: "配置已重载，正在重新连接..." });
      } catch (err) {
        sendJson(res, 500, { error: `重载失败: ${err.message}` });
      }
      return;
    }

    if (url.pathname === "/api/config") {
      if (req.method === "GET") {
        const rawConfig = readJsonFile(config.paths.configPath, null);
        sendJson(res, 200, {
          server: {
            url: rawConfig?.server?.url ?? config.server.url
          },
          machine: {
            displayName: rawConfig?.machine?.displayName ?? config.machine.displayName,
            ownerEmails: rawConfig?.machine?.ownerEmails ?? config.machine.ownerEmails
          },
          auth: {
            mode: rawConfig?.auth?.mode ?? "identity",
            agentToken: rawConfig?.auth?.agentToken ?? ""
          },
          identity: {
            bootstrapSecret: rawConfig?.identity?.bootstrapSecret ?? "",
            deviceToken: rawConfig?.identity?.deviceToken ?? "",
            messageSecret: rawConfig?.identity?.messageSecret ?? ""
          },
          user: {
            email: rawConfig?.user?.email ?? ""
          },
          sessionDefaults: {
            cols: rawConfig?.sessionDefaults?.cols ?? config.sessionDefaults.cols,
            rows: rawConfig?.sessionDefaults?.rows ?? config.sessionDefaults.rows
          },
          ui: {
            port: config.ui.port,
            maxOpenPanes: rawConfig?.ui?.maxOpenPanes ?? config.ui.maxOpenPanes
          },
          heartbeatMs: rawConfig?.heartbeatMs ?? config.heartbeatMs,
          reconnectDelayMs: rawConfig?.reconnectDelayMs ?? config.reconnectDelayMs,
          maxReconnectDelayMs: rawConfig?.maxReconnectDelayMs ?? config.maxReconnectDelayMs,
          maxReconnectAttempts: rawConfig?.maxReconnectAttempts ?? config.maxReconnectAttempts,
          historyLimitBytes: rawConfig?.historyLimitBytes ?? config.historyLimitBytes,
          historyPreviewBytes: rawConfig?.historyPreviewBytes ?? config.ui.historyPreviewBytes,
          historyPageBytes: rawConfig?.historyPageBytes ?? config.ui.historyPageBytes,
          notes: {
            inlineMaxBytes: rawConfig?.notes?.inlineMaxBytes ?? 8192,
            inlineMaxLines: rawConfig?.notes?.inlineMaxLines ?? 120,
            maxHistoryEntries: rawConfig?.notes?.maxHistoryEntries ?? 100
          }
        });
        return;
      }

      if (req.method === "POST") {
        let body = "";
        for await (const chunk of req) {
          body += chunk;
        }
        let updates;
        try {
          updates = JSON.parse(body.toString());
        } catch {
          sendJson(res, 400, { error: "Invalid JSON" });
          return;
        }

        const rawConfig = readJsonFile(config.paths.configPath, {});
        // Merge updates into existing config
        if (updates.server) {
          rawConfig.server = { ...rawConfig.server, ...updates.server };
        }
        if (updates.machine) {
          rawConfig.machine = { ...rawConfig.machine, ...updates.machine };
        }
        if (updates.auth) {
          rawConfig.auth = { ...rawConfig.auth, ...updates.auth };
        }
        if (updates.sessionDefaults) {
          rawConfig.sessionDefaults = { ...rawConfig.sessionDefaults, ...updates.sessionDefaults };
        }
        if (updates.ui) {
          rawConfig.ui = { ...rawConfig.ui, ...updates.ui };
        }
        if (updates.identity) {
          rawConfig.identity = { ...rawConfig.identity, ...updates.identity };
        }
        if (updates.user) {
          rawConfig.user = { ...rawConfig.user, ...updates.user };
        }
        if (updates.notes) {
          rawConfig.notes = { ...rawConfig.notes, ...updates.notes };
        }
        if (updates.heartbeatMs != null) {
          rawConfig.heartbeatMs = Number(updates.heartbeatMs) || 15000;
        }
        if (updates.reconnectDelayMs != null) {
          rawConfig.reconnectDelayMs = Number(updates.reconnectDelayMs) || 3000;
        }
        if (updates.maxReconnectDelayMs != null) {
          rawConfig.maxReconnectDelayMs = Number(updates.maxReconnectDelayMs) || 30000;
        }
        if (updates.maxReconnectAttempts != null) {
          rawConfig.maxReconnectAttempts = Number(updates.maxReconnectAttempts) || 8;
        }
        if (updates.historyLimitBytes != null) {
          rawConfig.historyLimitBytes = Number(updates.historyLimitBytes) || 5242880;
        }
        if (updates.historyPreviewBytes != null) {
          rawConfig.historyPreviewBytes = Number(updates.historyPreviewBytes) || 65536;
        }
        if (updates.historyPageBytes != null) {
          rawConfig.historyPageBytes = Number(updates.historyPageBytes) || 131072;
        }

        try {
          writeJsonFile(config.paths.configPath, rawConfig);
          sendJson(res, 200, { ok: true, message: "配置已保存" });
        } catch (err) {
          sendJson(res, 500, { error: `保存配置失败: ${err.message}` });
        }
        return;
      }

      sendJson(res, 405, { error: "Method not allowed" });
      return;
    }

    if (req.method !== "GET") {
      sendJson(res, 405, {
        error: "Method not allowed."
      });
      return;
    }

    await serveStatic(res, url.pathname);
  });

  const wss = new WebSocketServer({
    noServer: true
  });

  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    if (url.pathname !== "/ws/local") {
      socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      broker.attachWeb(ws);
    });
  });

  server.listen(config.ui.port, config.ui.host, () => {
    log.log(`local ui listening on http://${config.ui.host}:${config.ui.port}`);
  });

  // Enable graceful shutdown
  const shutdown = () => {
    log.log("Shutting down local UI server...");
    server.close(() => {
      log.log("Local UI server closed");
      process.exit(0);
    });
    // Force exit after 5 seconds
    setTimeout(() => {
      log.log("Forcing exit");
      process.exit(1);
    }, 5000);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  return {
    server,
    broker
  };
}
