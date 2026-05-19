# 分级初始化

本文档描述 src 下各模块的初始化顺序，按依赖层级组织。

## 层级总览

```
Tier 0  基础层        ← 最早初始化，被所有模块依赖
Tier 1  核心协议层    ← WebSocket 消息编解码
Tier 2  机器身份层    ← 硬件 UUID 检测
Tier 3  服务端核心层  ← 配置、认证、Broker
Tier 4  服务端入口层  ← HTTP 服务器启动
Tier 5  Agent 核心层  ← 会话管理、远程连接
Tier 6  Agent 入口层  ← Agent 进程启动
```

---

## Tier 0 — 基础层

所有其他模块依赖的底层工具，无外部依赖。

| 文件 | 职责 |
|------|------|
| `shared/app-paths.js` | 路径解析、`~/.terminal-ct/` 目录结构、`resolveRolePaths()` |
| `shared/json-file.js` | 原子化 JSON 读写（写 `.tmp` 再 rename） |
| `shared/file-logger.js` | 文件日志 + PID 文件写入 |
| `shared/email.js` | 邮箱格式校验与规范化 |
| `shared/runtime-root.js` | 运行时查找项目根目录（供打包二进制用） |

**初始化时机**：模块被 import 时即生效，无副作用。

---

## Tier 1 — 核心协议层

| 文件 | 职责 |
|------|------|
| `shared/protocol.js` | JSON 消息编解码 + AES-256-GCM 安全传输（`encodeMessage`/`decodeMessage`） |
| `shared/ring-buffer.js` | 终端输出历史 `StringRingBuffer`，字节限制 + 自动淘汰 |

**依赖**：`Tier 0`

**初始化时机**：Server 和 Agent 运行时都依赖此层做消息序列化。

---

## Tier 2 — 机器身份层

| 文件 | 职责 |
|------|------|
| `shared/machine-identity.js` | 平台相关硬件 UUID 检测（Windows 注册表、macOS ioreg、Linux machine-id） |

**依赖**：`Tier 0`

**初始化时机**：Agent 配置加载时使用。

---

## Tier 3 — 服务端核心层

按初始化顺序排列：

### 3.1 `server/config.js` — 配置加载
- 解析顺序：`--config` 参数 > `~/.terminal-ct/server/config.json` > `config/server.config.json`
- 提供 `loadServerConfig()` 同步函数

### 3.2 `server/ip-whitelist.js` — IP 白名单
- `parseAllowedIps()`、`isIpAllowed()`、`getRequestIp()`

### 3.3 `server/mailer.js` — 邮件发送
- 基于 `nodemailer`，需要 `smtp.*` 配置

### 3.4 `server/auth-manager.js` — 认证管理
- OTP 邮箱验证码登录（6 位码 via SMTP）
- `clientToken` 会话管理
- **依赖**：配置、邮件器、`AccessRegistry`

### 3.5 `server/access-registry.js` — 访问注册表
- 用户/设备 CRUD、审批流程、凭证发放
- 单 JSON 文件持久化 + mtime 缓存失效
- **依赖**：`Tier 0`（JSON 文件操作）

### 3.6 `server/share-registry.js` — 分享注册表
- 时限只读会话分享链接

### 3.7 `server/broker.js` — 核心消息路由器
- 管理三个连接池：`machines`（Agent）、`webClients`（浏览器）、`shareClients`（分享）
- 所有 WebSocket 消息的中转站
- **依赖**：所有上述组件（认证、访问注册表、分享注册表）

---

## Tier 4 — 服务端入口层

### `server/index.js` — HTTP 服务器启动

**初始化顺序**：

```
1. loadServerConfig()              → Tier 3.1
2. writePidFile()                  → Tier 0
3. createFileLogger()              → Tier 0
4. createMailer()                  → Tier 3.3
5. new AccessRegistry()            → Tier 3.5
6. new AuthManager()               → Tier 3.4
7. new ShareRegistry()            → Tier 3.6
8. parseAllowedIps()               → Tier 3.2
9. new Broker()                    → Tier 3.7
10. http.createServer()            → HTTP 路由绑定
11. new WebSocketServer()          → WebSocket 升级处理
12. server.listen()                → 最后：监听端口
```

**注意**：步骤 4~9 可并行初始化（各自独立），步骤 10~12 依赖前述所有组件。

---

## Tier 5 — Agent 核心层

按初始化顺序排列：

### 5.1 `agent/config.js` — 配置加载
- 异步加载：`loadAgentConfig()`
- 解析机器身份（调用 `machine-identity.js`）
- 合并 `runtime/remote-identity.json` 中的持久化凭证

### 5.2 `agent/session-manager.js` — 会话管理
- 通过 `node-pty` 创建/管理 PTY 进程
- 静态会话（配置定义）+ 动态会话（API 创建）
- 退出自动重启，动态会话持久化到 `sessions.json`

### 5.3 `agent/session-notes.js` — 会话笔记
- 每会话 Markdown 笔记，历史轮转存储

### 5.4 `agent/remote-connection.js` — 远程连接
- WebSocket 客户端连接服务端
- 指数退避重连 + jitter
- 处理凭证升级（bootstrap → 设备凭证）

### 5.5 `agent/local-ui-broker.js` — 本地 UI 代理
- 处理浏览器直连 Agent（端口 3080）
- 复制服务端 Broker 逻辑，但无认证

### 5.6 `agent/ui-server.js` — 本地 HTTP 服务器
- 以 `mode: "local"` 托管 `public/`
- WebSocket 升级 `/ws/local`

---

## Tier 6 — Agent 入口层

### `agent/index.js` — Agent 进程启动

**初始化顺序**：

```
1. loadAgentConfig()               → Tier 5.1
2. writePidFile()                  → Tier 0
3. createFileLogger()              → Tier 0
4. new SessionManager()            → Tier 5.2
5. new SessionNoteStore()          → Tier 5.3
6. new RemoteAgentConnection()     → Tier 5.4
7. startLocalUiServer()            → Tier 5.5 + 5.6
8. sessionManager.startAll()        → 启动所有 PTY 会话
9. remoteConnection.start()        → 连接远程服务端
```

**注意**：`startLocalUiServer()` 内部会创建 `LocalUiBroker` 实例并绑定 WebSocket 升级处理。

---

## 依赖关系图

```
                    ┌─────────────────┐
                    │  Tier 0 基础层  │
                    │ shared/*        │
                    └───────┬─────────┘
                            │
                            ▼
                    ┌─────────────────┐
                    │ Tier 1 协议层   │
                    │ protocol.js     │
                    │ ring-buffer.js  │
                    └───────┬─────────┘
                            │
            ┌───────────────┴───────────────┐
            ▼                               ▼
    ┌───────────────┐               ┌───────────────┐
    │ Tier 2 身份层 │               │ Tier 3 服务端  │
    │ machine-      │               │ config.js     │
    │ identity.js   │               │ ip-whitelist  │
    └───────────────┘               │ mailer.js     │
            │                      │ auth-manager  │
            │                      │ access-reg.    │
            ▼                      │ share-reg.     │
    ┌───────────────┐               │ broker.js     │
    │ Tier 5 Agent  │               └───────┬───────┘
    │ config.js     │                       │
    │ session-      │                       ▼
    │ manager.js    │               ┌───────────────┐
    │ session-      │               │ Tier 4 入口   │
    │ notes.js      │               │ server/       │
    │ remote-       │               │ index.js      │
    │ connection.js  │               └───────────────┘
    │ local-ui-      │
    │ broker.js      │
    │ ui-server.js   │
    └───────┬───────┘
            │
            ▼
    ┌───────────────┐
    │ Tier 6 入口   │
    │ agent/        │
    │ index.js      │
    └───────────────┘
```

---

## 关键设计决策

1. **分层无循环依赖**：每层只依赖其下层，同层之间无 import 依赖
2. **配置同步加载**：服务端配置 `loadServerConfig()` 同步返回，Agent 配置 `loadAgentConfig()` 为异步（需等待机器身份检测）
3. **日志最早初始化**：日志系统在所有组件之前初始化，确保 startup 阶段也能打日志
4. **Broker 是中央枢纽**：所有 WebSocket 连接最终都汇聚到 Broker，是系统中最复杂的模块
