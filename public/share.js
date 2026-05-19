import { decodeMessage, encodeMessage, supportsSecureTransport } from "./secure-channel.js";

const shareTitleEl = document.getElementById("share-title");
const shareMetaEl = document.getElementById("share-meta");
const shareConnectionEl = document.getElementById("share-connection");
const shareSessionStatusEl = document.getElementById("share-session-status");
const shareHistoryButton = document.getElementById("share-history-button");
const shareLoadingEl = document.getElementById("share-loading");
const shareLoadingTextEl = document.getElementById("share-loading-text");
const shareTerminalEl = document.getElementById("share-terminal");

const params = new URLSearchParams(window.location.search);
const shareId = String(params.get("shareId") || "").trim();
const shareToken = String(params.get("token") || "").trim();
const SHARE_INIT_RETRY_DELAY_MS = 1800;
const SHARE_INIT_RETRY_LIMIT = 2;
const textEncoder = new TextEncoder();
const state = {
  ws: null,
  share: null,
  session: null,
  initRetryTimer: null,
  initRetryCount: 0,
  history: {
    initialized: false,
    loadingInit: true,
    loadingMore: false,
    hasMore: false,
    totalBytes: 0,
    loadedBytes: 0,
    startChunkId: null,
    endChunkId: null,
    renderText: ""
  }
};

const term = new window.Terminal({
  convertEol: false,
  cursorBlink: false,
  disableStdin: true,
  fontFamily: '"Cascadia Mono", "JetBrains Mono", Consolas, monospace',
  fontSize: 12,
  lineHeight: 1.2,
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
term.open(shareTerminalEl);

function setConnection(text, stateName = "neutral") {
  shareConnectionEl.textContent = text;
  shareConnectionEl.dataset.state = stateName;
}

function setSessionStatus(text, stateName = "neutral") {
  shareSessionStatusEl.textContent = text;
  shareSessionStatusEl.dataset.state = stateName;
}

function setLoading(visible, text = "正在连接分享终端...") {
  shareLoadingEl.hidden = !visible;
  shareLoadingTextEl.textContent = text;
}

function getApiBaseUrl() {
  return window.location.origin;
}

function getUtf8ByteLength(value) {
  return textEncoder.encode(String(value ?? "")).length;
}

function updateHistoryButton() {
  shareHistoryButton.hidden = !state.history.hasMore && !state.history.loadingMore;
  shareHistoryButton.disabled = state.history.loadingInit || state.history.loadingMore;
  shareHistoryButton.textContent = state.history.loadingMore ? "加载中..." : "更多历史";
}

function replaceBuffer(nextText) {
  state.history.renderText = nextText;
  state.history.loadedBytes = getUtf8ByteLength(nextText);
  term.reset();
  if (nextText) {
    term.write(nextText);
  }
}

function clearShareInitRetry({ resetCount = false } = {}) {
  if (state.initRetryTimer) {
    clearTimeout(state.initRetryTimer);
    state.initRetryTimer = null;
  }

  if (resetCount) {
    state.initRetryCount = 0;
  }
}

function scheduleShareInitRetry() {
  if (
    state.history.initialized ||
    state.initRetryTimer ||
    state.initRetryCount >= SHARE_INIT_RETRY_LIMIT ||
    state.ws?.readyState !== WebSocket.OPEN
  ) {
    return;
  }

  state.initRetryTimer = window.setTimeout(() => {
    state.initRetryTimer = null;
    if (state.history.initialized || state.ws?.readyState !== WebSocket.OPEN) {
      return;
    }

    state.initRetryCount += 1;
    setLoading(true, "终端初始化较慢，正在重试连接...");
    try {
      state.ws?.close();
    } catch {
      // Ignore local socket close failures.
    }

    window.setTimeout(() => {
      if (!state.history.initialized) {
        connect();
      }
    }, 160);
  }, SHARE_INIT_RETRY_DELAY_MS);
}

function applyHistorySnapshot(text, historyInfo, { prepend = false } = {}) {
  const mode = String(historyInfo?.mode || "preview").toLowerCase();
  if (mode === "none" && state.history.initialized) {
    state.history.loadingInit = false;
    state.history.loadingMore = false;
    state.history.totalBytes = Number(historyInfo?.totalBytes) || state.history.totalBytes;
    updateHistoryButton();
    return;
  }

  const nextText = prepend ? `${text || ""}${state.history.renderText}` : String(text || "");
  replaceBuffer(nextText);
  state.history.initialized = true;
  state.history.loadingInit = false;
  state.history.loadingMore = false;
  state.history.totalBytes = Number(historyInfo?.totalBytes) || state.history.loadedBytes;
  state.history.startChunkId = Number.isFinite(Number(historyInfo?.startChunkId))
    ? Number(historyInfo.startChunkId)
    : null;
  state.history.endChunkId = Number.isFinite(Number(historyInfo?.endChunkId))
    ? Number(historyInfo.endChunkId)
    : null;
  state.history.hasMore = historyInfo?.hasMore === true;
  clearShareInitRetry({
    resetCount: true
  });
  updateHistoryButton();
  fitAddon?.fit();
}

function updateMeta() {
  const session = state.session;
  if (!session) {
    shareMetaEl.textContent = "等待分享会话...";
    return;
  }

  const parts = [
    session.title || session.sessionId,
    session.shell || "-",
    session.cwd || ".",
    `设备 ${session.machineId}`
  ];

  if (state.share?.expiresAt) {
    parts.push(`到期 ${String(state.share.expiresAt).replace("T", " ").slice(0, 16)}`);
  }

  shareMetaEl.textContent = parts.join(" · ");
}

function updateSessionStatus() {
  const status = String(state.session?.status || "waiting").toLowerCase();
  const labelMap = {
    starting: "启动中",
    running: "运行中",
    restarting: "重启中",
    closing: "关闭中",
    closed: "已关闭",
    exited: "已退出",
    disconnected: "已断开",
    error: "异常"
  };
  setSessionStatus(labelMap[status] || "只读查看", status === "running" ? "connected" : status === "disconnected" ? "offline" : "neutral");
}

async function fetchShareMeta() {
  if (!shareId || !shareToken) {
    throw new Error("分享链接缺少 shareId 或 token。");
  }

  const response = await fetch(`${getApiBaseUrl()}/api/share/${encodeURIComponent(shareId)}?token=${encodeURIComponent(shareToken)}`);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.error || `HTTP ${response.status}`);
  }

  state.share = payload.share ?? null;
  state.session = payload.session ?? null;
  shareTitleEl.textContent = payload.session?.title || "只读分享终端";
  updateMeta();
  updateSessionStatus();
}

function getWebSocketTransport() {
  return {
    enabled: Boolean(shareToken) && supportsSecureTransport(),
    secret: shareToken
  };
}

function connect() {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  const wsUrl = new URL(`${protocol}//${window.location.host}/ws/share`);
  wsUrl.searchParams.set("shareId", shareId);
  wsUrl.searchParams.set("token", shareToken);
  if (supportsSecureTransport()) {
    wsUrl.searchParams.set("secure", "1");
  }

  const ws = new WebSocket(wsUrl);
  state.ws = ws;
  setConnection("连接中", "neutral");

  ws.addEventListener("open", () => {
    setConnection("已连接", "connected");
    scheduleShareInitRetry();
  });

  ws.addEventListener("message", async (event) => {
    const message = await decodeMessage(event.data, getWebSocketTransport());
    if (!message) {
      return;
    }

    handleMessage(message);
  });

  ws.addEventListener("close", () => {
    clearShareInitRetry();
    setConnection("已断开", "offline");
  });

  ws.addEventListener("error", () => {
    clearShareInitRetry();
    setConnection("连接失败", "offline");
  });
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
      setLoading(true, error.message || "消息发送失败");
    });
  return true;
}

function requestMoreHistory() {
  if (!state.history.hasMore || state.history.loadingMore) {
    return false;
  }

  state.history.loadingMore = true;
  updateHistoryButton();
  return sendMessage("share.load_history", {
    beforeChunkId: state.history.startChunkId
  });
}

function handleMessage(message) {
  switch (message.type) {
    case "share.connected":
      state.share = {
        ...(state.share ?? {}),
        ...message
      };
      updateMeta();
      return;

    case "share.session.init":
      state.session = message.session;
      shareTitleEl.textContent = message.session?.title || "只读分享终端";
      applyHistorySnapshot(message.history, message.historyInfo);
      updateMeta();
      updateSessionStatus();
      setLoading(false);
      fitAddon?.fit();
      return;

    case "share.session.output": {
      const data = message.data ?? "";
      state.history.renderText += data;
      state.history.loadedBytes = getUtf8ByteLength(state.history.renderText);
      state.history.totalBytes = Math.max(state.history.totalBytes, state.history.loadedBytes);
      state.history.initialized = true;
      state.history.loadingInit = false;
      clearShareInitRetry({
        resetCount: true
      });
      term.write(data);
      setLoading(false);
      updateHistoryButton();
      fitAddon?.fit();
      return;
    }

    case "share.session.history":
      applyHistorySnapshot(message.history, message.historyInfo, {
        prepend: true
      });
      return;

    case "share.session.meta":
      state.session = message.session;
      updateMeta();
      updateSessionStatus();
      return;

    case "share.session.exit": {
      const reasonText = message.reason === "closed" ? "已关闭" : "已退出";
      const exitLine = `\r\n\r\n[session ${reasonText}: code=${message.exitCode ?? "null"}]\r\n`;
      state.history.renderText += exitLine;
      state.history.loadedBytes = getUtf8ByteLength(state.history.renderText);
      state.history.totalBytes = Math.max(state.history.totalBytes, state.history.loadedBytes);
      state.history.initialized = true;
      state.history.loadingInit = false;
      clearShareInitRetry({
        resetCount: true
      });
      term.write(exitLine);
      setLoading(false);
      if (state.session) {
        state.session = {
          ...state.session,
          status: message.reason === "closed" ? "closed" : "exited",
          exitCode: message.exitCode ?? null
        };
      }
      updateSessionStatus();
      return;
    }

    case "share.error":
      setLoading(true, message.message || "分享终端不可用");
      setConnection("不可用", "offline");
      return;

    default:
      console.warn("unknown share message", message);
  }
}

shareHistoryButton.addEventListener("click", () => {
  requestMoreHistory();
});

window.addEventListener("resize", () => {
  fitAddon?.fit();
});

fetchShareMeta()
  .then(() => {
    connect();
  })
  .catch((error) => {
    setLoading(true, error.message);
    setConnection("不可用", "offline");
  });
