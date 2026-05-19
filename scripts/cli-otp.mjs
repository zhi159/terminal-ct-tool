#!/usr/bin/env node
/**
 * CLI OTP 认证脚本
 *
 * 用于在无界面环境下完成邮箱验证码认证，获取 clientToken
 *
 * 用法:
 *   npm run otp                    # 发送验证码（等同于界面点击"发送验证码"）
 *   npm run otp:verify 123456      # 验证验证码（等同于界面输入验证码并点击"确认"）
 *   node scripts/cli-otp.mjs send  # 发送验证码
 *   node scripts/cli-otp.mjs verify 123456  # 验证验证码
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as readline from "node:readline";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..");

// ============================================
// 工具函数
// ============================================

function resolveClientConfig() {
  const configPaths = [
    path.join(process.env.HOME || process.env.USERPROFILE, ".terminal-ct", "agent", "config.json"),
    path.join(process.env.HOME || process.env.USERPROFILE, ".terminal-ct", "client", "config.json"),
    path.join(projectRoot, "config", "agent.config.json"),
    path.join(projectRoot, "config", "client.config.json"),
  ];

  for (const configPath of configPaths) {
    if (existsSync(configPath)) {
      return { path: configPath, config: JSON.parse(readFileSync(configPath, "utf8")) };
    }
  }
  return null;
}

function resolveRuntimeDir() {
  const home = process.env.HOME || process.env.USERPROFILE;
  return path.join(home, ".terminal-ct", "agent", "runtime");
}

function resolveIdentityPath() {
  return path.join(resolveRuntimeDir(), "client-identity.json");
}

function normalizeServerUrl(url) {
  if (url.startsWith("http://")) return `ws://${url.slice("http://".length)}`;
  if (url.startsWith("https://")) return `wss://${url.slice("https://".length)}`;
  return url;
}

function getHttpUrl(wsUrl) {
  try {
    const url = new URL(wsUrl);
    url.protocol = url.protocol === "wss:" ? "https:" : "http:";
    url.pathname = "/";
    return url.toString().replace(/\/$/, "");
  } catch {
    return wsUrl;
  }
}

function saveClientIdentity(identityPath, data) {
  const dir = path.dirname(identityPath);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileSync(identityPath, JSON.stringify(data, null, 2));
}

function readClientIdentity(identityPath) {
  if (existsSync(identityPath)) {
    return JSON.parse(readFileSync(identityPath, "utf8"));
  }
  return {};
}

function loadConfig() {
  const configData = resolveClientConfig();
  if (!configData) {
    console.error("[OTP] 错误: 未找到客户端配置文件");
    console.error("[OTP] 请确保 ~/.terminal-ct/agent/config.json 或 config/agent.config.json 存在");
    process.exit(1);
  }

  const { path: configPath, config } = configData;
  console.log(`[OTP] 使用配置: ${configPath}`);

  const email = config.user?.email;
  if (!email) {
    console.error("[OTP] 错误: 配置中未设置邮箱 (user.email)");
    process.exit(1);
  }

  const serverUrl = config.server?.url;
  if (!serverUrl) {
    console.error("[OTP] 错误: 配置中未设置服务端地址 (server.url)");
    process.exit(1);
  }

  return { configPath, config, email, serverUrl };
}

// ============================================
// API 调用
// ============================================

async function requestOtpCode(email, httpUrl) {
  const url = `${httpUrl}/api/auth/request-code`;
  console.log(`[OTP] 请求验证码到: ${email}`);
  console.log(`[OTP] POST ${url}`);

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email })
  });

  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "请求验证码失败");
  return data;
}

async function verifyOtpCode(email, code, httpUrl) {
  const url = `${httpUrl}/api/auth/verify`;
  console.log(`[OTP] 验证验证码...`);

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, code })
  });

  const data = await res.json();
  if (!res.ok || !data.token) throw new Error(data.error || "验证码验证失败");
  return data;
}

async function registerDevice(token, machineInfo, httpUrl) {
  const url = `${httpUrl}/api/client/register`;
  console.log(`[OTP] 注册设备...`);

  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${token}`
    },
    body: JSON.stringify(machineInfo)
  });

  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "设备注册失败");
  return data;
}

// ============================================
// 交互式输入
// ============================================

async function askCode(email) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(`\n[OTP] 请输入发送到 ${email} 的验证码（6位数字）: `, (code) => {
      rl.close();
      resolve(code.trim());
    });
  });
}

async function askConfirm(email) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(`\n[OTP] 验证码已发送至 ${email}，验证成功后自动完成认证。是否立即输入验证码? (y/n): `, (answer) => {
      rl.close();
      resolve(answer.trim().toLowerCase());
    });
  });
}

// ============================================
// 命令处理
// ============================================

async function cmdSend(httpUrl, email) {
  console.log("\n========================================");
  console.log("  Terminal CT - 发送验证码");
  console.log("========================================\n");

  console.log(`[OTP] 邮箱: ${email}`);
  console.log(`[OTP] 服务端: ${httpUrl}`);

  await requestOtpCode(email, httpUrl);
  console.log(`\n[OTP] ✓ 验证码已发送，请查收邮件`);
  console.log(`[OTP] 输入以下命令完成验证:`);
  console.log(`[OTP]   npm run otp:verify 123456`);
  console.log(`[OTP] 或`);
  console.log(`[OTP]   node scripts/cli-otp.mjs verify 123456`);
}

async function cmdVerify(httpUrl, email, code, config) {
  console.log("\n========================================");
  console.log("  Terminal CT - 验证验证码");
  console.log("========================================\n");

  console.log(`[OTP] 邮箱: ${email}`);
  if (code) {
    console.log(`[OTP] 验证码: ${code}`);
  }

  // 检查是否已有有效凭证
  const identityPath = resolveIdentityPath();
  const identity = readClientIdentity(identityPath);
  if (identity.clientToken) {
    console.log(`[OTP] 已存在 clientToken: ${identity.clientToken.substring(0, 10)}...`);
    console.log(`[OTP] 如需重新认证，请先删除: ${identityPath}`);
    process.exit(0);
  }

  // 获取验证码
  if (!code) {
    code = await askCode(email);
  }

  if (!code || code.length !== 6) {
    console.error("[OTP] 错误: 验证码应为6位数字");
    process.exit(1);
  }

  try {
    // 验证验证码
    const sessionData = await verifyOtpCode(email, code, httpUrl);
    console.log(`[OTP] ✓ 验证码验证成功!`);

    // 注册设备获取 clientToken
    const machineInfo = {
      machineId: config.machine?.machineId || `temp-${Date.now().toString(36)}`,
      displayName: config.machine?.displayName || "CLI Device",
      platform: process.platform,
      hostname: process.hostname(),
      arch: process.arch,
      username: process.env.USER || process.env.USERNAME || "unknown"
    };
    const regData = await registerDevice(sessionData.token, machineInfo, httpUrl);
    console.log(`[OTP] ✓ 设备注册成功!`);
    console.log(`[OTP] clientToken: ${regData.clientToken?.substring(0, 10)}...`);
    console.log(`[OTP] machineId: ${regData.machineId}`);

    // 保存凭证
    saveClientIdentity(identityPath, {
      clientToken: regData.clientToken,
      machineId: regData.machineId,
      registeredAt: new Date().toISOString(),
      lastServerConnect: null
    });
    console.log(`[OTP] 已保存凭证到: ${identityPath}`);

    console.log("\n========================================");
    console.log("  认证完成!");
    console.log("========================================");
    console.log("\n现在可以启动客户端了:");
    console.log("  npm run agent:home");
    console.log("或");
    console.log("  node src/client/index.js");

  } catch (error) {
    console.error(`\n[OTP] 错误: ${error.message}`);
    process.exit(1);
  }
}

// ============================================
// 主入口
// ============================================

async function main() {
  const args = process.argv.slice(2);
  const subcommand = args[0];
  const codeArg = args.find(arg => /^\d{6}$/.test(arg)) || null;

  // 加载通用配置
  const { configPath, config, email, serverUrl } = loadConfig();
  const httpUrl = getHttpUrl(normalizeServerUrl(serverUrl));

  switch (subcommand) {
    case "send":
      // 发送验证码
      await cmdSend(httpUrl, email);
      break;

    case "verify":
      // 验证验证码
      await cmdVerify(httpUrl, email, codeArg, config);
      break;

    case undefined:
      // 无参数: 发送验证码，然后询问是否立即验证
      console.log("\n========================================");
      console.log("  Terminal CT - OTP 认证");
      console.log("========================================\n");
      console.log(`[OTP] 邮箱: ${email}`);
      console.log(`[OTP] 服务端: ${serverUrl}`);

      await requestOtpCode(email, httpUrl);
      console.log(`\n[OTP] ✓ 验证码已发送，请查收邮件`);

      const answer = await askConfirm(email);
      if (answer === "y" || answer === "yes") {
        const code = await askCode(email);
        await cmdVerify(httpUrl, email, code, config);
      } else {
        console.log(`[OTP] 可随时运行以下命令完成验证:`);
        console.log(`[OTP]   npm run otp:verify 123456`);
      }
      break;

    default:
      // 尝试作为验证码处理
      if (/^\d{6}$/.test(subcommand)) {
        console.log("[OTP] 警告: 直接传入验证码已废弃，请使用:");
        console.log("[OTP]   npm run otp:verify 123456");
        console.log("[OTP] 或");
        console.log("[OTP]   node scripts/cli-otp.mjs verify 123456");
        console.log();
        await cmdVerify(httpUrl, email, subcommand, config);
      } else {
        console.error(`[OTP] 未知命令: ${subcommand}`);
        console.error("[OTP] 用法:");
        console.error("[OTP]   npm run otp                    # 发送验证码并可选择验证");
        console.error("[OTP]   npm run otp:verify 123456      # 验证验证码");
        console.error("[OTP]   node scripts/cli-otp.mjs send  # 发送验证码");
        console.error("[OTP]   node scripts/cli-otp.mjs verify 123456  # 验证验证码");
        process.exit(1);
      }
  }
}

main();
