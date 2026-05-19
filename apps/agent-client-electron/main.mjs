import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { app, BrowserWindow, Menu, Tray, dialog, shell, nativeImage } from "electron";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, "..", "..");
const isPackaged = app.isPackaged;
// Always use ~/.terminal-ct/ as the client config home directory
const appHomeDir = path.join(os.homedir(), ".terminal-ct");
const clientConfigDir = path.join(appHomeDir, "client");
const clientConfigPath = path.join(clientConfigDir, "config.json");

let mainWindow = null;
let tray = null;
let agentProcess = null;
let shuttingDown = false;
let localUiUrl = "http://127.0.0.1:3080/";
let agentStatus = "未连接";

// 图标路径 - 统一管理
function getIconPath() {
  if (isPackaged) {
    // 打包后路径: resources/app/apps/agent-client-electron/build/icon.png
    return path.join(getAppRootPath(), "apps", "agent-client-electron", "build", "icon.png");
  }
  return path.join(repoRoot, "apps", "agent-client-electron", "build", "icon.png");
}

function loadAppIcon() {
  const iconPath = getIconPath();
  console.log(`Loading icon from: ${iconPath}, exists: ${existsSync(iconPath)}`);
  if (existsSync(iconPath)) {
    return nativeImage.createFromPath(iconPath);
  }
  return nativeImage.createEmpty();
}

function getUiPortFromConfig() {
  try {
    if (existsSync(clientConfigPath)) {
      const config = JSON.parse(readFileSync(clientConfigPath, "utf8"));
      return config.ui?.port || 3080;
    }
  } catch (e) {
    console.error(`Failed to read config for UI port: ${e.message}`);
  }
  return 3080;
}

function updateLocalUiUrl() {
  const port = getUiPortFromConfig();
  localUiUrl = `http://127.0.0.1:${port}/`;
  console.log(`UI URL set to ${localUiUrl}`);
}

function getAppRootPath() {
  if (isPackaged) {
    return path.join(path.dirname(app.getPath("exe")), "resources", "app");
  }
  return repoRoot;
}

function getAgentExePath() {
  return process.execPath;
}

function getAgentEntryPath() {
  if (isPackaged) {
    return path.join(getAppRootPath(), "src", "client", "index.js");
  }
  return path.join(repoRoot, "src", "client", "index.js");
}

function getConfigExamplePath() {
  if (isPackaged) {
    return path.join(getAppRootPath(), "config", "client.config.example.json");
  }
  return path.join(repoRoot, "config", "client.config.example.json");
}

function isAgentEntryAvailable() {
  return existsSync(getAgentEntryPath());
}

function getDefaultConfig() {
  const examplePath = getConfigExamplePath();
  if (existsSync(examplePath)) {
    return JSON.parse(readFileSync(examplePath, "utf8"));
  }
  return {
    server: { url: "ws://127.0.0.1:3000/ws/agent" },
    user: { email: "" },
    client: { displayName: os.hostname() },
    ui: { enabled: true, host: "127.0.0.1", port: 3080 },
    sessions: []
  };
}

function ensureClientConfig() {
  // Always use ~/.terminal-ct/ as the home dir for client config
  if (!existsSync(clientConfigDir)) {
    mkdirSync(clientConfigDir, { recursive: true });
  }

  const defaultConfig = {
    server: { url: "ws://127.0.0.1:3000/ws/agent" },
    user: { email: "" },
    machine: { machineId: `temp-${os.hostname()}` },
    identity: { bootstrapSecret: "", deviceToken: "", messageSecret: "" },
    ui: { enabled: true, host: "127.0.0.1", port: 3080 },
    sessions: []
  };

  // Helper to deeply merge and clean config
  function normalizeConfig(existing) {
    const normalized = JSON.parse(JSON.stringify(existing)); // deep clone
    let updated = false;

    // Ensure server object exists and clean it
    if (!normalized.server || typeof normalized.server !== "object") {
      normalized.server = {};
      updated = true;
    }
    if (!normalized.server.url) {
      normalized.server.url = defaultConfig.server.url;
      updated = true;
    }
    // Remove deprecated agentToken from server
    if (normalized.server.agentToken !== undefined) {
      delete normalized.server.agentToken;
      updated = true;
    }

    // Ensure user object exists
    if (!normalized.user || typeof normalized.user !== "object") {
      normalized.user = { email: "" };
      updated = true;
    }
    if (typeof normalized.user.email !== "string") {
      normalized.user.email = "";
      updated = true;
    }

    // Ensure machine object exists and has machineId
    if (!normalized.machine || typeof normalized.machine !== "object") {
      normalized.machine = {};
      updated = true;
    }
    if (!normalized.machine.machineId) {
      normalized.machine.machineId = `temp-${os.hostname()}`;
      updated = true;
    }
    // Remove deprecated ownerEmails from machine
    if (normalized.machine.ownerEmails !== undefined) {
      delete normalized.machine.ownerEmails;
      updated = true;
    }
    if (normalized.machine.ownerEmail !== undefined) {
      delete normalized.machine.ownerEmail;
      updated = true;
    }

    // Ensure identity object exists
    if (!normalized.identity || typeof normalized.identity !== "object") {
      normalized.identity = { bootstrapSecret: "", deviceToken: "", messageSecret: "" };
      updated = true;
    }
    if (typeof normalized.identity.bootstrapSecret !== "string") {
      normalized.identity.bootstrapSecret = "";
      updated = true;
    }
    if (typeof normalized.identity.deviceToken !== "string") {
      normalized.identity.deviceToken = "";
      updated = true;
    }
    if (typeof normalized.identity.messageSecret !== "string") {
      normalized.identity.messageSecret = "";
      updated = true;
    }

    // Ensure ui object exists
    if (!normalized.ui || typeof normalized.ui !== "object") {
      normalized.ui = { enabled: true, host: "127.0.0.1", port: 3080 };
      updated = true;
    }

    // Remove deprecated client object
    if (normalized.client !== undefined) {
      delete normalized.client;
      updated = true;
    }

    // Remove deprecated sessionDefaults (use sessions instead)
    if (normalized.sessionDefaults !== undefined) {
      delete normalized.sessionDefaults;
      updated = true;
    }

    return { normalized, updated };
  }

  if (!existsSync(clientConfigPath)) {
    // Create new config
    try {
      writeFileSync(clientConfigPath, JSON.stringify(defaultConfig, null, 2), "utf8");
      console.log(`Created default config at ${clientConfigPath}`);
    } catch (e) {
      console.error(`Failed to create default config: ${e.message}`);
    }
    return true;
  }

  // Check and fix existing config
  try {
    const existingConfig = JSON.parse(readFileSync(clientConfigPath, "utf8"));
    const { normalized, updated } = normalizeConfig(existingConfig);
    if (updated) {
      writeFileSync(clientConfigPath, JSON.stringify(normalized, null, 2), "utf8");
      console.log(`Fixed and updated config at ${clientConfigPath}`);
    }
  } catch (e) {
    console.error(`Failed to fix config: ${e.message}`);
    // Config file is corrupt, recreate it
    try {
      writeFileSync(clientConfigPath, JSON.stringify(defaultConfig, null, 2), "utf8");
      console.log(`Recreated default config at ${clientConfigPath}`);
    } catch (e2) {
      console.error(`Failed to recreate default config: ${e2.message}`);
    }
  }
  return true;
}

function getAgentStatus() {
  return new Promise((resolve) => {
    const port = getUiPortFromConfig();
    const request = http.get(`http://127.0.0.1:${port}/api/health`, (response) => {
      response.resume();
      if (response.statusCode === 200) {
        let data = "";
        response.on("data", (chunk) => { data += chunk; });
        response.on("end", () => {
          try {
            const json = JSON.parse(data);
            const connected = json.remoteConnection?.connected;
            resolve(connected ? "已连接" : "未连接");
          } catch {
            resolve("未知");
          }
        });
      } else {
        resolve("未连接");
      }
    });
    request.on("error", () => {
      resolve("未连接");
    });
    request.setTimeout(2000, () => {
      request.destroy();
      resolve("未连接");
    });
  });
}

async function updateTrayTooltip() {
  if (!tray) return;
  const status = await getAgentStatus();
  const machineName = os.hostname();
  tray.setToolTip(`Terminal CT\n设备: ${machineName}\n状态: ${status}`);
}

function buildTrayMenu() {
  const status = agentStatus;
  return Menu.buildFromTemplate([
    {
      label: `状态: ${status}`,
      enabled: false
    },
    { type: "separator" },
    {
      label: "打开界面",
      click: () => {
        if (mainWindow) {
          mainWindow.show();
          mainWindow.focus();
        }
      }
    },
    {
      label: "刷新状态",
      click: async () => {
        await updateTrayTooltip();
      }
    },
    { type: "separator" },
    {
      label: "打开配置目录",
      click: () => {
        void shell.openPath(clientConfigDir);
      }
    },
    {
      label: "打开日志目录",
      click: () => {
        void shell.openPath(path.join(clientConfigDir, "logs"));
      }
    },
    { type: "separator" },
    {
      label: "退出",
      click: () => {
        shuttingDown = true;
        app.quit();
      }
    }
  ]);
}

function createTray() {
  const icon = loadAppIcon();
  tray = new Tray(icon);

  tray.setContextMenu(buildTrayMenu());
  tray.setToolTip(`Terminal CT\n设备: ${os.hostname()}\n状态: ${agentStatus}`);

  tray.on("double-click", () => {
    if (mainWindow) {
      mainWindow.show();
      mainWindow.focus();
    }
  });

  // 定期更新状态
  setInterval(() => {
    updateTrayTooltip();
  }, 10000);
}

function spawnAgentProcess() {
  if (agentProcess || !isAgentEntryAvailable()) {
    console.error(`Agent entry not available: ${getAgentEntryPath()}`);
    return;
  }

  const agentPath = getAgentEntryPath();
  const env = {
    ...process.env,
    TERMINAL_CT_HOME: appHomeDir
  };

  env.ELECTRON_RUN_AS_NODE = "1";

  agentProcess = spawn(getAgentExePath(), [agentPath], {
    cwd: path.dirname(app.getPath("exe")),
    env,
    stdio: "pipe",
    windowsHide: true
  });

  let stderrData = "";

  agentProcess.stderr?.on("data", (data) => {
    stderrData += data.toString();
  });

  agentProcess.on("exit", (code, signal) => {
    const terminated = shuttingDown ? "closing" : "exited unexpectedly";
    console.log(`embedded agent ${terminated} (code=${code ?? "null"}, signal=${signal ?? "null"})`);
    if (stderrData) {
      console.error("Agent stderr:", stderrData);
    }
    agentProcess = null;
    if (!shuttingDown && mainWindow && !mainWindow.isDestroyed()) {
      dialog.showErrorBox(
        "Agent 已退出",
        `内置 agent 进程已退出 (code: ${code})。\n\nstderr: ${stderrData.slice(0, 500)}`
      );
    }
  });

  console.log(`Agent process spawned with pid ${agentProcess.pid}, entry: ${agentPath}`);
}

function waitForLocalUi(timeoutMs = 30000) {
  const port = getUiPortFromConfig();
  const startedAt = Date.now();

  return new Promise((resolve, reject) => {
    const check = () => {
      const testUrl = `http://127.0.0.1:${port}/api/health`;
      console.log(`Checking ${testUrl}...`);
      const request = http.get(testUrl, (response) => {
        response.resume();
        if (response.statusCode === 200) {
          localUiUrl = `http://127.0.0.1:${port}/`;
          console.log(`UI available at ${localUiUrl}`);
          resolve();
          return;
        }
        if (Date.now() - startedAt >= timeoutMs) {
          reject(new Error(`local ui returned ${response.statusCode}`));
          return;
        }
        setTimeout(check, 500);
      });
      request.on("error", () => {
        if (Date.now() - startedAt >= timeoutMs) {
          reject(new Error(`local ui did not start on port ${port}`));
          return;
        }
        setTimeout(check, 500);
      });
    };
    check();
  });
}

async function createMainWindow() {
  ensureClientConfig();

  if (!isAgentEntryAvailable()) {
    await dialog.showMessageBox({
      type: "error",
      title: "缺少 Client 源码",
      message: `未找到 ${getAgentEntryPath()}，当前 Electron 壳层无法启动内置 client。`
    });
    app.quit();
    return;
  }

  updateLocalUiUrl();
  spawnAgentProcess();

  try {
    await waitForLocalUi();
  } catch (error) {
    await dialog.showMessageBox({
      type: "error",
      title: "Client 启动失败",
      message: `本地 UI 服务启动失败: ${error.message}`,
      detail: "请检查配置文件和网络设置。"
    });
    app.quit();
    return;
  }

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: "Terminal CT",
    icon: loadAppIcon(),
    webPreferences: {
      contextIsolation: true,
      sandbox: false,
      nodeIntegration: false
    }
  });

  mainWindow.on("close", (event) => {
    if (!shuttingDown) {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  await mainWindow.loadURL(localUiUrl);
  mainWindow.show();
  console.log(`Main window loaded ${localUiUrl}`);
}

app.whenReady().then(async () => {
  // 单实例锁 - 确保只有一个实例运行
  const gotTheLock = app.requestSingleInstanceLock();
  if (!gotTheLock) {
    app.quit();
    return;
  }

  // 已有实例时，点击 exe 聚焦到已打开的窗口
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) {
        mainWindow.restore();
      }
      mainWindow.show();
      mainWindow.focus();
    }
  });

  // 隐藏菜单栏
  Menu.setApplicationMenu(null);

  createTray();

  try {
    await createMainWindow();
  } catch (error) {
    await dialog.showMessageBox({
      type: "error",
      title: "启动失败",
      message: "Electron Terminal CT 启动失败",
      detail: error.message
    });
    app.quit();
  }
});

app.on("window-all-closed", () => {
  // 不退出，保持在托盘运行
});

app.on("before-quit", () => {
  shuttingDown = true;
  if (agentProcess) {
    agentProcess.kill();
    agentProcess = null;
  }
});

app.on("activate", async () => {
  if (mainWindow) {
    mainWindow.show();
    mainWindow.focus();
  } else if (isAgentEntryAvailable()) {
    try {
      await createMainWindow();
    } catch (error) {
      await dialog.showMessageBox({
        type: "error",
        title: "无法重新打开窗口",
        message: error.message
      });
    }
  }
});
