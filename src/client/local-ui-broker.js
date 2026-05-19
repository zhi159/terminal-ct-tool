import { randomUUID } from "node:crypto";
import os from "node:os";
import process from "node:process";
import WebSocket from "ws";

import { decodeMessage, encodeMessage, makeSessionKey } from "../shared/protocol.js";
import { StringRingBuffer } from "../shared/ring-buffer.js";

const DEFAULT_HISTORY_PREVIEW_BYTES = 64 * 1024;
const DEFAULT_HISTORY_PAGE_BYTES = 128 * 1024;
const DEFAULT_SESSION_COLS = 140;
const DEFAULT_SESSION_ROWS = 40;

const ANSI_REGEX = /\x1b\[[0-9;?]*[a-zA-Z]/g;

function rewrapAnsiText(text, fromCols, toCols) {
  if (fromCols === toCols || fromCols <= 0 || toCols <= 0 || !text) {
    return text;
  }
  const lines = text.split("\n");
  const result = [];
  for (const line of lines) {
    if (line.length <= toCols) {
      result.push(line);
      continue;
    }
    if (ANSI_REGEX.test(line)) {
      result.push(line);
      continue;
    }
    for (let i = 0; i < line.length; i += toCols) {
      result.push(line.slice(i, i + toCols));
    }
  }
  return result.join("\n");
}

function safeSend(socket, type, payload = {}) {
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(encodeMessage(type, payload));
  }
}

export class LocalUiBroker {
  constructor({
    config,
    sessionManager,
    remoteConnection,
    noteStore,
    historyLimitBytes = 5 * 1024 * 1024,
    historyPreviewBytes = DEFAULT_HISTORY_PREVIEW_BYTES,
    historyPageBytes = DEFAULT_HISTORY_PAGE_BYTES,
    defaultCols = DEFAULT_SESSION_COLS,
    defaultRows = DEFAULT_SESSION_ROWS,
    log = console
  } = {}) {
    this.config = config;
    this.sessionManager = sessionManager;
    this.remoteConnection = remoteConnection;
    this.noteStore = noteStore;
    this.historyLimitBytes = historyLimitBytes;
    this.historyPreviewBytes = Math.max(0, Math.min(Number(historyPreviewBytes) || DEFAULT_HISTORY_PREVIEW_BYTES, historyLimitBytes));
    this.historyPageBytes = Math.max(0, Math.min(Number(historyPageBytes) || DEFAULT_HISTORY_PAGE_BYTES, historyLimitBytes));
    this.defaultCols = Number(defaultCols) || DEFAULT_SESSION_COLS;
    this.defaultRows = Number(defaultRows) || DEFAULT_SESSION_ROWS;
    this.log = log;
    this.machineId = config.machine.machineId;
    this.machineInfo = {
      machineId: this.machineId,
      displayName: config.machine.displayName,
      ownerEmail: config.machine.ownerEmail,
      ownerEmails: config.machine.ownerEmails,
      hostname: os.hostname(),
      platform: process.platform,
      arch: process.arch,
      username: os.userInfo().username
    };
    this.webClients = new Map();
    this.sessions = new Map();
    this.sessionSequence = 0;

    for (const descriptor of sessionManager.getAllDescriptors()) {
      this.upsertSession(descriptor);
    }

    sessionManager.on("session-started", (descriptor) => {
      const sessionState = this.upsertSession(descriptor);
      this.broadcastSessionMeta(sessionState);
      this.broadcastRegistry();
    });

    sessionManager.on("session-updated", (descriptor) => {
      const sessionState = this.upsertSession(descriptor);
      this.broadcastSessionMeta(sessionState);
      this.broadcastRegistry();
    });

    sessionManager.on("session-output", ({ sessionId, data }) => {
      const sessionState = this.sessions.get(sessionId);
      if (!sessionState) {
        return;
      }

      sessionState.history.append(data ?? "");
      const ptyCols = sessionState.descriptor.cols || DEFAULT_SESSION_COLS;
      for (const clientId of sessionState.subscribers) {
        const client = this.webClients.get(clientId);
        if (!client) {
          continue;
        }

        const subDim = sessionState.subscriberDimensions.get(clientId);
        const subCols = subDim?.cols || ptyCols;
        const outputData = (subCols !== ptyCols) ? rewrapAnsiText(data ?? "", ptyCols, subCols) : (data ?? "");

        safeSend(client.socket, "server.session.output", {
          machineId: this.machineId,
          sessionId,
          data: outputData
        });
      }
    });

    sessionManager.on("session-exit", ({ sessionId, exitCode, signal, reason }) => {
      const sessionState = this.sessions.get(sessionId);
      if (!sessionState) {
        return;
      }

      sessionState.descriptor.status = reason === "closed" ? "closed" : "exited";
      sessionState.descriptor.exitCode = exitCode ?? null;
      sessionState.descriptor.signal = signal ?? null;
      this.clearSessionControl(sessionState, sessionId);

      for (const clientId of sessionState.subscribers) {
        const client = this.webClients.get(clientId);
        if (!client) {
          continue;
        }

        safeSend(client.socket, "server.session.exit", {
          machineId: this.machineId,
          sessionId,
          exitCode: exitCode ?? null,
          signal: signal ?? null,
          reason
        });
      }

      if (reason === "closed" && sessionState.descriptor.dynamic === true) {
        this.sessions.delete(sessionId);
        this.broadcastRegistry();
        return;
      }

      this.broadcastSessionMeta(sessionState);
      this.broadcastRegistry();
    });

    sessionManager.on("session-error", ({ sessionId, error }) => {
      const descriptor = sessionManager.getDescriptor(sessionId);
      const sessionState = this.upsertSession(descriptor ?? {
        sessionId,
        title: sessionId,
        shell: "",
        cwd: "",
        cols: this.defaultCols,
        rows: this.defaultRows,
        status: "error",
        exitCode: null,
        lastError: error,
        dynamic: true,
        closeRequested: false
      });
      sessionState.descriptor.status = "error";
      sessionState.descriptor.lastError = error;
      this.broadcastSessionMeta(sessionState);
      this.broadcastRegistry();
    });

    remoteConnection?.on("status", () => {
      this.broadcastRemoteConnection();
    });

    noteStore?.on("updated", ({ sessionId, note }) => {
      const sessionState = this.sessions.get(sessionId);
      if (!sessionState) {
        return;
      }

      this.broadcastNoteState(sessionState, note);
    });
  }

  attachWeb(socket) {
    const clientId = randomUUID();
    const clientState = {
      clientId,
      socket,
      subscriptions: new Set(),
      controlledSessions: new Set()
    };

    this.webClients.set(clientId, clientState);

    safeSend(socket, "server.web.connected", {
      clientId
    });
    safeSend(socket, "server.registry.snapshot", {
      machines: this.serializeMachines()
    });
    safeSend(socket, "server.agent.connection", this.serializeRemoteConnection());

    socket.on("message", (raw) => {
      const message = decodeMessage(raw);
      if (!message) {
        safeSend(socket, "server.error", {
          code: "BAD_JSON",
          message: "Invalid web JSON payload."
        });
        return;
      }

      this.handleWebMessage(clientState, message);
    });

    socket.on("close", () => {
      this.releaseWebClient(clientState);
    });

    socket.on("error", (error) => {
      this.log.error("local ui socket error:", error.message);
    });
  }

  handleWebMessage(clientState, message) {
    switch (message.type) {
      case "web.subscribe":
        this.subscribeWebClient(clientState, message);
        return;
      case "web.unsubscribe":
        this.unsubscribeWebClient(clientState, message.sessionId);
        return;
      case "web.load_history":
        this.loadSessionHistory(clientState, message);
        return;
      case "web.create_session":
        this.createSession(clientState, message);
        return;
      case "web.close_session":
        this.closeSession(clientState, message.sessionId);
        return;
      case "web.acquire_control":
        this.acquireControl(clientState, message.sessionId);
        return;
      case "web.release_control":
        this.releaseControl(clientState, message.sessionId);
        return;
      case "web.input":
        this.forwardInput(clientState, message);
        return;
      case "web.resize":
        this.forwardResize(clientState, message);
        return;
      case "web.agent.reconnect":
        this.remoteConnection?.reconnectNow();
        this.broadcastRemoteConnection();
        return;
      case "web.note.get":
        this.sendSessionNote(clientState, message);
        return;
      case "web.note.save":
        this.saveSessionNote(clientState, message);
        return;
      case "web.note.history":
        this.sendSessionNoteHistory(clientState, message);
        return;
      default:
        safeSend(clientState.socket, "server.error", {
          code: "UNKNOWN_WEB_MESSAGE",
          message: `Unsupported message type: ${message.type}`
        });
    }
  }

  upsertSession(descriptor) {
    if (!descriptor?.sessionId) {
      return null;
    }

    let sessionState = this.sessions.get(descriptor.sessionId);
    if (!sessionState) {
      sessionState = {
        descriptor: {
          ...descriptor
        },
        history: new StringRingBuffer(this.historyLimitBytes),
        subscribers: new Set(),
        controllerClientId: null,
        subscriberDimensions: new Map()
      };
      this.sessions.set(descriptor.sessionId, sessionState);
    } else {
      sessionState.descriptor = {
        ...sessionState.descriptor,
        ...descriptor
      };
    }

    return sessionState;
  }

  subscribeWebClient(clientState, message) {
    const sessionId = message.sessionId;
    const sessionState = this.sessions.get(sessionId);
    if (!sessionState) {
      safeSend(clientState.socket, "server.error", {
        code: "SESSION_NOT_FOUND",
        message: "Requested session does not exist."
      });
      return;
    }

    const sessionKey = makeSessionKey(this.machineId, sessionId);
    sessionState.subscribers.add(clientState.clientId);
    clientState.subscriptions.add(sessionKey);

    // Store subscriber dimensions for output rewrapping
    const ptyCols = sessionState.descriptor.cols || DEFAULT_SESSION_COLS;
    const subCols = Number(message.cols) || ptyCols;
    const subRows = Number(message.rows) || (sessionState.descriptor.rows || DEFAULT_SESSION_ROWS);
    sessionState.subscriberDimensions.set(clientState.clientId, { cols: subCols, rows: subRows });

    const historyPayload = this.buildSessionHistoryPayload(sessionState, {
      mode: message.historyMode,
      maxBytes: message.historyBytes
    });

    // Rewrap history if subscriber dimensions differ from PTY dimensions
    const historyText = (subCols !== ptyCols) ? rewrapAnsiText(historyPayload.history, ptyCols, subCols) : historyPayload.history;

    safeSend(clientState.socket, "server.session.init", {
      machineId: this.machineId,
      session: this.serializeSession(sessionState),
      history: historyText,
      historyInfo: historyPayload.historyInfo
    });
    this.broadcastRegistry();
  }

  loadSessionHistory(clientState, message) {
    const sessionState = this.sessions.get(message.sessionId);
    if (!sessionState) {
      safeSend(clientState.socket, "server.error", {
        code: "SESSION_NOT_FOUND",
        message: "Requested session does not exist."
      });
      return;
    }

    // Update subscriber dimensions if provided
    if (Number(message.cols) || Number(message.rows)) {
      const ptyCols = sessionState.descriptor.cols || DEFAULT_SESSION_COLS;
      const subCols = Number(message.cols) || ptyCols;
      const subRows = Number(message.rows) || (sessionState.descriptor.rows || DEFAULT_SESSION_ROWS);
      sessionState.subscriberDimensions.set(clientState.clientId, { cols: subCols, rows: subRows });
    }

    const historyPayload = this.buildSessionHistoryPayload(sessionState, {
      mode: "before",
      beforeChunkId: message.beforeChunkId,
      maxBytes: message.maxBytes
    });

    const ptyCols = sessionState.descriptor.cols || DEFAULT_SESSION_COLS;
    const subDim = sessionState.subscriberDimensions.get(clientState.clientId);
    const subCols = subDim?.cols || ptyCols;
    const historyText = (subCols !== ptyCols) ? rewrapAnsiText(historyPayload.history, ptyCols, subCols) : historyPayload.history;

    safeSend(clientState.socket, "server.session.history", {
      machineId: this.machineId,
      sessionId: message.sessionId,
      history: historyText,
      historyInfo: historyPayload.historyInfo
    });
  }

  unsubscribeWebClient(clientState, sessionId) {
    const sessionState = this.sessions.get(sessionId);
    if (!sessionState) {
      return;
    }

    const sessionKey = makeSessionKey(this.machineId, sessionId);
    sessionState.subscribers.delete(clientState.clientId);
    clientState.subscriptions.delete(sessionKey);

    if (sessionState.controllerClientId === clientState.clientId) {
      this.clearSessionControl(sessionState, sessionId);
    }

    this.broadcastRegistry();
  }

  createSession(clientState, message) {
    if (message.machineId && message.machineId !== this.machineId) {
      safeSend(clientState.socket, "server.error", {
        code: "INVALID_MACHINE",
        message: "Local agent UI can only create sessions on the current machine."
      });
      return;
    }

    const sessionId = this.generateSessionId();
    try {
      const descriptor = this.sessionManager.createSession({
        ...message.session,
        sessionId,
        dynamic: true
      });
      this.upsertSession(descriptor);
      safeSend(clientState.socket, "server.session.created", {
        machineId: this.machineId,
        session: this.serializeSession(this.sessions.get(sessionId))
      });
      this.broadcastRegistry();
    } catch (error) {
      safeSend(clientState.socket, "server.error", {
        code: "CREATE_SESSION_FAILED",
        message: error.message
      });
    }
  }

  closeSession(clientState, sessionId) {
    const sessionState = this.sessions.get(sessionId);
    if (!sessionState) {
      safeSend(clientState.socket, "server.error", {
        code: "SESSION_NOT_FOUND",
        message: "Requested session does not exist."
      });
      return;
    }

    const closed = this.sessionManager.closeSession(sessionId);
    if (!closed) {
      safeSend(clientState.socket, "server.error", {
        code: "CLOSE_SESSION_FAILED",
        message: `session ${sessionId} could not be closed`
      });
      return;
    }

    sessionState.descriptor.status = "closing";
    this.clearSessionControl(sessionState, sessionId);
    this.broadcastSessionMeta(sessionState);
    this.broadcastRegistry();
  }

  acquireControl(clientState, sessionId) {
    const sessionState = this.sessions.get(sessionId);
    if (!sessionState) {
      safeSend(clientState.socket, "server.error", {
        code: "SESSION_NOT_FOUND",
        message: "Requested session does not exist."
      });
      return;
    }

    if (sessionState.controllerClientId && sessionState.controllerClientId !== clientState.clientId) {
      safeSend(clientState.socket, "server.error", {
        code: "CONTROL_TAKEN",
        message: "Another local client currently owns input control."
      });
      return;
    }

    sessionState.controllerClientId = clientState.clientId;
    clientState.controlledSessions.add(makeSessionKey(this.machineId, sessionId));
    this.broadcastControl(sessionId, sessionState.controllerClientId);
    this.broadcastRegistry();
  }

  releaseControl(clientState, sessionId) {
    const sessionState = this.sessions.get(sessionId);
    if (!sessionState) {
      return;
    }

    if (sessionState.controllerClientId === clientState.clientId) {
      this.clearSessionControl(sessionState, sessionId);
      this.broadcastRegistry();
    }
  }

  forwardInput(clientState, message) {
    const sessionState = this.sessions.get(message.sessionId);
    if (!sessionState) {
      safeSend(clientState.socket, "server.error", {
        code: "SESSION_NOT_FOUND",
        message: "Requested session does not exist."
      });
      return;
    }

    if (sessionState.controllerClientId !== clientState.clientId) {
      safeSend(clientState.socket, "server.error", {
        code: "NO_CONTROL",
        message: "You do not own input control for this session."
      });
      return;
    }

    if (!this.sessionManager.write(message.sessionId, message.data ?? "")) {
      safeSend(clientState.socket, "server.error", {
        code: "WRITE_FAILED",
        message: "The session is not currently writable."
      });
    }
  }

  forwardResize(clientState, message) {
    const sessionState = this.sessions.get(message.sessionId);
    if (!sessionState) {
      return;
    }

    if (sessionState.controllerClientId !== clientState.clientId) {
      // Non-controller: store their viewport dimensions for output rewrapping
      const cols = Number(message.cols) || sessionState.descriptor.cols || DEFAULT_SESSION_COLS;
      const rows = Number(message.rows) || sessionState.descriptor.rows || DEFAULT_SESSION_ROWS;
      sessionState.subscriberDimensions.set(clientState.clientId, { cols, rows });
      return;
    }

    this.sessionManager.resize(
      message.sessionId,
      Number(message.cols) || sessionState.descriptor.cols,
      Number(message.rows) || sessionState.descriptor.rows
    );
  }

  sendSessionNote(clientState, message) {
    const sessionState = this.sessions.get(message.sessionId);
    if (!sessionState) {
      safeSend(clientState.socket, "server.error", {
        code: "SESSION_NOT_FOUND",
        message: "Requested session does not exist."
      });
      return;
    }

    try {
      safeSend(
        clientState.socket,
        "server.note.state",
        this.noteStore?.loadSessionNote(message.sessionId) ?? {
          machineId: this.machineId,
          sessionId: message.sessionId,
          note: {
            content: "",
            updatedAt: null,
            activeBytes: 0,
            activeLines: 0,
            inlineMaxBytes: 0,
            inlineMaxLines: 0,
            historyCount: 0,
            historyEntries: []
          }
        }
      );
    } catch (error) {
      safeSend(clientState.socket, "server.error", {
        code: "NOTE_LOAD_FAILED",
        message: error.message
      });
    }
  }

  saveSessionNote(clientState, message) {
    const sessionState = this.sessions.get(message.sessionId);
    if (!sessionState) {
      safeSend(clientState.socket, "server.error", {
        code: "SESSION_NOT_FOUND",
        message: "Requested session does not exist."
      });
      return;
    }

    try {
      safeSend(
        clientState.socket,
        "server.note.state",
        this.noteStore?.saveSessionNote(message.sessionId, message.content ?? "")
      );
    } catch (error) {
      safeSend(clientState.socket, "server.error", {
        code: "NOTE_SAVE_FAILED",
        message: error.message
      });
    }
  }

  sendSessionNoteHistory(clientState, message) {
    const sessionState = this.sessions.get(message.sessionId);
    if (!sessionState) {
      safeSend(clientState.socket, "server.error", {
        code: "SESSION_NOT_FOUND",
        message: "Requested session does not exist."
      });
      return;
    }

    try {
      safeSend(
        clientState.socket,
        "server.note.history",
        this.noteStore?.loadHistoryEntry(message.sessionId, message.entryId)
      );
    } catch (error) {
      safeSend(clientState.socket, "server.error", {
        code: "NOTE_HISTORY_FAILED",
        message: error.message
      });
    }
  }

  broadcastRegistry() {
    const payload = {
      machines: this.serializeMachines()
    };

    for (const client of this.webClients.values()) {
      safeSend(client.socket, "server.registry.snapshot", payload);
    }
  }

  broadcastSessionMeta(sessionState) {
    if (!sessionState) {
      return;
    }

    for (const clientId of sessionState.subscribers) {
      const client = this.webClients.get(clientId);
      if (!client) {
        continue;
      }

      safeSend(client.socket, "server.session.meta", {
        machineId: this.machineId,
        session: this.serializeSession(sessionState)
      });
    }
  }

  broadcastControl(sessionId, controllerClientId) {
    for (const client of this.webClients.values()) {
      safeSend(client.socket, "server.session.control", {
        machineId: this.machineId,
        sessionId,
        controllerClientId
      });
    }
  }

  broadcastRemoteConnection() {
    const payload = this.serializeRemoteConnection();
    for (const client of this.webClients.values()) {
      safeSend(client.socket, "server.agent.connection", payload);
    }
  }

  broadcastNoteState(sessionState, note) {
    if (!sessionState || !note) {
      return;
    }

    for (const clientId of sessionState.subscribers) {
      const client = this.webClients.get(clientId);
      if (!client) {
        continue;
      }

      safeSend(client.socket, "server.note.state", {
        machineId: this.machineId,
        sessionId: sessionState.descriptor.sessionId,
        note
      });
    }
  }

  clearSessionControl(sessionState, sessionId) {
    if (!sessionState?.controllerClientId) {
      return;
    }

    const client = this.webClients.get(sessionState.controllerClientId);
    if (client) {
      client.controlledSessions.delete(makeSessionKey(this.machineId, sessionId));
    }

    sessionState.controllerClientId = null;
    this.broadcastControl(sessionId, null);
  }

  releaseWebClient(clientState) {
    for (const sessionKey of clientState.controlledSessions) {
      const [, sessionId] = sessionKey.split("::");
      const sessionState = this.sessions.get(sessionId);
      if (sessionState?.controllerClientId === clientState.clientId) {
        this.clearSessionControl(sessionState, sessionId);
      }
    }

    for (const sessionKey of clientState.subscriptions) {
      const [, sessionId] = sessionKey.split("::");
      const sessionState = this.sessions.get(sessionId);
      sessionState?.subscribers.delete(clientState.clientId);
    }

    this.webClients.delete(clientState.clientId);
    this.broadcastRegistry();
  }

  generateSessionId() {
    const existingIds = new Set(this.sessionManager.getAllDescriptors().map((item) => item.sessionId));

    for (;;) {
      this.sessionSequence += 1;
      const sessionId = `dyn-${String(this.sessionSequence).padStart(4, "0")}`;
      if (!existingIds.has(sessionId)) {
        return sessionId;
      }
    }
  }

  serializeSession(sessionState) {
    return {
      machineId: this.machineId,
      ...sessionState.descriptor,
      controllerClientId: sessionState.controllerClientId,
      viewerCount: sessionState.subscribers.size
    };
  }

  buildSessionHistoryPayload(sessionState, { mode = "preview", beforeChunkId = null, maxBytes = null } = {}) {
    const normalizedMode = ["none", "full", "before"].includes(String(mode || "").toLowerCase())
      ? String(mode).toLowerCase()
      : "preview";
    const info = sessionState.history.snapshotInfo();
    if (normalizedMode === "none") {
      return {
        history: "",
        historyInfo: {
          mode: "none",
          totalBytes: info.totalBytes,
          sentBytes: 0,
          startChunkId: info.endChunkId,
          endChunkId: info.endChunkId,
          hasMore: info.totalBytes > 0
        }
      };
    }

    if (normalizedMode === "full") {
      return {
        history: sessionState.history.snapshot(),
        historyInfo: {
          mode: "full",
          totalBytes: info.totalBytes,
          sentBytes: info.totalBytes,
          startChunkId: info.startChunkId,
          endChunkId: info.endChunkId,
          hasMore: false
        }
      };
    }

    const limitBytes = this.resolveHistoryBytes(
      maxBytes,
      normalizedMode === "before" ? this.historyPageBytes : this.historyPreviewBytes
    );
    const window =
      normalizedMode === "before"
        ? sessionState.history.snapshotBefore(beforeChunkId, limitBytes)
        : sessionState.history.snapshotTail(limitBytes);

    return {
      history: window.text,
      historyInfo: {
        mode: normalizedMode,
        totalBytes: window.totalBytes,
        sentBytes: window.sentBytes,
        startChunkId: window.startChunkId,
        endChunkId: window.endChunkId,
        hasMore: window.hasMore
      }
    };
  }

  resolveHistoryBytes(value, fallbackBytes) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) {
      return fallbackBytes;
    }

    return Math.max(0, Math.min(parsed, this.historyLimitBytes));
  }

  serializeMachines() {
    return [
      {
        ...this.machineInfo,
        online: true,
        lastSeenAt: new Date().toISOString(),
        sessions: [...this.sessions.values()]
          .sort((left, right) => String(left.descriptor.title).localeCompare(String(right.descriptor.title)))
          .map((sessionState) => this.serializeSession(sessionState))
      }
    ];
  }

  serializeRemoteConnection() {
    return {
      machineId: this.machineId,
      ...(this.remoteConnection?.getSnapshot() ?? {
        state: "offline",
        serverUrl: this.config.server.url,
        connected: false,
        reconnectAttempt: 0,
        maxReconnectAttempts: 0,
        nextRetryAt: null,
        lastError: "remote connection is unavailable",
        connectedAt: null,
        updatedAt: new Date().toISOString()
      })
    };
  }
}
