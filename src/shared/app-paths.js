import { existsSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const APP_HOME_ENV = "TERMINAL_CT_HOME";

export function getAppHomeDir() {
  const configured = process.env[APP_HOME_ENV]?.trim();
  if (configured) {
    return path.resolve(configured);
  }

  return path.join(os.homedir(), ".terminal-ct");
}

export function ensureDir(dirPath) {
  if (!existsSync(dirPath)) {
    mkdirSync(dirPath, {
      recursive: true
    });
  }

  return dirPath;
}

export function resolveRolePaths(role) {
  const appHomeDir = ensureDir(getAppHomeDir());
  const rootDir = ensureDir(path.join(appHomeDir, role));
  const runtimeDir = ensureDir(path.join(rootDir, "runtime"));
  const logsDir = ensureDir(path.join(rootDir, "logs"));

  return {
    appHomeDir,
    rootDir,
    runtimeDir,
    logsDir,
    configPath: path.join(rootDir, "config.json"),
    pidPath: path.join(runtimeDir, `${role}.pid`),
    logPath: path.join(logsDir, `${role}.out.log`),
    errorLogPath: path.join(logsDir, `${role}.err.log`)
  };
}

export function resolveDefaultWorkingDirectory() {
  if (process.platform === "win32") {
    return "D:\\";
  }

  return os.homedir();
}

export function resolveDefaultShell() {
  if (process.platform === "win32") {
    return "pwsh";
  }

  const shell = process.env.SHELL?.trim();
  if (shell) {
    return shell;
  }

  return "/bin/bash";
}
