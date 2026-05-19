import { decodeMessage, encodeMessage, supportsSecureTransport } from "./secure-channel.js";

const uiConfig = window.TCT_UI_CONFIG ?? {};
const STORAGE_KEYS = {
  token: "tct.auth.token",
  email: "tct.auth.email",
  tokenExpiresAt: "tct.auth.expires_at",
  channelSecret: "tct.auth.channel_secret",
  sidebarCollapsed: "tct.ui.sidebar.collapsed",
  sectionState: "tct.ui.sections",
  workspaceHeaderCollapsed: "tct.ui.workspace_header.collapsed"
};

const appEl = document.getElementById("app");
const sidebarEl = document.getElementById("sidebar");
const sidebarToggleBtn = document.getElementById("sidebar-toggle");
const workspaceHeaderEl = document.getElementById("workspace-header");
const workspaceBrandEl = document.getElementById("workspace-brand");
const workspaceHeaderToggleBtn = document.getElementById("workspace-header-toggle");
const machineListEl = document.getElementById("machine-list");
const workspaceMetaEl = document.getElementById("workspace-meta");
const connectionStatusEl = document.getElementById("connection-status");
const remoteConnectionStatusEl = document.getElementById("remote-connection-status");
const noticeStatusEl = document.getElementById("notice-status");
const activePaneStatusEl = document.getElementById("active-pane-status");
const logoutButton = document.getElementById("logout-button");
const workspaceAuthEl = document.getElementById("workspace-auth");
const createSessionForm = document.getElementById("create-session-form");
const createAuthHintEl = document.getElementById("create-auth-hint");
const createAuthHintTextEl = document.getElementById("create-auth-hint-text");
const createMachineFieldEl = document.getElementById("create-machine-field");
const newSessionMachineEl = document.getElementById("new-session-machine");
const newSessionTitleEl = document.getElementById("new-session-title");
const newSessionShellEl = document.getElementById("new-session-shell");
const newSessionShellHintEl = document.getElementById("new-session-shell-hint");
const shellOptionsEl = document.getElementById("shell-options");
const newSessionCwdEl = document.getElementById("new-session-cwd");
const newSessionColsEl = document.getElementById("new-session-cols");
const newSessionRowsEl = document.getElementById("new-session-rows");
const agentFilterFieldEl = document.getElementById("agent-filter-field");
const agentFilterEl = document.getElementById("agent-filter");
const machinesAuthHintEl = document.getElementById("machines-auth-hint");
const machinesAuthHintTextEl = document.getElementById("machines-auth-hint-text");
const terminalGridEl = document.getElementById("terminal-grid");
const authStatusInlineEl = document.getElementById("auth-status-inline");
const requestCodeForm = document.getElementById("request-code-form");
const verifyCodeForm = document.getElementById("verify-code-form");
const authEmailEl = document.getElementById("auth-email");
const authCodeEl = document.getElementById("auth-code");
const authSessionInfoEl = document.getElementById("auth-session-info");
const authSessionEmailEl = document.getElementById("auth-session-email");
const historyModalBackdropEl = document.getElementById("history-modal-backdrop");
const historyModalEl = document.getElementById("history-modal");
const historyModalTitleEl = document.getElementById("history-modal-title");
const historyModalMetaEl = document.getElementById("history-modal-meta");
const historyModalContentEl = document.getElementById("history-modal-content");
const historyModalMoreEl = document.getElementById("history-modal-more");
const historyModalCloseEl = document.getElementById("history-modal-close");
const settingsPageEl = document.getElementById("settings-page");
const settingsBackBtnEl = document.getElementById("settings-back-btn");
const settingsFormEl = document.getElementById("settings-form");
const settingsServerUrlEl = document.getElementById("settings-server-url");
const settingsDeviceNameEl = document.getElementById("settings-device-name");
const settingsAuthModeEl = document.getElementById("settings-auth-mode");
const settingsAgentTokenEl = document.getElementById("settings-agent-token");
const settingsBootstrapSecretEl = document.getElementById("settings-bootstrap-secret");
const settingsDeviceTokenEl = document.getElementById("settings-device-token");
const settingsMessageSecretEl = document.getElementById("settings-message-secret");
const settingsMessageSecretEnabledEl = document.getElementById("settings-message-secret-enabled");
const settingsUserEmailEl = document.getElementById("settings-user-email");
const authCredentialsSectionEl = document.getElementById("auth-credentials-section");
const authEmailSectionEl = document.getElementById("auth-email-section");
const settingsColsEl = document.getElementById("settings-cols");
const settingsRowsEl = document.getElementById("settings-rows");
const settingsMaxPanesEl = document.getElementById("settings-max-panes");
const settingsHeartbeatEl = document.getElementById("settings-heartbeat");
const settingsReconnectDelayEl = document.getElementById("settings-reconnect-delay");
const settingsMaxReconnectDelayEl = document.getElementById("settings-max-reconnect-delay");
const settingsMaxReconnectAttemptsEl = document.getElementById("settings-max-reconnect-attempts");
const settingsHistoryLimitEl = document.getElementById("settings-history-limit");
const settingsHistoryPreviewEl = document.getElementById("settings-history-preview");
const settingsHistoryPageEl = document.getElementById("settings-history-page");
const settingsNotesInlineMaxEl = document.getElementById("settings-notes-inline-max");
const settingsNotesInlineLinesEl = document.getElementById("settings-notes-inline-lines");
const settingsNotesMaxHistoryEl = document.getElementById("settings-notes-max-history");
const settingsMessageEl = document.getElementById("settings-message");
// 账户
const accountEmailEl = document.getElementById("account-email");
const accountStatusEl = document.getElementById("account-status");
const accountCreatedEl = document.getElementById("account-created");
const accountExpiresEl = document.getElementById("account-expires");
const accountEncryptedEl = document.getElementById("account-encrypted");
const accountMessageEl = document.getElementById("account-message");
// 设备
const devicesListEl = document.getElementById("devices-list");
const devicesMessageEl = document.getElementById("devices-message");
const shortcutBarEl = document.querySelector(".shortcut-bar");
const agentReconnectButton = document.getElementById("agent-reconnect-button");
const authFocusButtons = [...document.querySelectorAll("[data-focus-auth]")];
const MAX_OPEN_PANES = Math.max(1, Math.min(4, Number(uiConfig.maxOpenPanes) || 4));
const DEFAULT_SESSION_COLS = Math.max(40, Number(uiConfig.defaultCols) || 140);
const DEFAULT_SESSION_ROWS = Math.max(20, Number(uiConfig.defaultRows) || 40);
const SESSION_INIT_RETRY_DELAY_MS = 1500;
const SESSION_INIT_RETRY_LIMIT = 2;
const HEARTBEAT_INTERVAL_MS = Number(uiConfig.heartbeatMs) || 30000;
const AUTO_RECONNECT_INTERVAL_MS = Number(uiConfig.autoReconnectIntervalMs) || 600000;
const AUTO_RECONNECT_ENABLED = uiConfig.autoReconnectEnabled !== false;
const textEncoder = new TextEncoder();

const SHORTCUT_SEQUENCES = {
  "ctrl-c": "\u0003",
  "ctrl-l": "\u000c",
  backspace: "\u0008",
  tab: "\u0009",
  esc: "\u001b",
  up: "\u001b[A",
  down: "\u001b[B",
  left: "\u001b[D",
  right: "\u001b[C",
  home: "\u001b[H",
  end: "\u001b[F",
  pgup: "\u001b[5~",
  pgdn: "\u001b[6~"
};

const state = {
  ws: null,
  reconnectTimer: null,
  autoReconnectTimer: null,
  heartbeatTimer: null,
  suppressReconnect: false,
  clientId: null,
  machines: [],
  filterMachineId: uiConfig.machineId ?? "all",
  openPanes: new Map(),
  activePaneId: null,
  auth: {
    token: readStoredToken(),
    session: isLocalMode()
      ? {
          authenticated: true,
          email: "本机直连"
        }
      : readStoredSessionSnapshot(),
    authConfigured: isLocalMode()
  },
  remoteAgent: null,
  historyModal: {
    paneId: null,
    open: false
  },
  ui: {
    sidebarCollapsed: window.localStorage.getItem(STORAGE_KEYS.sidebarCollapsed) === "1",
    sections: loadSectionState(),
    workspaceHeaderCollapsed: window.localStorage.getItem(STORAGE_KEYS.workspaceHeaderCollapsed) === "1"
  }
};

function createPaneHistoryState() {
  return {
    initialized: false,
    loadingInit: true,
    loadingMore: false,
    hasMore: false,
    totalBytes: 0,
    loadedBytes: 0,
    startChunkId: null,
    endChunkId: null,
    renderText: ""
  };
}

const ANSI_REGEX = /\x1b\[[0-9;?]*[a-zA-Z]/g;

function stripAnsi(text) {
  return String(text ?? "").replace(ANSI_REGEX, "");
}

function createPaneHistoryModalState() {
  return {
    text: "",
    startChunkId: null,
    hasMore: false,
    loading: false,
    initialized: false
  };
}

function createPaneNoteState() {
  return {
    loaded: false,
    loading: false,
    saving: false,
    dirty: false,
    panelOpen: false,
    content: "",
    updatedAt: null,
    activeBytes: 0,
    activeLines: 0,
    historyCount: 0,
    historyEntries: [],
    historyPreview: "",
    historyLoading: false,
    saveTimer: null
  };
}

function clearPaneInitRetry(pane, { resetCount = false } = {}) {
  if (!pane) {
    return;
  }

  if (pane.initRetryTimer) {
    clearTimeout(pane.initRetryTimer);
    pane.initRetryTimer = null;
  }

  if (resetCount) {
    pane.initRetryCount = 0;
  }
}

function schedulePaneInitRetry(pane) {
  if (
    !pane ||
    pane.historyState.initialized ||
    pane.initRetryTimer ||
    pane.initRetryCount >= SESSION_INIT_RETRY_LIMIT ||
    state.ws?.readyState !== WebSocket.OPEN
  ) {
    return;
  }

  pane.initRetryTimer = window.setTimeout(() => {
    pane.initRetryTimer = null;
    if (
      !state.openPanes.has(pane.paneId) ||
      pane.historyState.initialized ||
      state.ws?.readyState !== WebSocket.OPEN
    ) {
      return;
    }

    pane.initRetryCount += 1;
    sendMessage("web.subscribe", {
      machineId: pane.machineId,
      sessionId: pane.sessionId,
      historyMode: "preview"
    });
    schedulePaneInitRetry(pane);
  }, SESSION_INIT_RETRY_DELAY_MS);
}

function renderPaneNoteHistory(pane) {
  if (!pane?.noteHistoryEl) {
    return;
  }

  const entries = Array.isArray(pane.noteState?.historyEntries) ? pane.noteState.historyEntries : [];
  pane.noteHistoryEl.innerHTML = "";
  if (entries.length === 0) {
    const empty = document.createElement("p");
    empty.className = "pane-note-empty";
    empty.textContent = "暂无历史";
    pane.noteHistoryEl.append(empty);
    return;
  }

  for (const entry of entries) {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "pane-note-history-item";
    const timeEl = document.createElement("span");
    timeEl.className = "pane-note-history-time";
    timeEl.textContent = entry.createdAt?.slice(11, 19) || "历史";
    const textEl = document.createElement("span");
    textEl.className = "pane-note-history-text";
    textEl.textContent = entry.preview || "查看历史笔记";
    item.append(timeEl, textEl);
    item.addEventListener("click", () => {
      requestPaneNoteHistory(pane, entry.entryId);
    });
    pane.noteHistoryEl.append(item);
  }
}

function syncPaneNoteUi(pane) {
  if (!pane?.noteState) {
    return;
  }

  if (pane.notePanelEl) {
    pane.notePanelEl.hidden = !pane.noteState.panelOpen;
  }

  if (pane.noteStatusEl) {
    const parts = [];
    if (pane.noteState.loading) {
      parts.push("加载中");
    } else if (pane.noteState.saving) {
      parts.push("保存中");
    } else if (pane.noteState.dirty) {
      parts.push("未保存");
    } else if (pane.noteState.updatedAt) {
      parts.push(`已保存 ${String(pane.noteState.updatedAt).slice(11, 16)}`);
    } else {
      parts.push("未加载");
    }

    if (pane.noteState.historyCount > 0) {
      parts.push(`历史 ${pane.noteState.historyCount}`);
    }

    pane.noteStatusEl.textContent = parts.join(" · ");
  }

  if (pane.noteEditorEl && (!pane.noteState.dirty || document.activeElement !== pane.noteEditorEl)) {
    pane.noteEditorEl.value = pane.noteState.content ?? "";
  }

  if (pane.noteHistoryPreviewEl) {
    pane.noteHistoryPreviewEl.textContent = pane.noteState.historyLoading
      ? "正在加载历史笔记..."
      : pane.noteState.historyPreview || "点击下方历史条目可查看较早记录。";
  }

  renderPaneNoteHistory(pane);
}

function applyPaneNoteSnapshot(pane, payload) {
  if (!pane?.noteState || !payload?.note) {
    return;
  }

  const note = payload.note;
  if (note.error) {
    setNotice(note.error);
  }
  pane.noteState.loaded = true;
  pane.noteState.loading = false;
  pane.noteState.saving = false;
  pane.noteState.dirty = false;
  pane.noteState.content = String(note.content ?? "");
  pane.noteState.updatedAt = note.updatedAt ?? null;
  pane.noteState.activeBytes = Number(note.activeBytes) || 0;
  pane.noteState.activeLines = Number(note.activeLines) || 0;
  pane.noteState.historyCount = Number(note.historyCount) || 0;
  pane.noteState.historyEntries = Array.isArray(note.historyEntries) ? note.historyEntries : [];
  pane.noteState.historyPreview = "";
  syncPaneNoteUi(pane);
}

function applyPaneNoteHistory(pane, payload) {
  if (!pane?.noteState?.panelOpen || !payload?.entry) {
    return;
  }

  pane.noteState.historyLoading = false;
  if (payload.entry.error) {
    setNotice(payload.entry.error);
  }
  pane.noteState.historyPreview = String(payload.entry.content ?? "");
  if (pane.noteHistoryPreviewEl) {
    pane.noteHistoryPreviewEl.textContent = pane.noteState.historyPreview || "暂无内容";
  }
  syncPaneNoteUi(pane);
}

function requestPaneNoteLoad(pane) {
  if (!pane || state.ws?.readyState !== WebSocket.OPEN) {
    return false;
  }

  pane.noteState.loading = true;
  syncPaneNoteUi(pane);
  return sendMessage("web.note.get", {
    machineId: pane.machineId,
    sessionId: pane.sessionId
  });
}

function schedulePaneNoteSave(pane) {
  if (!pane?.noteState || state.ws?.readyState !== WebSocket.OPEN) {
    return false;
  }

  if (pane.noteState.saveTimer) {
    clearTimeout(pane.noteState.saveTimer);
  }

  pane.noteState.saveTimer = window.setTimeout(() => {
    pane.noteState.saveTimer = null;
    savePaneNoteNow(pane);
  }, 650);
  return true;
}

function savePaneNoteNow(pane) {
  if (!pane || state.ws?.readyState !== WebSocket.OPEN) {
    return false;
  }

  pane.noteState.saving = true;
  syncPaneNoteUi(pane);
  return sendMessage("web.note.save", {
    machineId: pane.machineId,
    sessionId: pane.sessionId,
    content: pane.noteEditorEl?.value ?? ""
  });
}

function requestPaneNoteHistory(pane, entryId) {
  if (!pane || state.ws?.readyState !== WebSocket.OPEN) {
    return false;
  }

  pane.noteState.historyLoading = true;
  syncPaneNoteUi(pane);
  return sendMessage("web.note.history", {
    machineId: pane.machineId,
    sessionId: pane.sessionId,
    entryId
  });
}

async function createSessionShare(pane) {
  if (!pane || isLocalMode() || isRemoteAuthRequired()) {
    return;
  }

  const ttlMinutes = Number(window.prompt("分享有效分钟数", "60") || 0);
  if (!Number.isFinite(ttlMinutes) || ttlMinutes <= 0) {
    return;
  }

  try {
    const result = await fetchJson("/api/shares", {
      method: "POST",
      body: {
        machineId: pane.machineId,
        sessionId: pane.sessionId,
        ttlMinutes
      }
    });
    const shareUrl = result.shareUrl || "";
    window.prompt("只读分享链接", shareUrl);
    setNotice("已生成只读分享链接");
  } catch (error) {
    setNotice(error.message);
  }
}

function getUtf8ByteLength(value) {
  return textEncoder.encode(String(value ?? "")).length;
}

function formatHistoryBytes(bytes) {
  const normalized = Math.max(0, Number(bytes) || 0);
  if (normalized < 1024 * 1024) {
    return `${Math.max(1, Math.round(normalized / 1024))} KB`;
  }

  return `${(normalized / (1024 * 1024)).toFixed(normalized < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

function isLocalMode() {
  return uiConfig.mode === "local";
}

function isRemoteAuthRequired() {
  return !isLocalMode() && !state.auth.session?.authenticated;
}

function getRemoteAuthHintText(actionText) {
  if (state.auth.authConfigured) {
    return `请先在右上角完成邮箱验证码登录，登录后才能${actionText}。`;
  }

  return `服务端尚未配置邮箱验证码，当前无法${actionText}。`;
}

function loadSectionState() {
  try {
    return JSON.parse(window.localStorage.getItem(STORAGE_KEYS.sectionState) ?? "{}");
  } catch {
    return {};
  }
}

function persistSectionState() {
  window.localStorage.setItem(STORAGE_KEYS.sectionState, JSON.stringify(state.ui.sections));
}

function makePaneId(machineId, sessionId) {
  return `${machineId}::${sessionId}`;
}

function getApiBaseUrl() {
  if (typeof uiConfig.apiBaseUrl === "string" && uiConfig.apiBaseUrl.length > 0) {
    return uiConfig.apiBaseUrl.replace(/\/+$/, "");
  }

  return window.location.origin;
}

function clearStoredAuth() {
  window.localStorage.removeItem(STORAGE_KEYS.token);
  window.localStorage.removeItem(STORAGE_KEYS.tokenExpiresAt);
  window.localStorage.removeItem(STORAGE_KEYS.channelSecret);
}

function isExpiredIsoString(value) {
  const expiresAt = Date.parse(String(value || ""));
  return Number.isFinite(expiresAt) && expiresAt <= Date.now();
}

function readStoredToken() {
  if (isLocalMode()) {
    return "";
  }

  const token = window.localStorage.getItem(STORAGE_KEYS.token) ?? "";
  const expiresAt = window.localStorage.getItem(STORAGE_KEYS.tokenExpiresAt) ?? "";
  if (!token) {
    return "";
  }

  if (expiresAt && isExpiredIsoString(expiresAt)) {
    clearStoredAuth();
    return "";
  }

  return token;
}

function readStoredSessionSnapshot() {
  if (isLocalMode()) {
    return {
      authenticated: true,
      email: "本机直连"
    };
  }

  const token = readStoredToken();
  if (!token) {
    return null;
  }

  return {
    authenticated: true,
    email: window.localStorage.getItem(STORAGE_KEYS.email) ?? "",
    expiresAt: window.localStorage.getItem(STORAGE_KEYS.tokenExpiresAt) ?? "",
    channelSecret: window.localStorage.getItem(STORAGE_KEYS.channelSecret) ?? ""
  };
}

function getWebSocketUrl() {
  if (typeof uiConfig.wsUrl === "string" && uiConfig.wsUrl.length > 0) {
    return uiConfig.wsUrl;
  }

  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}/ws/web`;
}

function setNotice(text) {
  noticeStatusEl.textContent = text;
}

function showReAuthPrompt(message) {
  const overlay = document.createElement("div");
  overlay.className = "reauth-overlay";
  overlay.innerHTML = `
    <div class="reauth-dialog">
      <p>${message}</p>
      <button id="btn-reauth">重新登录</button>
    </div>
  `;
  document.body.appendChild(overlay);
  document.getElementById("btn-reauth").onclick = () => {
    overlay.remove();
    window.location.reload();
  };
}

function setConnectionStatus(text, stateName = "neutral") {
  connectionStatusEl.textContent = text;
  connectionStatusEl.dataset.state = stateName;
}

function setStoredToken(token, expiresAt = "") {
  if (isLocalMode()) {
    state.auth.token = "";
    return;
  }

  if (token) {
    window.localStorage.setItem(STORAGE_KEYS.token, token);
    if (expiresAt) {
      window.localStorage.setItem(STORAGE_KEYS.tokenExpiresAt, expiresAt);
    } else {
      window.localStorage.removeItem(STORAGE_KEYS.tokenExpiresAt);
    }
  } else {
    clearStoredAuth();
  }

  state.auth.token = token;
}

function setStoredEmail(email) {
  if (email) {
    window.localStorage.setItem(STORAGE_KEYS.email, email);
  } else {
    window.localStorage.removeItem(STORAGE_KEYS.email);
  }
}

function setStoredChannelSecret(secret) {
  if (isLocalMode()) {
    return;
  }

  if (secret) {
    window.localStorage.setItem(STORAGE_KEYS.channelSecret, secret);
  } else {
    window.localStorage.removeItem(STORAGE_KEYS.channelSecret);
  }
}

function getWebSocketTransport() {
  if (isLocalMode()) {
    return null;
  }

  const secret = state.auth.session?.channelSecret ?? window.localStorage.getItem(STORAGE_KEYS.channelSecret) ?? "";
  return {
    enabled: Boolean(secret) && supportsSecureTransport(),
    secret
  };
}

function buildAuthHeaders(includeJson = true) {
  const headers = {};
  if (includeJson) {
    headers["Content-Type"] = "application/json";
  }

  if (!isLocalMode() && state.auth.token) {
    headers.Authorization = `Bearer ${state.auth.token}`;
  }

  return headers;
}

async function fetchJson(pathname, { method = "GET", body, auth = true } = {}) {
  const headers = auth
    ? buildAuthHeaders(body !== undefined)
    : body !== undefined
      ? {
          "Content-Type": "application/json"
        }
      : {};

  const response = await fetch(`${getApiBaseUrl()}${pathname}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.error || `HTTP ${response.status}`);
  }

  return payload;
}

function applyRegistrySnapshot(machines) {
  state.machines = Array.isArray(machines) ? machines : [];
  renderAgentSelectors();
  renderMachineList();
  syncOpenPanesWithRegistry();
  updateWorkspaceMeta();
  updateActivePaneStatus();
}

async function fetchRegistrySnapshot({ quiet = false } = {}) {
  if (isLocalMode() || !state.auth.token) {
    return null;
  }

  try {
    const result = await fetchJson("/api/registry");
    applyRegistrySnapshot(result.machines ?? []);
    return result;
  } catch (error) {
    if (!quiet) {
      setNotice(error.message);
    }
    return null;
  }
}

async function deleteDevice(machineId) {
  try {
    await fetchJson(`/api/user/devices/${encodeURIComponent(machineId)}`, {
      method: "DELETE"
    });
    // Remove the machine card from UI
    document.querySelector(`.machine-card[data-machine-id="${CSS.escape(machineId)}"]`)?.remove();
    // Update state
    state.machines = state.machines.filter((m) => m.machineId !== machineId);
    updateWorkspaceMeta();
    setNotice(`设备已删除`);
  } catch (error) {
    setNotice(`删除失败: ${error.message}`);
  }
}

function findMachine(machineId) {
  return state.machines.find((machine) => machine.machineId === machineId) ?? null;
}

function findSession(machineId, sessionId) {
  return findMachine(machineId)?.sessions.find((session) => session.sessionId === sessionId) ?? null;
}

function isWindowsPlatform(platform) {
  return String(platform || "").toLowerCase() === "win32";
}

function getMachinePlatform(machineId) {
  return findMachine(machineId)?.platform ?? uiConfig.machinePlatform ?? "";
}

function getShellProfileForPlatform(platform) {
  const normalized = String(platform || "").toLowerCase();
  if (isWindowsPlatform(normalized)) {
    return {
      defaultValue: "powershell.exe",
      options: ["powershell.exe", "pwsh", "cmd.exe", "wsl.exe", "bash"],
      placeholder: "powershell.exe / pwsh / cmd.exe",
      hint: "Windows 推荐 powershell.exe，可选 pwsh、cmd.exe、wsl.exe、bash。"
    };
  }

  if (normalized === "darwin") {
    return {
      defaultValue: "/bin/zsh",
      options: ["/bin/zsh", "zsh", "/bin/bash", "bash", "/bin/sh", "sh"],
      placeholder: "/bin/zsh / /bin/bash / /bin/sh",
      hint: "macOS 推荐 /bin/zsh，可选 zsh、/bin/bash、/bin/sh。"
    };
  }

  return {
    defaultValue: "/bin/bash",
    options: ["/bin/bash", "bash", "/bin/zsh", "zsh", "/bin/sh", "sh"],
    placeholder: "/bin/bash / /bin/zsh / /bin/sh",
    hint: "Linux 推荐 /bin/bash，可选 bash、/bin/zsh、/bin/sh。"
  };
}

function getShellProfileForMachine(machineId) {
  const machine = findMachine(machineId);
  const currentShell = machine?.sessions?.[0]?.shell;
  const profile = getShellProfileForPlatform(getMachinePlatform(machineId));
  if (currentShell && !profile.options.includes(currentShell)) {
    return {
      ...profile,
      options: [currentShell, ...profile.options]
    };
  }

  return profile;
}

function renderShellOptions(machineId) {
  const profile = getShellProfileForMachine(machineId);
  shellOptionsEl.innerHTML = "";
  for (const value of profile.options) {
    const option = document.createElement("option");
    option.value = value;
    shellOptionsEl.append(option);
  }

  newSessionShellEl.placeholder = profile.placeholder;
  newSessionShellHintEl.textContent = profile.hint;
}

function suggestShellForMachine(machineId) {
  return getShellProfileForMachine(machineId).defaultValue;
}

function suggestCwdForMachine(machineId) {
  const machine = findMachine(machineId);
  const currentCwd = machine?.sessions?.[0]?.cwd;
  if (currentCwd) {
    return currentCwd;
  }

  const platform = machine?.platform ?? uiConfig.machinePlatform;
  return isWindowsPlatform(platform) ? "D:\\" : "/";
}

function syncCreateFormDefaults({ forceShell = false, forceCwd = false } = {}) {
  const machineId = isLocalMode() ? uiConfig.machineId : newSessionMachineEl.value;
  if (!machineId) {
    return;
  }

  renderShellOptions(machineId);

  if (forceShell || !newSessionShellEl.value.trim()) {
    newSessionShellEl.value = suggestShellForMachine(machineId);
  }

  if (forceCwd || !newSessionCwdEl.value.trim()) {
    newSessionCwdEl.value = suggestCwdForMachine(machineId);
  }
}

function getFilteredMachines() {
  if (isLocalMode()) {
    return state.machines.filter((machine) => machine.machineId === uiConfig.machineId);
  }

  if (!state.filterMachineId || state.filterMachineId === "all") {
    return state.machines;
  }

  return state.machines.filter((machine) => machine.machineId === state.filterMachineId);
}

function buildDefaultArgs(shell) {
  const normalized = String(shell || "").trim().toLowerCase();
  return ["powershell.exe", "powershell", "pwsh.exe", "pwsh"].includes(normalized) ? ["-NoLogo"] : [];
}

function parseDimension(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function translateSessionStatus(status) {
  switch (String(status || "").toLowerCase()) {
    case "starting":
      return "启动中";
    case "running":
      return "运行中";
    case "restarting":
      return "重启中";
    case "closing":
      return "关闭中";
    case "closed":
      return "已关闭";
    case "exited":
      return "已退出";
    case "disconnected":
      return "已断开";
    case "error":
      return "异常";
    case "missing":
      return "缺失";
    default:
      return status || "未知";
  }
}

function updateAuthUi() {
  if (isLocalMode()) {
    appEl.classList.toggle("local-mode", true);
    workspaceAuthEl.hidden = true;
    requestCodeForm.hidden = true;
    verifyCodeForm.hidden = true;
    logoutButton.hidden = true;
    authSessionInfoEl.hidden = false;
    authSessionEmailEl.textContent = "本机直连";
    authStatusInlineEl.textContent = "无需登录";
    return;
  }

  const authenticated = Boolean(state.auth.session?.authenticated);
  const authRequired = !authenticated;
  appEl.classList.toggle("local-mode", false);
  workspaceAuthEl.hidden = false;
  requestCodeForm.hidden = authenticated;
  verifyCodeForm.hidden = authenticated;
  authSessionInfoEl.hidden = !authenticated;
  logoutButton.hidden = !authenticated;
  logoutButton.disabled = !authenticated;
  createSessionForm.hidden = authRequired;
  createAuthHintEl.hidden = !authRequired;
  createAuthHintTextEl.textContent = getRemoteAuthHintText("创建会话");
  machinesAuthHintEl.hidden = !authRequired;
  machinesAuthHintTextEl.textContent = getRemoteAuthHintText("查看 Agent 和会话列表");
  machineListEl.hidden = authRequired;
  agentFilterFieldEl.hidden = authRequired;
  appEl.classList.toggle("auth-required", authRequired);

  if (!authenticated) {
    authStatusInlineEl.textContent = state.auth.authConfigured ? "邮箱登录" : "认证未配置";
    authSessionEmailEl.textContent = "";
    const savedEmail = window.localStorage.getItem(STORAGE_KEYS.email) ?? "";
    if (savedEmail && !authEmailEl.value) {
      authEmailEl.value = savedEmail;
    }
    return;
  }

  authStatusInlineEl.textContent = "已登录";
  authSessionEmailEl.textContent = state.auth.session.email;
}

function updateWorkspaceMeta() {
  const machines = getFilteredMachines();
  const totalSessions = machines.reduce((count, machine) => count + machine.sessions.length, 0);

  if (isLocalMode()) {
    const machine = findMachine(uiConfig.machineId);
    const remoteText = formatRemoteConnectionLabel(state.remoteAgent);
    workspaceMetaEl.textContent = [
      machine?.displayName ?? uiConfig.machineDisplayName ?? uiConfig.machineId ?? "当前设备",
      remoteText,
      `会话 ${totalSessions}`,
      `面板 ${state.openPanes.size}`
    ].join(" · ");
    return;
  }

  const onlineCount = state.machines.filter((machine) => machine.online).length;
  const authText = state.auth.session?.authenticated ? "已认证" : state.auth.authConfigured ? "未登录" : "认证未配置";

  workspaceMetaEl.textContent = [
    authText,
    `agents=${state.machines.length}`,
    `online=${onlineCount}`,
    `sessions=${totalSessions}`,
    `panes=${state.openPanes.size}`
  ].join(" | ");
}

function updateActivePaneStatus() {
  const pane = state.activePaneId ? state.openPanes.get(state.activePaneId) : null;
  if (!pane) {
    activePaneStatusEl.textContent = "未选择终端";
    return;
  }

  const isController = pane.controllerClientId === state.clientId;
  const mode = isController ? "可输入" : pane.controllerClientId ? "被其它窗口占用" : "只读";
  activePaneStatusEl.textContent = `${pane.session?.title ?? pane.sessionId} · ${mode}`;
}

function updateTerminalGridState() {
  const paneCount = state.openPanes.size;
  terminalGridEl.dataset.count = String(Math.min(paneCount, MAX_OPEN_PANES));
  terminalGridEl.classList.toggle("empty", paneCount === 0);
  terminalGridEl.classList.toggle("single-pane", paneCount === 1);
  terminalGridEl.classList.toggle("multi-pane", paneCount > 1);
}

function syncTerminalPaneOrder() {
  terminalGridEl.replaceChildren(...[...state.openPanes.values()].map((pane) => pane.cardEl));
}

function movePaneToFront(paneId) {
  const pane = state.openPanes.get(paneId);
  if (!pane) {
    return false;
  }

  const reordered = new Map();
  reordered.set(paneId, pane);
  for (const [id, entry] of state.openPanes.entries()) {
    if (id !== paneId) {
      reordered.set(id, entry);
    }
  }

  state.openPanes = reordered;
  syncTerminalPaneOrder();
  renderMachineList();
  updateWorkspaceMeta();
  updateActivePaneStatus();
  return true;
}

function formatRemoteConnectionLabel(snapshot) {
  if (!isLocalMode()) {
    return "远端工作台";
  }

  if (!snapshot) {
    return "服务端状态未知";
  }

  switch (snapshot.state) {
    case "connected":
      return "服务端在线";
    case "connecting":
      return "服务端连接中";
    case "waiting": {
      const attempt = Math.min(snapshot.reconnectAttempt + 1, snapshot.maxReconnectAttempts);
      return `服务端离线 · 自动重连 ${attempt}/${snapshot.maxReconnectAttempts}`;
    }
    case "paused":
      return "服务端离线 · 自动重连已暂停";
    case "idle":
      return "服务端未连接";
    default:
      return "服务端离线";
  }
}

function updateRemoteConnectionUi() {
  if (!isLocalMode()) {
    remoteConnectionStatusEl.textContent = "远端工作台";
    remoteConnectionStatusEl.dataset.state = "neutral";
    agentReconnectButton.hidden = true;
    return;
  }

  const snapshot = state.remoteAgent;
  remoteConnectionStatusEl.textContent = formatRemoteConnectionLabel(snapshot);
  remoteConnectionStatusEl.dataset.state = snapshot?.connected
    ? "connected"
    : snapshot?.state === "paused"
      ? "warning"
      : snapshot?.state === "connecting"
        ? "pending"
        : "offline";

  agentReconnectButton.hidden = false;
  agentReconnectButton.disabled = !state.ws || state.ws.readyState !== WebSocket.OPEN || snapshot?.state === "connected" || snapshot?.state === "connecting";
}

function applyWorkspaceHeaderState() {
  const collapsed = state.ui.workspaceHeaderCollapsed;
  workspaceHeaderEl.classList.toggle("collapsed", collapsed);
  workspaceHeaderToggleBtn.textContent = collapsed ? "展开" : "收起";
  workspaceHeaderToggleBtn.title = collapsed ? "展开标题栏" : "收起标题栏";
  workspaceHeaderToggleBtn.setAttribute("aria-expanded", collapsed ? "false" : "true");
  workspaceBrandEl.setAttribute("aria-expanded", collapsed ? "false" : "true");
  window.localStorage.setItem(STORAGE_KEYS.workspaceHeaderCollapsed, collapsed ? "1" : "0");
  queuePaneFits();
}

function applySidebarState() {
  sidebarEl.classList.toggle("collapsed", state.ui.sidebarCollapsed);
  appEl.classList.toggle("sidebar-collapsed", state.ui.sidebarCollapsed);
  window.localStorage.setItem(STORAGE_KEYS.sidebarCollapsed, state.ui.sidebarCollapsed ? "1" : "0");

  for (const sectionEl of document.querySelectorAll(".sidebar-section")) {
    const sectionName = sectionEl.dataset.section;
    const collapsed = state.ui.sections[sectionName] === true;
    sectionEl.classList.toggle("collapsed", collapsed);
    const toggleBtn = sectionEl.querySelector(".section-toggle");
    if (toggleBtn) {
      toggleBtn.textContent = collapsed ? "+" : "−";
    }
  }

  queuePaneFits();
}

function formatMachineLabel(machine, { includeStatus = true } = {}) {
  const statusSuffix = includeStatus && !machine.online ? "（离线）" : "";
  const name = machine.displayName || machine.machineId;
  return `${name}${statusSuffix}`;
}

function renderAgentSelectors() {
  const localMode = isLocalMode();
  const authRequired = isRemoteAuthRequired();
  createMachineFieldEl.hidden = localMode;
  agentFilterFieldEl.hidden = localMode || authRequired;

  const currentFilterValue = localMode ? uiConfig.machineId : agentFilterEl.value || state.filterMachineId;
  const currentCreateMachineValue = localMode ? uiConfig.machineId : newSessionMachineEl.value;
  const options = localMode
    ? state.machines
        .filter((machine) => machine.machineId === uiConfig.machineId)
        .map((machine) => ({
          value: machine.machineId,
          label: machine.displayName
        }))
    : [
        {
          value: "all",
          label: "全部设备"
        },
        ...state.machines.map((machine) => ({
          value: machine.machineId,
          label: formatMachineLabel(machine)
        }))
      ];

  agentFilterEl.innerHTML = "";
  for (const option of options) {
    const el = document.createElement("option");
    el.value = option.value;
    el.textContent = option.label;
    if (option.value === currentFilterValue) {
      el.selected = true;
    }
    agentFilterEl.append(el);
  }

  const availableFilterValues = new Set(options.map((option) => option.value));

  newSessionMachineEl.innerHTML = "";
  const machineOptions = localMode
    ? state.machines.filter((machine) => machine.machineId === uiConfig.machineId)
    : state.machines;

  if (localMode && machineOptions.length === 0 && uiConfig.machineId) {
    machineOptions.push({
      machineId: uiConfig.machineId,
      displayName: uiConfig.machineDisplayName ?? uiConfig.machineId,
      online: true
    });
  }

  for (const machine of machineOptions) {
    const option = document.createElement("option");
    option.value = machine.machineId;
    option.textContent = formatMachineLabel(machine);
    if (machine.machineId === currentCreateMachineValue || (!currentCreateMachineValue && machine.machineId === uiConfig.machineId)) {
      option.selected = true;
    }
    newSessionMachineEl.append(option);
  }

  if (!localMode) {
    state.filterMachineId =
      currentFilterValue && availableFilterValues.has(currentFilterValue)
        ? currentFilterValue
        : "all";
    agentFilterEl.value = state.filterMachineId;
  } else {
    state.filterMachineId = uiConfig.machineId;
    if (!newSessionMachineEl.value && machineOptions[0]) {
      newSessionMachineEl.value = machineOptions[0].machineId;
    }
  }

  syncCreateFormDefaults();
}

function createSessionButton(machineId, session) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "session-item";
  if (state.openPanes.has(makePaneId(machineId, session.sessionId))) {
    button.classList.add("open");
  }
  if (makePaneId(machineId, session.sessionId) === state.activePaneId) {
    button.classList.add("active");
  }

  const titleSpan = document.createElement("span");
  titleSpan.className = "title";
  titleSpan.textContent = `${session.title}${session.dynamic ? " *" : ""}`;

  const metaSpan = document.createElement("span");
  metaSpan.className = "meta";
  metaSpan.textContent = [
    translateSessionStatus(session.status),
    session.controllerClientId ? "占用中" : "空闲",
    `查看 ${session.viewerCount}`
  ].join(" · ");

  button.append(titleSpan, metaSpan);
  button.addEventListener("click", () => {
    openSessionPane(machineId, session.sessionId);
  });

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "session-item-close";
  closeBtn.title = "关闭会话";
  closeBtn.textContent = "×";
  closeBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    const confirmed = window.confirm(`关闭会话 "${session.title || session.sessionId}"？`);
    if (!confirmed) {
      return;
    }
    if (state.ws?.readyState === WebSocket.OPEN) {
      sendMessage("web.close_session", {
        machineId,
        sessionId: session.sessionId
      });
    }
  });

  button.append(closeBtn);
  return button;
}

function renderMachineList() {
  machineListEl.innerHTML = "";

  if (isRemoteAuthRequired()) {
    return;
  }

  const machines = getFilteredMachines();
  if (machines.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = isLocalMode()
      ? "当前本机还没有终端会话。"
      : `当前登录邮箱 ${state.auth.session?.email || "-"} 下没有可见设备。`;
    machineListEl.append(empty);
    return;
  }

  if (isLocalMode()) {
    const sessionList = document.createElement("div");
    sessionList.className = "session-list flat";
    const sessions = machines[0]?.sessions ?? [];
    if (sessions.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = "当前本机还没有终端会话。";
      machineListEl.append(empty);
      return;
    }

    for (const session of sessions) {
      sessionList.append(createSessionButton(uiConfig.machineId, session));
    }
    machineListEl.append(sessionList);
    return;
  }

  // 在主侧边栏中过滤掉离线机器（仅显示在线设备）
  const onlineMachines = machines.filter((m) => m.online);
  if (onlineMachines.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = `当前没有在线设备（${machines.length} 台设备离线）`;
    machineListEl.append(empty);
    return;
  }

  for (const machine of onlineMachines) {
    const card = document.createElement("section");
    card.className = "machine-card";
    card.dataset.machineId = machine.machineId;

    const header = document.createElement("header");
    const title = document.createElement("h3");
    title.textContent = machine.displayName;
    const subtitle = document.createElement("p");
    subtitle.textContent = `${machine.online ? "在线" : "离线"} · ${machine.hostname} · ID ${machine.machineId} · ${machine.sessions.length} 个会话`;

    const deleteBtn = document.createElement("button");
    deleteBtn.type = "button";
    deleteBtn.className = "ghost machine-delete-btn";
    deleteBtn.textContent = "删除设备";
    deleteBtn.title = `删除设备 ${machine.machineId}`;
    deleteBtn.addEventListener("click", async () => {
      if (!confirm(`确定删除设备 ${machine.displayName || machine.machineId}？删除后设备需重新添加。`)) {
        return;
      }
      await deleteDevice(machine.machineId);
    });

    header.append(title, subtitle, deleteBtn);

    const sessionList = document.createElement("div");
    sessionList.className = "session-list";

    if (machine.sessions.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = machine.online ? "设备已连接，当前还没有会话。" : "设备已登记，当前离线且没有会话。";
      sessionList.append(empty);
    }

    for (const session of machine.sessions) {
      sessionList.append(createSessionButton(machine.machineId, session));
    }

    card.append(header, sessionList);
    machineListEl.append(card);
  }
}

function focusPane(paneId) {
  state.activePaneId = paneId;
  for (const pane of state.openPanes.values()) {
    pane.cardEl.classList.toggle("active", pane.paneId === paneId);
  }

  const pane = state.openPanes.get(paneId);
  if (!pane || state.ws?.readyState !== WebSocket.OPEN) {
    updateActivePaneStatus();
    renderMachineList();
    return;
  }

  const isDisconnected = pane.session && ["disconnected", "missing", "closed", "exited"].includes(pane.session.status);
  if (isDisconnected && pane.historyState.initialized) {
    pane.historyState.initialized = false;
    pane.historyState.renderText = "";
    pane.historyState.loadedBytes = 0;
    pane.term.reset();
    subscribePane(pane);
  }

  if (!pane.historyState.initialized) {
    subscribePane(pane);
  }

  if (pane.initialFitDone) {
    schedulePaneFit(pane, {
      notify: true
    });
  }

  updateActivePaneStatus();
  renderMachineList();
}

function sendMessage(type, payload = {}) {
  if (state.ws?.readyState !== WebSocket.OPEN) {
    return false;
  }

  Promise.resolve(encodeMessage(type, payload, getWebSocketTransport()))
    .then((encoded) => {
      if (state.ws?.readyState === WebSocket.OPEN) {
        state.ws.send(encoded);
      }
    })
    .catch((error) => {
      setNotice(error.message || "消息发送失败");
    });
  return true;
}

function syncPaneHistoryUi(pane) {
  if (!pane?.historyState) {
    return;
  }

  const { loadingInit, hasMore } = pane.historyState;
  const loadingMore = pane.historyModalState?.loading === true;
  pane.loadingEl.hidden = !loadingInit;
  pane.loadingTextEl.textContent = "正在加载终端内容...";
  pane.historyBtn.hidden = !hasMore && !loadingMore;
  pane.historyBtn.disabled = loadingInit;
  pane.historyBtn.textContent = loadingMore ? "历史加载中..." : "更多历史";
}

async function decryptData(encryptedBase64, ivBase64, secret) {
  const webCrypto = globalThis.crypto?.subtle || self.crypto?.subtle;
  if (!webCrypto) {
    throw new Error("WebCrypto is not available");
  }
  const key = await getAesKey(secret);
  const iv = Uint8Array.from(atob(ivBase64), (c) => c.charCodeAt(0));
  const encryptedBytes = Uint8Array.from(atob(encryptedBase64), (c) => c.charCodeAt(0));
  const decrypted = await webCrypto.decrypt({ name: "AES-GCM", iv }, key, encryptedBytes);
  return new TextDecoder().decode(decrypted);
}

async function encryptData(plaintext, secret) {
  if (!secret) {
    return plaintext;
  }
  const webCrypto = globalThis.crypto?.subtle || self.crypto?.subtle;
  if (!webCrypto) {
    throw new Error("WebCrypto is not available");
  }
  const key = await getAesKey(secret);
  const iv = (globalThis.crypto?.getRandomValues || self.crypto?.getRandomValues)(new Uint8Array(12));
  const encrypted = await webCrypto.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(plaintext));
  return {
    encrypted: true,
    iv: btoa(String.fromCharCode(...iv)),
    data: btoa(String.fromCharCode(...new Uint8Array(encrypted)))
  };
}

async function getAesKey(secret) {
  const normalized = String(secret ?? "").trim();
  if (!normalized) {
    throw new Error("session key is missing");
  }
  const webCrypto = globalThis.crypto?.subtle || self.crypto?.subtle;
  if (!webCrypto) {
    throw new Error("WebCrypto is not available");
  }
  const digest = await webCrypto.digest("SHA-256", new TextEncoder().encode(normalized));
  return webCrypto.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
}

async function sendSessionInput(pane, data) {
  const msg = {
    machineId: pane.machineId,
    sessionId: pane.sessionId,
    data
  };
  if (pane.sessionKey) {
    try {
      const encrypted = await encryptData(data, pane.sessionKey);
      msg.encrypted = encrypted.encrypted;
      msg.iv = encrypted.iv;
      msg.data = encrypted.data;
    } catch (err) {
      console.error("failed to encrypt session input:", err.message);
    }
  }
  sendMessage("web.input", msg);
}

function replacePaneBuffer(pane, nextText) {
  const strippedText = stripAnsi(nextText);
  pane.historyState.renderText = strippedText;
  pane.historyState.loadedBytes = getUtf8ByteLength(strippedText);
  pane.term.reset();
  if (nextText) {
    pane.term.write(nextText);
  }
}

function writeOutputToTerminal(pane, data) {
  pane.term.write(data);
  pane.historyState.renderText += stripAnsi(data);
  pane.historyState.loadedBytes = getUtf8ByteLength(pane.historyState.renderText);
  pane.historyState.totalBytes = Math.max(pane.historyState.totalBytes, pane.historyState.loadedBytes);
}

function applyPaneHistorySnapshot(pane, text, historyInfo, { prepend = false } = {}) {
  const mode = String(historyInfo?.mode || "preview").toLowerCase();
  if (mode === "none" && pane.historyState.initialized) {
    pane.historyState.loadingInit = false;
    pane.historyState.loadingMore = false;
    pane.historyState.totalBytes = Number(historyInfo?.totalBytes) || pane.historyState.totalBytes;
    syncPaneHistoryUi(pane);
    return;
  }

  const nextText = prepend ? `${text || ""}${pane.historyState.renderText}` : String(text || "");
  const strippedText = stripAnsi(nextText);
  pane.historyState.renderText = strippedText;
  pane.historyState.loadedBytes = getUtf8ByteLength(strippedText);
  pane.historyState.initialized = true;
  pane.historyState.loadingInit = false;
  pane.historyState.loadingMore = false;
  pane.historyState.totalBytes = Number(historyInfo?.totalBytes) || pane.historyState.loadedBytes;
  pane.historyState.startChunkId = Number.isFinite(Number(historyInfo?.startChunkId))
    ? Number(historyInfo.startChunkId)
    : null;
  pane.historyState.endChunkId = Number.isFinite(Number(historyInfo?.endChunkId))
    ? Number(historyInfo.endChunkId)
    : null;
  pane.historyState.hasMore = historyInfo?.hasMore === true;
  clearPaneInitRetry(pane, {
    resetCount: true
  });

  if (pane.initialFitDone) {
    pane.term.reset();
    if (nextText) {
      pane.term.write(nextText);
    }
    pane.pendingInitText = null;
  } else {
    pane.pendingInitText = nextText;
  }
  syncPaneHistoryUi(pane);
}

function subscribePane(pane) {
  if (!pane || state.ws?.readyState !== WebSocket.OPEN) {
    return false;
  }

  if (!pane.historyState.initialized) {
    pane.historyState.loadingInit = true;
    syncPaneHistoryUi(pane);
  }

  const sent = sendMessage("web.subscribe", {
    machineId: pane.machineId,
    sessionId: pane.sessionId,
    historyMode: pane.historyState.initialized ? "none" : "preview",
    cols: pane.term?.cols ?? DEFAULT_SESSION_COLS,
    rows: pane.term?.rows ?? DEFAULT_SESSION_ROWS
  });
  if (sent && !pane.historyState.initialized) {
    schedulePaneInitRetry(pane);
  }
  return sent;
}

function requestMoreHistory(pane) {
  if (!pane?.historyState?.hasMore || pane.historyModalState.loading || state.ws?.readyState !== WebSocket.OPEN) {
    return false;
  }

  pane.historyModalState.loading = true;
  syncPaneHistoryUi(pane);
  syncHistoryModalUi();
  return sendMessage("web.load_history", {
    machineId: pane.machineId,
    sessionId: pane.sessionId,
    beforeChunkId: pane.historyModalState.startChunkId ?? pane.historyState.startChunkId,
    cols: pane.term?.cols ?? DEFAULT_SESSION_COLS,
    rows: pane.term?.rows ?? DEFAULT_SESSION_ROWS
  });
}

function openHistoryModal(pane) {
  if (!pane) {
    return;
  }

  state.historyModal.open = true;
  state.historyModal.paneId = pane.paneId;
  pane.historyModalState.startChunkId = pane.historyModalState.initialized
    ? pane.historyModalState.startChunkId
    : pane.historyState.startChunkId;
  pane.historyModalState.hasMore = pane.historyModalState.initialized
    ? pane.historyModalState.hasMore
    : pane.historyState.hasMore;
  syncHistoryModalUi();

  if (!pane.historyModalState.initialized) {
    requestMoreHistory(pane);
  }
}

function closeHistoryModal() {
  state.historyModal.open = false;
  state.historyModal.paneId = null;
  syncHistoryModalUi();
}

function syncHistoryModalUi() {
  const pane = state.historyModal.paneId ? state.openPanes.get(state.historyModal.paneId) : null;
  const isOpen = Boolean(state.historyModal.open && pane);
  historyModalBackdropEl.hidden = !isOpen;
  historyModalEl.hidden = !isOpen;
  historyModalEl.setAttribute("aria-hidden", isOpen ? "false" : "true");
  if (!isOpen) {
    return;
  }

  const modalState = pane.historyModalState;
  historyModalTitleEl.textContent = `${pane.session?.title ?? pane.sessionId} 历史`;
  historyModalMetaEl.textContent = modalState.loading
    ? "正在加载更早历史..."
    : modalState.initialized
      ? `已加载 ${formatHistoryBytes(getUtf8ByteLength(modalState.text || ""))}`
      : "准备加载历史";
  historyModalContentEl.textContent = modalState.text || "当前还没有加载到更早历史。";
  historyModalMoreEl.hidden = !modalState.hasMore && !modalState.loading;
  historyModalMoreEl.disabled = modalState.loading;
  historyModalMoreEl.textContent = modalState.loading ? "加载中..." : "加载更早";
}

function schedulePaneFit(pane, { notify = true } = {}) {
  if (!pane) {
    return;
  }

  pane.pendingResizeNotify = pane.pendingResizeNotify || notify;
  if (pane.fitQueued) {
    return;
  }

  pane.fitQueued = true;
  window.requestAnimationFrame(() => {
    pane.fitQueued = false;

    if (pane.fitAddon) {
      try {
        pane.fitAddon.fit();
      } catch {
        // Ignore fit errors while the pane is hidden or detached.
      }
    }

    const isInitial = !pane.initialFitDone;
    pane.initialFitDone = true;

    if (isInitial && pane.pendingInitText) {
      pane.term.reset();
      if (pane.pendingInitText) {
        pane.term.write(pane.pendingInitText);
      }
      pane.pendingInitText = null;
    }

    const shouldNotify = pane.pendingResizeNotify;
    pane.pendingResizeNotify = false;
    if (shouldNotify) {
      requestPaneResize(pane);
    }
  });
}

function queuePaneFits() {
  for (const pane of state.openPanes.values()) {
    schedulePaneFit(pane);
  }
}

function resetPanePendingLoads() {
  for (const pane of state.openPanes.values()) {
    pane.historyModalState.loading = false;
    if (pane.historyState.initialized) {
      pane.historyState.loadingInit = false;
    }
    syncPaneHistoryUi(pane);
  }
  syncHistoryModalUi();
}

function requestPaneResize(pane) {
  if (!pane) {
    return;
  }

  const cols = parseDimension(pane.term.cols, pane.session?.cols ?? DEFAULT_SESSION_COLS);
  const rows = parseDimension(pane.term.rows, pane.session?.rows ?? DEFAULT_SESSION_ROWS);
  sendMessage("web.resize", {
    machineId: pane.machineId,
    sessionId: pane.sessionId,
    cols,
    rows
  });
}

function renderPane(pane) {
  const session = pane.session;
  const isController = pane.controllerClientId === state.clientId;
  const someoneElseControls = pane.controllerClientId && pane.controllerClientId !== state.clientId;
  // Find displayName from machines list
  const machineInfo = state.machines.find(m => m.machineId === pane.machineId);
  const machineDisplayName = machineInfo?.displayName || machineInfo?.machineId || pane.machineId;
  const machineSuffix = isLocalMode() ? "" : ` @ ${machineDisplayName}`;

  pane.titleEl.textContent = `${session?.title ?? pane.sessionId}${machineSuffix}`;
  pane.sessionStateEl.textContent = translateSessionStatus(session?.status);
  pane.sessionStateEl.dataset.state = String(session?.status || "unknown").toLowerCase();
  const metaParts = session
    ? [
        session.shell || "-",
        session.cwd || ".",
        session.dynamic ? "动态" : "固定",
        `查看 ${session.viewerCount}`
      ]
    : ["等待初始化"];
  if (pane.historyState.totalBytes > 0) {
    metaParts.push(`历史 ${formatHistoryBytes(pane.historyState.loadedBytes)}/${formatHistoryBytes(pane.historyState.totalBytes)}`);
  }
  pane.metaEl.textContent = metaParts.join(" · ");

  let modeText = "只读";
  let modeState = "readonly";
  if (isController) {
    modeText = "可输入";
    modeState = "control";
  } else if (someoneElseControls) {
    modeText = "被占用";
    modeState = "busy";
  }

  if (session?.status === "disconnected") {
    modeText = "终端断开";
    modeState = "offline";
  }

  pane.modeEl.textContent = modeText;
  pane.modeEl.dataset.state = modeState;
  pane.noteBtn.classList.toggle("active", pane.noteState.panelOpen === true);
  pane.shareBtn.hidden = isLocalMode() || isRemoteAuthRequired();
  pane.acquireBtn.disabled = !session || isController || session.status === "closing";
  pane.releaseBtn.disabled = !session || !isController;
  pane.closeBtn.disabled = !session || session.status === "closing";
  syncPaneHistoryUi(pane);
  syncPaneNoteUi(pane);
  if (state.historyModal.paneId === pane.paneId) {
    syncHistoryModalUi();
  }
}

function removePane(paneId) {
  const pane = state.openPanes.get(paneId);
  if (!pane) {
    return;
  }

  if (state.ws?.readyState === WebSocket.OPEN) {
    sendMessage("web.unsubscribe", {
      machineId: pane.machineId,
      sessionId: pane.sessionId
    });
  }

  if (pane.noteState?.saveTimer) {
    clearTimeout(pane.noteState.saveTimer);
    pane.noteState.saveTimer = null;
  }
  clearPaneInitRetry(pane, {
    resetCount: true
  });

  pane.resizeObserver?.disconnect();
  pane.term.dispose();
  pane.cardEl.remove();
  state.openPanes.delete(paneId);
  updateTerminalGridState();

  if (state.historyModal.paneId === paneId) {
    closeHistoryModal();
  }

  if (state.activePaneId === paneId) {
    const nextPane = state.openPanes.values().next().value ?? null;
    state.activePaneId = nextPane?.paneId ?? null;
    if (nextPane) {
      focusPane(nextPane.paneId);
    }
  }

  updateWorkspaceMeta();
  updateActivePaneStatus();
  renderMachineList();
}

function attachPaneEvents(pane) {
  pane.cardEl.addEventListener("click", () => {
    focusPane(pane.paneId);
  });

  pane.acquireBtn.addEventListener("click", () => {
    const someoneElseControls = pane.controllerClientId && pane.controllerClientId !== state.clientId;
    if (someoneElseControls) {
      const confirmed = confirm(`该终端正被其他客户端控制。\n\n点击「确定」将强制接管，断开当前控制者。\n点击「取消」放弃接管。`);
      if (!confirmed) {
        return;
      }
    }
    sendMessage("web.acquire_control", {
      machineId: pane.machineId,
      sessionId: pane.sessionId,
      force: someoneElseControls
    });
    setNotice(`正在接管 ${pane.sessionId}...`);
  });

  pane.releaseBtn.addEventListener("click", () => {
    sendMessage("web.release_control", {
      machineId: pane.machineId,
      sessionId: pane.sessionId
    });
    setNotice(`已释放 ${pane.sessionId}`);
  });

  pane.closeBtn.addEventListener("click", () => {
    const confirmed = window.confirm(`关闭会话 ${pane.session?.title ?? pane.sessionId}？`);
    if (!confirmed) {
      return;
    }

    sendMessage("web.close_session", {
      machineId: pane.machineId,
      sessionId: pane.sessionId
    });
    setNotice(`正在关闭 ${pane.sessionId}...`);
  });

  pane.removeBtn.addEventListener("click", () => {
    removePane(pane.paneId);
  });

  pane.historyBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    if (!pane.historyState.hasMore && !pane.historyModalState.initialized) {
      setNotice("当前没有可加载的更多历史");
      syncPaneHistoryUi(pane);
      return;
    }

    openHistoryModal(pane);
  });

  pane.promoteBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    if (movePaneToFront(pane.paneId)) {
      setNotice(`已将 ${pane.session?.title ?? pane.sessionId} 置于最前`);
    }
  });

  pane.noteBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    pane.noteState.panelOpen = !pane.noteState.panelOpen;
    if (pane.noteState.panelOpen && !pane.noteState.loaded) {
      requestPaneNoteLoad(pane);
    }
    syncPaneNoteUi(pane);
  });

  pane.shareBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    void createSessionShare(pane);
  });

  pane.noteRefreshBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    requestPaneNoteLoad(pane);
  });

  pane.noteSaveBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    pane.noteState.dirty = true;
    savePaneNoteNow(pane);
  });

  pane.noteCloseBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    pane.noteState.panelOpen = false;
    syncPaneNoteUi(pane);
  });

  pane.noteEditorEl.addEventListener("input", () => {
    pane.noteState.dirty = true;
    pane.noteState.content = pane.noteEditorEl.value;
    syncPaneNoteUi(pane);
    schedulePaneNoteSave(pane);
  });

  pane.term.onData((data) => {
    if (pane.controllerClientId !== state.clientId) {
      return;
    }

    sendSessionInput(pane, data);
  });

  pane.term.textarea?.addEventListener("focus", () => {
    focusPane(pane.paneId);
  });
}

function createPaneElements(machineId, sessionId) {
  const paneId = makePaneId(machineId, sessionId);
  const cardEl = document.createElement("article");
  cardEl.className = "terminal-card";
  cardEl.innerHTML = `
    <header class="terminal-card-header">
      <div class="pane-heading">
        <div class="pane-title-row">
          <h3 class="pane-title" title="${sessionId}">${sessionId}</h3>
          <button class="ghost pane-promote" type="button" title="置顶">置顶</button>
          <span class="pane-session-state" data-state="unknown">未知</span>
          <span class="pane-mode" data-state="readonly">只读</span>
        </div>
        <p class="pane-meta">等待初始化</p>
      </div>
      <div class="pane-actions">
        <button class="ghost pane-acquire" type="button">接管</button>
        <button class="ghost pane-release" type="button">释放</button>
        <button class="ghost pane-remove" type="button" title="移除">
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
            <line x1="2" y1="2" x2="10" y2="10"/>
            <line x1="10" y1="2" x2="2" y2="10"/>
          </svg>
        </button>
        <div class="pane-more-wrapper">
          <button class="ghost pane-more-btn" type="button" title="更多">
            <svg width="10" height="10" viewBox="0 0 10 10" fill="currentColor">
              <circle cx="2" cy="5" r="1.2"/>
              <circle cx="5" cy="5" r="1.2"/>
              <circle cx="8" cy="5" r="1.2"/>
            </svg>
          </button>
          <div class="pane-actions-popup">
            <button class="ghost pane-note-toggle" type="button">笔记</button>
            <button class="ghost pane-share" type="button">分享</button>
            <button class="ghost pane-history" type="button" hidden>历史</button>
            <button class="ghost pane-close danger" type="button">关闭会话</button>
          </div>
        </div>
      </div>
    </header>
    <div class="terminal-shell">
      <div class="terminal-loading">
        <div class="terminal-loading-spinner"></div>
        <p class="terminal-loading-text">正在加载终端内容...</p>
      </div>
      <div class="terminal-viewport"></div>
    </div>
    <section class="pane-note-panel" hidden>
      <div class="pane-note-panel-header">
        <strong>想法记录</strong>
        <div class="pane-note-panel-actions">
          <button class="ghost pane-note-refresh" type="button">刷新</button>
          <button class="ghost pane-note-save" type="button">保存</button>
          <button class="ghost pane-note-close" type="button">关闭</button>
        </div>
      </div>
      <textarea class="pane-note-editor" rows="10" placeholder="记录当前终端的想法、步骤或待办。"></textarea>
      <p class="pane-note-status">未加载</p>
      <div class="pane-note-history"></div>
      <pre class="pane-note-history-preview">点击下方历史条目可查看较早记录。</pre>
    </section>
  `;

  const viewportEl = cardEl.querySelector(".terminal-viewport");
  const term = new window.Terminal({
    convertEol: false,
    cursorBlink: true,
    fontFamily: '"Cascadia Mono", "JetBrains Mono", Consolas, monospace',
    fontSize: 13,
    lineHeight: 1.2,
    rows: DEFAULT_SESSION_ROWS,
    cols: DEFAULT_SESSION_COLS,
    theme: {
      background: "#07131f",
      foreground: "#dce8f7",
      cursor: "#6ee7d8",
      selectionBackground: "rgba(56, 189, 248, 0.28)"
    }
  });
  const fitAddon = window.FitAddon?.FitAddon ? new window.FitAddon.FitAddon() : null;
  if (fitAddon) {
    term.loadAddon(fitAddon);
  }
  term.open(viewportEl);

  viewportEl.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    const isController = pane.controllerClientId === state.clientId;
    if (term.hasSelection()) {
      const selectedText = term.getSelection();
      if (selectedText) {
        if (navigator.clipboard?.writeText) {
          navigator.clipboard.writeText(selectedText).catch(() => {});
        }
        term.clearSelection();
        return;
      }
    }
    if (!isController) {
      return;
    }
    const doPaste = (text) => {
      if (!text || !text.trim()) {
        return;
      }
      const lines = text.split(/\r?\n/);
      const inputData = lines.join("\r\n");
      sendSessionInput(pane, inputData);
    };
    if (navigator.clipboard?.readText) {
      navigator.clipboard.readText().then(doPaste).catch(() => {});
    }
  });

  const pane = {
    paneId,
    machineId,
    sessionId,
    session: null,
    controllerClientId: null,
    historyState: createPaneHistoryState(),
    historyModalState: createPaneHistoryModalState(),
    noteState: createPaneNoteState(),
    cardEl,
    term,
    fitAddon,
    titleEl: cardEl.querySelector(".pane-title"),
    sessionStateEl: cardEl.querySelector(".pane-session-state"),
    metaEl: cardEl.querySelector(".pane-meta"),
    modeEl: cardEl.querySelector(".pane-mode"),
    noteBtn: cardEl.querySelector(".pane-note-toggle"),
    shareBtn: cardEl.querySelector(".pane-share"),
    historyBtn: cardEl.querySelector(".pane-history"),
    acquireBtn: cardEl.querySelector(".pane-acquire"),
    releaseBtn: cardEl.querySelector(".pane-release"),
    closeBtn: cardEl.querySelector(".pane-close"),
    removeBtn: cardEl.querySelector(".pane-remove"),
    promoteBtn: cardEl.querySelector(".pane-promote"),
    moreBtn: cardEl.querySelector(".pane-more-btn"),
    popupEl: cardEl.querySelector(".pane-actions-popup"),
    notePanelEl: cardEl.querySelector(".pane-note-panel"),
    noteRefreshBtn: cardEl.querySelector(".pane-note-refresh"),
    noteSaveBtn: cardEl.querySelector(".pane-note-save"),
    noteCloseBtn: cardEl.querySelector(".pane-note-close"),
    noteEditorEl: cardEl.querySelector(".pane-note-editor"),
    noteStatusEl: cardEl.querySelector(".pane-note-status"),
    noteHistoryEl: cardEl.querySelector(".pane-note-history"),
    noteHistoryPreviewEl: cardEl.querySelector(".pane-note-history-preview"),
    loadingEl: cardEl.querySelector(".terminal-loading"),
    loadingTextEl: cardEl.querySelector(".terminal-loading-text"),
    initRetryTimer: null,
    initRetryCount: 0,
    fitQueued: false,
    initialFitDone: false,
    pendingResizeNotify: false,
    pendingInitText: null
  };

  pane.resizeObserver = new ResizeObserver(() => {
    schedulePaneFit(pane);
  });
  pane.resizeObserver.observe(viewportEl);

  attachPaneEvents(pane);
  syncPaneHistoryUi(pane);
  syncPaneNoteUi(pane);
  schedulePaneFit(pane, {
    notify: false
  });
  return pane;
}

function openSessionPane(machineId, sessionId, { silent = false } = {}) {
  const paneId = makePaneId(machineId, sessionId);
  const existing = state.openPanes.get(paneId);
  if (existing) {
    focusPane(existing.paneId);
    schedulePaneFit(existing, {
      notify: false
    });
    if (!existing.historyState.initialized) {
      subscribePane(existing);
    }
    return existing;
  }

  if (state.openPanes.size >= MAX_OPEN_PANES) {
    if (!silent) {
      setNotice(`最多同时展示 ${MAX_OPEN_PANES} 个终端，请先移除一个面板。`);
    }
    return null;
  }

  const pane = createPaneElements(machineId, sessionId);
  state.openPanes.set(paneId, pane);
  movePaneToFront(paneId);
  updateTerminalGridState();
  focusPane(paneId);
  renderMachineList();
  updateWorkspaceMeta();

  subscribePane(pane);

  return pane;
}

function syncOpenPanesWithRegistry() {
  for (const pane of state.openPanes.values()) {
    const session = findSession(pane.machineId, pane.sessionId);
    if (session) {
      pane.session = session;
      pane.controllerClientId = session.controllerClientId ?? null;
    } else if (pane.session) {
      pane.controllerClientId = null;
      if (!["closed", "exited"].includes(pane.session.status)) {
        pane.session = {
          ...pane.session,
          status: "missing"
        };
      }
    }

    renderPane(pane);
  }
}

function resubscribeOpenPanes() {
  for (const pane of state.openPanes.values()) {
    subscribePane(pane);
  }
}

function handleMessage(message) {
  switch (message.type) {
    case "server.web.connected":
      state.clientId = message.clientId;
      updateActivePaneStatus();
      return;

    case "server.registry.snapshot":
      applyRegistrySnapshot(message.machines ?? []);
      return;

    case "server.agent.connection":
      state.remoteAgent = message;
      updateRemoteConnectionUi();
      updateWorkspaceMeta();
      return;

    case "server.session.created":
      if (message.machineId && message.session?.sessionId) {
        const pane = openSessionPane(message.machineId, message.session.sessionId, {
          silent: true
        });
        if (pane && message.sessionKey) {
          pane.sessionKey = message.sessionKey;
        }
        setNotice(
          pane
            ? `已创建 ${message.session.title || message.session.sessionId}`
            : `已创建 ${message.session.title || message.session.sessionId}，当前最多同时展示 ${MAX_OPEN_PANES} 个终端`
        );
      }
      return;

    case "server.session.init": {
      const pane = openSessionPane(message.machineId, message.session.sessionId, {
        silent: true
      });
      if (!pane) {
        return;
      }
      pane.session = message.session;
      pane.controllerClientId = message.session.controllerClientId ?? null;
      pane.sessionKey = message.sessionKey ?? null;
      applyPaneHistorySnapshot(pane, message.history, message.historyInfo);
      pane.historyModalState = {
        ...createPaneHistoryModalState(),
        startChunkId: Number.isFinite(Number(message.historyInfo?.startChunkId))
          ? Number(message.historyInfo.startChunkId)
          : null,
        hasMore: message.historyInfo?.hasMore === true
      };
      renderPane(pane);
      schedulePaneFit(pane);
      updateWorkspaceMeta();
      updateActivePaneStatus();
      return;
    }

    case "server.session.key": {
      // sessionKey was created after initial subscription, update the pane
      const pane = state.openPanes.get(makePaneId(message.machineId, message.sessionId));
      if (pane && message.sessionKey) {
        pane.sessionKey = message.sessionKey;
        console.log(`[Browser] server.session.key: sessionKey updated for ${message.machineId}/${message.sessionId}`);
      }
      return;
    }

    case "server.session.output": {
      const pane = state.openPanes.get(makePaneId(message.machineId, message.sessionId));
      if (pane) {
        const processOutput = async () => {
          let data = message.data ?? "";
          console.log(`[Browser] server.session.output: encrypted=${message.encrypted}, pane.sessionKey=${pane.sessionKey ? "present" : "MISSING"}, iv=${message.iv ? "present" : "MISSING"}`);
          console.log(`[Browser] crypto check: globalThis.crypto=${typeof globalThis.crypto}, subtle=${globalThis.crypto?.subtle ? "present" : "undefined"}, self.crypto=${typeof self.crypto}, subtle=${self.crypto?.subtle ? "present" : "undefined"}`);
          if (message.encrypted && pane.sessionKey && message.iv && message.data) {
            try {
              data = await decryptData(message.data, message.iv, pane.sessionKey);
            } catch (err) {
              console.error("failed to decrypt session output:", err.message);
            }
          }
          writeOutputToTerminal(pane, data);
          pane.historyState.initialized = true;
          pane.historyState.loadingInit = false;
          clearPaneInitRetry(pane, {
            resetCount: true
          });
          syncPaneHistoryUi(pane);
          renderPane(pane);
        };
        processOutput();
      }
      return;
    }

    case "server.session.history": {
      const pane = state.openPanes.get(makePaneId(message.machineId, message.sessionId));
      if (!pane) {
        return;
      }

      pane.historyModalState.loading = false;
      pane.historyModalState.initialized = true;
      pane.historyModalState.text = `${message.history || ""}${pane.historyModalState.text || ""}`;
      pane.historyModalState.startChunkId = Number.isFinite(Number(message.historyInfo?.startChunkId))
        ? Number(message.historyInfo.startChunkId)
        : pane.historyModalState.startChunkId;
      pane.historyModalState.hasMore = message.historyInfo?.hasMore === true;
      syncPaneHistoryUi(pane);
      syncHistoryModalUi();
      return;
    }

    case "server.session.meta": {
      const pane = state.openPanes.get(makePaneId(message.machineId, message.session.sessionId));
      if (!pane) {
        return;
      }

      pane.session = message.session;
      pane.controllerClientId = message.session.controllerClientId ?? pane.controllerClientId;
      renderPane(pane);
      updateActivePaneStatus();
      schedulePaneFit(pane, {
        notify: false
      });
      return;
    }

    case "server.session.control": {
      const pane = state.openPanes.get(makePaneId(message.machineId, message.sessionId));
      if (pane) {
        pane.controllerClientId = message.controllerClientId ?? null;
        renderPane(pane);
        if (pane.controllerClientId === state.clientId) {
          schedulePaneFit(pane);
        }
      }
      renderMachineList();
      updateActivePaneStatus();
      return;
    }

    case "server.session.exit": {
      const pane = state.openPanes.get(makePaneId(message.machineId, message.sessionId));
      if (!pane) {
        return;
      }

      const reasonText = message.reason === "closed" ? "已关闭" : "已退出";
      const exitLine = `\r\n\r\n[session ${reasonText}: code=${message.exitCode ?? "null"}]\r\n`;
      writeOutputToTerminal(pane, exitLine);
      pane.historyState.initialized = true;
      pane.historyState.loadingInit = false;
      clearPaneInitRetry(pane, {
        resetCount: true
      });
      syncPaneHistoryUi(pane);
      if (pane.session) {
        pane.session = {
          ...pane.session,
          status: message.reason === "closed" ? "closed" : "exited",
          exitCode: message.exitCode ?? null
        };
        pane.controllerClientId = null;
        renderPane(pane);
      }
      setNotice(`会话 ${message.sessionId} ${reasonText}`);
      return;
    }

    case "server.note.state": {
      const pane = state.openPanes.get(makePaneId(message.machineId, message.sessionId));
      if (!pane) {
        return;
      }

      applyPaneNoteSnapshot(pane, message);
      return;
    }

    case "server.note.history": {
      const pane = state.openPanes.get(makePaneId(message.machineId, message.sessionId));
      if (!pane) {
        return;
      }

      applyPaneNoteHistory(pane, message);
      return;
    }

    case "server.error":
      setNotice(message.message);
      if (!isLocalMode()) {
        authStatusInlineEl.textContent = message.message;
      }
      if (message.code === "DEVICE_DELETED") {
        showReAuthPrompt("设备已被删除，请重新登录");
      }
      return;

    case "server.control_lost":
      setNotice(`已失去 ${message.sessionId} 的控制权：${message.reason || "被其他客户端接管"}`);
      return;

    default:
      console.warn("unknown server message", message);
  }
}

function disconnectWebSocket({ intentional = true } = {}) {
  if (state.reconnectTimer) {
    clearTimeout(state.reconnectTimer);
    state.reconnectTimer = null;
  }

  if (state.autoReconnectTimer) {
    clearInterval(state.autoReconnectTimer);
    state.autoReconnectTimer = null;
  }

  stopHeartbeat();

  if (state.ws) {
    state.suppressReconnect = intentional;
    state.ws.intentionalClose = intentional;
    state.ws.close();
    state.ws = null;
  }

  resetPanePendingLoads();
}

function startHeartbeat() {
  stopHeartbeat();
  if (!isLocalMode()) {
    state.heartbeatTimer = window.setInterval(() => {
      sendMessage("web.heartbeat", {
        now: new Date().toISOString()
      });
    }, HEARTBEAT_INTERVAL_MS);
  }
}

function stopHeartbeat() {
  if (state.heartbeatTimer) {
    clearInterval(state.heartbeatTimer);
    state.heartbeatTimer = null;
  }
}

async function refreshAuthStatus() {
  if (isLocalMode()) {
    state.auth.session = {
      authenticated: true,
      email: "本机直连"
    };
    state.auth.authConfigured = true;
    updateAuthUi();
    updateWorkspaceMeta();
    return state.auth.session;
  }

  if (!state.auth.token) {
    state.auth.session = null;
    updateAuthUi();
    updateWorkspaceMeta();
    return null;
  }

  try {
    const result = await fetchJson("/api/auth/status");
    state.auth.authConfigured = result.authConfigured === true;
    if (result.authenticated) {
      state.auth.session = result;
      setStoredToken(state.auth.token, result.expiresAt ?? "");
      setStoredEmail(result.email);
      setStoredChannelSecret(result.channelSecret ?? "");
      updateAuthUi();
      updateWorkspaceMeta();
      return result;
    }
  } catch (error) {
    setNotice(error.message);
  }

  setStoredToken("");
  state.auth.session = null;
  updateAuthUi();
  updateWorkspaceMeta();
  return null;
}

function connect() {
  const canConnectRemote = isLocalMode() || state.auth.token || uiConfig.devBypassAuth;
  if (!canConnectRemote) {
    return;
  }

  disconnectWebSocket();
  setConnectionStatus(isLocalMode() ? "本地界面连接中" : "远端工作台连接中", "pending");

  const wsUrl = new URL(getWebSocketUrl());
  if (!isLocalMode()) {
    if (state.auth.token) {
      wsUrl.searchParams.set("access_token", state.auth.token);
    }
    if (supportsSecureTransport()) {
      wsUrl.searchParams.set("secure", "1");
    }
  }

  const ws = new WebSocket(wsUrl);
  ws.intentionalClose = false;
  state.ws = ws;
  state.suppressReconnect = false;

  ws.addEventListener("open", () => {
    setConnectionStatus(isLocalMode() ? "本地界面已连接" : "远端工作台已连接", "connected");
    setNotice(isLocalMode() ? "本地 agent 已连接" : "远端工作台已连接");
    resubscribeOpenPanes();
    updateRemoteConnectionUi();
    startHeartbeat();
  });

  ws.addEventListener("close", async () => {
    if (ws.intentionalClose || state.suppressReconnect) {
      state.suppressReconnect = false;
      return;
    }

    setConnectionStatus(isLocalMode() ? "本地界面已断开" : "远端工作台已断开", "offline");

    if (isLocalMode()) {
      setNotice("本地界面连接丢失，正在重连...");
      scheduleReconnect(1200);
      return;
    }

    const authSession = await refreshAuthStatus();
    if (!authSession) {
      scheduleAutoReconnect();
      return;
    }

    setNotice("连接中断，正在重连...");
    scheduleReconnect(2000);
  });

  function scheduleReconnect(delayMs) {
    if (state.reconnectTimer) {
      clearTimeout(state.reconnectTimer);
    }
    state.reconnectTimer = window.setTimeout(() => {
      state.reconnectTimer = null;
      connect();
    }, delayMs);
    scheduleAutoReconnect();
  }

  function scheduleAutoReconnect() {
    if (!AUTO_RECONNECT_ENABLED) {
      return;
    }
    if (state.autoReconnectTimer) {
      return;
    }
    state.autoReconnectTimer = window.setInterval(() => {
      if (state.ws && (state.ws.readyState === WebSocket.OPEN || state.ws.readyState === WebSocket.CONNECTING)) {
        return;
      }
      if (state.suppressReconnect) {
        return;
      }
      setNotice("自动重连中...");
      connect();
    }, AUTO_RECONNECT_INTERVAL_MS);
  }

  ws.addEventListener("message", (event) => {
    Promise.resolve(decodeMessage(event.data, getWebSocketTransport()))
      .then((message) => {
        if (message) {
          handleMessage(message);
        }
      })
      .catch(() => {});
  });
}

requestCodeForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (isLocalMode()) {
    return;
  }

  try {
    const email = authEmailEl.value.trim();
    setStoredEmail(email);
    await fetchJson("/api/auth/request-code", {
      method: "POST",
      body: {
        email
      },
      auth: false
    });
    authStatusInlineEl.textContent = "验证码已发送";
    setNotice("验证码已发送");
  } catch (error) {
    authStatusInlineEl.textContent = error.message;
    setNotice(error.message);
  }
});

verifyCodeForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (isLocalMode()) {
    return;
  }

  try {
    const result = await fetchJson("/api/auth/verify", {
      method: "POST",
      body: {
        email: authEmailEl.value.trim(),
        code: authCodeEl.value.trim()
      },
      auth: false
    });
    setStoredToken(result.token, result.session?.expiresAt ?? "");
    state.auth.session = result.session;
    setStoredEmail(result.session?.email ?? authEmailEl.value.trim());
    setStoredChannelSecret(result.session?.channelSecret ?? "");
    state.auth.authConfigured = true;
    updateAuthUi();
    updateWorkspaceMeta();
    await fetchRegistrySnapshot({
      quiet: true
    });
    connect();
    setNotice("登录成功");
  } catch (error) {
    authStatusInlineEl.textContent = error.message;
    setNotice(error.message);
  }
});

logoutButton.addEventListener("click", async () => {
  if (isLocalMode()) {
    return;
  }

  try {
    await fetchJson("/api/auth/logout", {
      method: "POST"
    });
  } catch {
    // Ignore logout transport failures and clear local state anyway.
  }

  disconnectWebSocket();
  setStoredToken("");
  setStoredChannelSecret("");
  state.auth.session = null;
  state.machines = [];
  state.clientId = null;
  updateAuthUi();
  updateWorkspaceMeta();
  renderAgentSelectors();
  renderMachineList();
  setConnectionStatus("未连接", "neutral");
  setNotice("已退出登录");
});

createSessionForm.addEventListener("submit", (event) => {
  event.preventDefault();

  if (isRemoteAuthRequired()) {
    setNotice(getRemoteAuthHintText("创建会话"));
    authEmailEl.focus();
    return;
  }

  const machineId = isLocalMode() ? uiConfig.machineId : newSessionMachineEl.value;
  if (!machineId) {
    setNotice("当前没有可用设备");
    return;
  }

  const shell = newSessionShellEl.value.trim() || suggestShellForMachine(machineId);
  const session = {
    title: newSessionTitleEl.value.trim() || "未命名会话",
    shell,
    cwd: newSessionCwdEl.value.trim() || suggestCwdForMachine(machineId),
    cols: parseDimension(newSessionColsEl.value, DEFAULT_SESSION_COLS),
    rows: parseDimension(newSessionRowsEl.value, DEFAULT_SESSION_ROWS),
    args: buildDefaultArgs(shell),
    restartOnExit: true
  };

  if (
    !sendMessage("web.create_session", {
      machineId,
      session
    })
  ) {
    setNotice("当前连接不可用");
    return;
  }

  setNotice(`正在创建 ${session.title}...`);
});

newSessionMachineEl.addEventListener("change", () => {
  syncCreateFormDefaults({
    forceShell: true,
    forceCwd: true
  });
});

agentFilterEl.addEventListener("change", () => {
  state.filterMachineId = agentFilterEl.value;
  renderMachineList();
});

function toggleWorkspaceHeader() {
  state.ui.workspaceHeaderCollapsed = !state.ui.workspaceHeaderCollapsed;
  applyWorkspaceHeaderState();
}

workspaceHeaderToggleBtn.addEventListener("click", () => {
  toggleWorkspaceHeader();
});

workspaceBrandEl.addEventListener("click", () => {
  toggleWorkspaceHeader();
});

workspaceBrandEl.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" && event.key !== " ") {
    return;
  }

  event.preventDefault();
  toggleWorkspaceHeader();
});

sidebarToggleBtn.addEventListener("click", () => {
  state.ui.sidebarCollapsed = !state.ui.sidebarCollapsed;
  applySidebarState();
});

for (const toggleBtn of document.querySelectorAll("[data-section-toggle]")) {
  toggleBtn.addEventListener("click", () => {
    const sectionName = toggleBtn.dataset.sectionToggle;
    state.ui.sections[sectionName] = !state.ui.sections[sectionName];
    persistSectionState();
    applySidebarState();
  });
}

shortcutBarEl.addEventListener("click", (event) => {
  const target = event.target.closest("button[data-shortcut]");
  if (!target) {
    return;
  }

  const pane = state.activePaneId ? state.openPanes.get(state.activePaneId) : null;
  if (!pane) {
    setNotice("当前没有激活终端");
    return;
  }

  if (pane.controllerClientId !== state.clientId) {
    setNotice("当前终端是只读模式");
    return;
  }

  const sequence = SHORTCUT_SEQUENCES[target.dataset.shortcut];
  if (!sequence) {
    return;
  }

  sendSessionInput(pane, sequence);
  pane.term.focus();
});

agentReconnectButton.addEventListener("click", () => {
  if (!isLocalMode()) {
    return;
  }

  if (!sendMessage("web.agent.reconnect")) {
    setNotice("当前无法向本地 agent 发送重连指令");
    return;
  }

  setNotice("已请求立即重连服务端");
});

for (const button of authFocusButtons) {
  button.addEventListener("click", () => {
    if (isLocalMode()) {
      return;
    }

    authEmailEl.focus();
    setNotice(getRemoteAuthHintText("查看 Agent 和会话"));
  });
}

// Settings page (fullscreen + tabs)
function openSettingsModal() {
  settingsPageEl.hidden = false;
  loadSettings();
  // Activate first tab
  activateSettingsTab("general");
}

function closeSettingsModal() {
  settingsPageEl.hidden = true;
  settingsMessageEl.hidden = true;
}

function activateSettingsTab(tabId) {
  document.querySelectorAll(".settings-tab").forEach((tab) => {
    const isActive = tab.dataset.tab === tabId;
    tab.classList.toggle("active", isActive);
    tab.setAttribute("aria-selected", String(isActive));
  });
  document.querySelectorAll(".settings-panel").forEach((panel) => {
    panel.hidden = panel.id !== `tab-${tabId}`;
  });
  // 切换标签时加载对应数据
  if (tabId === "account") {
    loadAccountInfo();
  } else if (tabId === "devices") {
    loadDevicesList();
  }
}

async function loadSettings() {
  if (!isLocalMode()) {
    return;
  }
  try {
    const res = await fetch("/api/config");
    if (!res.ok) {
      return;
    }
    const cfg = await res.json();
    // 通用
    settingsServerUrlEl.value = cfg.server?.url ?? "";
    settingsDeviceNameEl.value = cfg.machine?.displayName ?? "";
    // 界面
    settingsMaxPanesEl.value = cfg.ui?.maxOpenPanes ?? 4;
    settingsColsEl.value = cfg.sessionDefaults?.cols ?? 140;
    settingsRowsEl.value = cfg.sessionDefaults?.rows ?? 40;
    // 认证模式
    const authMode = cfg.auth?.mode ?? "auto";
    settingsAuthModeEl.value = authMode;
    // 显示/隐藏凭证和邮箱区域
    const needsCredentials = ["auto", "bootstrap"].includes(authMode);
    const needsEmail = authMode === "otp";
    authCredentialsSectionEl.hidden = !needsCredentials;
    authEmailSectionEl.hidden = !needsEmail;
    // 认证凭证
    settingsBootstrapSecretEl.value = cfg.identity?.bootstrapSecret ?? "";
    settingsDeviceTokenEl.value = cfg.identity?.deviceToken ?? "";
    settingsMessageSecretEl.value = cfg.identity?.messageSecret ?? "";
    settingsMessageSecretEnabledEl.value = String(cfg.identity?.messageSecretEnabled !== false);
    // 邮箱
    settingsUserEmailEl.value = cfg.user?.email ?? "";
    // 高级
    settingsHeartbeatEl.value = cfg.heartbeatMs ?? 15000;
    settingsReconnectDelayEl.value = cfg.reconnectDelayMs ?? 3000;
    settingsMaxReconnectDelayEl.value = cfg.maxReconnectDelayMs ?? 30000;
    settingsMaxReconnectAttemptsEl.value = cfg.maxReconnectAttempts ?? 8;
    settingsHistoryLimitEl.value = cfg.historyLimitBytes ?? 5242880;
    // 历史
    settingsHistoryPreviewEl.value = cfg.historyPreviewBytes ?? 65536;
    settingsHistoryPageEl.value = cfg.historyPageBytes ?? 131072;
    settingsNotesInlineMaxEl.value = cfg.notes?.inlineMaxBytes ?? 8192;
    settingsNotesInlineLinesEl.value = cfg.notes?.inlineMaxLines ?? 120;
    settingsNotesMaxHistoryEl.value = cfg.notes?.maxHistoryEntries ?? 100;
  } catch {
    // ignore
  }
}

async function loadAccountInfo() {
  if (isLocalMode()) {
    // 本地模式不显示账户信息
    accountEmailEl.textContent = "本机直连";
    accountStatusEl.textContent = "N/A";
    accountCreatedEl.textContent = "N/A";
    accountExpiresEl.textContent = "N/A";
    accountEncryptedEl.textContent = "N/A";
    return;
  }
  try {
    const res = await fetchJson("/api/me");
    if (res.user) {
      accountEmailEl.textContent = res.user.email || "-";
      accountStatusEl.textContent = res.user.enabled !== false ? "正常" : "已禁用";
      accountCreatedEl.textContent = res.user.createdAt ? new Date(res.user.createdAt).toLocaleString() : "-";
    }
    if (res.session) {
      accountExpiresEl.textContent = res.session.expiresAt ? new Date(res.session.expiresAt).toLocaleString() : "-";
      accountEncryptedEl.textContent = res.session.channelSecret ? "已启用" : "未启用";
    }
  } catch (e) {
    accountEmailEl.textContent = "加载失败";
  }
}

async function loadDevicesList() {
  if (isLocalMode()) {
    // 本地模式不显示设备列表
    devicesListEl.innerHTML = '<div class="device-empty">本地模式不支持设备管理</div>';
    return;
  }
  devicesListEl.innerHTML = '<div class="devices-loading">加载中...</div>';
  try {
    const res = await fetchJson("/api/devices");
    const devices = res.devices || [];
    if (devices.length === 0) {
      devicesListEl.innerHTML = '<div class="device-empty">暂无已注册的设备</div>';
      return;
    }
    devicesListEl.innerHTML = "";
    for (const device of devices) {
      const isOnline = device.online === true;
      const item = document.createElement("div");
      item.className = `device-item${isOnline ? "" : " offline"}`;
      item.innerHTML = `
        <span class="device-status ${isOnline ? "online" : "offline"}"></span>
        <div class="device-info">
          <div class="device-name">${escapeHtml(device.displayName || device.machineId)}</div>
          <div class="device-meta">
            ${isOnline ? "在线" : "离线"} · ${escapeHtml(device.hostname || "-")} · ID: ${escapeHtml(device.machineId)}
          </div>
        </div>
        <div class="device-actions">
          <button class="device-delete-btn" data-machine-id="${escapeHtml(device.machineId)}" type="button">删除</button>
        </div>
      `;
      devicesListEl.appendChild(item);
    }
    // 绑定删除事件
    devicesListEl.querySelectorAll(".device-delete-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const machineId = btn.dataset.machineId;
        if (!confirm(`确定删除设备 "${btn.closest(".device-item").querySelector(".device-name").textContent}"？删除后该设备需重新注册。`)) {
          return;
        }
        try {
          await fetchJson(`/api/user/devices/${encodeURIComponent(machineId)}`, { method: "DELETE" });
          devicesMessageEl.textContent = "设备已删除";
          devicesMessageEl.className = "settings-message";
          devicesMessageEl.hidden = false;
          await loadDevicesList();
        } catch (e) {
          devicesMessageEl.textContent = "删除失败: " + e.message;
          devicesMessageEl.className = "settings-message error";
          devicesMessageEl.hidden = false;
        }
      });
    });
  } catch (e) {
    devicesListEl.innerHTML = `<div class="device-empty">加载失败: ${escapeHtml(e.message)}</div>`;
  }
}

function escapeHtml(text) {
  const div = document.createElement("div");
  div.textContent = text;
  return div.innerHTML;
}

async function saveSettings(e) {
  e.preventDefault();
  if (!isLocalMode()) {
    return;
  }
  const payload = {
    server: {
      url: settingsServerUrlEl.value.trim()
    },
    machine: {
      displayName: settingsDeviceNameEl.value.trim()
    },
    auth: {
      mode: settingsAuthModeEl.value
    },
    identity: {
      bootstrapSecret: settingsBootstrapSecretEl.value,
      deviceToken: settingsDeviceTokenEl.value,
      messageSecretEnabled: settingsMessageSecretEnabledEl.value === "true",
      messageSecret: settingsMessageSecretEl.value
    },
    user: {
      email: settingsUserEmailEl.value.trim()
    },
    sessionDefaults: {
      cols: Number(settingsColsEl.value) || 140,
      rows: Number(settingsRowsEl.value) || 40
    },
    ui: {
      maxOpenPanes: Number(settingsMaxPanesEl.value) || 4
    },
    heartbeatMs: Number(settingsHeartbeatEl.value) || 15000,
    reconnectDelayMs: Number(settingsReconnectDelayEl.value) || 3000,
    maxReconnectDelayMs: Number(settingsMaxReconnectDelayEl.value) || 30000,
    maxReconnectAttempts: Number(settingsMaxReconnectAttemptsEl.value) || 8,
    historyLimitBytes: Number(settingsHistoryLimitEl.value) || 5242880,
    historyPreviewBytes: Number(settingsHistoryPreviewEl.value) || 65536,
    historyPageBytes: Number(settingsHistoryPageEl.value) || 131072,
    notes: {
      inlineMaxBytes: Number(settingsNotesInlineMaxEl.value) || 8192,
      inlineMaxLines: Number(settingsNotesInlineLinesEl.value) || 120,
      maxHistoryEntries: Number(settingsNotesMaxHistoryEl.value) || 100
    }
  };
  try {
    const res = await fetch("/api/config", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload)
    });
    const result = await res.json();
    if (res.ok) {
      settingsMessageEl.textContent = result.message || "已保存";
      settingsMessageEl.className = "settings-message";
      settingsMessageEl.hidden = false;
      setNotice("设置已保存");
    } else {
      settingsMessageEl.textContent = result.error || "保存失败";
      settingsMessageEl.className = "settings-message error";
      settingsMessageEl.hidden = false;
    }
  } catch (err) {
    settingsMessageEl.textContent = "保存失败: " + err.message;
    settingsMessageEl.className = "settings-message error";
    settingsMessageEl.hidden = false;
  }
}

async function applyConfig() {
  if (!isLocalMode()) return;
  try {
    const res = await fetch("/api/config/reload", { method: "POST" });
    const result = await res.json();
    if (res.ok) {
      setNotice("配置已重载，正在重新连接...");
      closeSettingsModal();
    } else {
      setNotice("配置重载失败: " + (result.error || "未知错误"));
    }
  } catch (err) {
    setNotice("配置重载失败: " + err.message);
  }
}

document.getElementById("settings-button").addEventListener("click", openSettingsModal);
settingsBackBtnEl.addEventListener("click", closeSettingsModal);
settingsFormEl.addEventListener("submit", saveSettings);
document.getElementById("settings-apply")?.addEventListener("click", applyConfig);
settingsAuthModeEl.addEventListener("change", () => {
  const authMode = settingsAuthModeEl.value;
  const needsCredentials = ["auto", "bootstrap"].includes(authMode);
  const needsEmail = authMode === "otp";
  authCredentialsSectionEl.hidden = !needsCredentials;
  authEmailSectionEl.hidden = !needsEmail;
});

// Tab navigation
document.querySelectorAll(".settings-tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    activateSettingsTab(tab.dataset.tab);
  });
});

// Password visibility toggle
document.querySelectorAll(".input-toggle").forEach((btn) => {
  btn.addEventListener("click", () => {
    const targetId = btn.dataset.target;
    const input = document.getElementById(targetId);
    if (!input) return;
    const isPassword = input.type === "password";
    input.type = isPassword ? "text" : "password";
    btn.querySelector(".icon-eye-open").hidden = isPassword;
    btn.querySelector(".icon-eye-closed").hidden = !isPassword;
  });
});

// Fullscreen
document.getElementById("fullscreen-enter").addEventListener("click", () => {
  appEl.classList.add("fullscreen");
});

document.getElementById("fullscreen-exit").addEventListener("click", () => {
  appEl.classList.remove("fullscreen");
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && appEl.classList.contains("fullscreen")) {
    appEl.classList.remove("fullscreen");
  }
});

document.addEventListener("click", (e) => {
  for (const pane of state.openPanes.values()) {
    if (!pane.popupEl?.classList.contains("open")) {
      continue;
    }
    if (!pane.cardEl?.contains(e.target)) {
      pane.popupEl.classList.remove("open");
      pane.moreBtn.textContent = "⋯";
    }
  }
});

historyModalBackdropEl.addEventListener("click", () => {
  closeHistoryModal();
});

historyModalCloseEl.addEventListener("click", () => {
  closeHistoryModal();
});

historyModalMoreEl.addEventListener("click", () => {
  const pane = state.historyModal.paneId ? state.openPanes.get(state.historyModal.paneId) : null;
  if (!pane) {
    closeHistoryModal();
    return;
  }

  if (!requestMoreHistory(pane)) {
    setNotice("当前没有更早的历史可加载");
    syncHistoryModalUi();
  }
});

window.addEventListener("resize", () => {
  queuePaneFits();
});

// 初始化向导
const setupWizardEl = document.getElementById("setup-wizard");
const setupFormEl = document.getElementById("setup-form");
const setupServerUrlEl = document.getElementById("setup-server-url");
const setupAuthModeEl = document.getElementById("setup-auth-mode");
const setupBootstrapSectionEl = document.getElementById("setup-bootstrap-section");
const setupEmailSectionEl = document.getElementById("setup-email-section");
const setupBootstrapSecretEl = document.getElementById("setup-bootstrap-secret");
const setupEmailEl = document.getElementById("setup-email");
const setupDeviceNameEl = document.getElementById("setup-device-name");
const setupMessageSecretEnabledEl = document.getElementById("setup-message-secret-enabled");
const setupMessageSecretEl = document.getElementById("setup-message-secret");
const setupMessageEl = document.getElementById("setup-message");

function openSetupWizard(status) {
  // 填充当前配置
  setupServerUrlEl.value = "";
  setupBootstrapSecretEl.value = "";
  setupEmailEl.value = "";
  setupDeviceNameEl.value = "";
  setupMessageSecretEnabledEl.value = "false";
  setupMessageSecretEl.value = "";
  setupMessageEl.hidden = true;

  // 根据认证模式显示/隐藏相应字段
  updateSetupSections(setupAuthModeEl.value);

  // 显示向导
  setupWizardEl.hidden = false;
}

function closeSetupWizard() {
  setupWizardEl.hidden = true;
}

function updateSetupSections(authMode) {
  const needsCredentials = ["auto", "bootstrap"].includes(authMode);
  const needsEmail = authMode === "otp";
  setupBootstrapSectionEl.hidden = !needsCredentials;
  setupEmailSectionEl.hidden = !needsEmail;
}

setupAuthModeEl.addEventListener("change", () => {
  updateSetupSections(setupAuthModeEl.value);
});

setupFormEl.addEventListener("submit", async (e) => {
  e.preventDefault();

  const payload = {
    server: {
      url: setupServerUrlEl.value.trim()
    },
    auth: {
      mode: setupAuthModeEl.value
    },
    identity: {
      bootstrapSecret: setupBootstrapSecretEl.value,
      messageSecretEnabled: setupMessageSecretEnabledEl.value === "true",
      messageSecret: setupMessageSecretEl.value
    },
    user: {
      email: setupEmailEl.value.trim()
    },
    machine: {
      displayName: setupDeviceNameEl.value.trim()
    }
  };

  setupMessageEl.textContent = "正在保存...";
  setupMessageEl.className = "settings-message";
  setupMessageEl.hidden = false;

  try {
    const res = await fetch("/api/config", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload)
    });

    if (!res.ok) {
      const result = await res.json();
      throw new Error(result.error || "保存失败");
    }

    // 保存成功，触发重载
    setupMessageEl.textContent = "配置已保存，正在连接...";

    const reloadRes = await fetch("/api/config/reload", { method: "POST" });
    if (!reloadRes.ok) {
      throw new Error("配置保存成功但重载失败，请重启客户端");
    }

    closeSetupWizard();
    connect();
  } catch (err) {
    setupMessageEl.textContent = err.message;
    setupMessageEl.className = "settings-message error";
  }
});

async function init() {
  newSessionColsEl.value = String(DEFAULT_SESSION_COLS);
  newSessionRowsEl.value = String(DEFAULT_SESSION_ROWS);
  applySidebarState();
  applyWorkspaceHeaderState();
  renderAgentSelectors();
  renderMachineList();
  updateTerminalGridState();
  updateAuthUi();
  updateWorkspaceMeta();
  updateActivePaneStatus();
  updateRemoteConnectionUi();

  if (isLocalMode()) {
    // 检查配置是否完整
    try {
      const res = await fetch("/api/config/status");
      if (res.ok) {
        const status = await res.json();
        if (!status.configured) {
          // 配置不完整，显示初始化向导
          openSetupWizard(status);
          return;
        }
      }
    } catch (e) {
      console.warn("failed to check config status:", e.message);
    }
    connect();
    return;
  }

  const authSession = await refreshAuthStatus();
  if (authSession) {
    await fetchRegistrySnapshot({
      quiet: true
    });
    connect();
    return;
  }

  // In dev mode with bypass auth, we can connect without a token
  if (uiConfig.devBypassAuth) {
    connect();
    return;
  }

  try {
    const status = await fetchJson("/api/auth/status", {
      auth: false
    });
    state.auth.authConfigured = status.authConfigured === true;
    updateAuthUi();
    updateWorkspaceMeta();
    if (!status.authConfigured) {
      authStatusInlineEl.textContent = "服务端尚未配置邮箱验证码";
    }
  } catch (error) {
    authStatusInlineEl.textContent = error.message;
  }
}

init();
