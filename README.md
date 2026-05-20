# Terminal CT

Terminal CT is a cross-platform remote terminal viewing and control tool.

Terminal CT 是一款跨平台远程终端查看与控制工具。

## Features / 功能特性

- View and control multiple PTY terminals via browser
- 通过浏览器查看和控制多个 PTY 终端
- Remotely access multiple Agent devices through a central Server
- 通过服务端远程访问多台 Agent 设备
- Desktop browser, mobile browser, and Electron desktop shell support
- 支持桌面浏览器、移动浏览器和 Electron 桌面壳层
- Real-time terminal output streaming
- 实时终端输出流
- Session history with preview and pagination
- 会话历史预览和分页加载
- Optional end-to-end message encryption
- 可选端到端消息加密

## windows端client界面
<img width="1266" height="793" alt="client" src="https://github.com/user-attachments/assets/aec649af-ff10-4ce9-b684-b946670915f6" />

## Quick Install / 快速安装

### Linux/macOS Agent (Source) / Linux/macOS 客户端（源码）

```bash
curl -fsSL https://raw.githubusercontent.com/zhi159/terminal-ct-tool/main/scripts/install/install-client-linux.sh | bash
```

Or manually:

```bash
git clone <repository-url>
cd terminal-ct
npm install
npm run package:agent
```

或手动编译：

```bash
git clone <仓库地址>
cd terminal-ct
npm install
npm run package:agent
```

### Windows Client (Electron) / Windows 客户端（Electron）

Download from releases:
```
https://github.com/zhi159/terminal-ct-tool/releases/terminal-ct-win.zip
```

Extract and run `Terminal CT.exe`.

从 releases 页面下载：
```
https://github.com/zhi159/terminal-ct-tool/releases/terminal-ct-win.zip
```

解压后运行 `Terminal CT.exe`。

### Linux Server / Linux 服务端

```bash
curl -fsSL https://raw.githubusercontent.com/zhi159/terminal-ct-tool/main/scripts/install/install-server-linux.sh | bash
```

Or from source:

```bash
git clone <repository-url>
cd terminal-ct
npm install
npm run package:server:linux:x64
```

或从源码编译：

```bash
git clone <仓库地址>
cd terminal-ct
npm install
npm run package:server:linux:x64
```

## Quick Start / 快速开始

### 1. Configure Server / 配置服务端

Edit `~/.terminal-ct/server/config.json`:

编辑 `~/.terminal-ct/server/config.json`:

```json
{
  "port": 3000,
  "auth": {
    "mode": "agentToken",
    "agentToken": "your-secret-token"
  }
}
```

- `mode: "agentToken"` - Simple token-based authentication, no email/OTP needed
- `agentToken` - Shared secret between server and agents

- `mode: "agentToken"` - 简单的令牌认证，无需邮箱/OTP
- `agentToken` - 服务端和客户端共享的密钥

### 2. Configure Agent / 配置客户端

Edit `~/.terminal-ct/agent/config.json`:

编辑 `~/.terminal-ct/agent/config.json`:

```json
{
  "server": {
    "url": "ws://your-server:3000/ws/agent"
  },
  "identity": {
    "bootstrapSecret": "your-secret-token"
  },
  "machine": {
    "displayName": "My Machine"
  }
}
```

- `bootstrapSecret` - Must match `auth.agentToken` on server
- `server.url` - Your server's WebSocket address

- `bootstrapSecret` - 必须与服务端的 `auth.agentToken` 一致
- `server.url` - 服务端的 WebSocket 地址

### 3. Run / 运行

**Start server:**
```bash
npm run server:home
```

**服务端启动：**
```bash
npm run server:home
```

**Start agent (another terminal):**
```bash
npm run agent:home
```

**启动客户端（另一个终端）：**
```bash
npm run agent:home
```

**Electron (Windows):**
Double-click `Terminal CT.exe`

**Electron（Windows）：**
双击 `Terminal CT.exe`

### 4. Access / 访问

| Type | URL |
|------|-----|
| Agent Desktop | http://127.0.0.1:3080/ |
| Agent Mobile | http://127.0.0.1:3080/m |
| Server (admin) | http://your-server:3000/ |

| 类型 | 地址 |
|------|------|
| Agent 桌面端 | http://127.0.0.1:3080/ |
| Agent 移动端 | http://127.0.0.1:3080/m |
| 服务端（管理） | http://你的服务端:3000/ |

## Architecture / 架构

```
Browser <--WebSocket--> Server <--WebSocket--> Agent <--PTY--> Shell
Browser <--WebSocket--> Agent (local mode, port 3080)

浏览器 <--WebSocket--> 服务端 <--WebSocket--> Agent <--PTY--> Shell
浏览器 <--WebSocket--> Agent（本地模式，端口 3080）
```

- **Server**: WebSocket relay, authentication, access control
- **Agent**: PTY session management, local UI (port 3080)
- **Client**: Browser or Electron desktop shell

- **Server**：WebSocket 中继、认证、访问控制
- **Agent**：PTY 会话管理、本地 UI（端口 3080）
- **Client**：浏览器或 Electron 桌面壳层

## Authentication Modes / 认证模式

| Mode | Use Case | Setup |
|------|----------|-------|
| `agentToken` | Quick setup, internal networks | Same token on server and agent |
| `identity` | Production, multi-user | Email registration + admin approval |

| 模式 | 适用场景 | 配置方式 |
|------|----------|----------|
| `agentToken` | 快速部署、内网环境 | 服务端和客户端使用相同令牌 |
| `identity` | 生产环境、多用户 | 邮箱注册 + 管理员审批 |

## System Requirements / 系统要求

- **Agent**: Node.js 22+, node-pty (compiled for your platform)
- **Server**: Linux x64/arm64 (compiled binary, no Node.js needed)
- **Client**: Any modern browser / Windows 10+ (Electron)

- **Agent**：Node.js 22+、node-pty（需为目标平台编译）
- **Server**：Linux x64/arm64（编译后二进制，无需 Node.js）
- **Client**：任意现代浏览器 / Windows 10+（Electron）

## Directory Structure / 目录结构

```
~/.terminal-ct/
├── server/
│   ├── config.json
│   ├── logs/
│   └── runtime/
└── agent/
    ├── config.json
    ├── logs/
    └── runtime/
```

## Documentation / 文档

- [Project Overview](docs/project-overview.md) / [项目说明](docs/project-overview.md)
- [Usage Guide](docs/usage-guide.md) / [使用文档](docs/usage-guide.md)
- [Deployment Guide](docs/deployment-guide.md) / [部署文档](docs/deployment-guide.md)
- [Packaging Guide](docs/packaging-guide.md) / [打包文档](docs/packaging-guide.md)
