import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const repoRoot = process.cwd();
const entryArg = process.argv[2] || "apps/agent-client-electron/main.mjs";
const electronPackagePath = path.join(repoRoot, "node_modules", "electron", "package.json");
const electronCliPath = path.join(repoRoot, "node_modules", "electron", "cli.js");
const electronBinaryPath =
  process.platform === "win32"
    ? path.join(repoRoot, "node_modules", "electron", "dist", "electron.exe")
    : process.platform === "darwin"
      ? path.join(repoRoot, "node_modules", "electron", "dist", "Electron.app", "Contents", "MacOS", "Electron")
      : path.join(repoRoot, "node_modules", "electron", "dist", "electron");

if (!fs.existsSync(electronPackagePath) || !fs.existsSync(electronCliPath)) {
  console.error("缺少 Electron 开发依赖。");
  console.error("请先执行：npm install");
  console.error("如果之前用过仅生产依赖安装，请执行：npm install --include=dev");
  process.exit(1);
}

if (!fs.existsSync(electronBinaryPath)) {
  console.error("Electron 包存在，但运行时二进制缺失。");
  console.error("这通常表示 `npm install` 时 Electron 的 postinstall 下载失败。");
  console.error("请重新执行：npm install --include=dev");
  console.error("如果仍失败，请检查当前 npm registry / Electron mirror 是否可用。");
  process.exit(1);
}

const child = spawn(process.execPath, [electronCliPath, entryArg], {
  cwd: repoRoot,
  stdio: "inherit",
  env: process.env,
  windowsHide: false
});

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }

  process.exit(code ?? 0);
});
