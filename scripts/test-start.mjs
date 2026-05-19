#!/usr/bin/env node
/**
 * Terminal CT 测试环境启动脚本
 * 同时启动 Server 和 Client 进行集成测试
 *
 * 使用方式:
 *   node scripts/test-start.mjs              # 默认前台运行
 *   node scripts/test-start.mjs --background # 后台运行
 *   node scripts/test-start.mjs --stop       # 停止后台进程
 */

import { spawn, execSync } from "node:child_process";
import { existsSync, writeFileSync, readFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, "..");
const testRuntimeDir = path.join(repoRoot, "test-runtime");

// 配置文件路径
const SERVER_CONFIG = path.join(repoRoot, "config", "server.config.test.json");
const CLIENT_CONFIG = path.join(repoRoot, "config", "client.config.test.json");

// PID 文件
const PID_DIR = path.join(testRuntimeDir, "pids");
const SERVER_PID_FILE = path.join(PID_DIR, "server.pid");
const CLIENT_PID_FILE = path.join(PID_DIR, "client.pid");

function ensureTestRuntime() {
  if (!existsSync(testRuntimeDir)) {
    mkdirSync(testRuntimeDir, { recursive: true });
  }
  if (!existsSync(PID_DIR)) {
    mkdirSync(PID_DIR, { recursive: true });
  }
}

function readPid(pidFile) {
  if (existsSync(pidFile)) {
    try {
      const pid = parseInt(readFileSync(pidFile, "utf8").trim());
      return isNaN(pid) ? null : pid;
    } catch {
      return null;
    }
  }
  return null;
}

function writePid(pidFile, pid) {
  writeFileSync(pidFile, String(pid));
}

function isProcessRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function killProcess(pid) {
  if (pid && isProcessRunning(pid)) {
    try {
      process.kill(pid, "SIGTERM");
      console.log(`已终止进程 ${pid}`);
      return true;
    } catch (e) {
      console.error(`无法终止进程 ${pid}: ${e.message}`);
      return false;
    }
  }
  return false;
}

function stopBackgroundProcesses() {
  console.log("正在停止测试环境...");

  const serverPid = readPid(SERVER_PID_FILE);
  const clientPid = readPid(CLIENT_PID_FILE);

  if (serverPid) killProcess(serverPid);
  if (clientPid) killProcess(clientPid);

  // 清理 PID 文件
  try {
    if (existsSync(SERVER_PID_FILE)) require("node:fs").unlinkSync(SERVER_PID_FILE);
    if (existsSync(CLIENT_PID_FILE)) require("node:fs").unlinkSync(CLIENT_PID_FILE);
  } catch {}

  console.log("测试环境已停止");
}

async function waitForServer(timeoutMs = 30000) {
  const { default: http } = await import("node:http");
  const start = Date.now();

  return new Promise((resolve, reject) => {
    const check = () => {
      const req = http.get("http://127.0.0.1:3000/api/health", (res) => {
        if (res.statusCode === 200) {
          resolve();
        } else if (Date.now() - start >= timeoutMs) {
          reject(new Error("Server 启动超时"));
        } else {
          setTimeout(check, 500);
        }
      });
      req.on("error", () => {
        if (Date.now() - start >= timeoutMs) {
          reject(new Error("Server 启动超时"));
        } else {
          setTimeout(check, 500);
        }
      });
    };
    check();
  });
}

async function waitForClient(timeoutMs = 30000) {
  const { default: http } = await import("node:http");
  const start = Date.now();

  return new Promise((resolve, reject) => {
    const check = () => {
      const req = http.get("http://127.0.0.1:3080/api/health", (res) => {
        if (res.statusCode === 200) {
          resolve();
        } else if (Date.now() - start >= timeoutMs) {
          reject(new Error("Client 启动超时"));
        } else {
          setTimeout(check, 500);
        }
      });
      req.on("error", () => {
        if (Date.now() - start >= timeoutMs) {
          reject(new Error("Client 启动超时"));
        } else {
          setTimeout(check, 500);
        }
      });
    };
    check();
  });
}

function startServer(background = false) {
  console.log("启动 Server...");
  const serverEnv = {
    ...process.env,
    TERMINAL_CT_HOME: testRuntimeDir,
    NODE_ENV: "test"
  };

  const serverProcess = spawn(
    process.execPath,
    [path.join(repoRoot, "src", "server", "index.js"), "--config", SERVER_CONFIG],
    {
      cwd: repoRoot,
      env: serverEnv,
      stdio: background ? "pipe" : "inherit",
      detached: background
    }
  );

  if (background) {
    serverProcess.unref();
    writePid(SERVER_PID_FILE, serverProcess.pid);
    console.log(`Server 已启动 (PID: ${serverProcess.pid})`);
  } else {
    serverProcess.on("exit", (code) => {
      if (code !== 0) {
        console.error(`Server 进程退出，代码: ${code}`);
        process.exit(code);
      }
    });
  }

  return serverProcess;
}

function startClient(background = false) {
  console.log("启动 Client...");
  const clientEnv = {
    ...process.env,
    TERMINAL_CT_HOME: testRuntimeDir,
    NODE_ENV: "test"
  };

  const clientProcess = spawn(
    process.execPath,
    [path.join(repoRoot, "src", "client", "index.js"), "--config", CLIENT_CONFIG],
    {
      cwd: repoRoot,
      env: clientEnv,
      stdio: background ? "pipe" : "inherit",
      detached: background
    }
  );

  if (background) {
    clientProcess.unref();
    writePid(CLIENT_PID_FILE, clientProcess.pid);
    console.log(`Client 已启动 (PID: ${clientProcess.pid})`);
  } else {
    clientProcess.on("exit", (code) => {
      if (code !== 0) {
        console.error(`Client 进程退出，代码: ${code}`);
        process.exit(code);
      }
    });
  }

  return clientProcess;
}

function printBanner() {
  console.log(`
╔═══════════════════════════════════════════════════════════╗
║           Terminal CT 测试环境                           ║
╠═══════════════════════════════════════════════════════════╣
║  Server:  http://127.0.0.1:3000                         ║
║  Client:  http://127.0.0.1:3080                         ║
║                                                           ║
║  Web UI:  http://127.0.0.1:3000/                         ║
║  Mobile:  http://127.0.0.1:3000/m                       ║
║  Apply:   http://127.0.0.1:3000/apply                   ║
╠═══════════════════════════════════════════════════════════╣
║  停止测试: Ctrl+C 或 node scripts/test-start.mjs --stop  ║
╚═══════════════════════════════════════════════════════════╝
  `);
}

// 主逻辑
const args = process.argv.slice(2);

if (args.includes("--stop")) {
  stopBackgroundProcesses();
  process.exit(0);
}

if (args.includes("--background")) {
  // 后台模式
  ensureTestRuntime();
  stopBackgroundProcesses(); // 清理旧的

  const serverProc = startServer(true);
  const clientProc = startClient(true);

  console.log("等待服务启动...");
  await new Promise(r => setTimeout(r, 2000));

  console.log(`
测试环境已在后台启动！
运行时目录: ${testRuntimeDir}

停止命令: node scripts/test-start.mjs --stop
  `);
  process.exit(0);
}

// 前台模式
ensureTestRuntime();
printBanner();

console.log("检查配置文件...");
if (!existsSync(SERVER_CONFIG)) {
  console.error(`Server 配置不存在: ${SERVER_CONFIG}`);
  process.exit(1);
}
if (!existsSync(CLIENT_CONFIG)) {
  console.error(`Client 配置不存在: ${CLIENT_CONFIG}`);
  process.exit(1);
}

console.log("启动 Server...");
startServer(false);

console.log("\n等待 Server 就绪...");
try {
  await waitForServer();
  console.log("Server 已就绪");
} catch (e) {
  console.error(`Server 启动失败: ${e.message}`);
  process.exit(1);
}

console.log("\n启动 Client...");
startClient(false);

console.log("\n等待 Client 就绪...");
try {
  await waitForClient();
  console.log("Client 已就绪");
} catch (e) {
  console.error(`Client 启动失败: ${e.message}`);
  process.exit(1);
}

printBanner();
console.log("测试环境运行中，按 Ctrl+C 停止\n");

// 清理函数
process.on("SIGINT", () => {
  console.log("\n正在停止测试环境...");
  stopBackgroundProcesses();
  process.exit(0);
});

process.on("SIGTERM", () => {
  stopBackgroundProcesses();
  process.exit(0);
});
