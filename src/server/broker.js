import { randomUUID, randomBytes } from "node:crypto";
import WebSocket from "ws";

import { normalizeEmail, normalizeEmailList } from "../shared/email.js";
import { makeSessionKey, decodeMessage } from "../shared/protocol.js";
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
  // Split into lines, rewrap each
  const lines = text.split("\n");
  const result = [];
  for (const line of lines) {
    if (line.length <= toCols) {
      result.push(line);
      continue;
    }
    // If line contains ANSI codes, skip rewrapping (too complex to handle safely)
    if (ANSI_REGEX.test(line)) {
      result.push(line);
      continue;
    }
    // Wrap plain text at toCols boundary
    for (let i = 0; i < line.length; i += toCols) {
      result.push(line.slice(i, i + toCols));
    }
  }
  return result.join("\n");
}

function safeSend(socket, type, payload = {}) {
  if (socket.readyState !== WebSocket.OPEN) {
    return;
  }

  try {
    const message = JSON.stringify({ type, ...payload });
    socket.send(message);
  } catch (error) {
    console.error(`failed to send ${type}:`, error.message);
  }
}

function isWindowsMachine(machine) {
  return String(machine?.info?.platform || "").toLowerCase() === "win32";
}

function getFirstSessionDescriptor(machine) {
  if (!machine?.sessions || machine.sessions.size === 0) {
    return null;
  }

  return machine.sessions.values().next().value?.descriptor ?? null;
}

function createBrokerError(code, message, statusCode = 400) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  return error;
}

export class Broker {
  constructor({
    historyLimitBytes = 5 * 1024 * 1024,
    historyPreviewBytes = DEFAULT_HISTORY_PREVIEW_BYTES,
    historyPageBytes = DEFAULT_HISTORY_PAGE_BYTES,
    defaultCols = DEFAULT_SESSION_COLS,
    defaultRows = DEFAULT_SESSION_ROWS,
    log = console,
    authManager = null,
    accessRegistry = null,
    shareRegistry = null
  } = {}) {
    this.historyLimitBytes = historyLimitBytes;
    this.historyPreviewBytes = Math.max(0, Math.min(Number(historyPreviewBytes) || DEFAULT_HISTORY_PREVIEW_BYTES, historyLimitBytes));
    this.historyPageBytes = Math.max(0, Math.min(Number(historyPageBytes) || DEFAULT_HISTORY_PAGE_BYTES, historyLimitBytes));
    this.defaultCols = Number(defaultCols) || DEFAULT_SESSION_COLS;
    this.defaultRows = Number(defaultRows) || DEFAULT_SESSION_ROWS;
    this.log = log;
    this.authManager = authManager;
    this.accessRegistry = accessRegistry;
    this.shareRegistry = shareRegistry;
    this.machines = new Map();
    this.webClients = new Map();
    this.shareClients = new Map();
    this.pendingAgentNoteRequests = new Map();
    this.sessionKeys = new Map();
    this.sessionSequence = 0;
  }

  getOrCreateSessionKey(machineId, sessionId) {
    const key = makeSessionKey(machineId, sessionId);
    if (!this.sessionKeys.has(key)) {
      this.sessionKeys.set(key, randomBytes(32).toString("hex"));
    }
    return this.sessionKeys.get(key);
  }

  attachAgent(socket, req) {
    socket.ct = {
      role: "agent",
      machineId: null,
      remoteIp: req.ct.remoteIp,
      agentAuth: req.ct.agentAuth ?? null,
      transport: req.ct.transport ?? {
        enabled: false,
        secret: ""
      }
    };

    socket.on("message", async (raw) => {
      let message;
      try {
        message = JSON.parse(raw.toString());
      } catch {
        safeSend(socket, "server.error", {
          code: "BAD_JSON",
          message: "Invalid agent JSON payload."
        });
        return;
      }

      if (message.type === "secure.frame") {
        const decrypted = await decodeMessage(raw.toString(), socket.ct.transport);
        if (!decrypted) {
          safeSend(socket, "server.error", {
            code: "DECRYPT_FAILED",
            message: "Failed to decrypt secure frame."
          }, socket.ct.transport, this.log);
          return;
        }
        message = decrypted;
      }

      this.handleAgentMessage(socket, message);
    });

    socket.on("close", () => {
      this.handleAgentDisconnect(socket);
    });

    socket.on("error", (error) => {
      this.log.error("agent socket error:", error.message);
    });
  }

  attachWeb(socket, req) {
    const clientId = randomUUID();
    const clientState = {
      clientId,
      socket,
      email: normalizeEmail(req.ct.email),
      remoteIp: req.ct.remoteIp,
      expiresAt: req.ct.authSessionExpiresAt ?? null,
      transport: req.ct.transport ?? {
        enabled: false,
        secret: ""
      },
      expiryTimer: null,
      subscriptions: new Set(),
      controlledSessions: new Set()
    };

    this.webClients.set(clientId, clientState);
    console.log(`[Broker] attachWeb: web client connected clientId=${clientId} email=${clientState.email} totalWebClients=${this.webClients.size}`);
    socket.ct = {
      role: "web",
      clientId,
      remoteIp: req.ct.remoteIp
    };

    this.scheduleWebSessionExpiry(clientState);
    console.log(`[Broker] attachWeb: after scheduleWebSessionExpiry, webClients.size=${this.webClients.size}`);

    safeSend(socket, "server.web.connected", {
      clientId
    }, clientState.transport, this.log);
    safeSend(socket, "server.registry.snapshot", {
      machines: this.serializeMachinesForEmail(clientState.email)
    });

    socket.on("message", async (raw) => {
      let message;
      try {
        message = JSON.parse(raw.toString());
      } catch {
        safeSend(socket, "server.error", {
          code: "BAD_JSON",
          message: "Invalid web JSON payload."
        });
        return;
      }

      if (message.type === "secure.frame") {
        const decrypted = await decodeMessage(raw.toString(), clientState.transport);
        if (!decrypted) {
          safeSend(socket, "server.error", {
            code: "DECRYPT_FAILED",
            message: "Failed to decrypt secure frame."
          }, clientState.transport, this.log);
          return;
        }
        message = decrypted;
      }

      this.handleWebMessage(clientState, message);
    });

    socket.on("close", () => {
      console.log(`[Broker] web socket closed for clientId=${clientId}`);
      this.releaseWebClient(clientState);
    });

    socket.on("error", (error) => {
      this.log.error("web socket error:", error.message);
    });
  }

  attachShare(socket, req) {
    const clientId = randomUUID();
    const share = req.ct.share ?? {};
    const clientState = {
      clientId,
      socket,
      shareId: share.shareId,
      machineId: share.machineId,
      sessionId: share.sessionId,
      expiresAt: share.expiresAt ?? null,
      transport: req.ct.transport ?? {
        enabled: false,
        secret: ""
      },
      expiryTimer: null
    };

    this.shareClients.set(clientId, clientState);
    socket.ct = {
      role: "share",
      clientId,
      shareId: clientState.shareId,
      remoteIp: req.ct.remoteIp
    };

    this.scheduleShareExpiry(clientState);
    this.shareRegistry?.touchShare?.(clientState.shareId);

    safeSend(socket, "share.connected", {
      shareId: clientState.shareId,
      machineId: clientState.machineId,
      sessionId: clientState.sessionId,
      expiresAt: clientState.expiresAt
    }, clientState.transport, this.log);

    const sessionState = this.getSessionState(clientState.machineId, clientState.sessionId);
    if (!sessionState) {
      safeSend(socket, "share.error", {
        code: "SESSION_NOT_FOUND",
        message: "The shared session is no longer available."
      }, clientState.transport, this.log);
      socket.close(4004, "Shared session not found");
      return;
    }

    sessionState.shareSubscribers ??= new Set();
    sessionState.shareSubscribers.add(clientState.clientId);
    this.sendShareSessionInit(clientState, sessionState);
    this.broadcastRegistry();

    socket.on("message", async (raw) => {
      let message;
      try {
        message = JSON.parse(raw.toString());
      } catch {
        safeSend(socket, "share.error", {
          code: "BAD_JSON",
          message: "Invalid share JSON payload."
        });
        return;
      }

      if (message.type === "secure.frame") {
        const decrypted = await decodeMessage(raw.toString(), clientState.transport);
        if (!decrypted) {
          safeSend(socket, "share.error", {
            code: "DECRYPT_FAILED",
            message: "Failed to decrypt secure frame."
          }, clientState.transport, this.log);
          return;
        }
        message = decrypted;
      }

      this.handleShareMessage(clientState, message);
    });

    socket.on("close", () => {
      this.releaseShareClient(clientState);
    });

    socket.on("error", (error) => {
      this.log.error("share socket error:", error.message);
    });
  }

  scheduleWebSessionExpiry(clientState) {
    if (clientState.expiryTimer) {
      clearTimeout(clientState.expiryTimer);
      clientState.expiryTimer = null;
    }

    const expiresAt = Date.parse(String(clientState.expiresAt || ""));
    console.log(`[Broker] scheduleWebSessionExpiry: expiresAt=${expiresAt} now=${Date.now()} clientState.expiresAt=${clientState.expiresAt}`);
    if (!Number.isFinite(expiresAt)) {
      console.log(`[Broker] scheduleWebSessionExpiry: expiresAt is not finite, returning early`);
      return;
    }

    const delayMs = expiresAt - Date.now();
    console.log(`[Broker] scheduleWebSessionExpiry: delayMs=${delayMs}`);
    if (delayMs <= 0) {
      safeSend(clientState.socket, "server.error", {
        code: "AUTH_EXPIRED",
        message: "Authentication session expired."
      }, clientState.transport, this.log);
      clientState.socket.close(4003, "Authentication session expired");
      return;
    }

    clientState.expiryTimer = setTimeout(() => {
      safeSend(clientState.socket, "server.error", {
        code: "AUTH_EXPIRED",
        message: "Authentication session expired."
      }, clientState.transport, this.log);
      clientState.socket.close(4003, "Authentication session expired");
    }, delayMs);
  }

  handleAgentMessage(socket, message) {
    switch (message.type) {
      case "agent.hello":
        this.registerMachine(socket, message);
        return;
      case "agent.heartbeat":
        this.touchMachine(socket.ct.machineId);
        return;
      case "agent.session.started":
      case "agent.session.updated":
        this.upsertAgentSession(socket.ct.machineId, message.session);
        return;
      case "agent.session.output":
        this.handleSessionOutput(socket.ct.machineId, message);
        return;
      case "agent.session.exit":
        this.handleSessionExit(socket.ct.machineId, message);
        return;
      case "agent.session.error":
        this.handleSessionError(socket.ct.machineId, message);
        return;
      case "agent.note.state":
        this.handleAgentNoteState(socket.ct.machineId, message);
        return;
      case "agent.note.history":
        this.handleAgentNoteHistory(socket.ct.machineId, message);
        return;
      case "agent.note.updated":
        this.handleAgentNoteUpdated(socket.ct.machineId, message);
        return;
      default:
        safeSend(socket, "server.error", {
          code: "UNKNOWN_AGENT_MESSAGE",
          message: `Unsupported message type: ${message.type}`
        }, socket.ct.transport, this.log);
    }
  }

  handleWebMessage(clientState, message) {
    if (!this.isClientAuthorized(clientState)) {
      safeSend(clientState.socket, "server.error", {
        code: "AUTH_REVOKED",
        message: "Your email access is no longer allowed."
      }, clientState.transport, this.log);
      clientState.socket.close(4003, "Authentication revoked");
      return;
    }

    switch (message.type) {
      case "web.subscribe":
        this.subscribeWebClient(clientState, message);
        return;
      case "web.create_session":
        this.createSession(clientState, message);
        return;
      case "web.close_session":
        this.closeSession(clientState, message);
        return;
      case "web.unsubscribe":
        this.unsubscribeWebClient(clientState, message);
        return;
      case "web.acquire_control":
        this.acquireControl(clientState, message);
        return;
      case "web.release_control":
        this.releaseControl(clientState, message);
        return;
      case "web.input":
        this.forwardInput(clientState, message);
        return;
      case "web.resize":
        this.forwardResize(clientState, message);
        return;
      case "web.heartbeat":
        // Browser client heartbeat - just acknowledge, no action needed
        return;
      case "web.load_history":
        this.loadSessionHistory(clientState, message);
        return;
      case "web.note.get":
        this.forwardNoteRequest(clientState, message, "get");
        return;
      case "web.note.save":
        this.forwardNoteRequest(clientState, message, "save");
        return;
      case "web.note.history":
        this.forwardNoteRequest(clientState, message, "history");
        return;
      case "client.list_devices":
        this.listDevices(clientState);
        return;
      case "client.delete_device":
        this.deleteDevice(clientState, message);
        return;
      case "client.heartbeat":
        // 验证 machineId 是否属于此客户端
        const machine = this.machines.get(message.machineId);
        if (!machine || machine.info?.userEmail !== clientState.email) {
          // 无权更新此机器的心跳
          return;
        }
        this.touchMachine(message.machineId);
        return;
      default:
        safeSend(clientState.socket, "server.error", {
          code: "UNKNOWN_WEB_MESSAGE",
          message: `Unsupported message type: ${message.type}`
        }, clientState.transport, this.log);
    }
  }

  handleShareMessage(clientState, message) {
    switch (message.type) {
      case "share.load_history":
        this.loadShareHistory(clientState, message);
        return;
      default:
        safeSend(clientState.socket, "share.error", {
          code: "UNKNOWN_SHARE_MESSAGE",
          message: `Unsupported share message type: ${message.type}`
        }, clientState.transport, this.log);
    }
  }

  registerMachine(socket, message) {
    console.log(`[Broker] registerMachine: authMode=${socket.ct.agentAuth?.mode}, machine=${message.machine?.machineId}`);

    const machineId = message.machine?.machineId;
    if (!machineId) {
      safeSend(socket, "server.error", {
        code: "MISSING_MACHINE_ID",
        message: "agent.hello must include machine.machineId."
      }, socket.ct.transport, this.log);
      return;
    }

    // email comes from session token via socket.ct.agentAuth.user.email (injected at auth stage)
    const email = normalizeEmail(socket.ct.agentAuth?.user?.email);
    if (!email) {
      safeSend(socket, "server.error", {
        code: "MISSING_EMAIL",
        message: "Email not found in agent authentication"
      }, socket.ct.transport, this.log);
      socket.close(4002, "Missing email in agent authentication");
      return;
    }

    // ownerEmails is now a single-element array with the authenticated email
    const ownerEmails = [email];

    // Validate bootstrap email matches if in bootstrap mode
    if (socket.ct.agentAuth?.mode === "bootstrap") {
      const bootstrapEmail = normalizeEmail(socket.ct.agentAuth.user?.email);
      if (bootstrapEmail && !ownerEmails.includes(bootstrapEmail)) {
        safeSend(socket, "server.error", {
          code: "BOOTSTRAP_EMAIL_MISMATCH",
          message: `machine.ownerEmails must include approved bootstrap email ${bootstrapEmail}.`
        }, socket.ct.transport, this.log);
        socket.close(4002, "Bootstrap email mismatch");
        return;
      }
    }

    // Skip allowed-email check for shared-token and device-token agents
    // (they were pre-approved at registration time via server config or admin)
    const authMode = socket.ct.agentAuth?.mode;
    if (authMode !== "shared" && authMode !== "device") {
      const disallowedOwnerEmail = ownerEmails.find((e) => !this.authManager?.isAllowedEmail?.(e));
      if (disallowedOwnerEmail) {
        safeSend(socket, "server.error", {
          code: "OWNER_EMAIL_NOT_ALLOWED",
          message: `machine.ownerEmails contains ${disallowedOwnerEmail}, which is not approved on the server.`
        }, socket.ct.transport, this.log);
        socket.close(4002, "Owner email is not allowed");
        return;
      }
    }

    const deviceValidation = this.accessRegistry?.validateDevice?.(machineId);
    if (deviceValidation && !deviceValidation.allowed) {
      const errorCode = deviceValidation.code || "DEVICE_NOT_ALLOWED";
      safeSend(socket, "server.error", {
        code: errorCode,
        message: `Device ${machineId} is not allowed: ${deviceValidation.reason}`
      }, socket.ct.transport, this.log);
      socket.close(4002, "Device registration rejected");
      return;
    }

    // Check device limit before adding
    const canAdd = this.accessRegistry?.canAddDevice?.(email);
    if (canAdd && !canAdd.allowed) {
      safeSend(socket, "server.error", {
        code: "DEVICE_LIMIT_REACHED",
        message: canAdd.reason
      }, socket.ct.transport, this.log);
      socket.close(4005, "Device limit reached");
      return;
    }

    const previous = this.machines.get(machineId);
    if (previous?.agentSocket && previous.agentSocket !== socket) {
      previous.agentSocket.close(4001, "Replaced by newer agent connection");
    }

    const machine = previous ?? {
      machineId,
      info: {},
      online: false,
      lastSeenAt: null,
      agentSocket: null,
      sessions: new Map()
    };

    if (!this.areOwnerEmailListsEqual(this.getMachineOwnerEmails(machine), ownerEmails)) {
      this.dropMachineBindings(machine);
    }

    machine.info = {
      machineId,
      displayName: message.machine.displayName ?? machineId,
      hostname: message.machine.hostname ?? machine.info.hostname ?? machineId,
      platform: message.machine.platform ?? machine.info.platform ?? "",
      arch: message.machine.arch ?? machine.info.arch ?? "",
      username: message.machine.username ?? machine.info.username ?? "",
      ownerEmail: email,
      ownerEmails: [email],
      userEmail: email
    };
    machine.agentSocket = socket;
    machine.online = true;
    machine.lastSeenAt = new Date().toISOString();

    const seenSessions = new Set();
    for (const session of message.sessions ?? []) {
      if (!session?.sessionId) {
        continue;
      }

      this.upsertSession(machine, session);
      this.getOrCreateSessionKey(machineId, session.sessionId);
      seenSessions.add(session.sessionId);
    }

    for (const sessionId of machine.sessions.keys()) {
      if (!seenSessions.has(sessionId)) {
        const staleSession = machine.sessions.get(sessionId);
        for (const clientId of [...staleSession.subscribers]) {
          this.removeSessionSubscriber(staleSession, machineId, sessionId, clientId);
        }
        for (const clientId of [...(staleSession.shareSubscribers ?? [])]) {
          this.removeShareSubscriber(staleSession, clientId);
        }
        this.clearSessionControl(staleSession, machineId, sessionId);
        machine.sessions.delete(sessionId);
      }
    }

    this.machines.set(machineId, machine);
    console.log(`[Broker] registerMachine: machine ${machineId} registered, total machines=${this.machines.size}`);
    socket.ct.machineId = machineId;
    const deviceRegistration = this.accessRegistry?.upsertDeviceWithEmail?.(machineId, {
      email,
      clientToken: socket.ct.agentAuth?.clientToken,
      displayName: machine.info.displayName,
      platform: machine.info.platform,
      hostname: machine.info.hostname,
      arch: machine.info.arch,
      username: machine.info.username,
      remoteIp: socket.ct.remoteIp
    });
    const deviceRecord = deviceRegistration?.device ?? this.accessRegistry?.getDeviceRecord?.(machineId);
    const hadSecureTransport = socket.ct.transport?.enabled === true;
    if (deviceRecord?.messageSecret) {
      socket.ct.transport = {
        enabled: true,  // messageSecret means we can do encryption
        secret: deviceRecord.messageSecret
      };
    }

    safeSend(socket, "server.agent.registered", {
      machineId,
      serverTime: machine.lastSeenAt
    }, hadSecureTransport ? socket.ct.transport : null, this.log);
    if (deviceRecord?.deviceToken) {
      safeSend(socket, "server.agent.credentials", {
        machineId,
        deviceToken: deviceRecord.deviceToken,
        messageSecret: deviceRecord.messageSecret || "",
        credentialsIssuedAt: deviceRecord.credentialsIssuedAt || null
      }, hadSecureTransport ? socket.ct.transport : null, this.log);
      // Enable secure transport if we have a messageSecret
      if (!hadSecureTransport && deviceRecord?.messageSecret) {
        safeSend(socket, "server.agent.secure_ready", {
          machineId,
          enabled: true
        }, null, this.log);
        socket.ct.transport.enabled = true;
      }
    }

    this.broadcastRegistry();
  }

  touchMachine(machineId) {
    const machine = this.machines.get(machineId);
    if (!machine) {
      return;
    }

    machine.lastSeenAt = new Date().toISOString();
  }

  upsertAgentSession(machineId, descriptor) {
    const machine = this.machines.get(machineId);
    if (!machine || !descriptor?.sessionId) {
      return;
    }

    const sessionState = this.upsertSession(machine, descriptor);
    const sessionKey = this.getOrCreateSessionKey(machineId, descriptor.sessionId);
    this.broadcastSessionMeta(machineId, sessionState);
    this.broadcastRegistry();

    // Notify the Agent about the sessionKey so it can encrypt output
    if (machine.agentSocket && machine.agentSocket.readyState === WebSocket.OPEN) {
      safeSend(machine.agentSocket, "server.session.key", {
        machineId,
        sessionId: descriptor.sessionId,
        sessionKey
      }, machine.agentSocket.ct.transport, this.log);
    }

    // Notify subscribed web clients about the new sessionKey
    for (const clientId of [...sessionState.subscribers]) {
      const webClient = this.webClients.get(clientId);
      if (!webClient) {
        continue;
      }
      if (!this.canClientAccessMachine(webClient, machine)) {
        continue;
      }
      safeSend(webClient.socket, "server.session.key", {
        machineId,
        sessionId: descriptor.sessionId,
        sessionKey
      });
    }
  }

  upsertSession(machine, descriptor) {
    let sessionState = machine.sessions.get(descriptor.sessionId);
    if (!sessionState) {
      sessionState = {
        descriptor: {},
        history: new StringRingBuffer(this.historyLimitBytes),
        controllerClientId: null,
        subscribers: new Set(),
        shareSubscribers: new Set(),
        subscriberDimensions: new Map()
      };
      machine.sessions.set(descriptor.sessionId, sessionState);
    }

    sessionState.descriptor = {
      ...sessionState.descriptor,
      ...descriptor,
      sessionId: descriptor.sessionId,
      title: descriptor.title ?? descriptor.sessionId,
      status: descriptor.status ?? sessionState.descriptor.status ?? "running",
      createdAt: sessionState.descriptor.createdAt ?? new Date().toISOString(),
      lastActiveAt: descriptor.lastActiveAt ?? sessionState.descriptor.lastActiveAt ?? null
    };

    return sessionState;
  }

  handleSessionOutput(machineId, message) {
    const machine = this.machines.get(machineId);
    const sessionState = machine?.sessions.get(message.sessionId);
    if (!machine || !sessionState) {
      return;
    }

    // For encrypted messages, skip history and rewrapping - just relay
    if (message.encrypted) {
      const sessionKeySecret = this.sessionKeys.get(makeSessionKey(machineId, message.sessionId));
      console.log(`[Broker] handleSessionOutput: encrypted=true, sessionKey=${sessionKeySecret ? "present" : "MISSING"}, machine=${machineId}, session=${message.sessionId}`);

      // If sessionKey is missing, create it now and notify subscribed clients
      if (!sessionKeySecret) {
        const newSessionKey = this.getOrCreateSessionKey(machineId, message.sessionId);
        console.log(`[Broker] handleSessionOutput: created sessionKey for ${machineId}/${message.sessionId}`);
        for (const clientId of [...sessionState.subscribers]) {
          const webClient = this.webClients.get(clientId);
          if (!webClient) {
            continue;
          }
          if (!this.canClientAccessMachine(webClient, machine)) {
            continue;
          }
          safeSend(webClient.socket, "server.session.key", {
            machineId,
            sessionId: message.sessionId,
            sessionKey: newSessionKey
          });
        }
      }

      for (const clientId of [...sessionState.subscribers]) {
        const webClient = this.webClients.get(clientId);
        if (!webClient) {
          this.removeSessionSubscriber(sessionState, machineId, message.sessionId, clientId);
          continue;
        }

        if (!this.canClientAccessMachine(webClient, machine)) {
          this.removeSessionSubscriber(sessionState, machineId, message.sessionId, clientId);
          continue;
        }

        safeSend(webClient.socket, "server.session.output", {
          machineId,
          sessionId: message.sessionId,
          encrypted: message.encrypted,
          iv: message.iv,
          data: message.data
        });
      }
      return;
    }

    // Plaintext message processing
    sessionState.history.append(message.data ?? "");
    sessionState.descriptor.status = "running";
    sessionState.descriptor.lastActiveAt = new Date().toISOString();
    machine.lastSeenAt = sessionState.descriptor.lastActiveAt;

    for (const clientId of [...sessionState.subscribers]) {
      const webClient = this.webClients.get(clientId);
      if (!webClient) {
        this.removeSessionSubscriber(sessionState, machineId, message.sessionId, clientId);
        continue;
      }

      if (!this.canClientAccessMachine(webClient, machine)) {
        this.removeSessionSubscriber(sessionState, machineId, message.sessionId, clientId);
        continue;
      }

      const ptyCols = sessionState.descriptor.cols || DEFAULT_SESSION_COLS;
      const subDim = sessionState.subscriberDimensions.get(clientId);
      const subCols = subDim?.cols || ptyCols;
      const data = message.data ?? "";
      const outputData = (subCols !== ptyCols) ? rewrapAnsiText(data, ptyCols, subCols) : data;

      safeSend(webClient.socket, "server.session.output", {
        machineId,
        sessionId: message.sessionId,
        data: outputData
      });
    }

    for (const clientId of [...(sessionState.shareSubscribers ?? [])]) {
      const shareClient = this.shareClients.get(clientId);
      if (!shareClient) {
        this.removeShareSubscriber(sessionState, clientId);
        continue;
      }

      if (message.encrypted) {
        safeSend(shareClient.socket, "share.session.output", {
          machineId,
          sessionId: message.sessionId,
          encrypted: message.encrypted,
          iv: message.iv,
          data: message.data
        });
      } else {
        safeSend(shareClient.socket, "share.session.output", {
          machineId,
          sessionId: message.sessionId,
          data: message.data ?? ""
        });
      }
    }
  }

  handleSessionExit(machineId, message) {
    const machine = this.machines.get(machineId);
    const sessionState = machine?.sessions.get(message.sessionId);
    if (!machine || !sessionState) {
      return;
    }

    const reason = message.reason ?? "exited";
    sessionState.descriptor.status = reason === "closed" ? "closed" : "exited";
    sessionState.descriptor.exitCode = message.exitCode ?? null;
    sessionState.descriptor.signal = message.signal ?? null;
    sessionState.descriptor.lastActiveAt = new Date().toISOString();
    this.clearSessionControl(sessionState, machineId, message.sessionId);

    for (const clientId of [...sessionState.subscribers]) {
      const webClient = this.webClients.get(clientId);
      if (!webClient) {
        this.removeSessionSubscriber(sessionState, machineId, message.sessionId, clientId);
        continue;
      }

      if (!this.canClientAccessMachine(webClient, machine)) {
        this.removeSessionSubscriber(sessionState, machineId, message.sessionId, clientId);
        continue;
      }

      safeSend(webClient.socket, "server.session.exit", {
        machineId,
        sessionId: message.sessionId,
        exitCode: sessionState.descriptor.exitCode,
        signal: sessionState.descriptor.signal,
        reason
      }, webClient.transport, this.log);
    }

    for (const clientId of [...(sessionState.shareSubscribers ?? [])]) {
      const shareClient = this.shareClients.get(clientId);
      if (!shareClient) {
        this.removeShareSubscriber(sessionState, clientId);
        continue;
      }

      safeSend(shareClient.socket, "share.session.exit", {
        machineId,
        sessionId: message.sessionId,
        exitCode: sessionState.descriptor.exitCode,
        signal: sessionState.descriptor.signal,
        reason
      }, shareClient.transport, this.log);
    }

    if (reason === "closed" && sessionState.descriptor.dynamic === true) {
      for (const clientId of [...sessionState.subscribers]) {
        this.removeSessionSubscriber(sessionState, machineId, message.sessionId, clientId);
      }
      for (const clientId of [...(sessionState.shareSubscribers ?? [])]) {
        this.removeShareSubscriber(sessionState, clientId);
      }
      machine.sessions.delete(message.sessionId);
      this.broadcastRegistry();
      return;
    }

    this.broadcastSessionMeta(machineId, sessionState);
    this.broadcastRegistry();
  }

  handleSessionError(machineId, message) {
    const machine = this.machines.get(machineId);
    const sessionState = machine?.sessions.get(message.sessionId);
    if (!machine || !sessionState) {
      return;
    }

    sessionState.descriptor.status = "error";
    sessionState.descriptor.lastError = message.error ?? "Unknown session error";
    sessionState.descriptor.lastActiveAt = new Date().toISOString();
    this.broadcastSessionMeta(machineId, sessionState);
    this.broadcastRegistry();
  }

  subscribeWebClient(clientState, message) {
    const machine = this.machines.get(message.machineId);
    if (machine && !this.canClientAccessMachine(clientState, machine)) {
      this.sendAccessDenied(clientState);
      return;
    }

    const sessionState = machine?.sessions.get(message.sessionId) ?? null;
    if (!sessionState) {
      safeSend(clientState.socket, "server.error", {
        code: "SESSION_NOT_FOUND",
        message: "Requested session does not exist."
      }, clientState.transport, this.log);
      return;
    }

    const sessionKey = makeSessionKey(message.machineId, message.sessionId);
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
    const sessionKeySecret = this.sessionKeys.get(makeSessionKey(message.machineId, message.sessionId)) ?? null;

    console.log(`[Broker] subscribeWebClient: sessionKey for ${message.machineId}/${message.sessionId} = ${sessionKeySecret ? "present" : "MISSING"}`);

    safeSend(clientState.socket, "server.session.init", {
      machineId: message.machineId,
      session: this.serializeSession(message.machineId, sessionState),
      history: historyText,
      historyInfo: historyPayload.historyInfo,
      sessionKey: sessionKeySecret
    });

    this.broadcastRegistry();
  }

  loadSessionHistory(clientState, message) {
    const machine = this.machines.get(message.machineId);
    if (machine && !this.canClientAccessMachine(clientState, machine)) {
      this.sendAccessDenied(clientState);
      return;
    }

    const sessionState = machine?.sessions.get(message.sessionId) ?? null;
    if (!sessionState) {
      safeSend(clientState.socket, "server.error", {
        code: "SESSION_NOT_FOUND",
        message: "Requested session does not exist."
      }, clientState.transport, this.log);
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

    // Rewrap history if subscriber dimensions differ from PTY dimensions
    const ptyCols = sessionState.descriptor.cols || DEFAULT_SESSION_COLS;
    const subDim = sessionState.subscriberDimensions.get(clientState.clientId);
    const subCols = subDim?.cols || ptyCols;
    const historyText = (subCols !== ptyCols) ? rewrapAnsiText(historyPayload.history, ptyCols, subCols) : historyPayload.history;

    safeSend(clientState.socket, "server.session.history", {
      machineId: message.machineId,
      sessionId: message.sessionId,
      history: historyText,
      historyInfo: historyPayload.historyInfo
    }, clientState.transport, this.log);
  }

  sendShareSessionInit(clientState, sessionState) {
    const historyPayload = this.buildSessionHistoryPayload(sessionState, {
      mode: "preview"
    });

    safeSend(clientState.socket, "share.session.init", {
      machineId: clientState.machineId,
      session: this.serializeSession(clientState.machineId, sessionState),
      history: historyPayload.history,
      historyInfo: historyPayload.historyInfo,
      share: {
        shareId: clientState.shareId,
        expiresAt: clientState.expiresAt
      }
    }, clientState.transport, this.log);
  }

  loadShareHistory(clientState, message) {
    const sessionState = this.getSessionState(clientState.machineId, clientState.sessionId);
    if (!sessionState) {
      safeSend(clientState.socket, "share.error", {
        code: "SESSION_NOT_FOUND",
        message: "The shared session is no longer available."
      }, clientState.transport, this.log);
      return;
    }

    const historyPayload = this.buildSessionHistoryPayload(sessionState, {
      mode: "before",
      beforeChunkId: message.beforeChunkId,
      maxBytes: message.maxBytes
    });
    safeSend(clientState.socket, "share.session.history", {
      machineId: clientState.machineId,
      sessionId: clientState.sessionId,
      history: historyPayload.history,
      historyInfo: historyPayload.historyInfo
    }, clientState.transport, this.log);
  }

  forwardNoteRequest(clientState, message, action) {
    const machine = this.machines.get(message.machineId);
    if (machine && !this.canClientAccessMachine(clientState, machine)) {
      this.sendAccessDenied(clientState);
      return;
    }

    const sessionState = machine?.sessions.get(message.sessionId) ?? null;
    if (!machine || !sessionState) {
      safeSend(clientState.socket, "server.error", {
        code: "SESSION_NOT_FOUND",
        message: "Requested session does not exist."
      }, clientState.transport, this.log);
      return;
    }

    if (!machine.online || !machine.agentSocket) {
      safeSend(clientState.socket, "server.error", {
        code: "AGENT_OFFLINE",
        message: "The machine agent is offline."
      }, clientState.transport, this.log);
      return;
    }

    const requestId = randomUUID();
    this.pendingAgentNoteRequests.set(requestId, {
      requestId,
      clientId: clientState.clientId,
      machineId: message.machineId,
      sessionId: message.sessionId
    });

    const payload = {
      requestId,
      sessionId: message.sessionId
    };
    if (action === "save") {
      payload.content = message.content ?? "";
    }
    if (action === "history") {
      payload.entryId = message.entryId ?? "";
    }

    safeSend(machine.agentSocket, `server.note.${action}`, payload);
  }

  handleAgentNoteState(machineId, message) {
    const request = this.pendingAgentNoteRequests.get(message.requestId);
    if (request) {
      this.pendingAgentNoteRequests.delete(message.requestId);
      const clientState = this.webClients.get(request.clientId);
      if (clientState) {
        safeSend(clientState.socket, "server.note.state", {
          machineId,
          sessionId: message.sessionId,
          note: message.note ?? null
        }, clientState.transport, this.log);
      }
    }
  }

  handleAgentNoteHistory(machineId, message) {
    const request = this.pendingAgentNoteRequests.get(message.requestId);
    if (request) {
      this.pendingAgentNoteRequests.delete(message.requestId);
      const clientState = this.webClients.get(request.clientId);
      if (clientState) {
        safeSend(clientState.socket, "server.note.history", {
          machineId,
          sessionId: message.sessionId,
          entry: message.entry ?? null
        }, clientState.transport, this.log);
      }
    }
  }

  handleAgentNoteUpdated(machineId, message) {
    const machine = this.machines.get(machineId);
    const sessionState = machine?.sessions.get(message.sessionId);
    if (!machine || !sessionState || !message.note) {
      return;
    }

    for (const clientId of [...sessionState.subscribers]) {
      const clientState = this.webClients.get(clientId);
      if (!clientState) {
        this.removeSessionSubscriber(sessionState, machineId, message.sessionId, clientId);
        continue;
      }

      if (!this.canClientAccessMachine(clientState, machine)) {
        this.removeSessionSubscriber(sessionState, machineId, message.sessionId, clientId);
        continue;
      }

      safeSend(clientState.socket, "server.note.state", {
        machineId,
        sessionId: message.sessionId,
        note: message.note
      }, clientState.transport, this.log);
    }
  }

  createSession(clientState, message) {
    const machine = this.machines.get(message.machineId);
    if (machine && !this.canClientAccessMachine(clientState, machine)) {
      this.sendAccessDenied(clientState);
      return;
    }

    if (!machine || !machine.online || !machine.agentSocket) {
      safeSend(clientState.socket, "server.error", {
        code: "AGENT_OFFLINE",
        message: "The machine agent is offline."
      }, clientState.transport, this.log);
      return;
    }

    const sessionId = this.generateSessionId(machine);

    const existingSession = machine.sessions.get(sessionId);
    const canReuseExisting =
      existingSession?.descriptor?.dynamic === true &&
      ["error", "closed", "exited"].includes(existingSession.descriptor.status);

    if (existingSession && !canReuseExisting) {
      safeSend(clientState.socket, "server.error", {
        code: "SESSION_EXISTS",
        message: `Session ${sessionId} already exists on this machine.`
      }, clientState.transport, this.log);
      return;
    }

    if (canReuseExisting) {
      this.clearSessionControl(existingSession, message.machineId, sessionId);
      existingSession.history.clear();
    }

    const defaultShell = this.getDefaultShellForMachine(machine);
    const defaultCwd = this.getDefaultCwdForMachine(machine);
    const sessionState = this.upsertSession(machine, {
      sessionId,
      title: message.session?.title ?? sessionId,
      shell: message.session?.shell ?? defaultShell,
      cwd: message.session?.cwd || defaultCwd,
      cols: Number(message.session?.cols) || this.defaultCols,
      rows: Number(message.session?.rows) || this.defaultRows,
      status: "starting",
      dynamic: true
    });

    const sessionKey = this.getOrCreateSessionKey(message.machineId, sessionId);

    safeSend(clientState.socket, "server.session.created", {
      machineId: message.machineId,
      session: this.serializeSession(message.machineId, sessionState),
      sessionKey
    });

    safeSend(machine.agentSocket, "server.session.create", {
      session: {
        sessionId,
        title: message.session?.title ?? sessionId,
        shell: message.session?.shell ?? defaultShell,
        args: Array.isArray(message.session?.args) ? message.session.args : [],
        cwd: message.session?.cwd || defaultCwd,
        cols: Number(message.session?.cols) || this.defaultCols,
        rows: Number(message.session?.rows) || this.defaultRows,
        restartOnExit: message.session?.restartOnExit !== false,
        restartDelayMs: Number(message.session?.restartDelayMs) || 1500,
        dynamic: true
      },
      sessionKey
    });

    this.broadcastRegistry();
  }

  getDefaultShellForMachine(machine) {
    const firstShell = getFirstSessionDescriptor(machine)?.shell;
    if (firstShell) {
      return firstShell;
    }

    if (isWindowsMachine(machine)) {
      return "powershell.exe";
    }

    return String(machine?.info?.platform || "").toLowerCase() === "darwin" ? "/bin/zsh" : "/bin/bash";
  }

  getDefaultCwdForMachine(machine) {
    const firstCwd = getFirstSessionDescriptor(machine)?.cwd;
    if (firstCwd) {
      return firstCwd;
    }

    return isWindowsMachine(machine) ? "D:\\" : "/";
  }

  generateSessionId(machine) {
    for (;;) {
      this.sessionSequence += 1;
      const sessionId = `dyn-${String(this.sessionSequence).padStart(4, "0")}`;
      if (!machine.sessions.has(sessionId)) {
        return sessionId;
      }
    }
  }

  closeSession(clientState, message) {
    const machine = this.machines.get(message.machineId);
    if (machine && !this.canClientAccessMachine(clientState, machine)) {
      this.sendAccessDenied(clientState);
      return;
    }

    const sessionState = machine?.sessions.get(message.sessionId);
    if (!machine || !sessionState) {
      safeSend(clientState.socket, "server.error", {
        code: "SESSION_NOT_FOUND",
        message: "Requested session does not exist."
      }, clientState.transport, this.log);
      return;
    }

    if (!machine.online || !machine.agentSocket) {
      safeSend(clientState.socket, "server.error", {
        code: "AGENT_OFFLINE",
        message: "The machine agent is offline."
      }, clientState.transport, this.log);
      return;
    }

    sessionState.descriptor.status = "closing";
    this.clearSessionControl(sessionState, message.machineId, message.sessionId);
    safeSend(machine.agentSocket, "server.session.close", {
      sessionId: message.sessionId
    }, machine.agentSocket.ct.transport, this.log);
    this.broadcastSessionMeta(message.machineId, sessionState);
    this.broadcastRegistry();
  }

  unsubscribeWebClient(clientState, message) {
    const machine = this.machines.get(message.machineId);
    if (machine && !this.canClientAccessMachine(clientState, machine)) {
      this.sendAccessDenied(clientState);
      return;
    }

    const sessionState = machine?.sessions.get(message.sessionId) ?? null;
    if (!sessionState) {
      return;
    }

    const sessionKey = makeSessionKey(message.machineId, message.sessionId);
    sessionState.subscribers.delete(clientState.clientId);
    clientState.subscriptions.delete(sessionKey);

    if (sessionState.controllerClientId === clientState.clientId) {
      this.clearSessionControl(sessionState, message.machineId, message.sessionId);
    }

    this.broadcastRegistry();
  }

  acquireControl(clientState, message) {
    const machine = this.machines.get(message.machineId);
    if (machine && !this.canClientAccessMachine(clientState, machine)) {
      this.sendAccessDenied(clientState);
      return;
    }

    const sessionState = machine?.sessions.get(message.sessionId) ?? null;
    if (!sessionState) {
      safeSend(clientState.socket, "server.error", {
        code: "SESSION_NOT_FOUND",
        message: "Requested session does not exist."
      }, clientState.transport, this.log);
      return;
    }

    const previousControllerId = sessionState.controllerClientId;
    const isAlreadyControlled = previousControllerId && previousControllerId !== clientState.clientId;

    if (isAlreadyControlled) {
      if (message.force) {
        // Force takeover: notify the previous controller and override
        const previousController = this.webClients.get(previousControllerId);
        if (previousController) {
          previousController.controlledSessions.delete(makeSessionKey(message.machineId, message.sessionId));
          safeSend(previousController.socket, "server.control_lost", {
            machineId: message.machineId,
            sessionId: message.sessionId,
            reason: "Another client took over control."
          }, previousController.transport, this.log);
        }
      } else {
        safeSend(clientState.socket, "server.error", {
          code: "CONTROL_TAKEN",
          message: "Another client currently owns input control. Use force=true to override."
        }, clientState.transport, this.log);
        return;
      }
    }

    sessionState.controllerClientId = clientState.clientId;
    clientState.controlledSessions.add(makeSessionKey(message.machineId, message.sessionId));
    this.broadcastControl(message.machineId, message.sessionId, sessionState.controllerClientId);
    this.broadcastRegistry();
  }

  releaseControl(clientState, message) {
    const machine = this.machines.get(message.machineId);
    if (machine && !this.canClientAccessMachine(clientState, machine)) {
      this.sendAccessDenied(clientState);
      return;
    }

    const sessionState = machine?.sessions.get(message.sessionId) ?? null;
    if (!sessionState) {
      return;
    }

    if (sessionState.controllerClientId === clientState.clientId) {
      this.clearSessionControl(sessionState, message.machineId, message.sessionId);
      this.broadcastRegistry();
    }
  }

  forwardInput(clientState, message) {
    const machine = this.machines.get(message.machineId);
    if (machine && !this.canClientAccessMachine(clientState, machine)) {
      this.sendAccessDenied(clientState);
      return;
    }

    const sessionState = machine?.sessions.get(message.sessionId);
    if (!machine || !sessionState) {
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

    if (!machine.online || !machine.agentSocket) {
      safeSend(clientState.socket, "server.error", {
        code: "AGENT_OFFLINE",
        message: "The machine agent is offline."
      });
      return;
    }

    if (message.encrypted) {
      safeSend(machine.agentSocket, "server.session.input", {
        sessionId: message.sessionId,
        encrypted: true,
        iv: message.iv,
        data: message.data,
        clientId: clientState.clientId
      });
    } else {
      safeSend(machine.agentSocket, "server.session.input", {
        sessionId: message.sessionId,
        data: message.data ?? "",
        clientId: clientState.clientId
      });
    }
  }

  forwardResize(clientState, message) {
    const machine = this.machines.get(message.machineId);
    if (machine && !this.canClientAccessMachine(clientState, machine)) {
      this.sendAccessDenied(clientState);
      return;
    }

    const sessionState = machine?.sessions.get(message.sessionId);
    if (!machine || !sessionState || !machine.agentSocket) {
      return;
    }

    if (sessionState.controllerClientId !== clientState.clientId) {
      // Non-controller: store their viewport dimensions for output rewrapping
      const cols = Number(message.cols) || sessionState.descriptor.cols || DEFAULT_SESSION_COLS;
      const rows = Number(message.rows) || sessionState.descriptor.rows || DEFAULT_SESSION_ROWS;
      sessionState.subscriberDimensions.set(clientState.clientId, { cols, rows });
      return;
    }

    safeSend(machine.agentSocket, "server.session.resize", {
      sessionId: message.sessionId,
      cols: Number(message.cols) || sessionState.descriptor.cols,
      rows: Number(message.rows) || sessionState.descriptor.rows
    }, machine.agentSocket.ct.transport, this.log);
  }

  getSessionState(machineId, sessionId) {
    return this.machines.get(machineId)?.sessions.get(sessionId) ?? null;
  }

  serializeSession(machineId, sessionState) {
    return {
      machineId,
      ...sessionState.descriptor,
      controllerClientId: sessionState.controllerClientId,
      viewerCount: sessionState.subscribers.size + (sessionState.shareSubscribers?.size ?? 0)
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

  serializeMachinesForEmail(email) {
    const visibleEmail = normalizeEmail(email);
    const mergedMachines = new Map();

    for (const machine of this.machines.values()) {
      if (!this.isMachineVisibleToEmail(machine, visibleEmail)) {
        continue;
      }

      mergedMachines.set(machine.machineId, {
        ...machine.info,
        online: machine.online,
        lastSeenAt: machine.lastSeenAt,
        sessions: [...machine.sessions.values()]
          .sort((left, right) => left.descriptor.title.localeCompare(right.descriptor.title))
          .map((sessionState) => this.serializeSession(machine.machineId, sessionState))
      });
    }

    const registeredDevices = this.accessRegistry?.listDevices?.() ?? [];
    for (const device of registeredDevices) {
      const validation = this.accessRegistry?.validateDevice?.(device.machineId);
      if (validation && !validation.allowed) {
        continue;
      }

      const ownerEmails = normalizeEmailList(device.ownerEmails ?? device.ownerEmail ?? []);
      if (!visibleEmail || !ownerEmails.includes(visibleEmail)) {
        continue;
      }

      if (mergedMachines.has(device.machineId)) {
        const existing = mergedMachines.get(device.machineId);
        mergedMachines.set(device.machineId, {
          ...existing,
          displayName: existing.displayName || device.displayName || device.machineId,
          hostname: existing.hostname || device.lastKnownHostname || device.machineId,
          platform: existing.platform || device.lastKnownPlatform || "",
          arch: existing.arch || device.lastKnownArch || "",
          username: existing.username || device.lastKnownUsername || "",
          ownerEmail: existing.ownerEmail || ownerEmails[0] || "",
          ownerEmails: existing.ownerEmails?.length ? existing.ownerEmails : ownerEmails,
          lastSeenAt: existing.lastSeenAt || device.lastSeenAt || device.firstSeenAt || null
        });
        continue;
      }

      mergedMachines.set(device.machineId, {
        machineId: device.machineId,
        displayName: device.displayName || device.machineId,
        hostname: device.lastKnownHostname || device.machineId,
        platform: device.lastKnownPlatform || "",
        arch: device.lastKnownArch || "",
        username: device.lastKnownUsername || "",
        ownerEmail: ownerEmails[0] || "",
        ownerEmails,
        online: false,
        lastSeenAt: device.lastSeenAt || device.firstSeenAt || null,
        sessions: []
      });
    }

    return [...mergedMachines.values()].sort((left, right) =>
      String(left.displayName || left.machineId).localeCompare(String(right.displayName || right.machineId))
    );
  }

  broadcastRegistry() {
    console.log(`[Broker] broadcastRegistry: webClients count = ${this.webClients.size}`);
    for (const webClient of this.webClients.values()) {
      console.log(`[Broker] broadcastRegistry: checking webClient email=${webClient.email}`);
      if (!this.isClientAuthorized(webClient)) {
        console.log(`[Broker] broadcastRegistry: webClient NOT authorized, sending AUTH_REVOKED`);
        safeSend(webClient.socket, "server.error", {
          code: "AUTH_REVOKED",
          message: "Your email access is no longer allowed."
        }, webClient.transport, this.log);
        webClient.socket.close(4003, "Authentication revoked");
        continue;
      }

      console.log(`[Broker] broadcastRegistry: sending registry to webClient email=${webClient.email}`);
      safeSend(webClient.socket, "server.registry.snapshot", {
        machines: this.serializeMachinesForEmail(webClient.email)
      }, webClient.transport, this.log);
    }
  }

  broadcastSessionMeta(machineId, sessionState) {
    const machine = this.machines.get(machineId);
    if (!machine) {
      return;
    }

    for (const clientId of [...sessionState.subscribers]) {
      const webClient = this.webClients.get(clientId);
      if (!webClient) {
        this.removeSessionSubscriber(sessionState, machineId, sessionState.descriptor.sessionId, clientId);
        continue;
      }

      if (!this.canClientAccessMachine(webClient, machine)) {
        this.removeSessionSubscriber(sessionState, machineId, sessionState.descriptor.sessionId, clientId);
        continue;
      }

      safeSend(webClient.socket, "server.session.meta", {
        machineId,
        session: this.serializeSession(machineId, sessionState)
      }, webClient.transport, this.log);
    }

    for (const clientId of [...(sessionState.shareSubscribers ?? [])]) {
      const shareClient = this.shareClients.get(clientId);
      if (!shareClient) {
        this.removeShareSubscriber(sessionState, clientId);
        continue;
      }

      safeSend(shareClient.socket, "share.session.meta", {
        machineId,
        session: this.serializeSession(machineId, sessionState)
      }, shareClient.transport, this.log);
    }
  }

  broadcastControl(machineId, sessionId, controllerClientId) {
    const machine = this.machines.get(machineId);
    if (!machine) {
      return;
    }

    for (const webClient of this.webClients.values()) {
      if (!this.canClientAccessMachine(webClient, machine)) {
        continue;
      }

      safeSend(webClient.socket, "server.session.control", {
        machineId,
        sessionId,
        controllerClientId
      }, webClient.transport, this.log);
    }
  }

  clearSessionControl(sessionState, machineId, sessionId) {
    if (!sessionState?.controllerClientId) {
      return;
    }

    const previousController = this.webClients.get(sessionState.controllerClientId);
    if (previousController) {
      previousController.controlledSessions.delete(makeSessionKey(machineId, sessionId));
    }

    sessionState.controllerClientId = null;
    this.broadcastControl(machineId, sessionId, null);
  }

  releaseWebClient(clientState) {
    if (clientState.expiryTimer) {
      clearTimeout(clientState.expiryTimer);
      clientState.expiryTimer = null;
    }

    for (const sessionKey of clientState.controlledSessions) {
      const [machineId, sessionId] = sessionKey.split("::");
      const sessionState = this.getSessionState(machineId, sessionId);
      if (sessionState?.controllerClientId === clientState.clientId) {
        this.clearSessionControl(sessionState, machineId, sessionId);
      }
    }

    for (const sessionKey of clientState.subscriptions) {
      const [machineId, sessionId] = sessionKey.split("::");
      const sessionState = this.getSessionState(machineId, sessionId);
      sessionState?.subscribers.delete(clientState.clientId);
    }

    for (const [requestId, request] of this.pendingAgentNoteRequests.entries()) {
      if (request.clientId === clientState.clientId) {
        this.pendingAgentNoteRequests.delete(requestId);
      }
    }

    this.webClients.delete(clientState.clientId);
    this.broadcastRegistry();
  }

  scheduleShareExpiry(clientState) {
    if (clientState.expiryTimer) {
      clearTimeout(clientState.expiryTimer);
      clientState.expiryTimer = null;
    }

    const expiresAt = Date.parse(String(clientState.expiresAt || ""));
    if (!Number.isFinite(expiresAt)) {
      return;
    }

    const delayMs = expiresAt - Date.now();
    if (delayMs <= 0) {
      safeSend(clientState.socket, "share.error", {
        code: "SHARE_EXPIRED",
        message: "This share link has expired."
      }, clientState.transport, this.log);
      clientState.socket.close(4003, "Share expired");
      return;
    }

    clientState.expiryTimer = setTimeout(() => {
      safeSend(clientState.socket, "share.error", {
        code: "SHARE_EXPIRED",
        message: "This share link has expired."
      }, clientState.transport, this.log);
      clientState.socket.close(4003, "Share expired");
    }, delayMs);
  }

  releaseShareClient(clientState) {
    if (clientState.expiryTimer) {
      clearTimeout(clientState.expiryTimer);
      clientState.expiryTimer = null;
    }

    const sessionState = this.getSessionState(clientState.machineId, clientState.sessionId);
    this.removeShareSubscriber(sessionState, clientState.clientId);
    this.shareClients.delete(clientState.clientId);
    this.broadcastRegistry();
  }

  handleAgentDisconnect(socket) {
    const machineId = socket.ct.machineId;
    if (!machineId) {
      return;
    }

    const machine = this.machines.get(machineId);
    if (!machine || machine.agentSocket !== socket) {
      return;
    }

    machine.online = false;
    machine.agentSocket = null;
    machine.lastSeenAt = new Date().toISOString();

    for (const [sessionId, sessionState] of machine.sessions.entries()) {
      if (sessionState.descriptor.status !== "exited") {
        sessionState.descriptor.status = "disconnected";
      }

      this.clearSessionControl(sessionState, machineId, sessionId);
      this.broadcastSessionMeta(machineId, sessionState);
    }

    this.broadcastRegistry();
  }

  sendAccessDenied(clientState) {
    safeSend(clientState.socket, "server.error", {
      code: "ACCESS_DENIED",
      message: "This machine belongs to another email owner."
    }, clientState.transport, this.log);
  }

  isMachineVisibleToEmail(machine, email) {
    const clientEmail = normalizeEmail(email);
    if (!clientEmail) {
      return false;
    }

    // In dev mode with bypass auth, dev@localhost can see all machines
    if (clientEmail === "dev@localhost" && this.authManager?.devBypassAuth) {
      return true;
    }

    return this.getMachineOwnerEmails(machine).includes(clientEmail);
  }

  canClientAccessMachine(clientState, machine) {
    return Boolean(
      clientState &&
        machine &&
        this.isClientAuthorized(clientState) &&
        this.isMachineVisibleToEmail(machine, clientState.email)
    );
  }

  getMachineOwnerEmails(machine) {
    return normalizeEmailList(machine?.info?.ownerEmails ?? machine?.info?.ownerEmail);
  }

  areOwnerEmailListsEqual(left, right) {
    const leftList = normalizeEmailList(left);
    const rightList = normalizeEmailList(right);
    if (leftList.length !== rightList.length) {
      return false;
    }

    return leftList.every((email) => rightList.includes(email));
  }

  removeSessionSubscriber(sessionState, machineId, sessionId, clientId) {
    sessionState?.subscribers.delete(clientId);
    const webClient = this.webClients.get(clientId);
    webClient?.subscriptions.delete(makeSessionKey(machineId, sessionId));
  }

  removeShareSubscriber(sessionState, clientId) {
    sessionState?.shareSubscribers?.delete(clientId);
  }

  closeShareClients(shareId, { code = 4003, reason = "Share revoked" } = {}) {
    for (const clientState of this.shareClients.values()) {
      if (clientState.shareId !== shareId) {
        continue;
      }

      safeSend(clientState.socket, "share.error", {
        code: reason === "Share expired" ? "SHARE_EXPIRED" : "SHARE_REVOKED",
        message: reason
      }, clientState.transport, this.log);
      clientState.socket.close(code, reason);
    }
  }

  dropMachineBindings(machine) {
    for (const [sessionId, sessionState] of machine.sessions.entries()) {
      for (const clientId of [...sessionState.subscribers]) {
        this.removeSessionSubscriber(sessionState, machine.machineId, sessionId, clientId);
      }

      for (const clientId of [...(sessionState.shareSubscribers ?? [])]) {
        this.removeShareSubscriber(sessionState, clientId);
      }

      this.clearSessionControl(sessionState, machine.machineId, sessionId);
    }
  }

  isClientAuthorized(clientState) {
    if (!clientState?.email || !this.authManager?.isAllowedEmail) {
      console.log(`[Broker] isClientAuthorized: false - missing email=${!clientState?.email} or isAllowedEmail=${!this.authManager?.isAllowedEmail}`);
      return false;
    }

    const result = this.authManager.isAllowedEmail(clientState.email);
    console.log(`[Broker] isClientAuthorized: email=${clientState.email} result=${result}`);
    return result;
  }

  getVisibleMachinesForEmail(email) {
    return this.serializeMachinesForEmail(email);
  }

  getVisibleSessionsForEmail(email) {
    return this.getVisibleMachinesForEmail(email).flatMap((machine) =>
      machine.sessions.map((session) => ({
        ...session,
        machineId: machine.machineId,
        machineDisplayName: machine.displayName
      }))
    );
  }

  createSessionViaApi({ email, machineId, session = {} }) {
    const machine = this.machines.get(machineId);
    if (!machine) {
      throw createBrokerError("MACHINE_NOT_FOUND", "Requested machine does not exist.", 404);
    }

    if (!this.isMachineVisibleToEmail(machine, email)) {
      throw createBrokerError("ACCESS_DENIED", "This machine belongs to another email owner.", 403);
    }

    if (!machine.online || !machine.agentSocket) {
      throw createBrokerError("AGENT_OFFLINE", "The machine agent is offline.", 409);
    }

    const sessionId = this.generateSessionId(machine);
    const defaultShell = this.getDefaultShellForMachine(machine);
    const defaultCwd = this.getDefaultCwdForMachine(machine);
    const sessionState = this.upsertSession(machine, {
      sessionId,
      title: session.title ?? sessionId,
      shell: session.shell ?? defaultShell,
      cwd: session.cwd || defaultCwd,
      cols: Number(session.cols) || this.defaultCols,
      rows: Number(session.rows) || this.defaultRows,
      status: "starting",
      dynamic: true
    });

    const sessionKey = this.getOrCreateSessionKey(machineId, sessionId);

    safeSend(machine.agentSocket, "server.session.create", {
      session: {
        sessionId,
        title: session.title ?? sessionId,
        shell: session.shell ?? defaultShell,
        args: Array.isArray(session.args) ? session.args : [],
        cwd: session.cwd || defaultCwd,
        cols: Number(session.cols) || this.defaultCols,
        rows: Number(session.rows) || this.defaultRows,
        restartOnExit: session.restartOnExit !== false,
        restartDelayMs: Number(session.restartDelayMs) || 1500,
        dynamic: true
      },
      sessionKey
    });

    this.broadcastRegistry();
    return this.serializeSession(machineId, sessionState);
  }

  closeSessionViaApi({ email, machineId, sessionId }) {
    const machine = this.machines.get(machineId);
    const sessionState = machine?.sessions.get(sessionId);
    if (!machine || !sessionState) {
      throw createBrokerError("SESSION_NOT_FOUND", "Requested session does not exist.", 404);
    }

    if (!this.isMachineVisibleToEmail(machine, email)) {
      throw createBrokerError("ACCESS_DENIED", "This machine belongs to another email owner.", 403);
    }

    if (!machine.online || !machine.agentSocket) {
      throw createBrokerError("AGENT_OFFLINE", "The machine agent is offline.", 409);
    }

    sessionState.descriptor.status = "closing";
    this.clearSessionControl(sessionState, machineId, sessionId);
    safeSend(machine.agentSocket, "server.session.close", {
      sessionId
    }, machine.agentSocket.ct.transport, this.log);
    this.broadcastSessionMeta(machineId, sessionState);
    this.broadcastRegistry();
    return this.serializeSession(machineId, sessionState);
  }

  acquireControlViaApi({ email, machineId, sessionId, clientId }) {
    const machine = this.machines.get(machineId);
    const sessionState = machine?.sessions.get(sessionId);
    if (!machine || !sessionState) {
      throw createBrokerError("SESSION_NOT_FOUND", "Requested session does not exist.", 404);
    }

    if (!this.isMachineVisibleToEmail(machine, email)) {
      throw createBrokerError("ACCESS_DENIED", "This machine belongs to another email owner.", 403);
    }

    if (sessionState.controllerClientId && sessionState.controllerClientId !== clientId) {
      throw createBrokerError("CONTROL_TAKEN", "Another client currently owns input control.", 409);
    }

    sessionState.controllerClientId = clientId;
    this.broadcastControl(machineId, sessionId, clientId);
    this.broadcastRegistry();
    return this.serializeSession(machineId, sessionState);
  }

  releaseControlViaApi({ email, machineId, sessionId, clientId }) {
    const machine = this.machines.get(machineId);
    const sessionState = machine?.sessions.get(sessionId);
    if (!machine || !sessionState) {
      throw createBrokerError("SESSION_NOT_FOUND", "Requested session does not exist.", 404);
    }

    if (!this.isMachineVisibleToEmail(machine, email)) {
      throw createBrokerError("ACCESS_DENIED", "This machine belongs to another email owner.", 403);
    }

    if (sessionState.controllerClientId === clientId) {
      this.clearSessionControl(sessionState, machineId, sessionId);
      this.broadcastRegistry();
    }

    return this.serializeSession(machineId, sessionState);
  }

  writeInputViaApi({ email, machineId, sessionId, clientId, data, encrypted, iv }) {
    const machine = this.machines.get(machineId);
    const sessionState = machine?.sessions.get(sessionId);
    if (!machine || !sessionState) {
      throw createBrokerError("SESSION_NOT_FOUND", "Requested session does not exist.", 404);
    }

    if (!this.isMachineVisibleToEmail(machine, email)) {
      throw createBrokerError("ACCESS_DENIED", "This machine belongs to another email owner.", 403);
    }

    if (sessionState.controllerClientId !== clientId) {
      throw createBrokerError("NO_CONTROL", "You do not own input control for this session.", 409);
    }

    if (!machine.online || !machine.agentSocket) {
      throw createBrokerError("AGENT_OFFLINE", "The machine agent is offline.", 409);
    }

    if (encrypted) {
      safeSend(machine.agentSocket, "server.session.input", {
        sessionId,
        encrypted: true,
        iv,
        data,
        clientId
      });
    } else {
      safeSend(machine.agentSocket, "server.session.input", {
        sessionId,
        data: data ?? "",
        clientId
      });
    }
    return true;
  }

  resizeViaApi({ email, machineId, sessionId, clientId, cols, rows }) {
    const machine = this.machines.get(machineId);
    const sessionState = machine?.sessions.get(sessionId);
    if (!machine || !sessionState) {
      throw createBrokerError("SESSION_NOT_FOUND", "Requested session does not exist.", 404);
    }

    if (!this.isMachineVisibleToEmail(machine, email)) {
      throw createBrokerError("ACCESS_DENIED", "This machine belongs to another email owner.", 403);
    }

    if (sessionState.controllerClientId !== clientId) {
      throw createBrokerError("NO_CONTROL", "You do not own resize control for this session.", 409);
    }

    if (!machine.online || !machine.agentSocket) {
      throw createBrokerError("AGENT_OFFLINE", "The machine agent is offline.", 409);
    }

    safeSend(machine.agentSocket, "server.session.resize", {
      sessionId,
      cols: Number(cols) || sessionState.descriptor.cols,
      rows: Number(rows) || sessionState.descriptor.rows
    }, machine.agentSocket.ct.transport, this.log);
    return true;
  }

  loadHistoryViaApi({ email, machineId, sessionId, beforeChunkId = null, maxBytes = null, mode = "preview" }) {
    const machine = this.machines.get(machineId);
    const sessionState = machine?.sessions.get(sessionId);
    if (!machine || !sessionState) {
      throw createBrokerError("SESSION_NOT_FOUND", "Requested session does not exist.", 404);
    }

    if (!this.isMachineVisibleToEmail(machine, email)) {
      throw createBrokerError("ACCESS_DENIED", "This machine belongs to another email owner.", 403);
    }

    const historyPayload = this.buildSessionHistoryPayload(sessionState, {
      mode,
      beforeChunkId,
      maxBytes
    });

    return {
      machineId,
      sessionId,
      history: historyPayload.history,
      historyInfo: historyPayload.historyInfo
    };
  }

  isMachineAccessibleToEmail(machineId, email) {
    const machine = this.machines.get(machineId);
    if (!machine) {
      return false;
    }
    return machine.info?.userEmail === email;
  }

  listDevices(clientState) {
    const devices = this.accessRegistry?.listDevicesByEmail?.(clientState.email) ?? [];
    // Supplement with online status from this.machines
    const devicesWithStatus = devices.map((device) => ({
      ...device,
      online: this.machines.has(device.machineId)
    }));
    safeSend(clientState.socket, "client.device_list", {
      devices: devicesWithStatus
    }, clientState.transport, this.log);
  }

  deleteDevice(clientState, message) {
    const { machineId } = message;
    if (!machineId) {
      safeSend(clientState.socket, "server.error", {
        code: "MISSING_MACHINE_ID",
        message: "machineId is required."
      }, clientState.transport, this.log);
      return;
    }

    // Validate machineId belongs to clientState.email
    if (!this.isMachineAccessibleToEmail(machineId, clientState.email)) {
      // Also check accessRegistry for devices not currently online
      const devices = this.accessRegistry?.listDevicesByEmail?.(clientState.email) ?? [];
      const device = devices.find((d) => d.machineId === machineId);
      if (!device) {
        safeSend(clientState.socket, "server.error", {
          code: "ACCESS_DENIED",
          message: "This device does not belong to you."
        }, clientState.transport, this.log);
        return;
      }
    }

    this.accessRegistry?.deleteDevice?.(machineId, { deletedByEmail: clientState.email });
    safeSend(clientState.socket, "client.device_deleted", {
      machineId
    }, clientState.transport, this.log);
  }
}
