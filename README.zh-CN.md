# Terminal CT

跨平台远程终端查看与控制工具。

## 功能特性

- 通过浏览器查看和控制多个 PTY 终端
- 通过服务端远程访问多台 Agent 设备
- 支持桌面浏览器、移动浏览器和 Electron 桌面壳层
- 实时终端输出流
- 会话历史预览和分页加载
- 可选端到端消息加密

## 快速安装

### Linux/macOS 客户端（源码）

```bash
curl -fsSL https://raw.githubusercontent.com/zhi159/terminal-ct-tool/main/scripts/install/install-client-linux.sh | bash
```

或带参数：

```bash
curl -fsSL https://raw.githubusercontent.com/zhi159/terminal-ct-tool/main/scripts/install/install-client-linux.sh | bash -s -- --server-url "ws://你的服务端:3000/ws/agent" --token "你的令牌"
```

或手动编译：

```bash
git clone <仓库地址>
cd terminal-ct
npm install
npm run package:agent
```

### Windows 客户端（Electron）

1. 从 releases 页面下载：
   ```
   https://github.com/zhi159/terminal-ct-tool/releases/terminal-ct-win.zip
   ```
2. 解压到任意目录
3. 运行 `Terminal CT.exe`

或使用 PowerShell：

```powershell
irm https://raw.githubusercontent.com/zhi159/terminal-ct-tool/main/scripts/install/install-client-win.ps1 | iex
```

### Linux 服务端

```bash
curl -fsSL https://raw.githubusercontent.com/zhi159/terminal-ct-tool/main/scripts/install/install-server-linux.sh | bash
```

或从源码编译：

```bash
git clone <仓库地址>
cd terminal-ct
npm install
npm run package:server:linux:x64
```

## 快速开始

### 1. 配置服务端

编辑 `~/.terminal-ct/server/config.json`：

```json
{
  "port": 3000,
  "auth": {
    "mode": "agentToken",
    "agentToken": "你的共享密钥"
  }
}
```

- `mode: "agentToken"` - 简单的令牌认证模式
- `agentToken` - 服务端和客户端共享的密钥

### 2. 配置客户端

编辑 `~/.terminal-ct/agent/config.json`：

```json
{
  "server": {
    "url": "ws://你的服务端:3000/ws/agent"
  },
  "identity": {
    "bootstrapSecret": "你的共享密钥"
  },
  "machine": {
    "displayName": "我的电脑"
  }
}
```

- `bootstrapSecret` - 必须与服务端的 `auth.agentToken` 一致
- `server.url` - 服务端的 WebSocket 地址

### 3. 运行

**启动服务端：**
```bash
npm run server:home
```

**启动客户端：**
```bash
npm run agent:home
```

**Electron（Windows）：**
双击 `Terminal CT.exe`

### 4. 访问

| 类型 | 地址 |
|------|------|
| Agent 桌面端 | http://127.0.0.1:3080/ |
| Agent 移动端 | http://127.0.0.1:3080/m |
| 服务端（管理） | http://你的服务端:3000/ |

## 认证模式

| 模式 | 适用场景 | 配置方式 |
|------|----------|----------|
| `agentToken` | 快速部署、内网环境 | 服务端和客户端使用相同令牌 |
| `identity` | 生产环境、多用户 | 邮箱注册 + 管理员审批 |

## 架构

```
浏览器 <--WebSocket--> 服务端 <--WebSocket--> Agent <--PTY--> Shell
浏览器 <--WebSocket--> Agent（本地模式，端口 3080）
```

- **Server**：WebSocket 中继、认证、访问控制
- **Agent**：PTY 会话管理、本地 UI（端口 3080）
- **Client**：浏览器或 Electron 桌面壳层

## 系统要求

- **Agent**：Node.js 22+、node-pty（需为目标平台编译）
- **Server**：Linux x64/arm64（编译后二进制，无需 Node.js）
- **Client**：任意现代浏览器 / Windows 10+（Electron）

## 目录结构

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

## 文档

- [项目说明](docs/project-overview.md)
- [使用文档](docs/usage-guide.md)
- [部署文档](docs/deployment-guide.md)
- [打包文档](docs/packaging-guide.md)
