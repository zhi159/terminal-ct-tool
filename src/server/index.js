import { createReadStream } from "node:fs";
import { access } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";

import { createFileLogger, writePidFile } from "../shared/file-logger.js";
import { normalizeEmail, normalizeEmailList } from "../shared/email.js";
import { resolveRuntimeRoot } from "../shared/runtime-root.js";
import { AccessRegistry } from "./access-registry.js";
import { AuthManager } from "./auth-manager.js";
import { Broker } from "./broker.js";
import { loadServerConfig } from "./config.js";
import { getRequestIp, isIpAllowed, parseAllowedIps } from "./ip-whitelist.js";
import { createMailer } from "./mailer.js";
import { ShareRegistry } from "./share-registry.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = resolveRuntimeRoot(import.meta.url);
const publicDir = path.join(projectRoot, "public");

const serverConfig = loadServerConfig();
writePidFile(serverConfig.paths.pidPath);
const log = createFileLogger({
  name: "server",
  logPath: serverConfig.paths.logPath,
  errorLogPath: serverConfig.paths.errorLogPath
});
const mailer = createMailer(serverConfig.smtp, {
  log
});
const accessRegistry = new AccessRegistry({
  statePath: serverConfig.paths.accessStatePath,
  ...serverConfig.access,
  maxDevicesPerEmail: serverConfig.access?.maxDevicesPerEmail ?? 10,
  log
});
const authManager = new AuthManager({
  config: serverConfig.auth,
  statePath: serverConfig.paths.authStatePath,
  mailer,
  accessRegistry,
  log
});
const shareRegistry = new ShareRegistry({
  statePath: serverConfig.paths.shareStatePath,
  ...serverConfig.share
});
const port = serverConfig.port;
const trustedIps = serverConfig.trustedIps
  ? parseAllowedIps(Array.isArray(serverConfig.trustedIps) ? serverConfig.trustedIps.join(",") : serverConfig.trustedIps)
  : parseAllowedIps(null);
const historyLimitBytes = serverConfig.historyLimitBytes;

const broker = new Broker({
  historyLimitBytes,
  historyPreviewBytes: serverConfig.ui.historyPreviewBytes,
  historyPageBytes: serverConfig.ui.historyPageBytes,
  defaultCols: serverConfig.sessionDefaults.cols,
  defaultRows: serverConfig.sessionDefaults.rows,
  log,
  authManager,
  accessRegistry,
  shareRegistry
});

const mimeTypes = new Map([
  [".html", "text/html; charset=utf-8"],
  [".js", "application/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".json", "application/json; charset=utf-8"]
]);

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    ...extraHeaders
  });
  res.end(JSON.stringify(payload, null, 2));
}

function buildHttpOrigin(req) {
  const forwardedProto = req.headers["x-forwarded-proto"];
  const protocol =
    typeof forwardedProto === "string"
      ? forwardedProto.split(",")[0].trim()
      : "http";
  return `${protocol}://${req.headers.host || "localhost"}`;
}

function buildWebSocketUrl(req) {
  const wsProtocol = buildHttpOrigin(req).startsWith("https://") ? "wss" : "ws";
  return `${wsProtocol}://${req.headers.host || "localhost"}/ws/web`;
}

function buildShareWebSocketUrl(req, shareId, shareToken) {
  const wsProtocol = buildHttpOrigin(req).startsWith("https://") ? "wss" : "ws";
  const url = new URL(`${wsProtocol}://${req.headers.host || "localhost"}/ws/share`);
  url.searchParams.set("shareId", shareId);
  url.searchParams.set("token", shareToken);
  return url.toString();
}

function buildSharePageUrl(req, shareId, shareToken) {
  const url = new URL("/share", buildHttpOrigin(req));
  url.searchParams.set("shareId", shareId);
  url.searchParams.set("token", shareToken);
  return url.toString();
}

function buildUiConfig(req) {
  return {
    wsUrl: buildWebSocketUrl(req),
    apiBaseUrl: buildHttpOrigin(req),
    mode: "remote",
    devBypassAuth: serverConfig.auth.devBypassAuth,
    maxOpenPanes: serverConfig.ui.maxOpenPanes,
    defaultCols: serverConfig.sessionDefaults.cols,
    defaultRows: serverConfig.sessionDefaults.rows
  };
}

function rejectUpgrade(socket, statusCode, message) {
  socket.write(
    `HTTP/1.1 ${statusCode} ${message}\r\n` +
      "Connection: close\r\n" +
      "Content-Type: text/plain; charset=utf-8\r\n" +
      "\r\n" +
      `${message}`
  );
  socket.destroy();
}

function isLocalUiOrigin(origin) {
  return (
    typeof origin === "string" &&
    (/^http:\/\/127\.0\.0\.1:\d+$/i.test(origin) ||
      /^http:\/\/localhost:\d+$/i.test(origin) ||
      /^https:\/\/localhost:\d+$/i.test(origin))
  );
}

function isValidId(id) {
  if (!id || typeof id !== "string") return false;
  // Reject path traversal and path separators
  if (id.includes("..") || id.includes("/") || id.includes("\\")) return false;
  return true;
}

function applyCors(req, res) {
  const origin = req.headers.origin;
  const sameOrigin = typeof origin === "string" && origin === buildHttpOrigin(req);
  if (!sameOrigin && !isLocalUiOrigin(origin)) {
    return false;
  }

  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-TCT-Token, X-TCT-Share-Token");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  return true;
}

async function readJsonBody(req) {
  const chunks = [];

  for await (const chunk of req) {
    chunks.push(chunk);
  }

  if (chunks.length === 0) {
    return {};
  }

  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function sendUnauthorized(res) {
  sendJson(res, 401, {
    error: "Authentication required."
  });
}

function extractBearerToken(req) {
  const authHeader = req.headers["authorization"];
  if (typeof authHeader === "string" && authHeader.toLowerCase().startsWith("bearer ")) {
    return authHeader.slice(7).trim();
  }
  return null;
}

function getAuthState(req, url) {
  req.ct = req.ct ?? {};
  req.ct.remoteIp = req.ct.remoteIp ?? getRequestIp(req);
  return authManager.getSessionFromRequest(req, url);
}

function normalizeTokenValue(value) {
  return String(value ?? "").trim();
}

function wantsSecureTransport(url) {
  return String(url.searchParams.get("secure") || "").trim() === "1";
}

function extractShareToken(req, url) {
  const headerToken = req.headers["x-tct-share-token"];
  if (typeof headerToken === "string" && headerToken.trim()) {
    return headerToken.trim();
  }

  return String(url.searchParams.get("token") || "").trim();
}

function resolveAgentUpgradeAuth(token) {
  const normalizedToken = normalizeTokenValue(token);
  if (!normalizedToken) {
    return null;
  }

  const authMode = serverConfig.auth.mode;

  // agentToken mode: only accept the shared agent token
  if (authMode === "agentToken") {
    if (normalizedToken === serverConfig.auth.agentToken) {
      return {
        mode: "agentToken",
        token: normalizedToken,
        transport: { enabled: false, secret: "" }
      };
    }
    // In agentToken mode, reject all other credentials
    return null;
  }

  // identity mode (default): accept bootstrapSecret or deviceToken
  // In dev mode with devBypassAuth, also accept clientToken for lookup
  if (serverConfig.auth.devBypassAuth) {
    const deviceByClientToken = accessRegistry.resolveDeviceByClientToken?.(normalizedToken);
    if (deviceByClientToken?.ownerEmail) {
      return {
        mode: "device",
        token: normalizedToken,
        device: deviceByClientToken,
        user: { email: deviceByClientToken.ownerEmail },
        transport: { enabled: false, secret: "" }
      };
    }
  }

  const device = accessRegistry.resolveDeviceByToken(normalizedToken);
  if (device) {
    return {
      mode: "device",
      token: normalizedToken,
      device,
      transport: {
        enabled: Boolean(device.messageSecret),
        secret: device.messageSecret || ""
      }
    };
  }

  const user = accessRegistry.resolveUserByBootstrapSecret(normalizedToken);
  if (user) {
    return {
      mode: "bootstrap",
      token: normalizedToken,
      user,
      transport: {
        enabled: false,
        secret: ""
      }
    };
  }

  return null;
}

function sanitizeUserRecord(user) {
  if (!user) {
    return null;
  }

  return {
    userId: user.userId,
    email: user.email,
    displayName: user.displayName,
    status: user.status,
    approvedAt: user.approvedAt || null,
    expiresAt: user.expiresAt || null,
    disabledAt: user.disabledAt || null,
    disableReason: user.disableReason || ""
  };
}

function sanitizeDeviceRecord(device) {
  if (!device) {
    return null;
  }

  return {
    machineId: device.machineId,
    displayName: device.displayName,
    ownerEmails: device.ownerEmails ?? [],
    status: device.status,
    firstSeenAt: device.firstSeenAt || null,
    lastSeenAt: device.lastSeenAt || null,
    approvedAt: device.approvedAt || null,
    expiresAt: device.expiresAt || null,
    disabledAt: device.disabledAt || null,
    disableReason: device.disableReason || "",
    lastKnownPlatform: device.lastKnownPlatform || "",
    lastKnownHostname: device.lastKnownHostname || "",
    lastKnownArch: device.lastKnownArch || "",
    lastKnownUsername: device.lastKnownUsername || "",
    credentialsIssuedAt: device.credentialsIssuedAt || null
  };
}

function buildApiClientId(authSession) {
  return `api:${authSession.email}:${String(authSession.tokenHash || "").slice(0, 12)}`;
}

function sendApiError(res, error) {
  sendJson(res, error.statusCode || 400, {
    error: error.message,
    code: error.code || "API_ERROR"
  });
}

function isPublicPath(pathname) {
  return (
    pathname === "/api/health" ||
    pathname === "/apply" ||
    pathname === "/apply.html" ||
    pathname === "/share" ||
    pathname === "/share.html" ||
    pathname.startsWith("/api/share/") ||
    pathname.startsWith("/api/public/")
  );
}

async function serveStatic(req, res, pathname) {
  const relativePath =
    pathname === "/" || pathname === "/desktop"
      ? "/index.html"
      : pathname === "/apply"
        ? "/apply.html"
      : pathname === "/share"
        ? "/share.html"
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

  const ext = path.extname(resolvedPath);
  res.writeHead(200, {
    "content-type": mimeTypes.get(ext) ?? "application/octet-stream"
  });
  createReadStream(resolvedPath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", buildHttpOrigin(req));
  const pathname = url.pathname;

  if (req.method === "OPTIONS") {
    applyCors(req, res);
    res.writeHead(204);
    res.end();
    return;
  }

  if (pathname === "/api/health") {
    sendJson(res, 200, {
      ok: true,
      now: new Date().toISOString()
    });
    return;
  }

  req.ct = {
    remoteIp: getRequestIp(req)
  };

  if (!isPublicPath(pathname) && !isIpAllowed(req, trustedIps)) {
    sendJson(res, 403, {
      error: "IP is not in TRUSTED_IPS.",
      ip: req.ct.remoteIp
    });
    return;
  }

  if (pathname.startsWith("/api/auth/")) {
    applyCors(req, res);

    if (pathname === "/api/auth/status") {
      if (req.method !== "GET") {
        sendJson(res, 405, {
          error: "Method not allowed."
        });
        return;
      }

      sendJson(res, 200, {
        authConfigured: authManager.hasAnyAllowedEmails() && mailer.isConfigured,
        registrationEnabled: serverConfig.publicRegistration.enabled,
        ...authManager.serializeSession(getAuthState(req, url))
      });
      return;
    }

    if (pathname === "/api/auth/request-code") {
      if (req.method !== "POST") {
        sendJson(res, 405, {
          error: "Method not allowed."
        });
        return;
      }

      try {
        const body = await readJsonBody(req);
        const result = await authManager.requestCode({
          email: body.email,
          ip: req.ct.remoteIp
        });
        sendJson(res, 200, {
          ok: true,
          ...result
        });
      } catch (error) {
        const statusCode =
          error.message === "SMTP is not configured" || error.message === "No approved emails configured"
            ? 503
            : 400;
        sendJson(res, statusCode, {
          error: error.message
        });
      }
      return;
    }

    if (pathname === "/api/auth/verify") {
      if (req.method !== "POST") {
        sendJson(res, 405, {
          error: "Method not allowed."
        });
        return;
      }

      try {
        const body = await readJsonBody(req);
        const session = authManager.verifyCode({
          email: body.email,
          code: body.code,
          ip: req.ct.remoteIp
        });
        sendJson(res, 200, {
          ok: true,
          token: session.token,
          session: authManager.serializeSession(session)
        });
      } catch (error) {
        sendJson(res, 400, {
          error: error.message
        });
      }
      return;
    }

    if (pathname === "/api/auth/logout") {
      if (req.method !== "POST") {
        sendJson(res, 405, {
          error: "Method not allowed."
        });
        return;
      }

      authManager.clearSession(req, url);
      sendJson(res, 200, {
        ok: true
      });
      return;
    }

    sendJson(res, 404, {
      error: "Not found."
    });
    return;
  }

  if (pathname.startsWith("/api/public/")) {
    applyCors(req, res);

    if (pathname === "/api/public/apply") {
      if (req.method !== "POST") {
        sendJson(res, 405, {
          error: "Method not allowed."
        });
        return;
      }

      if (!serverConfig.publicRegistration.enabled) {
        sendJson(res, 403, {
          error: "Public registration is disabled."
        });
        return;
      }

      try {
        const body = await readJsonBody(req);
        const result = accessRegistry.createPendingRequest({
          email: body.email,
          displayName: body.displayName,
          reason: body.reason,
          deviceName: body.deviceName,
          requestedByIp: req.ct.remoteIp
        });
        sendJson(res, 200, {
          ok: true,
          created: result.created,
          requestId: result.request.requestId,
          status: result.request.status
        });
      } catch (error) {
        sendJson(res, 400, {
          error: error.message
        });
      }
      return;
    }

    sendJson(res, 404, {
      error: "Not found."
    });
    return;
  }

  // POST /api/client/register - Device registers with sessionToken to get clientToken
  if (pathname === "/api/client/register" && req.method === "POST") {
    applyCors(req, res);

    const sessionToken = extractBearerToken(req);
    if (!sessionToken) {
      sendUnauthorized(res);
      return;
    }

    const authSession = authManager.getSessionByToken(sessionToken, req.ct.remoteIp);
    if (!authSession) {
      sendUnauthorized(res);
      return;
    }

    try {
      const body = await readJsonBody(req);
      const { machineId, displayName, platform, hostname, arch, username } = body;

      if (!machineId) {
        sendJson(res, 400, { error: "machineId is required" });
        return;
      }

      const { clientToken, expiresAt } = authManager.issueClientToken(authSession.email);
      accessRegistry.upsertDeviceWithEmail(machineId, {
        email: authSession.email,
        clientToken,
        displayName: displayName || "",
        platform: platform || "",
        hostname: hostname || "",
        arch: arch || "",
        username: username || "",
        remoteIp: req.ct.remoteIp
      });

      sendJson(res, 200, {
        clientToken,
        expiresAt,
        machineId
      });
    } catch (error) {
      sendApiError(res, error);
    }
    return;
  }

  // DELETE /api/user/devices/:machineId - Delete a device for the current user
  const userDeviceDeleteMatch = pathname.match(/^\/api\/user\/devices\/([^/]+)$/);
  if (userDeviceDeleteMatch && req.method === "DELETE") {
    applyCors(req, res);

    const sessionToken = extractBearerToken(req);
    if (!sessionToken) {
      sendUnauthorized(res);
      return;
    }

    const authSession = authManager.getSessionByToken(sessionToken, req.ct.remoteIp);
    if (!authSession) {
      sendUnauthorized(res);
      return;
    }

    const machineId = userDeviceDeleteMatch[1];

    // Check if device belongs to this user
    const userDevices = accessRegistry.listDevicesByEmail(authSession.email);
    const device = userDevices.find((d) => d.machineId === machineId);
    if (!device) {
      sendJson(res, 404, { error: "Device not found" });
      return;
    }

    try {
      accessRegistry.deleteDevice(machineId, { deletedByEmail: authSession.email });
      sendJson(res, 200, { success: true });
    } catch (error) {
      sendApiError(res, error);
    }
    return;
  }

  // GET /api/user/devices - Get devices for the current user with online status
  if (pathname === "/api/user/devices" && req.method === "GET") {
    applyCors(req, res);

    const sessionToken = extractBearerToken(req);
    if (!sessionToken) {
      sendUnauthorized(res);
      return;
    }

    const authSession = authManager.getSessionByToken(sessionToken, req.ct.remoteIp);
    if (!authSession) {
      sendUnauthorized(res);
      return;
    }

    const userDevices = accessRegistry.listDevicesByEmail(authSession.email);

    // Build a map of machineId -> online status from broker's machines
    const machinesOnlineStatus = new Map();
    for (const machine of broker.machines.values()) {
      machinesOnlineStatus.set(machine.machineId, machine.online);
    }

    const devices = userDevices.map((device) => {
      const sanitized = sanitizeDeviceRecord(device);
      sanitized.online = machinesOnlineStatus.get(device.machineId) ?? false;
      return sanitized;
    });

    sendJson(res, 200, { devices });
    return;
  }

  // Sync API routes - use clientToken authentication
  if (pathname.startsWith("/api/sync/")) {
    applyCors(req, res);

    const clientToken = extractBearerToken(req);
    if (!clientToken) {
      sendUnauthorized(res);
      return;
    }

    // POST /api/sync/push - Write note data to cache (machineId from body)
    if (pathname === "/api/sync/push" && req.method === "POST") {
      try {
        const body = await readJsonBody(req);
        const { machineId, sessionId, note } = body;

        if (!machineId) {
          sendJson(res, 400, { error: "machineId is required" });
          return;
        }

        if (!sessionId) {
          sendJson(res, 400, { error: "sessionId is required" });
          return;
        }

        if (!isValidId(machineId)) {
          sendJson(res, 400, { error: "Invalid machineId" });
          return;
        }
        if (!isValidId(sessionId)) {
          sendJson(res, 400, { error: "Invalid sessionId" });
          return;
        }

        const validation = accessRegistry.validateClientToken(machineId, clientToken);
        if (!validation.allowed) {
          sendJson(res, 403, { error: validation.reason || "Invalid clientToken" });
          return;
        }

        const { writeFile, mkdir } = await import("node:fs/promises");
        const cacheDir = path.join(serverConfig.paths.runtimeDir, "cache", machineId, "notes", sessionId);
        await mkdir(cacheDir, { recursive: true });
        const notePath = path.join(cacheDir, "active.md");
        await writeFile(notePath, note || "", "utf8");

        sendJson(res, 200, { ok: true });
      } catch (error) {
        sendApiError(res, error);
      }
      return;
    }

    // GET /api/sync/pull - Read all notes from cache (machineId from query)
    if (pathname === "/api/sync/pull" && req.method === "GET") {
      const syncMachineId = url.searchParams.get("machineId");
      if (!syncMachineId) {
        sendJson(res, 400, { error: "machineId query parameter is required" });
        return;
      }

      if (!isValidId(syncMachineId)) {
        sendJson(res, 400, { error: "Invalid machineId" });
        return;
      }

      const validation = accessRegistry.validateClientToken(syncMachineId, clientToken);
      if (!validation.allowed) {
        sendJson(res, 403, { error: validation.reason || "Invalid clientToken" });
        return;
      }

      try {
        const { readdir, readFile } = await import("node:fs/promises");
        const notesDir = path.join(serverConfig.paths.runtimeDir, "cache", syncMachineId, "notes");

        const notes = {};
        try {
          const sessionDirs = await readdir(notesDir, { withFileTypes: true });
          for (const dir of sessionDirs) {
            if (dir.isDirectory()) {
              const notePath = path.join(notesDir, dir.name, "active.md");
              try {
                const note = await readFile(notePath, "utf8");
                notes[dir.name] = note;
              } catch {
                // Note file doesn't exist or can't be read
                notes[dir.name] = "";
              }
            }
          }
        } catch {
          // Notes directory doesn't exist
        }

        sendJson(res, 200, { notes });
      } catch (error) {
        sendApiError(res, error);
      }
      return;
    }

    sendJson(res, 404, { error: "Not found." });
    return;
  }

  if (pathname === "/api/registry") {
    applyCors(req, res);
    const authSession = getAuthState(req, url);
    if (!authSession) {
      sendUnauthorized(res);
      return;
    }

    sendJson(res, 200, {
      machines: broker.serializeMachinesForEmail(authSession.email)
    });
    return;
  }

  if (pathname === "/api/me") {
    applyCors(req, res);
    const authSession = getAuthState(req, url);
    if (!authSession) {
      sendUnauthorized(res);
      return;
    }

    sendJson(res, 200, {
      session: authManager.serializeSession(authSession),
      user: sanitizeUserRecord(accessRegistry.getUserRecord(authSession.email))
    });
    return;
  }

  if (pathname === "/api/devices") {
    applyCors(req, res);
    const authSession = getAuthState(req, url);
    if (!authSession) {
      sendUnauthorized(res);
      return;
    }

    sendJson(res, 200, {
      machines: broker.serializeMachinesForEmail(authSession.email),
      devices: accessRegistry
        .listDevices()
        .filter((device) =>
          normalizeEmailList(device.ownerEmails ?? device.ownerEmail ?? []).includes(normalizeEmail(authSession.email))
        )
        .map((device) => sanitizeDeviceRecord(device))
    });
    return;
  }

  if (pathname === "/api/shares" && req.method === "GET") {
    applyCors(req, res);
    const authSession = getAuthState(req, url);
    if (!authSession) {
      sendUnauthorized(res);
      return;
    }

    sendJson(res, 200, {
      shares: shareRegistry.listShares({
        createdByEmail: authSession.email,
        machineId: url.searchParams.get("machineId") ?? "",
        sessionId: url.searchParams.get("sessionId") ?? ""
      })
    });
    return;
  }

  if (pathname === "/api/shares" && req.method === "POST") {
    applyCors(req, res);
    const authSession = getAuthState(req, url);
    if (!authSession) {
      sendUnauthorized(res);
      return;
    }

    try {
      const body = await readJsonBody(req);
      const session = broker
        .getVisibleSessionsForEmail(authSession.email)
        .find((item) => item.machineId === body.machineId && item.sessionId === body.sessionId);
      if (!session) {
        sendJson(res, 404, {
          error: "Requested session does not exist.",
          code: "SESSION_NOT_FOUND"
        });
        return;
      }

      const result = shareRegistry.createShare({
        createdByEmail: authSession.email,
        machineId: body.machineId,
        sessionId: body.sessionId,
        ttlMs:
          body.ttlMs !== undefined && body.ttlMs !== null
            ? Number(body.ttlMs)
            : body.ttlMinutes !== undefined && body.ttlMinutes !== null
              ? Number(body.ttlMinutes) * 60 * 1000
              : null
      });
      sendJson(res, 200, {
        ok: true,
        share: result.share,
        shareToken: result.shareToken,
        shareUrl: buildSharePageUrl(req, result.share.shareId, result.shareToken),
        wsUrl: buildShareWebSocketUrl(req, result.share.shareId, result.shareToken)
      });
    } catch (error) {
      sendApiError(res, error);
    }
    return;
  }

  const shareActionMatch = pathname.match(/^\/api\/shares\/([^/]+)(?:\/(revoke))?$/);
  if (shareActionMatch) {
    applyCors(req, res);
    const authSession = getAuthState(req, url);
    if (!authSession) {
      sendUnauthorized(res);
      return;
    }

    const [, shareId, action = ""] = shareActionMatch;
    if (action === "" && req.method === "GET") {
      const share = shareRegistry.listShares({
        createdByEmail: authSession.email,
        includeInactive: true
      }).find((item) => item.shareId === shareId);
      if (!share) {
        sendJson(res, 404, {
          error: "Share does not exist.",
          code: "SHARE_NOT_FOUND"
        });
        return;
      }

      sendJson(res, 200, {
        share
      });
      return;
    }

    if (action === "revoke" && req.method === "POST") {
      try {
        const revoked = shareRegistry.revokeShare(shareId, {
          actorEmail: authSession.email
        });
        broker.closeShareClients(shareId, {
          code: 4003,
          reason: "Share revoked"
        });
        sendJson(res, 200, {
          ok: true,
          share: revoked
        });
      } catch (error) {
        sendApiError(res, error);
      }
      return;
    }

    sendJson(res, 405, {
      error: "Method not allowed."
    });
    return;
  }

  const publicShareMatch = pathname.match(/^\/api\/share\/([^/]+)$/);
  if (publicShareMatch) {
    applyCors(req, res);
    const shareId = publicShareMatch[1];
    const shareToken = extractShareToken(req, url);
    const share = shareRegistry.getShareByToken(shareId, shareToken);
    if (!share) {
      sendJson(res, 401, {
        error: "Invalid share link.",
        code: "SHARE_INVALID"
      });
      return;
    }

    const sessionState = broker.getSessionState(share.machineId, share.sessionId);
    if (!sessionState) {
      sendJson(res, 410, {
        error: "The shared session is no longer available.",
        code: "SESSION_NOT_FOUND"
      });
      return;
    }

    sendJson(res, 200, {
      share,
      session: broker.serializeSession(share.machineId, sessionState)
    });
    return;
  }

  if (pathname === "/api/sessions" && req.method === "GET") {
    applyCors(req, res);
    const authSession = getAuthState(req, url);
    if (!authSession) {
      sendUnauthorized(res);
      return;
    }

    sendJson(res, 200, {
      sessions: broker.getVisibleSessionsForEmail(authSession.email)
    });
    return;
  }

  if (pathname === "/api/sessions" && req.method === "POST") {
    applyCors(req, res);
    const authSession = getAuthState(req, url);
    if (!authSession) {
      sendUnauthorized(res);
      return;
    }

    try {
      const body = await readJsonBody(req);
      const session = broker.createSessionViaApi({
        email: authSession.email,
        machineId: body.machineId,
        session: body.session ?? {}
      });
      sendJson(res, 200, {
        ok: true,
        session
      });
    } catch (error) {
      sendApiError(res, error);
    }
    return;
  }

  const sessionRouteMatch = pathname.match(
    /^\/api\/sessions\/([^/]+)\/([^/]+)(?:\/(history|control|input|resize|close))?$/
  );
  if (sessionRouteMatch) {
    applyCors(req, res);
    const authSession = getAuthState(req, url);
    if (!authSession) {
      sendUnauthorized(res);
      return;
    }

    const [, machineId, sessionId, action = ""] = sessionRouteMatch;
    const apiClientId = buildApiClientId(authSession);

    try {
      if (action === "" && req.method === "GET") {
        const session = broker
          .getVisibleSessionsForEmail(authSession.email)
          .find((item) => item.machineId === machineId && item.sessionId === sessionId);
        if (!session) {
          sendJson(res, 404, {
            error: "Requested session does not exist.",
            code: "SESSION_NOT_FOUND"
          });
          return;
        }

        sendJson(res, 200, {
          session
        });
        return;
      }

      if (action === "history" && req.method === "GET") {
        const result = broker.loadHistoryViaApi({
          email: authSession.email,
          machineId,
          sessionId,
          mode: String(url.searchParams.get("mode") || "preview"),
          beforeChunkId: url.searchParams.get("beforeChunkId"),
          maxBytes: url.searchParams.get("maxBytes")
        });
        sendJson(res, 200, result);
        return;
      }

      if (action === "control" && req.method === "POST") {
        const body = await readJsonBody(req);
        const intent = String(body.intent || "acquire").toLowerCase();
        const session =
          intent === "release"
            ? broker.releaseControlViaApi({
                email: authSession.email,
                machineId,
                sessionId,
                clientId: apiClientId
              })
            : broker.acquireControlViaApi({
                email: authSession.email,
                machineId,
                sessionId,
                clientId: apiClientId
              });
        sendJson(res, 200, {
          ok: true,
          session
        });
        return;
      }

      if (action === "input" && req.method === "POST") {
        const body = await readJsonBody(req);
        broker.writeInputViaApi({
          email: authSession.email,
          machineId,
          sessionId,
          clientId: apiClientId,
          data: body.data ?? ""
        });
        sendJson(res, 200, {
          ok: true
        });
        return;
      }

      if (action === "resize" && req.method === "POST") {
        const body = await readJsonBody(req);
        broker.resizeViaApi({
          email: authSession.email,
          machineId,
          sessionId,
          clientId: apiClientId,
          cols: body.cols,
          rows: body.rows
        });
        sendJson(res, 200, {
          ok: true
        });
        return;
      }

      if (action === "close" && req.method === "POST") {
        const session = broker.closeSessionViaApi({
          email: authSession.email,
          machineId,
          sessionId
        });
        sendJson(res, 200, {
          ok: true,
          session
        });
        return;
      }

      sendJson(res, 405, {
        error: "Method not allowed."
      });
    } catch (error) {
      sendApiError(res, error);
    }
    return;
  }

  if (pathname === "/config.js") {
    res.writeHead(200, {
      "content-type": "application/javascript; charset=utf-8"
    });
    res.end(`window.TCT_UI_CONFIG = ${JSON.stringify(buildUiConfig(req))};`);
    return;
  }

  if (req.method !== "GET") {
    sendJson(res, 405, {
      error: "Method not allowed."
    });
    return;
  }

  await serveStatic(req, res, pathname);
});

const wss = new WebSocketServer({
  noServer: true
});

server.on("upgrade", (req, socket, head) => {
  const url = new URL(req.url || "/", buildHttpOrigin(req));
  const pathname = url.pathname;

  req.ct = {
    remoteIp: getRequestIp(req)
  };

  if (pathname === "/ws/agent") {
    const agentAuth = resolveAgentUpgradeAuth(url.searchParams.get("token"));
    if (!agentAuth) {
      rejectUpgrade(socket, 401, "Invalid agent token");
      return;
    }

    req.ct.role = "agent";
    req.ct.agentAuth = agentAuth;
    req.ct.transport = agentAuth.transport;
    wss.handleUpgrade(req, socket, head, (ws) => {
      broker.attachAgent(ws, req);
    });
    return;
  }

  if (pathname === "/ws/web") {
    if (!isIpAllowed(req, trustedIps)) {
      rejectUpgrade(socket, 403, "IP is not in TRUSTED_IPS");
      return;
    }

    let authSession = getAuthState(req, url);
    console.log(`[/ws/web] authSession=${authSession ? authSession.email : "null"}, devBypassAuth=${serverConfig.auth.devBypassAuth}`);

    // In dev mode, bypass auth session requirement and use dev@localhost
    if (!authSession && serverConfig.auth.devBypassAuth) {
      const devEmail = "dev@localhost";
      const expiresAt = new Date(Date.now() + serverConfig.auth.sessionTtlMs).toISOString();
      console.log(`[/ws/web] dev bypass: sessionTtlMs=${serverConfig.auth.sessionTtlMs}, expiresAt=${expiresAt}`);
      authSession = {
        email: devEmail,
        expiresAt,
        channelSecret: ""
      };
      console.log(`[/ws/web] dev bypass: using ${devEmail}`);
    }

    if (!authSession) {
      rejectUpgrade(socket, 401, "Authentication required");
      return;
    }

    req.ct.role = "web";
    req.ct.email = authSession.email;
    req.ct.authSessionExpiresAt = authSession.expiresAt;
    const secureTransport = wantsSecureTransport(url);
    req.ct.transport = {
      enabled: secureTransport && Boolean(authSession.channelSecret),
      secret: secureTransport ? authSession.channelSecret || "" : ""
    };

    wss.handleUpgrade(req, socket, head, (ws) => {
      broker.attachWeb(ws, req);
    });
    return;
  }

  if (pathname === "/ws/share") {
    const shareId = String(url.searchParams.get("shareId") || "").trim();
    const shareToken = extractShareToken(req, url);
    const share = shareRegistry.getShareByToken(shareId, shareToken);
    if (!share) {
      rejectUpgrade(socket, 401, "Invalid share link");
      return;
    }

    req.ct.role = "share";
    req.ct.share = share;
    const secureTransport = wantsSecureTransport(url);
    req.ct.transport = {
      enabled: secureTransport && Boolean(shareToken),
      secret: secureTransport ? shareToken : ""
    };

    wss.handleUpgrade(req, socket, head, (ws) => {
      broker.attachShare(ws, req);
    });
    return;
  }

  rejectUpgrade(socket, 404, "Not found");
});

server.listen(port, () => {
  log.info(`server listening on http://0.0.0.0:${port}`);
  log.info(`using config ${serverConfig.configPath}`);
  log.info(`state dir ${serverConfig.paths.rootDir}`);
  log.info(`dev mode: ${serverConfig.auth.devBypassAuth ? "ENABLED" : "disabled"}`);
  const totalAllowed = trustedIps.exact.size + trustedIps.cidr.length;
  if (totalAllowed === 0) {
    log.warn("TRUSTED_IPS is empty: Web access is currently unrestricted.");
  } else {
    const exactList = [...trustedIps.exact];
    const cidrList = trustedIps.cidr.map(({ ip, prefix }) => `${ip}/${prefix}`);
    log.info(`trusted IPs: ${[...exactList, ...cidrList].join(", ")}`);
  }
});
