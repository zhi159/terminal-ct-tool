import { decodeMessage, encodeMessage, supportsSecureTransport } from "./secure-channel.js";

const uiConfig = window.TCT_UI_CONFIG ?? {};
const STORAGE_KEYS = {
  token: "tct.auth.token",
  email: "tct.auth.email",
  tokenExpiresAt: "tct.auth.expires_at",
  channelSecret: "tct.auth.channel_secret"
};

const MAX_OPEN_PANES = Math.max(1, Math.min(4, Number(uiConfig.maxOpenPanes) || 4));
const HEARTBEAT_INTERVAL_MS = Number(uiConfig.heartbeatMs) || 30000;
const AUTO_RECONNECT_INTERVAL_MS = Number(uiConfig.autoReconnectIntervalMs) || 600000;
const AUTO_RECONNECT_ENABLED = uiConfig.autoReconnectEnabled !== false;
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
const DEFAULT_SESSION_COLS = Math.max(40, Number(uiConfig.defaultCols) || 140);
const DEFAULT_SESSION_ROWS = Math.max(20, Number(uiConfig.defaultRows) || 40);
const SESSION_INIT_RETRY_DELAY_MS = 1500;
const SESSION_INIT_RETRY_LIMIT = 2;
const textEncoder = new TextEncoder();

const PANEL_TITLES = {
  sessions: "会话",
  create: "新建",
  command: "命令",
  tabs: "标签"
};

const appEl = document.getElementById("app");
const connectionStatusEl = document.getElementById("connection-status");
const remoteConnectionStatusEl = document.getElementById("remote-connection-status");
const noticeStatusEl = document.getElementById("notice-status");
const activePaneStatusEl = document.getElementById("active-pane-status");
const workspaceAuthEl = document.getElementById("workspace-auth");
const requestCodeForm = document.getElementById("request-code-form");
const verifyCodeForm = document.getElementById("verify-code-form");
const authEmailEl = document.getElementById("auth-email");
const authCodeEl = document.getElementById("auth-code");
const authDropdownBtn = document.getElementById("auth-dropdown-btn");
const authEmailDisplayEl = document.getElementById("auth-email-display");
const authStatusBadgeEl = document.getElementById("auth-status-badge");
const authDropdownPanelEl = document.getElementById("auth-dropdown-panel");
const authDropdownEmailEl = document.getElementById("auth-dropdown-email");
const authDropdownMetaEl = document.getElementById("auth-dropdown-meta");
const logoutButton = document.getElementById("logout-button");
const historyModalBackdropEl = document.getElementById("history-modal-backdrop");
const historyModalEl = document.getElementById("history-modal");
const historyModalTitleEl = document.getElementById("history-modal-title");
const historyModalMetaEl = document.getElementById("history-modal-meta");
const historyModalContentEl = document.getElementById("history-modal-content");
const historyModalMoreEl = document.getElementById("history-modal-more");
const historyModalCloseEl = document.getElementById("history-modal-close");
const orientationBannerEl = document.getElementById("orientation-banner");
const landscapeLockButton = document.getElementById("landscape-lock-button");
const terminalStackEl = document.getElementById("terminal-stack");
const emptyTerminalEl = document.getElementById("empty-terminal");
const sheetBackdropEl = document.getElementById("sheet-backdrop");
const sheetEl = document.getElementById("mobile-sheet");
const sheetTitleEl = document.getElementById("sheet-title");
const sheetCloseBtn = document.getElementById("sheet-close");
const sheetBodyEl = sheetEl?.querySelector(".sheet-body");
const sessionsTriggerEl = document.getElementById("sessions-trigger");
const createTriggerEl = document.getElementById("create-trigger");
const commandTriggerEl = document.getElementById("command-trigger");
const tabsTriggerEl = document.getElementById("tabs-trigger");
const openTabListEl = document.getElementById("open-tab-list");
const terminalScrollHintEl = document.querySelector(".terminal-scroll-hint");
const scrollUpBtn = document.querySelector(".scroll-up");
const scrollDownBtn = document.querySelector(".scroll-down");
const sheetGrabberEl = sheetEl.querySelector(".sheet-grabber");
const sheetHeaderEl = sheetEl.querySelector(".sheet-header");
const panelNavButtons = [...document.querySelectorAll("[data-panel-open]")];
const topStatusSummaryEl = document.getElementById("top-status-summary");
const machineListEl = document.getElementById("machine-list");
const agentFilterFieldEl = document.getElementById("agent-filter-field");
const agentFilterEl = document.getElementById("agent-filter");
const sessionSearchEl = document.getElementById("session-search");
const sessionSearchSummaryEl = document.getElementById("session-search-summary");
const sessionSearchFieldEl = sessionSearchEl.closest(".stack-field");
const sessionsAuthHintEl = document.getElementById("sessions-auth-hint");
const sessionsAuthHintTextEl = document.getElementById("sessions-auth-hint-text");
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
const statusSummaryEl = document.getElementById("status-summary");
const commandInputEl = document.getElementById("command-input");
const focusTerminalButton = document.getElementById("focus-terminal-button");
const sendInputButton = document.getElementById("send-input-button");
const sendLineButton = document.getElementById("send-line-button");
const sendEnterButton = document.getElementById("send-enter-button");
const shortcutGridEl = document.querySelector(".shortcut-grid");
const agentReconnectButton = document.getElementById("agent-reconnect-button");
const authFocusButtons = [...document.querySelectorAll("[data-focus-auth]")];

const state = {
  ws: null,
  reconnectTimer: null,
  autoReconnectTimer: null,
  heartbeatTimer: null,
  suppressReconnect: false,
  clientId: null,
  machines: [],
  filterMachineId: uiConfig.machineId ?? "all",
  sessionSearch: "",
  openPanes: new Map(),
  activePaneId: null,
  activePanel: null,
  historyModal: {
    paneId: null,
    open: false
  },
  sheetGesture: null,
  ui: {
    commandDockExpanded: false,
    navExpanded: false
  },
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
  remoteAgent: null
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

  if (payload.entry.error) {
    setNotice(payload.entry.error);
  }
  pane.noteState.historyLoading = false;
  pane.noteState.historyPreview = String(payload.entry.content ?? "");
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

function isLandscapeViewport() {
  return window.matchMedia("(orientation: landscape)").matches;
}

function isCoarseMobileViewport() {
  return window.matchMedia("(max-width: 980px) and (pointer: coarse)").matches;
}

async function requestLandscapeOrientation() {
  if (!isCoarseMobileViewport() || isLandscapeViewport()) {
    return true;
  }

  const lock = window.screen?.orientation?.lock;
  if (typeof lock !== "function") {
    return false;
  }

  try {
    await lock.call(window.screen.orientation, "landscape");
    return true;
  } catch {
    return false;
  }
}

function updateOrientationUi() {
  const landscape = isLandscapeViewport();
  appEl.dataset.orientation = landscape ? "landscape" : "portrait";
  appEl.classList.toggle("landscape-mode", landscape);
  appEl.classList.toggle("portrait-mode", !landscape);
  if (orientationBannerEl) {
    orientationBannerEl.hidden = landscape || !isCoarseMobileViewport();
  }
}

function isLocalMode() {
  return uiConfig.mode === "local";
}

function isRemoteAuthRequired() {
  return !isLocalMode() && !state.auth.session?.authenticated;
}

function getRemoteAuthHintText(actionText) {
  if (state.auth.authConfigured) {
    return `请先在页面顶部完成邮箱验证码登录，登录后才能${actionText}。`;
  }

  return `服务端尚未配置邮箱验证码，当前无法${actionText}。`;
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

function parseDimension(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function normalizeText(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase();
}

function findMachine(machineId) {
  return state.machines.find((machine) => machine.machineId === machineId) ?? null;
}

function findSession(machineId, sessionId) {
  return findMachine(machineId)?.sessions.find((session) => session.sessionId === sessionId) ?? null;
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

function buildDefaultArgs(shell) {
  const normalized = String(shell || "").trim().toLowerCase();
  return ["powershell.exe", "powershell", "pwsh.exe", "pwsh"].includes(normalized) ? ["-NoLogo"] : [];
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

function applyFloatingUiState() {
}

function updatePanelState() {
  for (const button of panelNavButtons) {
    button.classList.toggle("active", button.dataset.panelOpen === state.activePanel);
  }
}

function matchesSessionSearch(machine, session) {
  const query = normalizeText(state.sessionSearch);
  if (!query) {
    return true;
  }

  const haystack = normalizeText([
    machine.displayName,
    machine.hostname,
    machine.machineId,
    session.title,
    session.sessionId,
    session.shell,
    session.cwd,
    translateSessionStatus(session.status)
  ].join(" "));

  return haystack.includes(query);
}

function getActivePane() {
  return state.activePaneId ? state.openPanes.get(state.activePaneId) ?? null : null;
}

function getWritablePane({ quiet = false } = {}) {
  const pane = getActivePane();
  if (!pane) {
    if (!quiet) {
      setNotice("当前没有激活终端");
    }
    return null;
  }

  if (pane.controllerClientId !== state.clientId) {
    if (!quiet) {
      setNotice("当前终端是只读模式");
    }
    return null;
  }

  return pane;
}

function sendTerminalData(data, { focus = true, quiet = false } = {}) {
  const pane = getWritablePane({
    quiet
  });
  if (!pane) {
    return false;
  }

  sendSessionInput(pane, data);

  if (focus) {
    pane.term.focus();
  }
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
  if (pane.historyBtn) {
    pane.historyBtn.hidden = !hasMore && !loadingMore;
    pane.historyBtn.disabled = loadingInit;
    pane.historyBtn.textContent = loadingMore ? "历史加载中..." : "更多历史";
  }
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
  const getRandomValues = globalThis.crypto?.getRandomValues || self.crypto?.getRandomValues;
  if (!getRandomValues) {
    throw new Error("getRandomValues is not available");
  }
  const iv = getRandomValues(new Uint8Array(12));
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

function updateAuthUi() {
  if (isLocalMode()) {
    workspaceAuthEl.hidden = true;
    logoutButton.hidden = true;
    authEmailDisplayEl.textContent = "本机直连";
    authStatusBadgeEl.hidden = true;
    return;
  }

  const authenticated = Boolean(state.auth.session?.authenticated);
  const authRequired = !authenticated;
  workspaceAuthEl.hidden = authenticated;
  workspaceAuthEl.classList.toggle("signed-in", authenticated);
  requestCodeForm.hidden = authenticated;
  verifyCodeForm.hidden = authenticated;
  logoutButton.hidden = !authenticated;
  logoutButton.disabled = !authenticated;
  createSessionForm.hidden = authRequired;
  createAuthHintEl.hidden = !authRequired;
  createAuthHintTextEl.textContent = getRemoteAuthHintText("创建会话");
  sessionsAuthHintEl.hidden = !authRequired;
  sessionsAuthHintTextEl.textContent = getRemoteAuthHintText("查看设备和会话列表");
  sessionSearchFieldEl.hidden = authRequired;
  sessionSearchSummaryEl.hidden = authRequired;
  machineListEl.hidden = authRequired;
  agentFilterFieldEl.hidden = authRequired;

  if (!authenticated) {
    authEmailDisplayEl.textContent = state.auth.authConfigured ? "登录" : "未配置";
    authStatusBadgeEl.hidden = true;
    authDropdownEmailEl.textContent = "";
    const savedEmail = window.localStorage.getItem(STORAGE_KEYS.email) ?? "";
    if (savedEmail && !authEmailEl.value) {
      authEmailEl.value = savedEmail;
    }
    return;
  }

  authEmailDisplayEl.textContent = state.auth.session.email;
  authStatusBadgeEl.hidden = false;
  authDropdownEmailEl.textContent = state.auth.session.email;
}

function updateWorkspaceMeta() {
  const machines = getFilteredMachines();
  const totalSessions = machines.reduce((count, machine) => count + machine.sessions.length, 0);

  if (isLocalMode()) {
    const machine = findMachine(uiConfig.machineId);
    authDropdownMetaEl.textContent = [
      machine?.displayName ?? uiConfig.machineDisplayName ?? uiConfig.machineId ?? "当前设备",
      formatRemoteConnectionLabel(state.remoteAgent),
      `会话 ${totalSessions}`,
      `已开 ${state.openPanes.size}`
    ].join(" · ");
  } else {
    const onlineCount = state.machines.filter((machine) => machine.online).length;
    authDropdownMetaEl.textContent = [
      `设备 ${state.machines.length}`,
      `在线 ${onlineCount}`,
      `会话 ${totalSessions}`,
      `已开 ${state.openPanes.size}`
    ].join(" · ");
  }

  updateStatusSummary();
}

function updateStatusSummary() {
  const machineCount = state.machines.length;
  const onlineCount = state.machines.filter((machine) => machine.online).length;
  const activePane = state.activePaneId ? state.openPanes.get(state.activePaneId) : null;
  const authText = isLocalMode()
    ? "本机直连"
    : state.auth.session?.authenticated
      ? "已登录"
      : state.auth.authConfigured
        ? "尚未登录"
        : "认证未配置";
  const paneText = activePane ? activePane.session?.title ?? activePane.sessionId : "未选择终端";
  const summaryText = [
    authText,
    `设备 ${machineCount}`,
    `在线 ${onlineCount}`,
    `当前 ${paneText}`
  ].join(" · ");
  if (topStatusSummaryEl) {
    topStatusSummaryEl.textContent = summaryText;
  }
  if (statusSummaryEl) {
    statusSummaryEl.textContent = summaryText;
  }
}

function updateActivePaneStatus() {
  const pane = state.activePaneId ? state.openPanes.get(state.activePaneId) : null;
  if (!pane) {
    activePaneStatusEl.textContent = "未选择终端";
    updateStatusSummary();
    return;
  }

  const isController = pane.controllerClientId === state.clientId;
  const mode = isController ? "可输入" : pane.controllerClientId ? "被其它窗口占用" : "只读";
  activePaneStatusEl.textContent = `${pane.session?.title ?? pane.sessionId} · ${mode}`;
  updateStatusSummary();
}

function updateRemoteConnectionUi() {
  if (!isLocalMode()) {
    remoteConnectionStatusEl.textContent = "远端工作台";
    remoteConnectionStatusEl.dataset.state = "neutral";
    if (agentReconnectButton) agentReconnectButton.hidden = true;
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

  if (agentReconnectButton) agentReconnectButton.hidden = false;
  if (agentReconnectButton) agentReconnectButton.disabled = !state.ws || state.ws.readyState !== WebSocket.OPEN || snapshot?.state === "connected" || snapshot?.state === "connecting";
}

function openPanel(panelName) {
  state.activePanel = panelName;
  sheetEl.hidden = false;
  sheetBackdropEl.hidden = false;
  sheetEl.setAttribute("aria-hidden", "false");
  sheetEl.style.setProperty("--sheet-offset", "0%");
  sheetTitleEl.textContent = PANEL_TITLES[panelName] ?? "面板";
  sheetBodyEl.scrollTop = 0;
  sheetCloseBtn.focus();
  for (const view of sheetEl.querySelectorAll(".sheet-view")) {
    view.hidden = view.dataset.panel !== panelName;
  }
  updatePanelState();
}

function closePanel() {
  if (document.activeElement?.closest("#mobile-sheet")) {
    document.body.focus();
  }
  state.activePanel = null;
  state.sheetGesture = null;
  sheetEl.hidden = true;
  sheetBackdropEl.hidden = true;
  sheetEl.setAttribute("aria-hidden", "true");
  sheetEl.style.setProperty("--sheet-offset", "100%");
  sheetEl.classList.remove("dragging");
  updatePanelState();
}

function beginSheetGesture(event) {
  if (!state.activePanel || event.pointerType === "mouse" && !event.isPrimary) {
    return;
  }

  if (event.target.closest("button, input, select, textarea, a")) {
    return;
  }

  const sheetWidth = sheetEl.offsetWidth;
  if (sheetWidth === 0) {
    return;
  }

  state.sheetGesture = {
    pointerId: event.pointerId,
    startX: event.clientX,
    sheetWidth
  };
  sheetEl.classList.add("dragging");
}

function moveSheetGesture(event) {
  if (!state.sheetGesture || event.pointerId !== state.sheetGesture.pointerId) {
    return;
  }

  const deltaX = Math.max(0, state.sheetGesture.startX - event.clientX);
  const percent = (deltaX / state.sheetGesture.sheetWidth) * 100;
  sheetEl.style.setProperty("--sheet-offset", `${Math.min(100, percent)}%`);
}

function endSheetGesture(event) {
  if (!state.sheetGesture || (event.pointerId !== undefined && event.pointerId !== state.sheetGesture.pointerId)) {
    return;
  }

  const deltaX = Math.max(0, state.sheetGesture.startX - event.clientX);
  const percent = (deltaX / state.sheetGesture.sheetWidth) * 100;
  state.sheetGesture = null;
  sheetEl.classList.remove("dragging");

  if (percent > 40) {
    closePanel();
    return;
  }

  sheetEl.style.setProperty("--sheet-offset", "0%");
}

function renderAgentSelectors() {
  const localMode = isLocalMode();
  const authRequired = isRemoteAuthRequired();
  createMachineFieldEl.hidden = localMode;
  agentFilterFieldEl.hidden = localMode || authRequired;

  const currentFilterValue = localMode ? uiConfig.machineId : agentFilterEl.value || state.filterMachineId;
  const currentCreateMachineValue = localMode ? uiConfig.machineId : newSessionMachineEl.value;
  const filterOptions = localMode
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
  for (const option of filterOptions) {
    const el = document.createElement("option");
    el.value = option.value;
    el.textContent = option.label;
    if (option.value === currentFilterValue) {
      el.selected = true;
    }
    agentFilterEl.append(el);
  }

  const availableFilterValues = new Set(filterOptions.map((option) => option.value));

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

function formatMachineLabel(machine, { includeStatus = true } = {}) {
  const statusSuffix = includeStatus && !machine.online ? "（离线）" : "";
  const name = machine.displayName || machine.machineId;
  return `${name}${statusSuffix}`;
}

function createSessionCard(machineId, session) {
  const paneId = makePaneId(machineId, session.sessionId);
  const isOpen = state.openPanes.has(paneId);
  const isActive = state.activePaneId === paneId;

  const card = document.createElement("article");
  card.className = "session-card";
  card.innerHTML = `
    <div class="session-card-top">
      <div>
        <h4>${session.title}${session.dynamic ? " *" : ""}</h4>
        <p>${translateSessionStatus(session.status)} · ${session.controllerClientId ? "占用中" : "空闲"} · ${session.cwd || "."}</p>
      </div>
      <span class="session-badge">${isActive ? "当前" : isOpen ? "已开" : "未开"}</span>
    </div>
    <div class="session-card-actions">
      <button class="primary session-open" type="button">${isOpen ? "切换" : "打开"}</button>
      ${isOpen ? '<button class="session-remove" type="button">移除标签</button>' : ""}
    </div>
  `;

  card.querySelector(".session-open").addEventListener("click", () => {
    const pane = openSessionPane(machineId, session.sessionId);
    if (pane) {
      focusPane(pane.paneId);
      closePanel();
    }
  });

  const removeBtn = card.querySelector(".session-remove");
  if (removeBtn) {
    removeBtn.addEventListener("click", () => {
      removePane(paneId);
    });
  }

  return card;
}

function renderMachineList() {
  machineListEl.innerHTML = "";

  if (isRemoteAuthRequired()) {
    sessionSearchSummaryEl.textContent = state.auth.authConfigured ? "登录后查看设备和会话" : "服务端尚未配置邮箱验证码";
    return;
  }

  const machines = getFilteredMachines();
  const query = normalizeText(state.sessionSearch);
  let renderedMachineCount = 0;
  let matchedSessionCount = 0;
  let totalSessionCount = 0;
  if (machines.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = isLocalMode()
      ? "当前本机还没有终端会话。"
      : `当前登录邮箱 ${state.auth.session?.email || "-"} 下没有可见设备，请确认它已包含在 agent 的 machine.ownerEmails 中。`;
    machineListEl.append(empty);
    sessionSearchSummaryEl.textContent = "没有可展示的设备";
    return;
  }

  for (const machine of machines) {
    const sessions = machine.sessions ?? [];
    totalSessionCount += sessions.length;
    const matchedSessions = sessions.filter((session) => matchesSessionSearch(machine, session));
    const hasQuery = query.length > 0;

    if (sessions.length > 0 && matchedSessions.length === 0) {
      continue;
    }

    if (sessions.length === 0 && hasQuery) {
      continue;
    }

    matchedSessionCount += matchedSessions.length;
    renderedMachineCount += 1;
    const card = document.createElement("section");
    card.className = "machine-card";
    card.dataset.machineId = machine.machineId;

    const header = document.createElement("header");
    const title = document.createElement("h3");
    title.textContent = machine.displayName;
    const subtitle = document.createElement("p");
    subtitle.textContent = `${machine.online ? "在线" : "离线"} · ${machine.hostname} · ID ${machine.machineId} · ${matchedSessions.length}/${sessions.length} 个会话`;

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
    card.append(header);

    if (sessions.length === 0) {
      const empty = document.createElement("div");
      empty.className = "session-list";
      const emptyBody = document.createElement("div");
      emptyBody.className = "empty-state";
      emptyBody.textContent = "当前设备还没有会话。";
      empty.append(emptyBody);
      card.append(empty);
      machineListEl.append(card);
      continue;
    }

    const sessionList = document.createElement("div");
    sessionList.className = "session-list";
    for (const session of matchedSessions) {
      sessionList.append(createSessionCard(machine.machineId, session));
    }

    card.append(sessionList);
    machineListEl.append(card);
  }

  if (renderedMachineCount === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "没有匹配的会话，换个关键词试试。";
    machineListEl.append(empty);
  }

  sessionSearchSummaryEl.textContent = query
    ? `匹配 ${matchedSessionCount} / ${totalSessionCount} 个会话，来自 ${renderedMachineCount} 台设备`
    : `全部会话 ${totalSessionCount} 个，设备 ${renderedMachineCount} 台`;
}

function renderOpenTabs() {
  openTabListEl.innerHTML = "";

  for (const pane of state.openPanes.values()) {
    const chip = document.createElement("div");
    chip.className = "tab-chip";
    if (pane.paneId === state.activePaneId) {
      chip.classList.add("active");
    }

    const focusButton = document.createElement("button");
    focusButton.type = "button";
    focusButton.className = "tab-chip-focus";

    const label = document.createElement("span");
    label.className = "tab-chip-label";
    label.textContent = pane.session?.title ?? pane.sessionId;

    const close = document.createElement("button");
    close.type = "button";
    close.className = "tab-chip-close";
    close.textContent = "×";
    close.setAttribute("aria-label", "移除终端标签");
    close.addEventListener("click", (event) => {
      event.stopPropagation();
      removePane(pane.paneId);
    });

    focusButton.append(label);
    focusButton.addEventListener("click", () => {
      focusPane(pane.paneId);
    });
    chip.append(focusButton, close);
    openTabListEl.append(chip);
  }
}

function toggleEmptyTerminal() {
  const hasPane = state.openPanes.size > 0;
  emptyTerminalEl.hidden = hasPane;
}

function syncTerminalPaneOrder() {
  terminalStackEl.replaceChildren(...[...state.openPanes.values()].map((pane) => pane.cardEl));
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
  renderOpenTabs();
  renderMachineList();
  updateWorkspaceMeta();
  updateActivePaneStatus();
  return true;
}

function focusPane(paneId) {
  state.activePaneId = paneId;
  for (const pane of state.openPanes.values()) {
    const isActive = pane.paneId === paneId;
    pane.cardEl.classList.toggle("active", isActive);
  }

  const pane = state.openPanes.get(paneId);
  if (!pane || state.ws?.readyState !== WebSocket.OPEN) {
    renderOpenTabs();
    renderMachineList();
    updateActivePaneStatus();
    return;
  }

  const isDisconnected = pane.session && ["disconnected", "missing", "closed", "exited"].includes(pane.session.status);
  if (isDisconnected && pane.historyState.initialized) {
    pane.historyState.initialized = false;
    pane.historyState.renderText = "";
    pane.historyState.loadedBytes = 0;
    pane.term.reset();
  }

  if (!pane.historyState.initialized) {
    subscribePane(pane);
  }
  schedulePaneFit(pane, {
    notify: pane.initialFitDone
  });
  pane.term.focus();

  renderOpenTabs();
  renderMachineList();
  updateActivePaneStatus();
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
    applyPaneTypography(pane);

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
    schedulePaneFit(pane, {
      notify: pane.paneId === state.activePaneId
    });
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

function getPreferredPaneFontSize(pane) {
  const viewportWidth = pane.viewportEl?.clientWidth || window.innerWidth || 360;
  const targetCols = isLandscapeViewport() ? 150 : 120;
  const availableWidth = Math.max(220, viewportWidth - 8);
  const estimatedCellWidthRatio = 0.6;
  const rawFontSize = availableWidth / targetCols / estimatedCellWidthRatio;
  return Math.max(4.5, Math.min(8.5, Number(rawFontSize.toFixed(1))));
}

function applyPaneTypography(pane) {
  if (!pane?.term) {
    return;
  }

  const fontSize = getPreferredPaneFontSize(pane);
  const lineHeight = fontSize <= 5.5 ? 1.02 : fontSize <= 6.2 ? 1.05 : fontSize <= 7 ? 1.08 : 1.12;
  if (pane.term.options.fontSize !== fontSize) {
    pane.term.options.fontSize = fontSize;
  }
  if (pane.term.options.lineHeight !== lineHeight) {
    pane.term.options.lineHeight = lineHeight;
  }
}

function renderPane(pane) {
  const session = pane.session;
  const isController = pane.controllerClientId === state.clientId;
  const someoneElseControls = pane.controllerClientId && pane.controllerClientId !== state.clientId;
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
  if (pane.noteBtn) pane.noteBtn.classList.toggle("active", pane.noteState.panelOpen === true);
  if (pane.shareBtn) pane.shareBtn.hidden = isLocalMode() || isRemoteAuthRequired();
  pane.acquireBtn.disabled = !session || isController || session.status === "closing";
  pane.releaseBtn.disabled = !session || !isController;
  pane.closeBtn.disabled = !session || session.status === "closing";
  syncPaneHistoryUi(pane);
  syncPaneNoteUi(pane);
  if (state.historyModal.paneId === pane.paneId) {
    syncHistoryModalUi();
  }
  renderOpenTabs();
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

  toggleEmptyTerminal();
  renderOpenTabs();
  renderMachineList();
  updateWorkspaceMeta();
  updateActivePaneStatus();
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
    setNotice(`正在接管 ${pane.session?.title ?? pane.sessionId}...`);
  });

  pane.releaseBtn.addEventListener("click", () => {
    sendMessage("web.release_control", {
      machineId: pane.machineId,
      sessionId: pane.sessionId
    });
    setNotice(`已释放 ${pane.session?.title ?? pane.sessionId}`);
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
    setNotice(`正在关闭 ${pane.session?.title ?? pane.sessionId}...`);
  });

  pane.removeBtn?.addEventListener("click", () => {
    removePane(pane.paneId);
  });

  pane.historyBtn?.addEventListener("click", (event) => {
    event.stopPropagation();
    if (!pane.historyState.hasMore && !pane.historyModalState.initialized) {
      setNotice("当前没有可加载的更多历史");
      syncPaneHistoryUi(pane);
      return;
    }

    openHistoryModal(pane);
  });

  pane.promoteBtn?.addEventListener("click", (event) => {
    event.stopPropagation();
    if (movePaneToFront(pane.paneId)) {
      setNotice(`已将 ${pane.session?.title ?? pane.sessionId} 置于最前`);
    }
  });

  pane.noteBtn?.addEventListener("click", (event) => {
    event.stopPropagation();
    pane.noteState.panelOpen = !pane.noteState.panelOpen;
    if (pane.noteState.panelOpen && !pane.noteState.loaded) {
      requestPaneNoteLoad(pane);
    }
    syncPaneNoteUi(pane);
  });

  pane.shareBtn?.addEventListener("click", (event) => {
    event.stopPropagation();
    void createSessionShare(pane);
  });

  pane.noteRefreshBtn?.addEventListener("click", (event) => {
    event.stopPropagation();
    requestPaneNoteLoad(pane);
  });

  pane.noteSaveBtn?.addEventListener("click", (event) => {
    event.stopPropagation();
    pane.noteState.dirty = true;
    savePaneNoteNow(pane);
  });

  pane.noteCloseBtn?.addEventListener("click", (event) => {
    event.stopPropagation();
    pane.noteState.panelOpen = false;
    syncPaneNoteUi(pane);
  });

  pane.noteEditorEl?.addEventListener("input", () => {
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
      <div class="pane-header-strip">
        <div class="pane-title-row">
          <h3 class="pane-title">${sessionId}</h3>
          <span class="pane-session-state" data-state="unknown">未知</span>
          <span class="pane-mode" data-state="readonly">只读</span>
        </div>
        <p class="pane-meta">等待初始化</p>
        <div class="pane-actions">
          <button class="ghost pane-acquire" type="button">接管</button>
          <button class="ghost pane-release" type="button">释放</button>
          <button class="ghost pane-close danger" type="button">关闭</button>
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
      <textarea class="pane-note-editor" rows="8" placeholder="记录当前终端的想法、步骤或待办。"></textarea>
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
    fontSize: 6,
    lineHeight: 1.05,
    letterSpacing: -0.2,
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
    viewportEl,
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
    if (pane.paneId === state.activePaneId) {
      schedulePaneFit(pane);
    }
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
      setNotice(`移动端最多同时保留 ${MAX_OPEN_PANES} 个终端标签，请先移除一个。`);
    }
    return null;
  }

  const pane = createPaneElements(machineId, sessionId);
  state.openPanes.set(paneId, pane);
  movePaneToFront(paneId);
  toggleEmptyTerminal();
  renderOpenTabs();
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
        if (pane) {
          if (message.sessionKey) {
            pane.sessionKey = message.sessionKey;
          }
          focusPane(pane.paneId);
        }
        setNotice(
          pane
            ? `已创建 ${message.session.title || message.session.sessionId}`
            : `已创建 ${message.session.title || message.session.sessionId}，当前最多保留 ${MAX_OPEN_PANES} 个标签`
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
      focusPane(pane.paneId);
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
        console.log(`[Mobile] server.session.key: sessionKey updated for ${message.machineId}/${message.sessionId}`);
      }
      return;
    }

    case "server.session.output": {
      const pane = state.openPanes.get(makePaneId(message.machineId, message.sessionId));
      if (pane) {
        const processOutput = async () => {
          let data = message.data ?? "";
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
      if (pane.paneId === state.activePaneId) {
        schedulePaneFit(pane, {
          notify: false
        });
      }
      return;
    }

    case "server.session.control": {
      const pane = state.openPanes.get(makePaneId(message.machineId, message.sessionId));
      if (pane) {
        pane.controllerClientId = message.controllerClientId ?? null;
        renderPane(pane);
        if (pane.controllerClientId === state.clientId && pane.paneId === state.activePaneId) {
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
        noticeStatusEl.textContent = message.message;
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
    noticeStatusEl.textContent = "验证码已发送";
    setNotice("验证码已发送");
  } catch (error) {
    noticeStatusEl.textContent = error.message;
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
    noticeStatusEl.textContent = error.message;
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
  for (const paneId of [...state.openPanes.keys()]) {
    removePane(paneId);
  }
  updateAuthUi();
  updateWorkspaceMeta();
  renderAgentSelectors();
  renderMachineList();
  setConnectionStatus("未连接", "neutral");
  setNotice("已退出登录");
});

authDropdownBtn.addEventListener("click", () => {
  if (isLocalMode()) {
    return;
  }
  const hidden = authDropdownPanelEl.hidden;
  authDropdownPanelEl.hidden = !hidden;
});

document.addEventListener("click", (event) => {
  if (!authDropdownPanelEl.hidden && !event.target.closest("#auth-dropdown")) {
    authDropdownPanelEl.hidden = true;
  }
});

createSessionForm.addEventListener("submit", (event) => {
  event.preventDefault();

  if (isRemoteAuthRequired()) {
    closePanel();
    authEmailEl.focus();
    setNotice(getRemoteAuthHintText("创建会话"));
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

  closePanel();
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

sessionSearchEl.addEventListener("input", () => {
  state.sessionSearch = sessionSearchEl.value;
  renderMachineList();
});

for (const trigger of panelNavButtons) {
  trigger.addEventListener("click", () => {
    const panelName = trigger.dataset.panelOpen;

    // Command panel requires taking control first
    if (panelName === "command") {
      if (!state.activePaneId) {
        alert("请先选择一个终端会话，再发送命令。");
        return;
      }
      const pane = state.openPanes.get(state.activePaneId);
      if (pane?.controllerClientId !== state.clientId) {
        alert("请先接管终端会话，再发送命令。\n\n点击终端卡片上的「接管」按钮获取控制权。");
        return;
      }
    }

    if (state.activePanel === panelName) {
      closePanel();
      return;
    }
    openPanel(panelName);
  });
}

sheetCloseBtn.addEventListener("click", closePanel);
sheetBackdropEl.addEventListener("click", closePanel);
sheetGrabberEl.addEventListener("pointerdown", beginSheetGesture);
sheetHeaderEl.addEventListener("pointerdown", beginSheetGesture);
window.addEventListener("pointermove", moveSheetGesture);
window.addEventListener("pointerup", endSheetGesture);
window.addEventListener("pointercancel", endSheetGesture);

shortcutGridEl.addEventListener("click", (event) => {
  const target = event.target.closest("button[data-shortcut]");
  if (!target) {
    return;
  }

  const sequence = SHORTCUT_SEQUENCES[target.dataset.shortcut];
  if (!sequence) {
    return;
  }

  sendTerminalData(sequence);
});

agentReconnectButton?.addEventListener("click", () => {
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

    closePanel();
    authEmailEl.focus();
    setNotice(getRemoteAuthHintText("查看设备和会话"));
  });
}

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

focusTerminalButton?.addEventListener("click", () => {
  const pane = getActivePane();
  if (!pane) {
    setNotice("当前没有激活终端");
    return;
  }

  pane.term.focus();
});

sendInputButton.addEventListener("click", () => {
  const text = commandInputEl.value;
  if (!text.trim()) {
    setNotice("先输入要发送的内容");
    return;
  }

  if (sendTerminalData(text)) {
    commandInputEl.value = "";
  }
});

sendLineButton.addEventListener("click", () => {
  const text = commandInputEl.value;
  if (!text.trim()) {
    setNotice("先输入要发送的内容");
    return;
  }

  if (sendTerminalData(`${text}\r`)) {
    commandInputEl.value = "";
  }
});

sendEnterButton.addEventListener("click", () => {
  sendTerminalData("\r");
});

commandInputEl.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
    event.preventDefault();
    sendLineButton.click();
  }
});

if (landscapeLockButton) {
  landscapeLockButton.addEventListener("click", async () => {
    await requestLandscapeOrientation();
    updateOrientationUi();
    queuePaneFits();
  });
}

window.addEventListener("orientationchange", () => {
  updateOrientationUi();
  queuePaneFits();
});

window.addEventListener("resize", () => {
  updateOrientationUi();
  queuePaneFits();
});

document.addEventListener(
  "pointerdown",
  () => {
    if (!isCoarseMobileViewport() || isLandscapeViewport()) {
      return;
    }

    requestLandscapeOrientation().finally(() => {
      updateOrientationUi();
      queuePaneFits();
    });
  },
  { once: true }
);

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && state.activePanel) {
    closePanel();
  }
});

document.addEventListener("click", (e) => {
  for (const pane of state.openPanes.values()) {
    if (!pane.popupEl?.classList.contains("open")) {
      continue;
    }
    if (!pane.cardEl?.contains(e.target)) {
      pane.popupEl?.classList.remove("open");
      if (pane.moreBtn) pane.moreBtn.textContent = "⋯";
    }
  }
});

function getActiveTerminal() {
  const activePane = state.openPanes.get(state.activePaneId);
  if (!activePane?.term) return null;
  return activePane.term.element?.querySelector(".xterm-viewport") || activePane.term.element;
}

let scrollInterval = null;
function startScroll(direction) {
  const terminal = getActiveTerminal();
  if (!terminal) return;
  const scrollAmount = 40;
  terminal.scrollBy({ top: direction * scrollAmount, behavior: "instant" });
  scrollInterval = setInterval(() => {
    terminal.scrollBy({ top: direction * scrollAmount, behavior: "instant" });
  }, 100);
}
function stopScroll() {
  if (scrollInterval) {
    clearInterval(scrollInterval);
    scrollInterval = null;
  }
}

scrollUpBtn?.addEventListener("pointerdown", () => startScroll(-1));
scrollDownBtn?.addEventListener("pointerdown", () => startScroll(1));
scrollUpBtn?.addEventListener("pointerup", stopScroll);
scrollDownBtn?.addEventListener("pointerup", stopScroll);
scrollUpBtn?.addEventListener("pointerleave", stopScroll);
scrollDownBtn?.addEventListener("pointerleave", stopScroll);

async function init() {
  newSessionColsEl.value = String(DEFAULT_SESSION_COLS);
  newSessionRowsEl.value = String(DEFAULT_SESSION_ROWS);
  updateOrientationUi();
  requestLandscapeOrientation();
  applyFloatingUiState();
  renderAgentSelectors();
  renderMachineList();
  renderOpenTabs();
  toggleEmptyTerminal();
  updatePanelState();
  updateAuthUi();
  updateWorkspaceMeta();
  updateActivePaneStatus();
  updateRemoteConnectionUi();

  if (isLocalMode()) {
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

  try {
    const status = await fetchJson("/api/auth/status", {
      auth: false
    });
    state.auth.authConfigured = status.authConfigured === true;
    updateAuthUi();
    updateWorkspaceMeta();
    if (!status.authConfigured) {
      noticeStatusEl.textContent = "服务端尚未配置邮箱验证码";
    }
  } catch (error) {
    noticeStatusEl.textContent = error.message;
  }
}

init();
