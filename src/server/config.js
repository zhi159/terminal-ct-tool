import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { resolveRolePaths } from "../shared/app-paths.js";

function resolveProjectConfigPath() {
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);
  const projectRoot = path.resolve(__dirname, "..", "..");
  return path.join(projectRoot, "config", "server.config.json");
}

function resolveConfigPath(argv, defaultConfigPath) {
  const index = argv.indexOf("--config");
  if (index >= 0 && argv[index + 1]) {
    return path.resolve(process.cwd(), argv[index + 1]);
  }

  if (existsSync(defaultConfigPath)) {
    return defaultConfigPath;
  }

  return resolveProjectConfigPath(argv);
}

function parseTrustedIps(rawValue) {
  if (!rawValue) {
    return [];
  }

  return String(rawValue)
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

function mergeTrustedIps(...sources) {
  const merged = new Set();

  for (const source of sources) {
    for (const ip of source ?? []) {
      if (typeof ip === "string" && ip.trim()) {
        merged.add(ip.trim());
      }
    }
  }

  return [...merged];
}

function readConfigFile(configPath) {
  if (!existsSync(configPath)) {
    return {};
  }

  const raw = readFileSync(configPath, "utf8");
  return JSON.parse(raw);
}

function clampNumber(value, { fallback, min = Number.NEGATIVE_INFINITY, max = Number.POSITIVE_INFINITY }) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }

  return Math.min(Math.max(parsed, min), max);
}

export function loadServerConfig(argv = process.argv.slice(2)) {
  const paths = resolveRolePaths("server");
  const configPath = resolveConfigPath(argv, paths.configPath);
  const fileConfig = readConfigFile(configPath);

  const isDev = argv.includes("--dev");

  const port = Number(fileConfig.port ?? 3000);
  const historyLimitBytes = Number(fileConfig.historyLimitBytes ?? 5 * 1024 * 1024);
  const fileTrustedIps = Array.isArray(fileConfig.trustedIps)
    ? fileConfig.trustedIps
    : parseTrustedIps(fileConfig.trustedIps ?? "");
  const trustedIps = mergeTrustedIps(fileTrustedIps);

  const auth = fileConfig.auth && typeof fileConfig.auth === "object" ? fileConfig.auth : {};
  const smtp = fileConfig.smtp && typeof fileConfig.smtp === "object" ? fileConfig.smtp : {};
  const ui = fileConfig.ui && typeof fileConfig.ui === "object" ? fileConfig.ui : {};
  const access = fileConfig.access && typeof fileConfig.access === "object" ? fileConfig.access : {};
  const publicRegistration =
    fileConfig.publicRegistration && typeof fileConfig.publicRegistration === "object"
      ? fileConfig.publicRegistration
      : {};
  const share = fileConfig.share && typeof fileConfig.share === "object" ? fileConfig.share : {};
  const sessionDefaults =
    fileConfig.sessionDefaults && typeof fileConfig.sessionDefaults === "object"
      ? fileConfig.sessionDefaults
      : {};

  return {
    configPath,
    paths: {
      ...paths,
      authStatePath: path.join(paths.runtimeDir, "auth-state.json"),
      accessStatePath: path.join(paths.runtimeDir, "access-state.json"),
      shareStatePath: path.join(paths.runtimeDir, "share-state.json")
    },
    port,
    trustedIps,
    historyLimitBytes,
    ui: {
      maxOpenPanes: clampNumber(ui.maxOpenPanes, {
        fallback: 4,
        min: 1,
        max: 4
      }),
      historyPreviewBytes: clampNumber(ui.historyPreviewBytes, {
        fallback: 64 * 1024,
        min: 0,
        max: historyLimitBytes
      }),
      historyPageBytes: clampNumber(ui.historyPageBytes, {
        fallback: 128 * 1024,
        min: 0,
        max: historyLimitBytes
      })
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
    auth: {
      mode: auth.mode === "agentToken" ? "agentToken" : "identity",
      agentToken: String(auth.agentToken ?? "change-me").trim(),
      allowedEmails: isDev ? [] : Array.isArray(auth.allowedEmails) ? auth.allowedEmails.filter(Boolean) : [],
      devBypassAuth: isDev ? true : auth.devBypassAuth === true,
      codeTtlMs: Number(auth.codeTtlMs) || 10 * 60 * 1000,
      sessionTtlMs: Number(auth.sessionTtlMs) || 12 * 60 * 60 * 1000,
      requestCooldownMs: Number(auth.requestCooldownMs) || 60 * 1000,
      maxVerifyAttempts: Number(auth.maxVerifyAttempts) || 5
    },
    access: {
      defaultUserTtlMs: clampNumber(access.defaultUserTtlMs, {
        fallback: 3650 * 24 * 60 * 60 * 1000,
        min: 60 * 1000
      }),
      defaultDeviceTtlMs: clampNumber(access.defaultDeviceTtlMs, {
        fallback: 3650 * 24 * 60 * 60 * 1000,
        min: 60 * 1000
      }),
      auditMaxEntries: clampNumber(access.auditMaxEntries, {
        fallback: 5000,
        min: 100,
        max: 100000
      })
    },
    publicRegistration: {
      enabled: publicRegistration.enabled !== false
    },
    share: {
      defaultTtlMs: clampNumber(share.defaultTtlMs, {
        fallback: 4 * 60 * 60 * 1000,
        min: 60 * 1000
      }),
      maxTtlMs: clampNumber(share.maxTtlMs, {
        fallback: 7 * 24 * 60 * 60 * 1000,
        min: 60 * 1000
      }),
      maxActiveSharesPerSession: clampNumber(share.maxActiveSharesPerSession, {
        fallback: 5,
        min: 1,
        max: 100
      }),
      maxActiveSharesPerUser: clampNumber(share.maxActiveSharesPerUser, {
        fallback: 20,
        min: 1,
        max: 1000
      })
    },
    smtp: {
      host: typeof smtp.host === "string" ? smtp.host : "",
      port: Number(smtp.port) || 587,
      secure: smtp.secure === true,
      user: typeof smtp.user === "string" ? smtp.user : "",
      pass: typeof smtp.pass === "string" ? smtp.pass : "",
      from: typeof smtp.from === "string" ? smtp.from : ""
    }
  };
}
