import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";

import { resolveRolePaths, resolveDefaultShell, resolveDefaultWorkingDirectory } from "../shared/app-paths.js";
import { normalizeEmailList } from "../shared/email.js";
import { buildEffectiveMachineId, resolveMachineIdentity } from "../shared/machine-identity.js";
import { readJsonFile } from "../shared/json-file.js";

function resolveProjectConfigPath() {
  return path.resolve(process.cwd(), "config", "agent.config.json");
}

function resolveConfigPath(argv, defaultConfigPath) {
  const index = argv.indexOf("--config");
  if (index >= 0 && argv[index + 1]) {
    return path.resolve(process.cwd(), argv[index + 1]);
  }

  if (existsSync(defaultConfigPath)) {
    return defaultConfigPath;
  }

  return resolveProjectConfigPath();
}

function normalizeServerUrl(url) {
  if (url.startsWith("http://")) {
    return `ws://${url.slice("http://".length)}`;
  }

  if (url.startsWith("https://")) {
    return `wss://${url.slice("https://".length)}`;
  }

  return url;
}

function clampNumber(value, { fallback, min = Number.NEGATIVE_INFINITY, max = Number.POSITIVE_INFINITY }) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }

  return Math.min(Math.max(parsed, min), max);
}

export async function loadAgentConfig(argv = process.argv.slice(2)) {
  const paths = resolveRolePaths("client");
  const configPath = resolveConfigPath(argv, paths.configPath);
  const raw = await readFile(configPath, "utf8");
  const parsed = JSON.parse(raw);
  const defaultCwd = resolveDefaultWorkingDirectory();
  const defaultShell = resolveDefaultShell();
  const machineIdentity = await resolveMachineIdentity();
  const configuredMachineId = String(parsed?.machine?.machineId ?? "").trim();
  const user =
    parsed?.user && typeof parsed.user === "object" ? parsed.user : {};
  const client =
    parsed?.client && typeof parsed.client === "object" ? parsed.client : {};
  const identity =
    parsed?.identity && typeof parsed.identity === "object" ? parsed.identity : {};
  const sessionDefaults =
    parsed?.sessionDefaults && typeof parsed.sessionDefaults === "object" ? parsed.sessionDefaults : {};
  const historyLimitBytes = clampNumber(parsed?.historyLimitBytes, {
    fallback: 5 * 1024 * 1024,
    min: 64 * 1024
  });
  const notes =
    parsed?.notes && typeof parsed.notes === "object" ? parsed.notes : {};
  const remoteIdentityPath = path.join(paths.runtimeDir, "remote-identity.json");
  const persistedRemoteIdentity = readJsonFile(remoteIdentityPath, {});

  if (!parsed?.server?.url) {
    throw new Error("agent config missing server.url");
  }

  // Check client-identity.json for cached clientToken
  const clientIdentityPath = path.join(paths.runtimeDir, "client-identity.json");
  const clientIdentity = readJsonFile(clientIdentityPath, {});
  const hasClientToken = Boolean(String(clientIdentity.clientToken ?? "").trim());

  const hasBootstrapOrDeviceToken = Boolean(
    hasClientToken ||
      String(identity.bootstrapSecret ?? "").trim() ||
      String(identity.deviceToken ?? "").trim() ||
      String(persistedRemoteIdentity.deviceToken ?? "").trim() ||
      String(persistedRemoteIdentity.bootstrapSecret ?? "").trim()
  );

  if (!hasBootstrapOrDeviceToken) {
    console.warn("[Config] No bootstrapSecret, deviceToken, or clientToken found. OTP login will be required.");
  }

  if (!configuredMachineId) {
    // Auto-generate a temporary machineId based on hostname if missing
    const os = await import("node:os");
    const tempMachineId = `temp-${os.hostname()}-${Date.now().toString(36)}`;
    console.warn(`[Config] machine.machineId not found, using temporary id: ${tempMachineId}`);
    // Try to persist the generated machineId to config file
    try {
      parsed.machine = parsed.machine || {};
      parsed.machine.machineId = tempMachineId;
      const { writeJsonFile } = await import("../shared/json-file.js");
      writeJsonFile(configPath, parsed);
      console.log(`[Config] Updated config with generated machine.machineId at ${configPath}`);
    } catch (e) {
      console.warn(`[Config] Could not persist generated machineId to config: ${e.message}`);
    }
  }

  const sessions = (parsed.sessions ?? []).map((session, index) => {
    const sessionId = session.sessionId ?? `session-${index + 1}`;
    return {
      sessionId,
      title: session.title ?? sessionId,
      shell: session.shell ?? defaultShell,
      args: Array.isArray(session.args) ? session.args : [],
      cwd: session.cwd ?? defaultCwd,
      cols: Number(session.cols) || 140,
      rows: Number(session.rows) || 40,
      env: session.env && typeof session.env === "object" ? session.env : {},
      restartOnExit: session.restartOnExit !== false,
      restartDelayMs: Number(session.restartDelayMs) || 1500,
      dynamic: false
    };
  });

  return {
    configPath,
    paths: {
      ...paths,
      dynamicSessionsPath: path.join(paths.runtimeDir, "sessions.json"),
      remoteIdentityPath,
      noteRootDir: path.join(paths.rootDir, "data", "session-notes")
    },
    server: {
      url: normalizeServerUrl(parsed.server.url)
    },
    auth: {
      mode: String(parsed?.auth?.mode ?? "auto").trim().toLowerCase()
    },
    historyLimitBytes,
    machine: {
      machineId: buildEffectiveMachineId(configuredMachineId, machineIdentity.machineCodeSuffix),
      machineIdBase: configuredMachineId,
      machineCode: machineIdentity.machineCode,
      machineCodeSuffix: machineIdentity.machineCodeSuffix,
      machineCodeSource: machineIdentity.source,
      displayName: parsed.machine.displayName ?? configuredMachineId,
      ownerEmails: normalizeEmailList(parsed.machine?.ownerEmails)
    },
    identity: (() => {
      const rawDeviceToken = String(identity.deviceToken ?? "").trim();
      // Clear invalid deviceToken (contains non-ASCII characters like Chinese text)
      const isValidDeviceToken = rawDeviceToken && /^[a-zA-Z0-9_-]+$/.test(rawDeviceToken);
      const deviceToken = isValidDeviceToken ? rawDeviceToken : "";
      // messageSecret: enabled flag + key (default false - encryption disabled)
      const messageSecretEnabled = identity.messageSecretEnabled === true;
      const messageSecret = String(identity.messageSecret ?? "").trim();
      return {
        bootstrapSecret: String(identity.bootstrapSecret ?? "").trim(),
        deviceToken,
        messageSecretEnabled,
        messageSecret
      };
    })(),
    ui: {
      enabled: parsed.ui?.enabled !== false,
      host: parsed.ui?.host ?? "127.0.0.1",
      port: Number(parsed.ui?.port) || 3080,
      maxOpenPanes: clampNumber(parsed.ui?.maxOpenPanes, {
        fallback: 4,
        min: 1,
        max: 4
      }),
      historyPreviewBytes: clampNumber(parsed.ui?.historyPreviewBytes, {
        fallback: 64 * 1024,
        min: 0,
        max: historyLimitBytes
      }),
      historyPageBytes: clampNumber(parsed.ui?.historyPageBytes, {
        fallback: 128 * 1024,
        min: 0,
        max: historyLimitBytes
      })
    },
    notes: {
      inlineMaxBytes: clampNumber(notes.inlineMaxBytes, {
        fallback: 8 * 1024,
        min: 512,
        max: 512 * 1024
      }),
      inlineMaxLines: clampNumber(notes.inlineMaxLines, {
        fallback: 120,
        min: 10,
        max: 5000
      }),
      maxHistoryEntries: clampNumber(notes.maxHistoryEntries, {
        fallback: 100,
        min: 10,
        max: 5000
      })
    },
    user: {
      email: String(user.email ?? "").trim()
    },
    client: {
      displayName: String(client.displayName ?? "").trim()
    },
    sessionDefaults: {
      cols: clampNumber(sessionDefaults.cols, {
        fallback: 140,
        min: 40,
        max: 400
      }),
      rows: clampNumber(sessionDefaults.rows, {
        fallback: 40,
        min: 20,
        max: 200
      })
    },
    reconnectDelayMs: Number(parsed.reconnectDelayMs) || 3000,
    maxReconnectDelayMs: Number(parsed.maxReconnectDelayMs) || 30000,
    maxReconnectAttempts: Number.isFinite(Number(parsed.maxReconnectAttempts))
      ? Math.max(0, Number(parsed.maxReconnectAttempts))
      : 8,
    heartbeatMs: Number(parsed.heartbeatMs) || 15000,
    sessions
  };
}
