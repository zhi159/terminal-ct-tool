import { loadAgentConfig } from "./config.js";
import { RemoteAgentConnection } from "./remote-connection.js";
import { SessionNoteStore } from "./session-notes.js";
import { SessionManager } from "./session-manager.js";
import { SyncManager } from "./sync-manager.js";
import { loadClientIdentity } from "./client-identity-store.js";
import { startLocalUiServer } from "./ui-server.js";
import { createFileLogger, writePidFile } from "../shared/file-logger.js";
import * as readline from "node:readline";

/**
 * 从 CLI 读取 OTP 验证码（用于无界面模式）
 */
function readOtpCodeFromCli(email) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout
    });

    rl.question(`[CLI] Please enter OTP code sent to ${email}: `, (code) => {
      rl.close();
      resolve(code.trim());
    });
  });
}

async function main() {
  const config = await loadAgentConfig();
  writePidFile(config.paths.pidPath);
  const log = createFileLogger({
    name: "Client",
    logPath: config.paths.logPath,
    errorLogPath: config.paths.errorLogPath
  });

  process.on("unhandledRejection", (error) => {
    log.error("unhandled rejection", error);
  });

  process.on("uncaughtException", (error) => {
    log.error("uncaught exception", error);
  });

  log.info(`using config ${config.configPath}`);
  log.info(`state dir ${config.paths.rootDir}`);
  log.info(
    `machine id ${config.machine.machineIdBase} -> ${config.machine.machineId} (${config.machine.machineCodeSource})`
  );
  log.info(`auth mode: ${config.auth?.mode || "auto"}`);
  if (config.machine.ownerEmails.length > 0) {
    log.info(`machine owner emails ${config.machine.ownerEmails.join(", ")}`);
  } else {
    log.warn("machine ownerEmails is empty: remote server registration may be rejected.");
  }

  const sessionManager = new SessionManager(config, {
    log
  });

  const syncManager = new SyncManager({
    clientIdentity: loadClientIdentity(config.paths.runtimeDir),
    serverUrl: config.server?.url,
    log
  });

  sessionManager.on("session.note.saved", ({ sessionId, note }) => {
    syncManager.pushNote(sessionId, note);
  });
  const noteStore = new SessionNoteStore({
    rootDir: config.paths.noteRootDir,
    machineId: config.machine.machineId,
    inlineMaxBytes: config.notes.inlineMaxBytes,
    inlineMaxLines: config.notes.inlineMaxLines,
    maxHistoryEntries: config.notes.maxHistoryEntries,
    log
  });
  const remoteConnection = new RemoteAgentConnection(config, sessionManager, {
    noteStore,
    log
  });

  // 如果配置了 OTP authMode 且没有 UI，提示用户使用 CLI OTP
  const needsCliOtp = config.auth?.mode === "otp" ||
    (config.auth?.mode === "auto" && !config.ui?.enabled && config.user?.email);

  if (needsCliOtp) {
    // 检查是否已有 clientToken
    const existingIdentity = loadClientIdentity(config.paths.runtimeDir);
    if (existingIdentity.clientToken) {
      console.log(`[OTP] 发现已保存的 clientToken，将使用它连接`);
    } else {
      // 提示用户使用 CLI OTP 脚本
      console.log(`\n========================================`);
      console.log(`[OTP] 需要完成邮箱验证`);
      console.log(`[OTP] 请在新终端运行以下命令发送验证码:`);
      console.log(`[OTP]   npm run otp:send`);
      console.log(`[OTP] 或`);
      console.log(`[OTP]   node scripts/cli-otp.mjs send`);
      console.log(`[OTP]`);
      console.log(`[OTP] 收到验证码后，运行以下命令完成验证:`);
      console.log(`[OTP]   npm run otp:verify 123456`);
      console.log(`[OTP] 或`);
      console.log(`[OTP]   node scripts/cli-otp.mjs verify 123456`);
      console.log(`[OTP]`);
      console.log(`[OTP] 客户端将等待 120 秒...`);
      console.log(`[OTP] 验证完成后客户端将自动继续`);
      console.log(`========================================\n`);

      // 启动后台检查
      const startTime = Date.now();
      const checkInterval = setInterval(() => {
        const identity = loadClientIdentity(config.paths.runtimeDir);
        if (identity.clientToken) {
          console.log(`[OTP] 检测到 clientToken，验证完成!`);
          clearInterval(checkInterval);
          clearTimeout(timeout);
        } else if (Date.now() - startTime > 120000) {
          console.log(`[OTP] 等待超时，请手动完成验证后重启客户端`);
          clearInterval(checkInterval);
          clearTimeout(timeout);
        }
      }, 2000);

      const timeout = setTimeout(() => {
        clearInterval(checkInterval);
        console.log(`[OTP] 等待结束，请运行 npm run otp:verify 完成验证`);
      }, 120000);
    }
  }

  startLocalUiServer(config, {
    log,
    sessionManager,
    remoteConnection,
    noteStore
  });

  sessionManager.on("session-started", (session) => {
    remoteConnection.safeSend("agent.session.started", {
      session
    });
  });

  sessionManager.on("session-updated", (session) => {
    remoteConnection.safeSend("agent.session.updated", {
      session
    });
  });

  sessionManager.on("session-output", ({ sessionId, data }) => {
    remoteConnection.sendEncryptedSessionOutput(sessionId, data);
  });

  sessionManager.on("session-exit", ({ sessionId, exitCode, signal, reason }) => {
    remoteConnection.safeSend("agent.session.exit", {
      sessionId,
      exitCode,
      signal,
      reason
    });
  });

  sessionManager.on("session-error", ({ sessionId, error }) => {
    remoteConnection.safeSend("agent.session.error", {
      sessionId,
      error
    });
  });

  noteStore.on("updated", (payload) => {
    remoteConnection.safeSend("agent.note.updated", payload);
  });

  sessionManager.startAll();
  remoteConnection.start();
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
