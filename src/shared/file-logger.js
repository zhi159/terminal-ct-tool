import { appendFileSync, existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import util from "node:util";

function toMessage(args) {
  return args
    .map((value) => {
      if (value instanceof Error) {
        return value.stack || value.message;
      }

      if (typeof value === "string") {
        return value;
      }

      return util.inspect(value, {
        depth: 5,
        colors: false,
        breakLength: 120
      });
    })
    .join(" ");
}

function appendLine(filePath, line) {
  appendFileSync(filePath, `${line}\n`, "utf8");
}

function readPidFile(pidPath) {
  if (!existsSync(pidPath)) {
    return null;
  }

  const value = readFileSync(pidPath, "utf8").trim();
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }

  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code !== "ESRCH";
  }
}

function cleanupOwnedPidFile(pidPath) {
  try {
    if (readPidFile(pidPath) === process.pid) {
      unlinkSync(pidPath);
    }
  } catch {
    // Best-effort cleanup only.
  }
}

export function writePidFile(pidPath) {
  const existingPid = readPidFile(pidPath);
  if (existingPid && existingPid !== process.pid && isProcessAlive(existingPid)) {
    const error = new Error(
      `Another process is already running with pid ${existingPid}. Stop it first or remove the stale pid file: ${pidPath}`
    );
    error.code = "PID_LOCKED";
    throw error;
  }

  writeFileSync(pidPath, `${process.pid}\n`, "utf8");
  process.once("exit", () => {
    cleanupOwnedPidFile(pidPath);
  });
}

export function createFileLogger({ name, logPath, errorLogPath }) {
  const prefix = name ? `[${name}]` : "";

  function write(level, target, args) {
    const timestamp = new Date().toISOString();
    const message = `${timestamp} ${level.toUpperCase()} ${prefix} ${toMessage(args)}`.trim();
    appendLine(target, message);
  }

  return {
    log(...args) {
      console.log(...args);
      write("log", logPath, args);
    },
    info(...args) {
      console.info(...args);
      write("info", logPath, args);
    },
    warn(...args) {
      console.warn(...args);
      write("warn", errorLogPath, args);
    },
    error(...args) {
      console.error(...args);
      write("error", errorLogPath, args);
    }
  };
}
