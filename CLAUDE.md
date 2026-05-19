# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

本文件为 Claude Code (claude.ai/code) 在本仓库中工作时提供指导。

## 项目概述

Terminal CT 是一个跨平台远程终端查看与控制工具。**Agent** 在目标机器上创建 PTY 会话；**Server** 作为 WebSocket 中继中心；用户通过浏览器桌面端或移动端访问。UI 和文档均为中文。

项目重点是"终端控制"，不是桌面远控。

## 常用命令

```bash
# 安装依赖（node-pty 需编译原生模块）
npm ci

# 源码运行（使用 config/ 目录配置）
npm run server              # 服务端，端口 3000
npm run server:dev          # 开发模式（输出更详细日志）
npm run agent               # Agent，端口 3080
npm run agent:dev           # 开发模式

# 使用家目录配置运行（~/.terminal-ct/）
npm run server:home
npm run agent:home

# 初始化家目录配置
npm run init:home:server
npm run init:home:agent
npm run init:home:server:prod   # 生产环境示例配置

# 管理 CLI（用户/设备/审计）
npm run admin -- pending list
npm run admin -- user list
npm run admin -- device list
npm run admin -- audit tail 20

# 打包发布（需 Bun 1.x）
npm run package:agent                # 自动检测平台
npm run package:agent:win32:x64     # 指定平台
npm run package:server:linux        # Server Linux 包
npm run package:server:linux:x64     # 指定 target
npm run package:electron            # Electron 桌面壳层
npm run package:electron:win32      # Electron Windows
npm run package:electron:mac        # Electron macOS

# Electron 开发
npm run electron:dev                # 开发模式（需先配置 ~/.terminal-ct/agent/config.json）
```

## 架构

三层设计，JSON-over-WebSocket 协议：

```
Browser <--WS--> Server <--WS--> Agent <--PTY--> Shell 进程
Browser <--WS--> Agent (本地模式，端口 3080)
```

### 服务端 (`src/server/`)
- `index.js` — HTTP 服务器 + WebSocket 升级（`/ws/agent`、`/ws/web`、`/ws/share`），托管 `public/` 静态文件，通过 `/config.js` 注入前端配置
- `broker.js` — 核心消息路由器。管理三个连接池（`machines`、`webClients`、`shareClients`），处理会话生命周期、输入输出、控制权、历史记录和笔记消息
- `auth-manager.js` — OTP 邮箱登录（6 位验证码 via SMTP）、会话令牌管理、`clientToken` 验证
- `access-registry.js` — 用户/设备 CRUD、审批流程、凭证发放（`clientToken`/`bootstrapSecret` 给用户，`deviceToken`/`messageSecret` 给设备）、审计日志。单 JSON 文件持久化 + mtime 缓存失效
- `share-registry.js` — 时限只读会话分享链接
- `admin-cli.js` — 管理 CLI。通过 `loadServerConfig(rawArgs)` 读取配置
- `config.js` — 配置解析顺序：`--config` 参数 > `~/.terminal-ct/server/config.json` > `config/server.config.json`

### Agent (`src/agent/`)
- `index.js` — 入口点。创建 `SessionManager`、`SessionNoteStore`、`RemoteAgentConnection`、`UiServer`，绑定事件
- `session-manager.js` — 通过 `node-pty` 管理 PTY 生命周期。静态（配置定义）+ 动态（API 创建）会话，退出自动重启，动态会话持久化到 `sessions.json`
- `remote-connection.js` — WebSocket 客户端连接服务端，指数退避重连 + jitter。处理凭证升级（bootstrap → 设备凭证）
- `local-ui-broker.js` — 本地模式代理，处理浏览器直连 agent（端口 3080），复制服务端 Broker 逻辑但无认证
- `ui-server.js` — 本地 HTTP 服务器，以 `mode: "local"` 托管 `public/`，升级 `/ws/local`
- `config.js` — 异步配置加载器，解析机器身份（硬件 UUID），合并 `runtime/remote-identity.json` 中的持久化远程凭证
- `session-notes.js` — 分会话 Markdown 笔记，历史轮转存储于 `~/.terminal-ct/agent/data/session-notes/`

### Electron 桌面壳层 (`apps/agent-client-electron/`)
- 当前定位：最小可用桌面壳层。启动本地 Agent，等待本地 UI 就绪后打开 `http://127.0.0.1:3080/`
- 不依赖独立重写的客户端，复用现有 Agent 和本地 UI
- 相关文件：`main.mjs`、`electron-builder.json`

### 公共模块 (`src/shared/`)
- `protocol.js` — JSON 消息编解码，支持可选 AES-256-GCM 加密（`secure.frame` 信封）。使用 WebCrypto API（Node.js 和浏览器兼容）
- `ring-buffer.js` — `StringRingBuffer` 终端输出历史。字节限制，自动淘汰。支持快照/尾部/分页-before 模式
- `app-paths.js` — 解析 `~/.terminal-ct/`（或 `TERMINAL_CT_HOME` 环境变量）目录结构
- `machine-identity.js` — 平台相关硬件 UUID 检测（Windows 注册表、macOS ioreg、Linux machine-id），对配置的 machineId 追加 SHA-1 后缀
- `json-file.js` — 原子化 JSON 读写（先写 `.tmp` 再 rename）
- `runtime-root.js` — 运行时通过查找 `public/index.html` 确定项目根目录，对打包二进制至关重要

### 前端 (`public/`)
- 纯原生 JS（ES modules，无框架），xterm.js 5.5.0 从 CDN 加载
- `app.js` — 桌面 UI 逻辑，`mobile.js` — 移动端 UI
- `secure-channel.js` — 浏览器端 AES-256-GCM，复刻 `src/shared/protocol.js`
- 服务端和 Agent 都通过 `/config.js` 注入 `window.TCT_UI_CONFIG`，包含 `wsUrl`、`mode`（"remote" 或 "local"）、`apiBaseUrl`

## WebSocket 协议

所有消息均为 JSON，以 `type` 字段作为标识。关键消息族：

- `agent.*` — Agent 到服务端：注册（`agent.hello`）、会话生命周期、输出、笔记
- `server.*` — 服务端到 Agent：命令（创建/关闭/输入/调整大小会话）、凭证
- `web.*` / `server.*` — 浏览器到服务端和服务端到浏览器：订阅/取消订阅、控制权获取/释放、输入、历史分页

安全传输使用 AES-256-GCM（SHA-256 派生密钥）对消息包装为 `{ type: "secure.frame", iv, ciphertext }`

## 关键模式

- **全程 ESM**：`"type": "module"`，全用 `import`/`export`，用 `import.meta.url` 获取 `__dirname`
- **状态持久化**：JSON 文件原子写入，内存缓存 + mtime 失效（`cachedState` + `cachedMtimeMs`）。`mutateState` 模式：加载 → 修改 → 持久化
- **连接元数据**：每个 WebSocket 都有 `ct` 属性（role、machineId、clientId、transport 配置）
- **控制模型**：同一时刻只有一个浏览器客户端持有每个会话的输入控制权（`controllerClientId`），广播给所有观看者
- **机器可见性**：`ownerEmails` 在每台机器上，浏览器客户端只能看到自己邮箱在 `ownerEmails` 中的机器
- **凭证生命周期**：Agent 首次用 `agentToken` 或 `bootstrapSecret` 连接，服务端签发 `deviceToken` + `messageSecret`，Agent 持久化到 `runtime/remote-identity.json` 后升级为安全传输
- **错误码**：broker 中结构化错误码（`SESSION_NOT_FOUND`、`ACCESS_DENIED`、`CONTROL_TAKEN`、`AGENT_OFFLINE`），格式为 `{ error, code }`

## 构建与打包

- **运行时**：Node.js 22+ 运行 Agent，打包后服务端用 Bun 运行时（服务器无需安装 Node.js）
- **构建工具**：Bun 1.x（`Bun.build()`），Agent 用 `target: "node"` + externals，服务端用 `compile: true` 打包独立二进制
- **Agent 包**：原生模块 `node-pty` 必须在目标 OS/arch 上构建，不能跨平台直接复制 `node_modules`
- **Server Linux 包**：支持 x64、x64-baseline、x64-musl、arm64、arm64-musl
- **Electron 壳层**：当前为最小可用版本，无托盘、无自动更新

## 配置

- 服务端配置示例：`config/server.config.example.json`、`config/server.config.production.example.json`
- Agent 配置示例：`config/agent.config.example.json`（Windows）、`config/agent.unix.config.example.json`
- 运行时状态目录：
  - Server：`~/.terminal-ct/server/{config.json,logs/,runtime/}`
  - Agent：`~/.terminal-ct/agent/{config.json,logs/,runtime/}`
- Agent 配置中的 `identity` 字段（`bootstrapSecret`、`deviceToken`、`messageSecret`）由系统自动管理，无需手动设置

## 依赖

仅三个运行时依赖：`node-pty`（PTY）、`ws`（WebSocket）、`nodemailer`（SMTP）。前端 xterm.js 从 CDN 加载。

## 文档索引

- [项目说明](docs/project-overview.md) — 完整项目背景、身份模型、安全模型
- [使用文档](docs/usage-guide.md)
- [部署文档](docs/deployment-guide.md)
- [打包文档](docs/packaging-guide.md) — 三条打包线详情（Agent 便携包、Server Linux 包、Electron）
- [分批联调文档](docs/integration-batch-checklist.md)
