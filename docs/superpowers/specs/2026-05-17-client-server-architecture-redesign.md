# Terminal CT Client-Server 架构改造方案

> 本方案整合了设计讨论中两个方向的方案，目标是建立以用户为中心、设备长期在线、数据本地优先的服务端中继架构。

## 1. 背景与目标

### 现状问题

- 设备注册到失效的全周期不完整：用户在服务端看到所有注册过的设备，但无法自行管理（无法删除、无法批量清理）
- 当前 Agent 用 `deviceToken`/`bootstrapSecret` 连接服务端，是设备维度的认证，缺乏用户身份
- 数据归属混乱：笔记、会话历史等数据在服务端和 Agent 端都有存储，边界不清
- 服务端存储了不应属于自己的业务数据

### 改造目标

1. **Agent → Client**：设备端改名为 Client，登录凭证从设备凭证改为用户凭证
2. **用户中心化**：设备归属用户（`email`），用户可自行管理名下设备（添加、删除、查看在线状态）
3. **数据本地优先**：会话、笔记、配置等业务数据全在 Client 本地；服务端只做中继，笔记等数据仅作临时缓存
4. **统一界面**：Web 端和 Client 端使用同一套前端界面
5. **简化部署**：Electron 单文件可执行 + Docker 部署服务端

### 核心架构

```
当前：
Agent (deviceToken) ──WS──> Server ──WS──> Web UI
                        (relay + 存储业务数据)

改造后：
Client ──WS──> Server ──WS──> Web UI
              ├── 设备注册表（email ↔ machineId、在线状态）
              ├── 笔记等数据临时缓存（连接时覆盖，不长期存储）
              └── 终端消息中继

Client 本地 3080 UI（离线可用）
  ├── 离线正常使用
  └── 上线后：OTP 登录 → 服务端签发 clientToken → 长期保持连接
```

---

## 2. 凭证体系

### 2.1 两套独立的 Token

| Token | 用途 | 产生方式 | 生命周期 | 存储 |
|--------|------|---------|---------|------|
| **sessionToken**（登录 Token） | 用户登录 Web/Client | OTP 验证成功服务端签发 | 有 TTL（默认 12h） | 服务端 sessions + Client 本地 |
| **clientToken**（连接 Token） | Client 连接服务端的授权凭证 | 用户首次 OTP 登录后，服务端签发并持久化到 Client | 长期有效，用户删除设备后失效 | 服务端 access-registry + Client `runtime/client-identity.json` |

> 注意：`sessionToken` 是登录态，`clientToken` 是连接授权。两者独立。

### 2.2 sessionToken 生命周期

```
用户输入邮箱 → 服务端发送 OTP → 用户提交验证码
  → 服务端验证成功 → 签发 sessionToken（含 email、expiresAt）
  → 返回给 Client/浏览器

Client 用 sessionToken 调用 /api/client/register → 服务端签发 clientToken
Web 浏览器用 sessionToken 访问 /api/user/devices 等接口
```

### 2.3 Client 注册流程

```
Client 启动
  ↓
读取 runtime/client-identity.json
  ↓
有 clientToken?
  ├─ 有 → 用 clientToken 连接 Server（WebSocket）
  │         ├─ 成功 → 在线长期保持
  │         └─ 失败（DEVICE_DELETED / 401）→ 清除 clientToken，等待重新 OTP 登录
  │
  └─ 无 → 未认证状态
            ├─ 用户在 Client UI 输入邮箱 → OTP 登录
            └─ 服务端验证成功后签发 clientToken
                ├─ Client 保存到 runtime/client-identity.json
                └─ 进入正常运行
```

### 2.4 设备删除后重连

```
用户删除设备（Web 端操作）
  → Server 清除 clientToken，status → "deleted"

设备 Client 重连（用已失效的 clientToken）
  → Server 返回 { code: "DEVICE_DELETED" }
  → Client 清除本地 clientToken
  → Client 进入未认证状态，重新 OTP 登录
  → 服务端视为新设备，签发新的 clientToken
```

---

## 3. machineId 生成策略

### 3.1 machineId 即 clientId

`machineId` 是设备的唯一标识，用于服务端关联设备与用户，一个 machineId 只能绑定一个邮箱用户。

### 3.2 生成规则

```
machineId = SHA256(MAC地址 + 设备随机码 + 时间戳).substr(0, 16)
```

- **MAC 地址**：机器网卡的物理地址，确保同设备稳定
- **设备随机码**：首次安装时随机生成，持久化到本地配置，重装后如本地配置丢失则重新生成
- **时间戳**：首次生成时的时间
- **用户不可修改 machineId**，只能修改设备的 `displayName`
- **重装后本地配置丢失**：`machineId` 会变化，服务端视为新设备

### 3.3 设备删除后

设备被删除后，Client 重新连接时：
- 若 `machineId` 不变且 clientToken 仍有效 → 服务端拒绝，需重新 OTP 授权
- 若 `machineId` 变化（本地配置丢失）→ 服务端视为新设备，用户重新 OTP 登录后绑定

---

## 4. 服务端改造

### 4.1 核心职责

服务端只做三件事：
1. **认证**：用户 OTP 登录，签发 sessionToken 和 clientToken
2. **设备注册表**：维护 `email ↔ machineId` 关系、在线状态、每个邮箱的设备数量
3. **消息中继**：转发 Client ↔ Web 的终端消息；笔记等数据仅作临时缓存

### 4.2 REST API

| 方法 | 路径 | 说明 | 认证 |
|------|------|-----|------|
| POST | `/api/auth/request-code` | 发送 OTP 验证码 | 无 |
| POST | `/api/auth/verify` | 验证 OTP，返回 sessionToken | 无 |
| POST | `/api/client/register` | Client 用 sessionToken 注册设备，签发 clientToken | sessionToken |
| GET | `/api/user/devices` | 获取用户关联的所有设备信息 | sessionToken |
| DELETE | `/api/user/devices/:machineId` | 删除用户名下指定设备 | sessionToken |
| POST | `/api/sync/push` | 推送笔记等数据到服务端临时缓存 | clientToken |
| GET | `/api/sync/pull` | 拉取服务端缓存的笔记等数据 | clientToken |

### 4.3 设备数据模型（access-registry.js）

```javascript
{
  machineId: string,              // 设备唯一标识（不可改）
  displayName: string,           // 设备显示名（用户可改）
  ownerEmail: string,           // 归属用户邮箱（主键）
  status: "enabled" | "disabled" | "deleted",  // 三态
  deletedAt: string | null,
  deleteReason: string,

  clientToken: string,           // 连接授权凭证（用户删除后清除）

  firstSeenAt: string,
  lastSeenAt: string,
  online: boolean,               // 在线状态（内存，非持久化）

  // 用户管理用
  registeredAt: string,         // 绑定到用户的时间
  machineIdGeneratedAt: string,  // machineId 生成时间
}
```

### 4.4 每个邮箱的设备数量限制

服务端配置中设置每个邮箱最大设备数（默认 10 台）。用户删除设备后名额释放。

```javascript
// config.server.config.example.json
{
  "access": {
    "maxDevicesPerEmail": 10
  }
}
```

### 4.5 新增 access-registry 方法

```javascript
// 按 email 列出用户所有设备
AccessRegistry.prototype.listDevicesByEmail(email)

// 用户删除设备（清除 clientToken，标记 deleted）
AccessRegistry.prototype.deleteDevice(machineId, { deletedByEmail })

// 设备重连时验证 clientToken
AccessRegistry.prototype.validateClientToken(machineId, clientToken)

// 注册或更新设备（带 email）
AccessRegistry.prototype.upsertDeviceWithEmail(machineId, { email, displayName, clientToken })

// 检查用户设备数量是否达到上限
AccessRegistry.prototype.canAddDevice(email)
```

### 4.6 Broker 改造

- `agent.hello` 消息：`ownerEmails` → `email`（来自 session token）
- `machine.info` 增加 `userEmail` 字段
- 新增 `client.*` 消息族：`client.list_devices`、`client.delete_device`、`client.heartbeat`
- 设备断线：`online = false`，但保留记录
- 注册时：校验该用户设备数量是否达到上限

---

## 5. 数据同步

### 5.1 服务端不做业务数据存储

服务端**不存储**会话、笔记等业务数据。只做：

- **笔记等数据的临时缓存**：Client 推送来时暂存，连接期间其他 Client 或 Web 请求时可拉取；连接断开后服务端可丢弃
- **终端消息中继**：实时转发，不存储

### 5.2 临时缓存结构（服务端）

```
server/
  cache/
    {machineId}/
      notes/
        {sessionId}/
          active.md
          meta.json
      // 连接断开后整个 {machineId}/ 目录可被清理
```

### 5.3 同步策略

- **笔记类数据**：Client 每次变更 push 到服务端缓存；其他 Client/Web 连接时可 pull。连接断开后服务端不保留。
- **会话类数据**：服务端不存储，完全由 Client 本地管理

### 5.4 离线期间

- Client 本地正常运行，所有数据可写
- 重连后自动 push 最新笔记，不丢数据

---

## 6. Client 端改造

### 6.1 目录结构

```
~/.terminal-ct/client/
  config.json                   # 用户配置
  runtime/
    client-identity.json          # clientToken、machineId、注册信息
    machine-code.json             # 设备随机码（首次生成，持久化，重装后保留则 machineId 不变）
    sessions.json               # 会话列表（本地）
    notes/                     # 笔记目录（本地）
```

### 6.2 client-identity.json

```javascript
{
  clientToken: "ctk-xxxx",     // 服务端签发的连接授权凭证
  machineId: "uuid...",        // 设备唯一标识（基于 MAC + machineCode + 时间戳）
  machineCode: "hex...",        // 设备随机码（首次生成后持久化）
  registeredAt: "ISO date",    // 绑定到用户的时间
  lastServerConnect: "ISO date"
}
```

### 6.3 核心模块

| 模块 | 职责 |
|------|-----|
| `remote-connection.js` | OTP 登录、clientToken 认证、指数退避重连 |
| `sync-manager.js` | push/pull 临时缓存（笔记等数据） |
| `session-manager.js` | PTY 会话管理 |
| `session-notes.js` | 分会话笔记（本地） |

### 6.4 长期在线机制

- 启动后保持 WebSocket 长连接
- 心跳间隔：30 秒
- 断线重连：指数退避 + jitter
- 离线期间本地 UI 正常可用

---

## 7. 前端统一界面

### 7.1 Web 端（连接服务端）

- 登录：OTP 邮箱验证码
- 设备列表：展示用户所有设备（含 displayName、在线状态、machineId）
- 操作：删除设备、控制终端、查看会话

### 7.2 Client 端本地 UI（端口 3080）

- **无需登录**：本地模式
- **上线后**：OTP 登录，将设备绑定到用户邮箱
- **统一界面**：复用的同一套 `app.js`/`mobile.js`

### 7.3 删除设备交互

```
Web 端点击"删除设备"
  → 确认对话框（提示：设备本地数据保留，重连后需重新添加）
  → Server 清除 clientToken，status → deleted
  → Client 重连收到 DEVICE_DELETED
  → Client 清除本地 clientToken，重新 OTP 登录（视为新设备绑定）
```

---

## 8. Electron 桌面客户端

### 8.1 定位

Electron 成为主要的终机部署形态（替代 CLI 便携包）：

- 用户下载 → 安装 → 邮箱登录 → 完成
- 内嵌 Client 引擎（node-pty + 会话管理）
- 离线时本地 UI 正常，登录后自动同步

### 8.2 首次运行向导

```
首次启动检测 ~/.terminal-ct/client/
  ↓
config.json 不存在 → 显示欢迎引导页
  → 用户输入邮箱 → 发送 OTP → 验证 → 完成注册
  → 生成 machineCode（首次随机生成）
  → 写入 config，跳转主界面
```

### 8.3 托盘与状态

- 最小化到系统托盘
- 托盘菜单：打开界面、查看日志、退出
- 状态栏：显示在线/离线/同步中

### 8.4 打包配置

| 平台 | 格式 | 配置文件 |
|------|-----|---------|
| Windows | electron-builder NSIS | `electron-builder-win.json` |
| macOS | electron-builder DMG | `electron-builder-mac.json` |
| Linux | electron-builder AppImage | `electron-builder-linux.json` |

各平台独立配置，互不影响。

---

## 9. 服务端部署

### 9.1 Linux 二进制（现有方式）

```
dist/terminal-ct-server-linux-x64.tar.gz
  → 解压 → ./terminal-ct-server
  → systemd 管理
```

### 9.2 Docker（新增）

```yaml
# docker-compose.yml
services:
  terminal-ct-server:
    image: terminal-ct/server:latest
    ports:
      - "3000:3000"
    volumes:
      - ./data/server:/root/.terminal-ct/server
    environment:
      - TZ=Asia/Shanghai
    restart: unless-stopped
```

```dockerfile
# Dockerfile
FROM oven/bun:1-alpine
WORKDIR /app
COPY dist/terminal-ct-server /app/terminal-ct-server
EXPOSE 3000
CMD ["./terminal-ct-server"]
```

---

## 10. 实施计划

### 阶段一：服务端核心改造

1. `access-registry.js`：`deleted` 状态、`listDevicesByEmail`、`deleteDevice`、`validateClientToken`、`upsertDeviceWithEmail`、`canAddDevice`；每个邮箱设备数量限制
2. `broker.js`：`agent.hello` 改用 `email`、`client.*` 消息处理、设备注册时校验设备数量上限
3. REST API：`/api/client/register`（签发 clientToken）、`/api/user/devices`、`DELETE /api/user/devices/:machineId`
4. `auth-manager.js`：新增 `/api/client/register` 对应的凭证签发逻辑

### 阶段二：Client 端改造

1. `src/agent/` → `src/client/` 目录重命名
2. `machine-identity.js`：改为 MAC + machineCode + 时间戳生成 machineId；新增 machineCode 持久化
3. `remote-connection.js`：OTP login + clientToken 认证
4. 新建 `sync-manager.js`：笔记等数据的 push/pull
5. `session-manager.js`、`session-notes.js`：字段调整
6. 启动流程：未认证时等待，不报错退出

### 阶段三：前端适配

1. Web 端设备列表增加"删除设备"按钮
2. 实时显示设备 online/offline 状态
3. 删除确认对话框
4. Client 连接失败（DEVICE_DELETED）的提示 UI

### 阶段四：Electron + Docker

1. Electron 首次运行向导
2. 托盘和窗口管理
3. Docker 部署文件
4. 各平台 electron-builder 独立配置文件

---

## 11. 关键文件清单

| 文件 | 动作 |
|------|-----|
| `src/server/user-data-store.js` | 废除（服务端不存储业务数据） |
| `src/server/index.js` | 修改（新增 /api/client/register、DELETE /api/user/devices/:machineId） |
| `src/server/broker.js` | 修改（email 关联、client.* 消息、设备数量上限校验） |
| `src/server/auth-manager.js` | 修改（/api/client/register 签发 clientToken） |
| `src/server/access-registry.js` | 修改（deleted 状态、删除接口、clientToken 验证、设备数量限制） |
| `src/client/`（原 `src/agent/`） | 重命名 |
| `src/client/machine-identity.js` | 修改（MAC + machineCode + 时间戳生成 machineId） |
| `src/client/machine-code-store.js` | 新建（machineCode 生成和持久化） |
| `src/client/remote-connection.js` | 修改（OTP login + clientToken） |
| `src/client/sync-manager.js` | 新建（push/pull 笔记临时缓存） |
| `src/client/session-manager.js` | 修改 |
| `src/client/session-notes.js` | 修改 |
| `src/client/index.js` | 修改（初始化 SyncManager） |
| `src/client/config.js` | 修改 |
| `public/app.js` | 修改（登录模式、合并 session 列表） |
| `src/client/ui-server.js` | 修改 |
| `config/client.config.example.json` | 新建 |
| `config/server.config.example.json` | 修改（新增 maxDevicesPerEmail） |
| `Dockerfile` | 新建 |
| `docker-compose.yml` | 新建 |
| `apps/agent-client-electron/main.mjs` | 修改（向导、托盘） |
| `apps/agent-client-electron/electron-builder-win.json` | 新建（Windows NSIS） |
| `apps/agent-client-electron/electron-builder-mac.json` | 新建（macOS DMG） |
| `apps/agent-client-electron/electron-builder-linux.json` | 新建（Linux AppImage） |
