# Plan: Agent → Client 升级改造（用户中心化架构）

## Context

**问题背景：**
- 当前 Agent 用 deviceToken/bootstrapSecret 连接服务端，是设备维度的认证
- 服务端显示"所有注册过的设备"，但管理员无法有效管理（无法删除、无法批量清理）
- 用户无法自行管理自己名下的设备

**改造目标：**
1. Agent 改名为 Client，登录凭证从设备凭证改为用户 OTP 凭证
2. Client 登录后与服务端同步数据（sessions、notes、config 做备份）
3. 本地数据为真相，服务端仅为备份，冲突时本地优先
4. Web 端和 Client 端界面统一，Client 本地保留独立 UI

---

## 核心架构变化

```
当前：
Agent (deviceToken) ──WS──> Server ──WS──> Web UI
                        (relay only)

改造后：
Client (user OTP) ──WS──> Server (user data hub) ──WS──> Web UI
                          ↕ (数据备份同步)
                   Client 本地存储 (真相)
```

**数据流向：**
- 终端输出：Client 本地处理（不经过服务端中转，仅中继到订阅的 Web 端）
- 登录：Client 连服务端时用用户 OTP 登录（复用 /api/auth/request-code + /api/auth/verify），平时本地 3080 UI 无需认证
- 数据备份：sessions.json、notes、config 登录成功后推送到服务端
- Web 访问：当 Web UI 连接服务端时，看到的是服务端已有数据 + 各在线 Client 的实时 session

**关键设计澄清：**
- Client 本地 3080 UI **无需登录**，设备自身即身份（跟现在 Agent 一样）
- 只有"上线"（连接服务端）时才需要 OTP 邮箱认证，确认"这个设备属于这个邮箱用户"
- 设备通过 `email`（不是 `ownerEmails`）与服务端关联
- 离线期间 Client 正常工作；重连时自动用缓存的 email+agentToken 恢复身份

---

## Phase 1: 身份模型改造

### 1.1 服务端改造：复用 OTP 流程，Client 通过 session token 注册

**文件：** `src/server/index.js`

- Client 复用现有 `/api/auth/request-code` + `/api/auth/verify`
- 验证成功后，服务端返回 `{ token, email, expiresAt, sessionKey }`
- Client 用返回的 session token 通过 `?token={token}` 连接 `/ws/agent`
- Broker 识别 token 类型（user session token），自动完成 device 注册

**Broker 端改造（`src/server/broker.js`）：**
- `agent.hello` 中 `ownerEmails` → 改为 `email`（来自 session token 中的用户邮箱）
- 设备通过 `email` 关联到用户（替代原 `ownerEmails` 匹配逻辑）
- 服务端自动维护 `email → machineId[]` 的关联（用于 Web 端展示用户所有设备）

### 1.2 服务端 Broker 改造

**文件：** `src/server/broker.js`

- `agent.hello` 消息中 `ownerEmails` → 改为直接传 `email`（用户邮箱）
- `machine.info` 中增加 `userEmail` 字段
- `serializeMachinesForEmail()` 逻辑不变，但按 `userEmail` 而非 `ownerEmails` 过滤

### 1.3 Agent → Client 登录流程改造

**文件：** `src/agent/remote-connection.js`

- 移除 `deviceToken`/`bootstrapSecret` 相关逻辑
- 新增 `login()` 方法：
  1. 调用 `POST /api/auth/request-code` 发送 OTP 到邮箱
  2. 调用 `POST /api/auth/verify` 验证，Server 返回 `{ token, email, expiresAt }`
  3. 保存 `email` 和 `token`（作为 agentToken）到本地持久化
- 后续 WS 连接用 `?token={token}` 方式
- Client 本地 3080 UI 无需登录；只有连服务端时才需要 OTP 身份验证

### 1.4 配置文件字段变更

**文件：** `config/agent.config.example.json`

移除：`identity.bootstrapSecret`、`identity.deviceToken`、`identity.messageSecret`
新增：`user.email`（当前登录用户）、`user.agentToken`（服务端 session token）

---

## Phase 2: 服务端用户数据存储

### 2.1 新建 UserDataStore

**文件：** `src/server/user-data-store.js`（新建）

```javascript
// 服务端存储结构
server/
  user-data/
    {email-sha256-16char}/
      meta.json           // { lastSyncAt, linkedMachines[] }
      sessions.json       // 用户所有 session descriptors
      config.json         // 用户 agent 配置备份
      notes/
        {machineId}/
          {sessionId}/
            active.md
            meta.json
```

核心方法：
- `pull(email)` — 返回用户所有备份数据
- `push(email, data)` — 接收本地推送（全量覆盖，本地 wins）
- `mergeNote(email, machineId, sessionId, note)` — 追加笔记历史

### 2.2 新增 Sync REST API

**文件：** `src/server/index.js`

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/sync/pull` | 拉取用户所有备份数据 |
| POST | `/api/sync/push` | 推送本地数据到服务端（服务端做合并存储） |
| GET | `/api/user/devices` | 获取用户关联的所有设备信息 |

认证：均使用用户 session token（`Authorization: Bearer {token}`）

---

## Phase 3: Client 端同步模块

### 3.1 新建 AgentUserDataStore

**文件：** `src/agent/user-data-store.js`（新建）

本地用户数据存储，结构同服务端但存于 `~/.terminal-ct/agent/user-data/{email-hash}/`

### 3.2 新建 SyncManager

**文件：** `src/agent/sync-manager.js`（新建）

核心职责：
- `pullFromServer()` — 登录成功后拉取服务端备份，合并到本地（本地 wins）
- `pushToServer()` — 本地变更后推送完整数据到服务端
- 触发时机：登录成功时、session 增删改时、note 保存时、重连后

**冲突解决（本地 wins）：**
```javascript
mergeWithLocalWins(local, server) {
  // server 数据作为 base，本地数据覆盖上去
  // 即：local 存在 → 用 local；local 不存在 → 用 server
  return { ...server, ...local };
}
```

### 3.3 现有模块改造

**文件：** `src/agent/session-manager.js`
- session descriptor 增加 `userEmail` 字段
- 动态 session 持久化时包含 `userEmail`

**文件：** `src/agent/session-notes.js`
- 笔记存储路径增加 `userEmail` namespace

**文件：** `src/agent/local-ui-broker.js`
- machineInfo 增加 `userEmail`
- session 创建/销毁时触发 SyncManager

**文件：** `src/agent/index.js`
- 启动时检查是否有已保存的 user session
- 实例化 SyncManager 并绑定事件

---

## Phase 4: 统一界面

### 4.1 Client 端 UI 改造

**文件：** `src/agent/ui-server.js`
- 保留 3080 端口本地 UI
- `/ws/local` WebSocket 升级时，从请求中解析用户 email（通过 HTTP header 或 cookie）
- 用户通过 `POST /api/agent/login` 登录后，client 保存 session，后续请求带上

**文件：** `public/app.js`
- 增加 agent login 模式（检测到是 client 端时显示登录入口）
- 统一 session 列表来源：本地 session（来自 local broker）+ 远程 session（来自服务端 registry）
- "我的设备"列表显示用户关联的所有 machineId

### 4.2 Web 端不变

Web UI（连接服务端的浏览器）逻辑基本不变，只在 session 列表中能看到用户关联的所有 client 的实时 session

---

## Phase 5: 过渡兼容（可选）

- 服务端同时支持旧 `deviceToken` 方式和新的 `agentToken` 方式
- 渐进式切换：先改服务端兼容两种方式，再升级 client

---

## Phase 6: Electron 桌面客户端完善

### 6.1 首次运行向导

**文件：** `apps/agent-client-electron/main.mjs`

首次启动检测流程：
1. 检测 `~/.terminal-ct/agent/config.json` 是否存在
2. 若不存在，显示"欢迎使用 Terminal CT"引导页
3. 用户输入邮箱 → 发送 OTP → 验证 → 完成注册
4. 自动写入 config，跳转到主界面

### 6.2 托盘与窗口管理

- 最小化到系统托盘
- 托盘菜单：打开界面、查看日志、退出
- 关闭按钮默认最小化到托盘（非完全退出）

### 6.3 服务端连接状态 UI

- 状态栏显示：在线/离线/同步中
- 离线时本地 UI 正常工作
- 重连后自动同步数据

### 6.4 跨平台单文件打包

用户要求：Windows / macOS / Linux 安装后均只有一个可执行文件 + 卸载程序。

| 平台 | 打包方案 | 输出 |
|------|---------|------|
| Windows | electron-builder + NSIS | `Terminal CT.exe` + 卸载程序 |
| macOS | electron-builder + DMG | `Terminal CT.app`（标准单包形式）+ DMG 卸载流程 |
| Linux | electron-builder + AppImage | 单 `.AppImage` 文件（本身即单文件，可卸载） |

**实现方式：**
- electron-builder 的 NSIS target（Windows）生成单 `.exe` 安装包，安装后为单可执行文件 + Add/Remove Programs 卸载
- macOS DMG 为标准 `.app` 单包形式（本身就是单文件 bundle）
- Linux AppImage 本身即为单文件可执行

**关键配置（`electron-builder.json`）：**
```json
{
  "appId": "com.terminalct.client",
  "productName": "Terminal CT",
  "directories": {
    "output": "dist/electron"
  },
  "win": {
    "target": [
      { "target": "nsis", "arch": ["x64"] }
    ],
    "artifactName": "${productName}.${ext}"
  },
  "nsis": {
    "oneClick": false,
    "allowToChangeInstallationDirectory": true,
    "createDesktopShortcut": true,
    "createStartMenuShortcut": true,
    "shortcutName": "Terminal CT"
  },
  "mac": {
    "target": [
      { "target": "dmg", "arch": ["x64", "arm64"] }
    ]
  },
  "linux": {
    "target": [
      { "target": "AppImage", "arch": ["x64"] }
    ]
  }
}
```

---

## 关键文件清单

| 文件 | 动作 | 说明 |
|------|------|------|
| `src/server/user-data-store.js` | **新建** | 服务端用户数据存储 |
| `src/server/index.js` | 修改 | 新增 sync API，改造 WS agent 认证 |
| `src/server/broker.js` | 修改 | `agent.hello` 改用 `email` |
| `src/server/auth-manager.js` | 修改 | 复用 OTP session token |
| `src/agent/remote-connection.js` | 修改 | 移除 deviceToken，改为 OTP login + `agentToken` |
| `src/agent/sync-manager.js` | **新建** | 同步 orchestrator |
| `src/agent/user-data-store.js` | **新建** | 本地用户数据存储 |
| `src/agent/session-manager.js` | 修改 | 增加 `userEmail` 字段 |
| `src/agent/local-ui-broker.js` | 修改 | machineInfo 增加 `userEmail`，绑定 sync 触发 |
| `src/agent/index.js` | 修改 | 初始化 SyncManager |
| `src/agent/config.js` | 修改 | 字段从 `identity` 改为 `user` |
| `public/app.js` | 修改 | agent login 模式，合并本地+远程 session 列表 |
| `src/agent/ui-server.js` | 修改 | 支持用户认证的本地 WS 连接 |
| `config/agent.config.example.json` | 修改 | 字段更新 |
| `Dockerfile` | **新建** | 服务端 Docker 镜像 |
| `docker-compose.yml` | **新建** | Docker Compose 部署模板 |
| `apps/agent-client-electron/main.mjs` | 修改 | 首次运行向导、托盘管理 |
| `apps/agent-client-electron/electron-builder.json` | 修改 | NSIS/DMG/AppImage 单文件打包配置 |
| `Dockerfile` | **新建** | 服务端 Docker 镜像（Alpine + Bun） |
| `docker-compose.yml` | **新建** | Docker Compose 部署模板 |

---

## 部署与打包架构分析

### 现状

```
打包层：
┌─────────────────────────────────────────────────────────────┐
│ CLI 便携包 (zip/tar.gz)     — 各平台分别构建，需 Node.js    │
│ Server Linux 二进制 (tar.gz) — 单文件，Bun Runtime           │
│ Electron 桌面客户端          — 单文件可执行（Windows/macOS/Linux）│
└─────────────────────────────────────────────────────────────┘

部署层：
┌─────────────────────────────────────────────────────────────┐
│ Server: Linux systemd 或 Docker                              │
│ CLI:    手工部署到各终机，config 登录后自动写入               │
│ Electron: 用户下载安装，单文件可执行 + 卸载程序               │
└─────────────────────────────────────────────────────────────┘
```

### 问题分析

**打包层：**

| 问题 | 影响 |
|------|------|
| CLI 包仍依赖 Node.js 22+ | 终机必须预装 Node.js，部署繁琐 |
| node-pty 必须在目标平台编译 | 无法跨平台直接打包，必须分平台构建 |
| Electron 仅是 Agent 壳层 | 终机用户体验割裂（本地 Agent UI vs 服务端 Web UI） |
| 无 Docker | 服务端部署只能靠 systemd，运维门槛高 |

**部署层（与新方案冲突的核心问题）：**

| 现状 | 与新方案冲突点 |
|------|---------------|
| Agent config 手工填写 `machineId`、`ownerEmails` | 新方案中 `machineId` 由服务端分配，`ownerEmails` 变 `email` |
| 用户需要联系管理员获取 `bootstrapSecret` | 新方案中用户自己用 OTP 注册，无需管理员介入 |
| 设备永久注册到服务端，无法删除清理 | 新方案中用户可自行管理名下设备 |
| 无数据备份同步 | 新方案中 Client 登录后自动同步数据到服务端 |

### 改造建议

#### 5.1 部署架构重组

```
新部署架构：
┌──────────────────────────────────────────────────────────────────┐
│                      服务端 (Linux/Docker)                        │
│   - REST API (认证、数据同步)                                      │
│   - WebSocket Relay (终端中继)                                     │
│   - 用户数据备份存储 (user-data/)                                  │
│   - 管理 API (admin CLI)                                          │
└──────────────────────────────────────────────────────────────────┘
            ↑ OTP 登录         ↑ WS 中继
            │                  │
┌───────────┴────────────────────────────────────────────────────┐
│                     Electron 桌面客户端                           │
│   - 内嵌 Client 引擎 (node-pty + 会话管理)                        │
│   - 首次运行：邮箱注册 → OTP 验证 → 上线                          │
│   - 本地数据存储 (真相)                                            │
│   - 登录后自动同步数据到服务端                                      │
│   - 同时支持连接本地 (离线) 和服务端 (远程)                         │
└──────────────────────────────────────────────────────────────────┘
         ↑ 本地 PTY              ↑ 远程终端
         │                        │
      [终机] ← 本地使用      [远程用户] ← 浏览器访问 Web UI
```

**关键变化：** Electron 不再只是"壳层"，而是**唯一的终机部署形态**。不再需要独立的 Agent 部署包。

#### 5.2 打包架构重组

| 包 | 构建方式 | 分发对象 | 说明 |
|----|---------|---------|------|
| `terminal-ct-server` | Bun 编译单文件 | 服务端运维 | 不变，Linux only |
| `terminal-ct-electron` | electron-builder | 终机用户 | 主要分发形式，跨平台 |
| `terminal-ct-agent` (可选) | Bun 编译 + node-pty | 仅限需要纯命令行/无桌面的场景 | 保留，Server 直接管理 |

**为什么 Electron 成为主要形态：**
- 终机用户体验一致：下载 → 安装 → 邮箱登录 → 完成
- 无需终机预装 Node.js（Electron 包含 Chromium + Node）
- 可内嵌 Client 引擎，无需单独部署 Agent
- 离线时本地 UI 正常工作，登录后自动同步

#### 5.3 服务端 Docker 化（新增）

**文件：** `Dockerfile`、`docker-compose.yml`（新建）

```yaml
# docker-compose.yml 示意
services:
  terminal-ct-server:
    image: terminal-ct/server:latest
    ports:
      - "3000:3000"
    volumes:
      - ./data/server:/root/.terminal-ct/server
      - ./data/user-data:/root/.terminal-ct/server/user-data
    environment:
      - TZ=Asia/Shanghai
    restart: unless-stopped
```

```dockerfile
# Dockerfile 示意
FROM oven/bun:1-alpine
WORKDIR /app
COPY dist/terminal-ct-server /app/terminal-ct-server
EXPOSE 3000
CMD ["./terminal-ct-server"]
```

降低服务端部署门槛，运维不需要装 Node.js 或 Bun。

#### 5.4 Electron 打包完善

当前 Electron 只是最小壳层，改造后需要增强：

| 功能 | 说明 |
|------|------|
| 首次运行向导 | 检测是否已登录，未登录显示邮箱输入 → OTP → 完成注册 |
| 内嵌 Client 引擎 | 将 Agent 代码内嵌到 Electron 中，spawn 子进程 |
| 服务端连接状态 | UI 显示在线/离线状态，离线时本地可用 |
| 数据同步状态 | UI 显示同步状态，最后同步时间 |
| 自动更新 | electron-updater（后续迭代） |
| 托盘 | 最小化到托盘，后台运行 |

**Electron 内嵌 Agent 架构：**
```
Electron Main Process
├── spawn Client Engine (子进程, node src/agent/index.js)
│   ├── PTY Session Management
│   ├── Local UI Broker (port 3080)
│   └── Remote Connection (opt-in, 连接服务端)
└── Browser Window (加载 http://127.0.0.1:3080/)
    └── app.js (同一套 Web UI)
```

#### 5.5 CLI 包定位调整

改造后 Agent 便携包定位变为：

| 场景 | 使用包 |
|------|------|
| 有桌面环境的终机用户 | 用 Electron 客户端 |
| 无桌面环境的服务器 | 用 CLI 包（纯命令行） |
| 需要最小化资源的场景 | 用 CLI 包 |

CLI 包 config 字段变化（对应 Phase 1.4）：
```jsonc
// 新版 config，不再有 identity.*
{
  "server": {
    "url": "ws://server:3000/ws/agent",
    "userAgentToken": ""  // 登录后由 Client 自动写入
  },
  "machine": {
    "machineId": "",       // 登录后由服务端分配
    "displayName": "",
    "userEmail": ""        // 登录后由服务端写入
  },
  "user": {
    "email": "",
    "agentToken": ""       // 登录成功后写入
  }
}
```

---

## 方案文件输出（改造后）

改造完成后，完整发布包结构：

```
dist/
├── terminal-ct-server-linux-x64.tar.gz        # 服务端 Linux 包（Bun 单文件）
├── terminal-ct-server-linux-x64-musl.tar.gz   # Alpine Linux
├── terminal-ct-server-docker/                  # Docker 部署（新建）
│   ├── Dockerfile
│   └── docker-compose.yml
├── terminal-ct-cli-linux-x64.tar.gz          # CLI 包（改名，纯命令行）
├── terminal-ct-cli-win32-x64.zip
├── terminal-ct-cli-darwin-x64.tar.gz
└── 桌面客户端（单文件可执行）:
    ├── Terminal CT.exe                        # Windows NSIS 单安装包
    ├── Terminal CT.dmg                        # macOS DMG（.app 单包）
    └── Terminal CT.AppImage                   # Linux AppImage（单文件）
```

**服务端运维部署选择：**
1. 直接部署 Linux 二进制 + systemd（现有方式）
2. Docker 部署（新方式，一行命令启动）

| 文件 | 动作 | 说明 |
|------|------|------|
| `src/server/auth-manager.js` | 修改 | 新增 `issueAgentToken()` |
| `src/server/index.js` | 修改 | 新增 `/api/agent/login`、`/api/sync/pull`、`/api/sync/push`、`/api/user/devices` |
| `src/server/broker.js` | 修改 | `agent.hello` 改用 `email`，`machine.info` 增加 `userEmail` |
| `src/server/user-data-store.js` | 新建 | 服务端用户数据存储 |
| `src/agent/remote-connection.js` | 修改 | 移除 deviceToken，改为 OTP login + `agentToken` |
| `src/agent/sync-manager.js` | 新建 | 同步 orchestrator |
| `src/agent/user-data-store.js` | 新建 | 本地用户数据存储 |
| `src/agent/session-manager.js` | 修改 | 增加 `userEmail` 字段 |
| `src/agent/local-ui-broker.js` | 修改 | machineInfo 增加 `userEmail`，绑定 sync 触发 |
| `src/agent/index.js` | 修改 | 初始化 SyncManager |
| `src/agent/config.js` | 修改 | 字段从 `identity` 改为 `user` |
| `public/app.js` | 修改 | agent login 模式，合并本地+远程 session 列表 |
| `src/agent/ui-server.js` | 修改 | 支持用户认证的本地 WS 连接 |
| `config/agent.config.example.json` | 修改 | 字段更新 |

---

## 验证计划

1. **本地运行验证：**
   - `npm run server:home` 启动服务端
   - `npm run agent:home` 启动改造后的 client
   - client 用 OTP 登录，观察 /api/agent/login 返回
   - 登录后 client 推送数据到服务端
   - 浏览器访问服务端 Web UI，看到 client 的 session

2. **数据一致性验证：**
   - 模拟离线修改 → 重连 → 验证本地数据覆盖服务端
   - 多设备场景（未来扩展）

3. **回归验证：**
   - 现有 admin CLI 命令仍正常（`device list/show/enable/disable`）
   - 现有 OTP 登录流程不受影响
   - 现有 WebSocket 协议消息格式兼容
