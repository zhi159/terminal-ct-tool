#!/usr/bin/env node
/**
 * CLI 配置管理脚本
 *
 * 用于在无界面环境下管理客户端配置
 *
 * 用法:
 *   npm run config -- list                    # 查看所有配置
 *   npm run config -- get server.url         # 获取配置项
 *   npm run config -- set server.url <value> # 设置配置项
 *   npm run config -- delete <key>            # 删除配置项
 */

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..");

function resolveClientConfigPath() {
  const home = process.env.HOME || process.env.USERPROFILE;
  const paths = [
    path.join(home, ".terminal-ct", "agent", "config.json"),
    path.join(home, ".terminal-ct", "client", "config.json"),
    path.join(projectRoot, "config", "agent.config.json"),
    path.join(projectRoot, "config", "client.config.json"),
  ];

  for (const p of paths) {
    if (existsSync(p)) return p;
  }
  return paths[0]; // 默认返回第一个路径（即使不存在）
}

function loadConfig(configPath) {
  if (existsSync(configPath)) {
    return JSON.parse(readFileSync(configPath, "utf8"));
  }
  return {};
}

function saveConfig(configPath, config) {
  writeFileSync(configPath, JSON.stringify(config, null, 2));
  console.log(`[Config] 已保存配置到: ${configPath}`);
}

function getNestedValue(obj, path) {
  return path.split(".").reduce((current, key) => current?.[key], obj);
}

function setNestedValue(obj, path, value) {
  const keys = path.split(".");
  const lastKey = keys.pop();
  const target = keys.reduce((current, key) => {
    if (!(key in current)) current[key] = {};
    return current[key];
  }, obj);
  target[lastKey] = value;
}

function deleteNestedValue(obj, path) {
  const keys = path.split(".");
  const lastKey = keys.pop();
  const target = keys.reduce((current, key) => current?.[key], obj);
  if (target) delete target[lastKey];
}

function printHelp() {
  console.log(`
CLI 配置管理脚本

用法:
  npm run config -- list                    # 查看所有配置
  npm run config -- get <key>               # 获取配置项（如 server.url）
  npm run config -- set <key> <value>      # 设置配置项
  npm run config -- delete <key>           # 删除配置项

配置路径:
  ~/.terminal-ct/agent/config.json
  或项目 config/agent.config.json

示例:
  npm run config -- get server.url
  npm run config -- set server.url "ws://localhost:3000/ws/agent"
  npm run config -- set auth.mode "otp"
  npm run config -- set user.email "test@example.com"
  npm run config -- delete identity.bootstrapSecret
`);
}

async function main() {
  const args = process.argv.slice(2);
  const subcommand = args[0];

  if (!subcommand || subcommand === "help" || subcommand === "--help") {
    printHelp();
    return;
  }

  const configPath = resolveClientConfigPath();
  console.log(`[Config] 配置文件: ${configPath}`);
  console.log();

  const config = loadConfig(configPath);

  switch (subcommand) {
    case "list":
    case "ls":
      console.log("当前配置:");
      console.log(JSON.stringify(config, null, 2));
      break;

    case "get": {
      const key = args[1];
      if (!key) {
        console.error("[Config] 错误: 请指定配置键");
        console.error("示例: npm run config -- get server.url");
        process.exit(1);
      }
      const value = getNestedValue(config, key);
      if (value === undefined) {
        console.log(`[Config] 配置项 "${key}" 不存在`);
      } else {
        console.log(`[Config] ${key} = ${JSON.stringify(value)}`);
      }
      break;
    }

    case "set": {
      const key = args[1];
      let value = args[2];
      if (!key) {
        console.error("[Config] 错误: 请指定配置键");
        console.error("示例: npm run config -- set server.url \"ws://localhost:3000\"");
        process.exit(1);
      }
      if (!value) {
        console.error("[Config] 错误: 请指定配置值");
        console.error("示例: npm run config -- set server.url \"ws://localhost:3000\"");
        process.exit(1);
      }
      // 尝试解析为 JSON（支持布尔值、数字、对象等）
      try {
        value = JSON.parse(value);
      } catch {
        // 如果不是有效 JSON，保持为字符串
      }
      setNestedValue(config, key, value);
      saveConfig(configPath, config);
      console.log(`[Config] 已设置 ${key} = ${JSON.stringify(value)}`);
      break;
    }

    case "delete":
    case "rm": {
      const key = args[1];
      if (!key) {
        console.error("[Config] 错误: 请指定要删除的配置键");
        console.error("示例: npm run config -- delete identity.bootstrapSecret");
        process.exit(1);
      }
      if (getNestedValue(config, key) === undefined) {
        console.log(`[Config] 配置项 "${key}" 不存在，无需删除`);
      } else {
        deleteNestedValue(config, key);
        saveConfig(configPath, config);
        console.log(`[Config] 已删除配置项 ${key}`);
      }
      break;
    }

    default:
      console.error(`[Config] 未知命令: ${subcommand}`);
      printHelp();
      process.exit(1);
  }
}

main();
