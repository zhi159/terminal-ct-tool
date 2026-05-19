import { EventEmitter } from "node:events";
import path from "node:path";
import pty from "node-pty";

import { resolveDefaultShell, resolveDefaultWorkingDirectory } from "../shared/app-paths.js";
import { readJsonFile, writeJsonFile } from "../shared/json-file.js";

export class SessionManager extends EventEmitter {
  constructor(config, { log = console } = {}) {
    super();
    this.log = log;
    this.defaultShell = config.defaultShell ?? resolveDefaultShell();
    this.defaultCwd = config.defaultCwd ?? resolveDefaultWorkingDirectory();
    this.dynamicSessionsPath = config.paths?.dynamicSessionsPath ?? null;
    this.staticSessionIds = new Set();
    this.sessionConfigs = new Map();
    this.sessions = new Map();

    for (const session of config.sessions) {
      const normalized = this.normalizeSessionConfig(session);
      this.staticSessionIds.add(normalized.sessionId);
      this.sessionConfigs.set(normalized.sessionId, normalized);
    }

    this.restoreDynamicSessions();
  }

  normalizeSessionConfig(sessionConfig) {
    const sessionId = sessionConfig.sessionId?.trim();
    if (!sessionId) {
      throw new Error("sessionId is required");
    }

    const shell = this.resolveShellExecutable(sessionConfig.shell || this.defaultShell);
    const args = this.normalizeShellArgs(shell, Array.isArray(sessionConfig.args) ? sessionConfig.args : []);
    const env = this.normalizeShellEnv(shell, sessionConfig.env && typeof sessionConfig.env === "object" ? sessionConfig.env : {});

    return {
      sessionId,
      title: sessionConfig.title?.trim() || sessionId,
      shell,
      args,
      cwd: sessionConfig.cwd || this.defaultCwd,
      cols: Number(sessionConfig.cols) || 140,
      rows: Number(sessionConfig.rows) || 40,
      env,
      restartOnExit: sessionConfig.restartOnExit !== false,
      restartDelayMs: Number(sessionConfig.restartDelayMs) || 1500,
      dynamic: sessionConfig.dynamic === true
    };
  }

  resolveShellExecutable(shell) {
    const value = String(shell || "").trim();
    if (!value) {
      return process.platform === "win32" ? "pwsh.exe" : this.defaultShell;
    }

    const lower = value.toLowerCase();
    if (lower === "pwsh" && process.platform === "win32") {
      return "pwsh.exe";
    }

    if (lower === "powershell" && process.platform === "win32") {
      return "powershell.exe";
    }

    return value;
  }

  normalizeShellArgs(shell, args) {
    const normalizedArgs = [...args];
    const lowered = normalizedArgs.map((arg) => String(arg).toLowerCase());

    if (this.isPowerShellShell(shell)) {
      if (!lowered.includes("-nologo")) {
        normalizedArgs.unshift("-NoLogo");
      }

      if (!lowered.includes("-executionpolicy")) {
        normalizedArgs.unshift("Bypass");
        normalizedArgs.unshift("-ExecutionPolicy");
      }
    }

    return normalizedArgs;
  }

  normalizeShellEnv(shell, env) {
    const normalizedEnv = {
      ...env
    };

    if (this.isWindowsPowerShellShell(shell)) {
      normalizedEnv.PSModulePath = this.normalizeWindowsPowerShellModulePath(
        normalizedEnv.PSModulePath ?? process.env.PSModulePath ?? ""
      );
    }

    return normalizedEnv;
  }

  isPowerShellShell(shell) {
    const executable = path.basename(shell).toLowerCase();
    return executable === "powershell.exe" || executable === "powershell" || executable === "pwsh.exe" || executable === "pwsh";
  }

  isWindowsPowerShellShell(shell) {
    const executable = path.basename(shell).toLowerCase();
    return executable === "powershell.exe" || executable === "powershell";
  }

  normalizeWindowsPowerShellModulePath(modulePath) {
    const entries = String(modulePath)
      .split(";")
      .map((entry) => entry.trim())
      .filter(Boolean);

    const preferred = [];
    const rest = [];

    for (const entry of entries) {
      const lower = entry.toLowerCase();

      if (lower.includes("\\program files\\powershell\\7\\modules")) {
        continue;
      }

      if (lower.includes("\\program files\\powershell\\modules")) {
        continue;
      }

      if (
        lower.includes("\\documents\\windowspowershell\\modules") ||
        lower.includes("\\program files\\windowspowershell\\modules") ||
        lower.includes("\\windowspowershell\\v1.0\\modules")
      ) {
        preferred.push(entry);
        continue;
      }

      rest.push(entry);
    }

    const ordered = [...preferred, ...rest];
    return [...new Set(ordered)].join(";");
  }

  startAll() {
    for (const session of this.sessionConfigs.values()) {
      this.startSession(session);
    }
  }

  restoreDynamicSessions() {
    if (!this.dynamicSessionsPath) {
      return;
    }

    const persistedSessions = readJsonFile(this.dynamicSessionsPath, []);
    if (!Array.isArray(persistedSessions)) {
      return;
    }

    for (const session of persistedSessions) {
      try {
        const normalized = this.normalizeSessionConfig({
          ...session,
          dynamic: true
        });

        if (this.staticSessionIds.has(normalized.sessionId)) {
          this.log.warn(`skip persisted dynamic session ${normalized.sessionId}: conflicts with static config`);
          continue;
        }

        this.sessionConfigs.set(normalized.sessionId, normalized);
      } catch (error) {
        this.log.warn(`skip persisted dynamic session: ${error.message}`);
      }
    }
  }

  persistDynamicSessions() {
    if (!this.dynamicSessionsPath) {
      return;
    }

    const sessions = [...this.sessionConfigs.values()]
      .filter((session) => session.dynamic === true)
      .sort((left, right) => left.title.localeCompare(right.title))
      .map((session) => ({
        sessionId: session.sessionId,
        title: session.title,
        shell: session.shell,
        args: session.args,
        cwd: session.cwd,
        cols: session.cols,
        rows: session.rows,
        env: session.env,
        restartOnExit: session.restartOnExit,
        restartDelayMs: session.restartDelayMs,
        dynamic: true
      }));

    writeJsonFile(this.dynamicSessionsPath, sessions);
  }

  createSession(sessionConfig) {
    const normalized = this.normalizeSessionConfig(sessionConfig);
    const existingState = this.sessions.get(normalized.sessionId);

    if (existingState?.ptyProcess || ["starting", "running", "restarting", "closing"].includes(existingState?.status)) {
      throw new Error(`session ${normalized.sessionId} is already active`);
    }

    this.sessionConfigs.set(normalized.sessionId, normalized);

    const sessionState = existingState ?? {
      sessionId: normalized.sessionId,
      ptyProcess: null,
      status: "starting",
      cols: normalized.cols,
      rows: normalized.rows,
      cwd: normalized.cwd,
      title: normalized.title,
      shell: normalized.shell,
      lastError: null,
      exitCode: null,
      restartTimer: null,
      closeRequested: false,
      dynamic: normalized.dynamic
    };

    sessionState.closeRequested = false;
    sessionState.dynamic = normalized.dynamic;
    this.sessions.set(normalized.sessionId, sessionState);
    this.persistDynamicSessions();
    this.startSession(normalized);
    return this.getDescriptor(normalized.sessionId);
  }

  startSession(sessionConfig) {
    const normalized = this.normalizeSessionConfig(sessionConfig);
    this.sessionConfigs.set(normalized.sessionId, normalized);

    const existing = this.sessions.get(normalized.sessionId);
    if (existing?.ptyProcess) {
      return;
    }

    const sessionState = existing ?? {
      sessionId: normalized.sessionId,
      ptyProcess: null,
      status: "starting",
      cols: normalized.cols,
      rows: normalized.rows,
      cwd: normalized.cwd,
      title: normalized.title,
      shell: normalized.shell,
      lastError: null,
      exitCode: null,
      restartTimer: null,
      closeRequested: false,
      dynamic: normalized.dynamic
    };

    this.sessions.set(normalized.sessionId, sessionState);
    sessionState.status = "starting";
    sessionState.lastError = null;
    sessionState.closeRequested = false;
    sessionState.dynamic = normalized.dynamic;
    if (sessionState.restartTimer) {
      clearTimeout(sessionState.restartTimer);
      sessionState.restartTimer = null;
    }

    try {
      const env = {
        ...process.env,
        ...normalized.env,
        TERM: "xterm-256color"
      };

      const ptyProcess = pty.spawn(normalized.shell, normalized.args, {
        name: "xterm-256color",
        cols: sessionState.cols,
        rows: sessionState.rows,
        cwd: normalized.cwd,
        env,
        useConpty: process.platform === "win32"
      });

      sessionState.ptyProcess = ptyProcess;
      sessionState.status = "running";
      sessionState.exitCode = null;
      this.emit("session-started", this.getDescriptor(normalized.sessionId));

      ptyProcess.onData((data) => {
        this.emit("session-output", {
          sessionId: normalized.sessionId,
          data
        });
      });

      ptyProcess.onExit(({ exitCode, signal }) => {
        sessionState.ptyProcess = null;
        sessionState.exitCode = exitCode;
        sessionState.lastError = null;
        const closedByRequest = sessionState.closeRequested === true;
        sessionState.status = closedByRequest ? "closed" : "exited";
        this.emit("session-exit", {
          sessionId: normalized.sessionId,
          exitCode,
          signal: signal ?? null,
          reason: closedByRequest ? "closed" : "exited"
        });

        if (closedByRequest) {
          if (sessionState.dynamic) {
            this.sessions.delete(normalized.sessionId);
            this.sessionConfigs.delete(normalized.sessionId);
            this.persistDynamicSessions();
          }
          return;
        }

        if (normalized.restartOnExit) {
          sessionState.status = "restarting";
          this.emit("session-updated", this.getDescriptor(normalized.sessionId));
          sessionState.restartTimer = setTimeout(() => {
            sessionState.restartTimer = null;
            this.startSession(normalized);
          }, normalized.restartDelayMs);
        }
      });
    } catch (error) {
      sessionState.status = "error";
      sessionState.lastError = error.message;
      this.emit("session-error", {
        sessionId: normalized.sessionId,
        error: error.message
      });

      if (normalized.restartOnExit) {
        sessionState.restartTimer = setTimeout(() => {
          sessionState.restartTimer = null;
          this.startSession(normalized);
        }, normalized.restartDelayMs);
      }
    }
  }

  closeSession(sessionId) {
    const sessionState = this.sessions.get(sessionId);
    if (!sessionState) {
      return false;
    }

    sessionState.closeRequested = true;
    sessionState.status = "closing";
    if (sessionState.restartTimer) {
      clearTimeout(sessionState.restartTimer);
      sessionState.restartTimer = null;
    }
    this.emit("session-updated", this.getDescriptor(sessionId));

    if (sessionState.ptyProcess) {
      sessionState.ptyProcess.kill();
      return true;
    }

    this.emit("session-exit", {
      sessionId,
      exitCode: sessionState.exitCode ?? null,
      signal: null,
      reason: "closed"
    });

    if (sessionState.dynamic) {
      this.sessions.delete(sessionId);
      this.sessionConfigs.delete(sessionId);
      this.persistDynamicSessions();
    } else {
      sessionState.status = "closed";
    }

    return true;
  }

  write(sessionId, data) {
    const sessionState = this.sessions.get(sessionId);
    if (!sessionState?.ptyProcess) {
      return false;
    }

    sessionState.ptyProcess.write(data);
    return true;
  }

  resize(sessionId, cols, rows) {
    const sessionState = this.sessions.get(sessionId);
    if (!sessionState?.ptyProcess) {
      return false;
    }

    sessionState.cols = cols;
    sessionState.rows = rows;
    const sessionConfig = this.sessionConfigs.get(sessionId);
    if (sessionConfig) {
      sessionConfig.cols = cols;
      sessionConfig.rows = rows;
      if (sessionConfig.dynamic) {
        this.persistDynamicSessions();
      }
    }
    sessionState.ptyProcess.resize(cols, rows);
    this.emit("session-updated", this.getDescriptor(sessionId));
    return true;
  }

  getDescriptor(sessionId) {
    const sessionConfig = this.sessionConfigs.get(sessionId);
    const sessionState = this.sessions.get(sessionId);
    if (!sessionConfig || !sessionState) {
      return null;
    }

    return {
      sessionId,
      title: sessionConfig.title,
      shell: sessionConfig.shell,
      cwd: sessionConfig.cwd,
      cols: sessionState.cols,
      rows: sessionState.rows,
      status: sessionState.status,
      exitCode: sessionState.exitCode,
      lastError: sessionState.lastError,
      dynamic: sessionConfig.dynamic === true,
      closeRequested: sessionState.closeRequested === true
    };
  }

  getAllDescriptors() {
    return [...this.sessionConfigs.keys()]
      .map((sessionId) => this.getDescriptor(sessionId))
      .filter(Boolean);
  }
}
