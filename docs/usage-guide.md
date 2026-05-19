# 使用文档

## 1. 当前能力

当前版本已经覆盖这几条主线：

- 服务端公开申请页与申请 API
- 管理员 CLI 审批、启用、禁用、审计
- 邮箱验证码登录
- `clientToken` 长期令牌认证
- Agent 首次 `bootstrapSecret` 引导注册
- Agent 后续 `deviceToken + messageSecret` 固定凭据接入
- 远端 WebSocket 会话级加密
- 远端 REST API
- Agent 本地 UI 与远端 UI 并行可用
- Electron agent-client 桌面壳层脚手架

## 2. 运行前提

### 基础运行

- Node.js `22+`
- npm

### 打包

- Bun `1.x`

### Electron 桌面壳层

- 首次拉取新版本后，需要重新执行一次 `npm install`
- 因为新增了 `electron` 和 `electron-builder` 开发依赖

## 3. 核心身份模型

### 用户身份

服务端现在支持两类用户登录方式：

1. OTP 会话
   通过邮箱验证码登录，默认有效 `12` 小时
2. `clientToken`
   审批通过后生成的长期令牌，可直接作为 API / WebSocket 认证凭据

### 设备身份

Agent 现在支持两阶段设备身份：

1. 首次引导
   使用 `bootstrapSecret` 或兼容的旧 `server.agentToken`
2. 固定设备身份
   服务端首次注册后签发 `deviceToken + messageSecret`

### 安全通道

远端链路现在有两层：

- 认证层
  OTP / `clientToken` / `deviceToken`
- 应用层消息加密
  - 浏览器远端 WebSocket：使用 `channelSecret`
  - Agent 远端 WebSocket：使用 `messageSecret`

说明：

- 这不是零信任 E2EE
- 服务端仍然是可信节点
- 但终端消息已经不再以明文 JSON 在 WebSocket 中裸传

## 4. 初始化

### 安装依赖

```powershell
npm install
```

### 初始化 Home 配置

```powershell
npm run init:home:server
npm run init:home:agent
```

如果你希望服务端从偏生产样例开始：

```powershell
npm run init:home:server:prod
```

生成路径：

- `~/.terminal-ct/server/config.json`
- `~/.terminal-ct/agent/config.json`

## 5. 配置要点

### Server

至少确认这些字段：

- `port`
- `agentToken`
- `trustedIps`
- `publicRegistration.enabled`
- `smtp.*`

推荐同时确认：

- `access.defaultUserTtlMs`
- `access.defaultDeviceTtlMs`
- `auth.sessionTtlMs`
- `ui.historyPreviewBytes`
- `ui.historyPageBytes`

说明：

- `auth.allowedEmails` 现在只是静态兼容白名单，可留空
- 推荐用户主要通过“公开申请 + CLI 审批”进入系统

### Agent

至少确认这些字段：

- `server.url`
- `machine.machineId`
- `machine.displayName`
- `machine.ownerEmails`

首次引导时可额外填写：

- `identity.bootstrapSecret`

设备注册完成后，Agent 会自动写入：

- `~/.terminal-ct/agent/runtime/remote-identity.json`

其中保存：

- `deviceToken`
- `messageSecret`
- `credentialsIssuedAt`

如果这个文件已经存在，Agent 会优先使用它，而不是继续依赖 `bootstrapSecret`。

## 6. 公开申请与审批

### 用户申请

入口：

- 页面：`http://<server>:3000/apply`
- API：`POST /api/public/apply`

字段：

- `email`
- `displayName`
- `reason`
- `deviceName` 可选

### 管理员审批

查看待审批：

```powershell
npm run admin -- pending list
```

通过：

```powershell
npm run admin -- pending approve <requestId>
```

拒绝：

```powershell
npm run admin -- pending reject <requestId> --reason "text"
```

审批通过后：

- 动态授权用户会写入 `access-state.json`
- 如果 SMTP 已配置，会发送审批结果邮件
- 邮件里包含：
  - `clientToken`
  - `bootstrapSecret`

### 常用管理员命令

```powershell
npm run admin -- user list
npm run admin -- user show you@example.com
npm run admin -- user enable you@example.com --display-name "Your Name"
npm run admin -- user disable you@example.com --reason "temporary disabled"

npm run admin -- device list
npm run admin -- device show win11-work
npm run admin -- device enable win11-work
npm run admin -- device disable win11-work --reason "retired"
npm run admin -- device issue win11-work

npm run admin -- audit tail 50
```

## 7. Agent 首次接入流程

### 推荐方式

1. 用户先完成公开申请
2. 管理员审批通过
3. 用户从邮件中拿到 `bootstrapSecret`
4. 在 Agent 配置里填入：
   - `machine.ownerEmails`
   - `identity.bootstrapSecret`
5. 启动 Agent
6. 服务端签发设备凭据
7. Agent 自动写入 `runtime/remote-identity.json`
8. 之后重启 Agent，将优先使用 `deviceToken + messageSecret`

### 兼容方式

如果你还没切到 bootstrap 模型，仍然可以继续使用：

- `server.agentToken`

但这只是兼容入口，不再是推荐长期模式。

## 8. 启动

### 启动服务端

```powershell
npm run server:home
```

### 启动 Agent

```powershell
npm run agent:home
```

### 启动 Electron 桌面壳层

```powershell
npm run electron:dev
```

说明：

- Electron 当前是“启动本地 agent 并打开本地 UI”的最小壳层
- 需要先准备好 `~/.terminal-ct/agent/config.json`

## 9. 访问入口

### 服务端

- 桌面页：`http://<server>:3000/`
- 移动页：`http://<server>:3000/m`
- 公开申请页：`http://<server>:3000/apply`
- 健康检查：`http://<server>:3000/api/health`

### Agent 本机

- 桌面页：`http://127.0.0.1:3080/`
- 移动页：`http://127.0.0.1:3080/m`
- 健康检查：`http://127.0.0.1:3080/api/health`

## 10. 远端 API

当前已提供的核心 API：

- `GET /api/auth/status`
- `POST /api/auth/request-code`
- `POST /api/auth/verify`
- `POST /api/auth/logout`
- `GET /api/me`
- `GET /api/registry`
- `GET /api/devices`
- `GET /api/sessions`
- `POST /api/sessions`
- `GET /api/sessions/:machineId/:sessionId`
- `GET /api/sessions/:machineId/:sessionId/history`
- `POST /api/sessions/:machineId/:sessionId/control`
- `POST /api/sessions/:machineId/:sessionId/input`
- `POST /api/sessions/:machineId/:sessionId/resize`
- `POST /api/sessions/:machineId/:sessionId/close`

### API 认证方式

支持两种：

1. OTP 登录后的短期 `token`
2. 审批邮件里的长期 `clientToken`

`Authorization` 头示例：

```text
Authorization: Bearer <token-or-clientToken>
```

## 11. 运行目录

### Server

```text
~/.terminal-ct/server/
  config.json
  logs/
    server.out.log
    server.err.log
  runtime/
    server.pid
    auth-state.json
    access-state.json
```

### Agent

```text
~/.terminal-ct/agent/
  config.json
  logs/
    agent.out.log
    agent.err.log
  runtime/
    agent.pid
    sessions.json
    remote-identity.json
```

## 12. 常见问题

### Agent 报 `401 Invalid agent token`

优先检查：

- 是否已经写入 `runtime/remote-identity.json`
- 如果没有，是否正确配置了 `identity.bootstrapSecret` 或兼容的 `server.agentToken`
- 服务端是否已审批对应邮箱

### Agent 报邮箱未批准

优先检查：

- `machine.ownerEmails` 是否包含审批通过的邮箱
- 首次 bootstrap 时，`machine.ownerEmails` 是否包含发放该 `bootstrapSecret` 的邮箱

### 页面能登录但 WebSocket 不出终端内容

优先检查：

- 浏览器本地存储里是否有旧 token，但没有新的 `channelSecret`
- 刷新页面后是否重新走了 `/api/auth/status`
- 服务端和浏览器控制台里是否有 `secure.frame` 相关报错

### 想直接看某个用户或设备的长期凭据

用管理员 CLI：

```powershell
npm run admin -- user show you@example.com
npm run admin -- device show win11-work
```
