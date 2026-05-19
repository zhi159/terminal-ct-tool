import { EventEmitter } from "node:events";
import os from "node:os";
import process from "node:process";
import WebSocket from "ws";

import { decodeMessage, encodeMessage } from "../shared/protocol.js";
import { readJsonFile, writeJsonFile } from "../shared/json-file.js";
import { loadClientIdentity, saveClientIdentity, clearClientIdentity } from "./client-identity-store.js";

function resolveMaxReconnectAttempts(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return 8;
  }

  return Math.max(0, parsed);
}

function isFatalServerErrorCode(code) {
  return [
    "MISSING_OWNER_EMAIL",
    "OWNER_EMAIL_NOT_ALLOWED",
    "DEVICE_NOT_ALLOWED",
    "BOOTSTRAP_EMAIL_MISMATCH"
  ].includes(String(code || ""));
}

function normalizeToken(value) {
  return String(value ?? "").trim();
}

export class RemoteAgentConnection extends EventEmitter {
  constructor(config, sessionManager, { noteStore = null, log = console } = {}) {
    super();
    this.config = config;
    this.sessionManager = sessionManager;
    this.noteStore = noteStore;
    this.log = log;
    this.socket = null;
    this.reconnectTimer = null;
    this.heartbeatTimer = null;
    this.reconnectAttempt = 0;
    this.maxReconnectAttempts = resolveMaxReconnectAttempts(config.maxReconnectAttempts);
    this.fatalError = null;
    this.transport = {
      enabled: Boolean(config.identity?.deviceToken && config.identity?.messageSecret && config.identity?.messageSecretEnabled !== false),
      secret: config.identity?.messageSecret || ""
    };
    this.sessionKeys = new Map();
    // authMode: "auto" | "bootstrap" | "otp"
    this.authMode = config.auth?.mode || "auto";
    this.state = {
      state: "idle",
      serverUrl: config.server.url,
      connected: false,
      secureChannel: this.transport.enabled,
      deviceTokenPresent: Boolean(config.identity?.deviceToken),
      reconnectAttempt: 0,
      maxReconnectAttempts: this.maxReconnectAttempts,
      nextRetryAt: null,
      lastError: null,
      connectedAt: null,
      updatedAt: new Date().toISOString()
    };
  }

  get serverUrl() {
    return this.config.server.url;
  }

  // HTTP URL for REST API calls (convert ws://host/ws/path to http://host/, wss:// to https://)
  get httpUrl() {
    const url = new URL(this.config.server.url);
    url.protocol = url.protocol === "wss:" ? "https:" : "http:";
    // Remove the /ws/agent path component to get the base HTTP URL
    url.pathname = "/";
    return url.toString();
  }

  get runtimeDir() {
    return this.config.paths?.runtimeDir || "";
  }

  start() {
    this.connect();
  }

  /**
   * 用邮箱 OTP 登录，返回 sessionToken
   */
  async login() {
    const email = this.config.user?.email;
    this.log.info(`[RemoteConnection] login attempt: email=${email}, httpUrl=${this.httpUrl}`);
    if (!email) {
      throw new Error("No email configured for OTP login");
    }

    // 1. POST /api/auth/request-code
    const url = `${this.httpUrl.replace(/\/$/, '')}/api/auth/request-code`;
    this.log.info(`[RemoteConnection] POST ${url} body: ${JSON.stringify({ email })}`);
    const requestRes = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email })
    });
    this.log.info(`[RemoteConnection] request-code response: status=${requestRes.status}, headers=${JSON.stringify(Object.fromEntries(requestRes.headers.entries()))}`);
    if (!requestRes.ok) {
      const errBody = await requestRes.text();
      this.log.error(`[RemoteConnection] request-code error: ${errBody}`);
      throw new Error("Failed to request OTP");
    }

    const requestData = await requestRes.json();

    // If devBypassAuth is enabled, request-code returns sessionToken directly
    if (requestData.token) {
      this.log.info(`[RemoteConnection] devBypassAuth mode, got sessionToken directly`);
      return {
        sessionToken: requestData.token,
        email: requestData.email,
        expiresAt: requestData.expiresAt
      };
    }

    // 验证码已发送，打印提示信息
    this.log.info(`[RemoteConnection] OTP code sent to ${email}`);
    console.log(`\n========================================`);
    console.log(`[OTP] 验证码已发送到: ${email}`);
    console.log(`[OTP] 请在 5 分钟内完成验证`);
    console.log(`[OTP]`);
    console.log(`[OTP] 如需重新发送或使用其他方式验证，请运行:`);
    console.log(`[OTP]   npm run otp`);
    console.log(`========================================\n`);

    // 2. 等待用户输入验证码（通过 UI 回调）
    const code = await this.waitForOtpCode(email);
    if (!code) throw new Error("OTP entry cancelled");

    // 3. POST /api/auth/verify
    const verifyRes = await fetch(`${this.httpUrl.replace(/\/$/, '')}/api/auth/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, code })
    });
    const sessionData = await verifyRes.json();
    if (!verifyRes.ok || !sessionData.token) throw new Error("OTP verification failed");

    return {
      sessionToken: sessionData.token,
      email: sessionData.email,
      expiresAt: sessionData.expiresAt
    };
  }

  /**
   * 用 sessionToken 注册设备，获取 clientToken
   */
  async registerDevice(sessionToken, machineInfo) {
    const res = await fetch(`${this.httpUrl.replace(/\/$/, '')}/api/client/register`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${sessionToken}`
      },
      body: JSON.stringify(machineInfo)
    });

    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.message || "Device registration failed");
    }

    return res.json(); // { clientToken, machineId }
  }

  /**
   * 等待用户输入 OTP 验证码（通过回调）
   */
  waitForOtpCode(email) {
    return new Promise((resolve) => {
      this._otpCallback = (code) => resolve(code);
      // 设置超时，比如 5 分钟
      this._otpTimeout = setTimeout(() => {
        this._otpCallback = null;
        resolve(null);
      }, 5 * 60 * 1000);
    });
  }

  /**
   * 触发 OTP 回调（由外部 UI 调用）
   */
  submitOtpCode(code) {
    if (this._otpCallback) {
      clearTimeout(this._otpTimeout);
      this._otpCallback(code);
      this._otpCallback = null;
      this._otpTimeout = null;
    }
  }

  /**
   * 构建机器信息（用于设备注册）
   */
  buildMachineInfo() {
    return {
      machineId: this.config.machine.machineId,
      displayName: this.config.machine.displayName,
      hostname: os.hostname(),
      platform: process.platform,
      arch: process.arch,
      username: os.userInfo().username
    };
  }

  /**
   * 用 clientToken 直接建立 WebSocket 连接
   */
  async connectWithClientToken(clientToken) {
    return new Promise((resolve) => {
      if (this.socket?.readyState === WebSocket.OPEN || this.socket?.readyState === WebSocket.CONNECTING) {
        resolve(true);
        return;
      }

      const serverUrl = new URL(this.config.server.url);
      serverUrl.searchParams.set("token", normalizeToken(clientToken));

      this.emitStatus({
        state: "connecting",
        connected: false,
        nextRetryAt: null,
        lastError: null
      });
      this.log.info(`connecting with clientToken to ${serverUrl.toString()}`);

      const socket = new WebSocket(serverUrl);
      this.socket = socket;

      const onOpen = () => {
        this.reconnectAttempt = 0;
        this.fatalError = null;
        this.log.info("agent connected with clientToken");
        this.startHeartbeat();
        this.emitStatus({
          state: "connected",
          connected: true,
          connectedAt: new Date().toISOString(),
          nextRetryAt: null,
          lastError: null
        });
        this.safeSend("agent.hello", {
          machine: this.buildMachineHello(),
          sessions: this.sessionManager.getAllDescriptors()
        });
        resolve(true);
      };

      const onError = (error) => {
        this.log.error("agent websocket error:", error.message);
        if (/401|403/.test(String(error.message))) {
          this.fatalError = error.message;
        }
        this.emitStatus({
          state: "connecting",
          connected: false,
          lastError: error.message
        });
        resolve(false);
      };

      const onClose = (code, reasonBuffer) => {
        const reason = reasonBuffer?.toString("utf8") || this.fatalError || "";
        this.log.warn(`agent disconnected (${code}) ${reason}`.trim());
        this.stopHeartbeat();
        if (this.socket === socket) {
          this.socket = null;
        }
        resolve(false);
      };

      socket.on("open", onOpen);
      socket.on("error", onError);
      socket.on("close", onClose);
      socket.on("message", async (raw) => {
        let message;
        try {
          message = JSON.parse(raw.toString());
        } catch {
          return;
        }
        this.handleServerMessage(message);
      });
    });
  }

  isReplacementClose(code, reason) {
    return code === 4001 || /replaced by newer agent connection/i.test(String(reason || ""));
  }

  isFatalRegistrationClose(code, reason) {
    return code === 4002 || /owner email|registration rejected|not allowed/i.test(String(reason || ""));
  }

  getSnapshot() {
    return {
      ...this.state
    };
  }

  emitStatus(patch = {}) {
    this.state = {
      ...this.state,
      ...patch,
      reconnectAttempt: this.reconnectAttempt,
      maxReconnectAttempts: this.maxReconnectAttempts,
      secureChannel: this.transport.enabled,
      deviceTokenPresent: Boolean(this.config.identity?.deviceToken),
      updatedAt: new Date().toISOString()
    };
    this.emit("status", this.getSnapshot());
  }

  safeSend(type, payload = {}) {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify({ type, ...payload }));
      return true;
    }
    return false;
  }

  reconnectNow() {
    this.clearReconnectTimer();
    this.fatalError = null;
    this.reconnectAttempt = 0;

    if (this.socket?.readyState === WebSocket.OPEN || this.socket?.readyState === WebSocket.CONNECTING) {
      return false;
    }

    this.connect();
    return true;
  }

  /**
   * 热重载配置：重新从磁盘读取配置并触发重连
   */
  reloadConfig() {
    const rawConfig = readJsonFile(this.config.configPath, null);
    if (!rawConfig) {
      this.log.error("[RemoteConnection] reloadConfig: cannot read config file");
      return false;
    }

    // 更新 server URL
    if (rawConfig.server?.url) {
      this.config.server.url = rawConfig.server.url;
    }
    // 更新 auth mode
    this.authMode = rawConfig.auth?.mode || "auto";
    // 更新 identity
    if (rawConfig.identity) {
      this.config.identity.bootstrapSecret = rawConfig.identity.bootstrapSecret || "";
      this.config.identity.deviceToken = rawConfig.identity.deviceToken || "";
      this.config.identity.messageSecret = rawConfig.identity.messageSecret || "";
      this.config.identity.messageSecretEnabled = rawConfig.identity.messageSecretEnabled !== false;
    }
    // 更新 user
    if (rawConfig.user?.email) {
      this.config.user.email = rawConfig.user.email;
    }
    // 更新 transport
    this.transport.enabled = Boolean(
      this.config.identity?.deviceToken &&
      this.config.identity?.messageSecret &&
      this.config.identity?.messageSecretEnabled !== false
    );
    this.transport.secret = this.config.identity?.messageSecret || "";

    // 更新重连参数
    if (rawConfig.maxReconnectAttempts != null) {
      this.maxReconnectAttempts = resolveMaxReconnectAttempts(rawConfig.maxReconnectAttempts);
    }

    // 更新状态
    this.state.serverUrl = this.config.server.url;
    this.state.secureChannel = this.transport.enabled;
    this.state.deviceTokenPresent = Boolean(this.config.identity?.deviceToken);

    this.log.info(`[RemoteConnection] config reloaded: authMode=${this.authMode}, serverUrl=${this.config.server.url}`);
    this.emitStatus({ state: "idle" });

    // 断开当前连接并重连
    this.clearReconnectTimer();
    this.stopHeartbeat();
    if (this.socket) {
      this.socket.close(4001, "config reload");
      this.socket = null;
    }
    this.reconnectAttempt = 0;
    this.fatalError = null;
    this.connect();
    return true;
  }

  clearReconnectTimer() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  stopHeartbeat() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  startHeartbeat() {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      this.safeSend("agent.heartbeat", {
        now: new Date().toISOString()
      });
    }, this.config.heartbeatMs);
  }

  buildMachineHello() {
    return {
      machineId: this.config.machine.machineId,
      displayName: this.config.machine.displayName,
      hostname: os.hostname(),
      platform: process.platform,
      arch: process.arch,
      username: os.userInfo().username
    };
  }

  connect() {
    this.doConnect().catch((error) => {
      this.log.error("connect error:", error.message);
      this.emitStatus({
        state: "waiting",
        connected: false,
        lastError: error.message
      });
      this.scheduleReconnect(error.message || "connection failed");
    });
  }

  async doConnect() {
    if (this.socket?.readyState === WebSocket.OPEN || this.socket?.readyState === WebSocket.CONNECTING) {
      return;
    }

    const identity = loadClientIdentity(this.runtimeDir);
    const { authMode } = this;

    this.log.info(`[RemoteConnection] doConnect: authMode=${authMode}`);

    // 根据 authMode 决定认证方式
    switch (authMode) {
      case "bootstrap": {
        // 仅使用 bootstrapSecret，失败则失败
        const bootstrapSecret = this.config.identity?.bootstrapSecret;
        if (!bootstrapSecret) {
          this.log.error("[RemoteConnection] authMode=bootstrap but no bootstrapSecret configured");
          this.scheduleReconnect("authMode=bootstrap but no bootstrapSecret configured");
          return;
        }
        const connected = await this.connectWithClientToken(bootstrapSecret);
        if (connected) {
          saveClientIdentity(this.runtimeDir, { ...identity, lastServerConnect: new Date().toISOString() });
          return;
        }
        this.scheduleReconnect("bootstrapSecret authentication failed");
        return;
      }

      case "otp": {
        // 仅使用邮箱验证码，失败则失败
        const email = this.config.user?.email;
        if (!email) {
          this.log.error("[RemoteConnection] authMode=otp but no email configured");
          this.scheduleReconnect("authMode=otp but no email configured");
          return;
        }
        await this.doOtpLogin();
        return;
      }

      case "auto":
      default: {
        // auto 模式：先尝试 bootstrapSecret，失败则尝试 OTP
        const bootstrapSecret = this.config.identity?.bootstrapSecret;

        if (bootstrapSecret) {
          this.log.info("[RemoteConnection] auto mode: trying bootstrapSecret");
          const connected = await this.connectWithClientToken(bootstrapSecret);
          if (connected) {
            saveClientIdentity(this.runtimeDir, { ...identity, lastServerConnect: new Date().toISOString() });
            return;
          }
          this.log.warn("[RemoteConnection] bootstrapSecret failed, falling back to OTP");
        }

        // bootstrapSecret 失败或不存在，尝试 OTP
        const email = this.config.user?.email;
        if (!email) {
          this.log.error("[RemoteConnection] no bootstrapSecret and no email for OTP");
          this.scheduleReconnect("No bootstrapSecret configured and no email for OTP fallback");
          return;
        }
        await this.doOtpLogin();
        return;
      }
    }
  }

  /**
   * 执行 OTP 登录流程
   */
  async doOtpLogin() {
    const email = this.config.user?.email;
    const machineInfo = this.buildMachineInfo();

    this.log.info(`[RemoteConnection] starting OTP login for ${email}`);

    // 请求验证码
    const session = await this.login();
    this.log.info(`[RemoteConnection] OTP login successful for ${email}`);

    // 用 sessionToken 注册设备获取 clientToken
    const reg = await this.registerDevice(session.sessionToken, machineInfo);
    this.log.info(`[RemoteConnection] device registered: ${reg.machineId}`);

    // 保存 clientToken
    saveClientIdentity(this.runtimeDir, {
      clientToken: reg.clientToken,
      machineId: reg.machineId,
      registeredAt: new Date().toISOString(),
      lastServerConnect: new Date().toISOString()
    });

    // 用 clientToken 建立 WebSocket 连接
    const connected = await this.connectWithClientToken(reg.clientToken);
    if (!connected) {
      this.scheduleReconnect("clientToken connection failed after OTP");
    }
  }

  scheduleReconnect(lastError) {
    this.clearReconnectTimer();

    const nextAttempt = this.reconnectAttempt + 1;
    if (nextAttempt > this.maxReconnectAttempts) {
      this.emitStatus({
        state: "paused",
        connected: false,
        nextRetryAt: null,
        lastError: lastError || `maximum reconnect attempts reached (${this.maxReconnectAttempts})`
      });
      return;
    }

    const baseDelay = Math.max(500, Number(this.config.reconnectDelayMs) || 3000);
    const maxDelay = Math.max(baseDelay, Number(this.config.maxReconnectDelayMs) || 30000);
    const delay = Math.min(baseDelay * (2 ** (nextAttempt - 1)), maxDelay);
    const jitter = Math.round(delay * 0.2 * Math.random());
    const finalDelay = delay + jitter;
    const nextRetryAt = new Date(Date.now() + finalDelay).toISOString();

    this.emitStatus({
      state: "waiting",
      connected: false,
      nextRetryAt,
      lastError: lastError || null
    });
    this.log.warn(`schedule reconnect in ${finalDelay}ms (${nextAttempt}/${this.maxReconnectAttempts})`);

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.reconnectAttempt = nextAttempt;
      this.connect();
    }, finalDelay);
  }

  async decryptSessionInput(sessionId, encryptedBase64, ivBase64, secret) {
    const key = await this.getAesKey(secret);
    const iv = Uint8Array.from(atob(ivBase64), (c) => c.charCodeAt(0));
    const encryptedBytes = Uint8Array.from(atob(encryptedBase64), (c) => c.charCodeAt(0));
    const decrypted = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, encryptedBytes);
    const decoder = new TextDecoder();
    const plaintext = decoder.decode(decrypted);
    this.sessionManager.write(sessionId, plaintext);
  }

  async getAesKey(secret) {
    const normalized = String(secret ?? "").trim();
    if (!normalized) {
      throw new Error("session key is missing");
    }
    const cryptoApi = globalThis.crypto;
    const digest = await cryptoApi.subtle.digest("SHA-256", new TextEncoder().encode(normalized));
    return cryptoApi.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
  }

  async encryptSessionOutput(sessionId, data, secret) {
    if (!secret) {
      return { data };
    }
    const key = await this.getAesKey(secret);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(data));
    return {
      encrypted: true,
      iv: Buffer.from(iv).toString("base64"),
      data: Buffer.from(new Uint8Array(encrypted)).toString("base64")
    };
  }

  /**
   * 判断是否应该加密会话输出
   * 只有当 messageSecretEnabled 为 true 时才加密
   */
  shouldEncryptSessionOutput() {
    return this.config.identity?.messageSecretEnabled === true;
  }

  async sendEncryptedSessionOutput(sessionId, data) {
    const sessionKey = this.sessionKeys.get(sessionId);
    const shouldEncrypt = this.shouldEncryptSessionOutput();

    this.log.info(`[Agent] sendEncryptedSessionOutput: sessionKey=${sessionKey ? "present" : "MISSING"}, shouldEncrypt=${shouldEncrypt}`);

    // 如果不应该加密或没有 sessionKey，发送明文
    if (!shouldEncrypt || !sessionKey) {
      this.safeSend("agent.session.output", { sessionId, data });
      return;
    }

    try {
      const encrypted = await this.encryptSessionOutput(sessionId, data, sessionKey);
      this.safeSend("agent.session.output", {
        sessionId,
        encrypted: encrypted.encrypted,
        iv: encrypted.iv,
        data: encrypted.data
      });
    } catch (error) {
      this.log.error(`failed to encrypt session output: ${error.message}`);
      this.safeSend("agent.session.output", { sessionId, data });
    }
  }

  handleServerMessage(message) {
    switch (message.type) {
      case "server.agent.registered":
        this.log.info(`registered as ${message.machineId}`);
        return;
      case "server.agent.credentials":
        this.persistRemoteCredentials(message);
        return;
      case "server.agent.secure_ready":
        this.transport.enabled = message.enabled !== false && Boolean(this.transport.secret);
        this.emitStatus({
          lastError: null
        });
        return;
      case "server.session.create":
        try {
          if (message.sessionKey) {
            this.sessionKeys.set(message.session.sessionId, message.sessionKey);
          }
          this.sessionManager.createSession(message.session ?? {});
        } catch (error) {
          this.safeSend("agent.session.error", {
            sessionId: message.session?.sessionId ?? "unknown",
            error: error.message
          });
        }
        return;
      case "server.session.key":
        // sessionKey created after session started, update the sessionKeys
        if (message.sessionKey) {
          this.sessionKeys.set(message.sessionId, message.sessionKey);
          this.log.info(`[RemoteConnection] sessionKey updated for ${message.sessionId}`);
        }
        return;
      case "server.session.close":
        if (!this.sessionManager.closeSession(message.sessionId)) {
          this.safeSend("agent.session.error", {
            sessionId: message.sessionId,
            error: `session ${message.sessionId} does not exist`
          });
        }
        return;
      case "server.session.input":
        if (message.encrypted && message.data && message.iv) {
          const sessionKey = this.sessionKeys.get(message.sessionId);
          if (sessionKey) {
            this.decryptSessionInput(message.sessionId, message.data, message.iv, sessionKey).catch((error) => {
              this.log.error(`failed to decrypt session input: ${error.message}`);
            });
            return;
          }
        }
        this.sessionManager.write(message.sessionId, message.data ?? "");
        return;
      case "server.session.resize":
        this.sessionManager.resize(message.sessionId, Number(message.cols), Number(message.rows));
        return;
      case "server.note.get":
        this.handleNoteGet(message);
        return;
      case "server.note.save":
        this.handleNoteSave(message);
        return;
      case "server.note.history":
        this.handleNoteHistory(message);
        return;
      case "server.error":
        this.log.error(`server error: ${message.message} (code: ${message.code})`);
        if (message.code === "DEVICE_DELETED") {
          // 设备被删除，清除本地凭证并重试连接
          this.log.warn("device deleted, clearing identity and reconnecting");
          clearClientIdentity(this.runtimeDir);
          this.scheduleReconnect("device deleted");
          return;
        }
        // 关闭当前连接，触发重连流程
        if (this.socket) {
          this.log.warn(`closing socket due to error: ${message.code}`);
          this.socket.close(4000, message.code);
        }
        if (isFatalServerErrorCode(message.code)) {
          this.fatalError = message.message || message.code;
        }
        this.emitStatus({
          lastError: message.message
        });
        this.scheduleReconnect(message.message || message.code);
        return;
      default:
        this.log.warn(`unknown server message: ${message.type}`);
    }
  }

  persistRemoteCredentials(message) {
    const nextDeviceToken = normalizeToken(message.deviceToken);
    const nextMessageSecret = normalizeToken(message.messageSecret);
    // deviceToken is required, messageSecret is optional
    if (!nextDeviceToken) {
      this.log.warn("persistRemoteCredentials: no deviceToken, skipping");
      return;
    }

    this.config.identity.deviceToken = nextDeviceToken;
    this.config.identity.messageSecret = nextMessageSecret;
    this.config.identity.credentialsIssuedAt = normalizeToken(message.credentialsIssuedAt);

    // Enable transport encryption only if messageSecret is provided AND messageSecretEnabled is true
    const encryptionEnabled = Boolean(nextMessageSecret) && this.config.identity.messageSecretEnabled !== false;
    if (encryptionEnabled) {
      this.transport.secret = nextMessageSecret;
      this.transport.enabled = true;
      this.log.info(`remote credentials updated for ${this.config.machine.machineId}, encryption enabled`);
    } else {
      this.transport.secret = "";
      this.transport.enabled = false;
      this.log.info(`remote credentials updated for ${this.config.machine.machineId}, encryption disabled`);
    }

    writeJsonFile(this.config.paths.remoteIdentityPath, {
      bootstrapSecret: normalizeToken(this.config.identity.bootstrapSecret),
      deviceToken: nextDeviceToken,
      messageSecret: nextMessageSecret,
      messageSecretEnabled: this.config.identity.messageSecretEnabled,
      credentialsIssuedAt: this.config.identity.credentialsIssuedAt
    });
    this.emitStatus({
      lastError: null
    });
  }

  handleNoteGet(message) {
    try {
      this.safeSend("agent.note.state", {
        requestId: message.requestId,
        ...(this.noteStore?.loadSessionNote(message.sessionId) ?? {})
      });
    } catch (error) {
      this.safeSend("agent.note.state", {
        requestId: message.requestId,
        machineId: this.config.machine.machineId,
        sessionId: message.sessionId,
        note: {
          content: "",
          updatedAt: null,
          activeBytes: 0,
          activeLines: 0,
          inlineMaxBytes: 0,
          inlineMaxLines: 0,
          historyCount: 0,
          historyEntries: [],
          error: error.message
        }
      });
    }
  }

  handleNoteSave(message) {
    try {
      this.safeSend("agent.note.state", {
        requestId: message.requestId,
        ...(this.noteStore?.saveSessionNote(message.sessionId, message.content ?? "") ?? {})
      });
    } catch (error) {
      this.safeSend("agent.note.state", {
        requestId: message.requestId,
        machineId: this.config.machine.machineId,
        sessionId: message.sessionId,
        note: {
          content: String(message.content ?? ""),
          updatedAt: null,
          activeBytes: 0,
          activeLines: 0,
          inlineMaxBytes: 0,
          inlineMaxLines: 0,
          historyCount: 0,
          historyEntries: [],
          error: error.message
        }
      });
    }
  }

  handleNoteHistory(message) {
    try {
      this.safeSend("agent.note.history", {
        requestId: message.requestId,
        ...(this.noteStore?.loadHistoryEntry(message.sessionId, message.entryId) ?? {})
      });
    } catch (error) {
      this.safeSend("agent.note.history", {
        requestId: message.requestId,
        machineId: this.config.machine.machineId,
        sessionId: message.sessionId,
        entry: {
          entryId: String(message.entryId ?? ""),
          createdAt: null,
          bytes: 0,
          lines: 0,
          content: "",
          error: error.message
        }
      });
    }
  }
}
