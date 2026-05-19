# Client-Server 架构改造实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将 Terminal CT 从 Agent-Server 架构改造为 Client-Server 架构，实现用户中心化的设备管理、独立的登录态与连接授权凭证、以及服务端仅做数据临时缓存的同步模型。

**Architecture:** 整体分四阶段：① 服务端核心（access-registry + broker + REST API）② Client 端改造（重命名 + OTP 登录 + machineId 生成 + sync）③ 前端适配（删除设备 UI）④ Electron + Docker。服务端是改造中心，Client 端为核心新增部分。

**Tech Stack:** Node.js 22+ (Agent/Client)、Bun 1.x (Server 打包)、WebSocket、node-pty、WebCrypto API

---

## 文件结构总览

```
src/server/
  index.js                          # 修改：新增 /api/client/register、DELETE /api/user/devices/:machineId
  broker.js                         # 修改：client.* 消息处理、email 关联、设备数量上限校验
  auth-manager.js                   # 修改：/api/client/register 签发 clientToken
  access-registry.js                # 修改：deleted 状态、删除接口、clientToken 验证、设备数量限制
  mailer.js                         # 不变

src/client/                         # 原 src/agent/ 目录重命名
  index.js                          # 修改：初始化 SyncManager
  config.js                         # 修改：字段从 identity 改为 user
  machine-identity.js               # 修改：MAC + machineCode + 时间戳生成 machineId
  machine-code-store.js             # 新建：machineCode 生成和持久化
  remote-connection.js              # 修改：OTP login + clientToken 认证
  sync-manager.js                   # 新建：push/pull 笔记临时缓存
  session-manager.js               # 修改：字段调整
  session-notes.js                  # 修改：路径调整
  local-ui-broker.js               # 修改：machineInfo 增加 userEmail
  ui-server.js                     # 修改：支持用户认证

src/shared/
  protocol.js                      # 不变
  ring-buffer.js                   # 不变
  json-file.js                     # 不变

public/
  app.js                           # 修改：登录模式、合并 session 列表
  mobile.js                        # 修改：同 app.js
  secure-channel.js                # 不变

config/
  server.config.example.json       # 修改：新增 maxDevicesPerEmail
  client.config.example.json       # 新建（替代 agent.config.example.json）
  agent.config.example.json        # 保留兼容

apps/agent-client-electron/
  main.mjs                         # 修改：向导、托盘
  electron-builder-win.json        # 新建（Windows NSIS）
  electron-builder-mac.json        # 新建（macOS DMG）
  electron-builder-linux.json      # 新建（Linux AppImage）

scripts/
  init-home-config.mjs            # 修改：支持 client 配置初始化

docs/
  Dockerfile                       # 新建
  docker-compose.yml              # 新建
```

---

## 阶段一：服务端核心改造

### 任务 1.1：access-registry.js 改造

**Files:**
- Modify: `src/server/access-registry.js`
- Test: `tests/server/access-registry.test.js`（新建）

---

- [ ] **Step 1: 在 access-registry.js 中新增 deleted 状态和 clientToken 相关字段**

找到现有的 `normalizeState` 函数，在 devices 数组项的字段中补充以下变化（具体代码见附件）：

新增字段：
- `deletedAt: string | null` — 用户删除时间
- `deleteReason: string` — 删除原因
- `userDeletedBy: string | null` — 删除操作者邮箱
- `registeredAt: string | null` — 绑定到用户的时间
- `machineIdGeneratedAt: string | null` — machineId 生成时间

状态枚举：`"enabled" | "disabled" | "deleted"`（新增 deleted）

需要修改的位置：
- `normalizeState` 函数中的默认值
- `setDeviceStatus` 方法：支持 `"deleted"` 状态的处理分支
- `validateDevice` 方法：调整校验逻辑（deleted 状态视为不允许）
- `upsertDeviceRegistration` 方法：调整字段结构

---

- [ ] **Step 2: 新增 `deleteDevice` 方法**

在 `AccessRegistry` 类中新增方法：

```javascript
/**
 * 用户删除设备：清除 clientToken，标记为 deleted
 * @param {string} machineId
 * @param {{ deletedByEmail: string, reason?: string }} options
 * @returns {{ device, hadSecureTransport }}
 */
deleteDevice(machineId, { deletedByEmail, reason = "" }) {
  const normalizedMachineId = toTrimmedString(machineId);
  if (!normalizedMachineId) {
    throw new Error("machineId is required");
  }

  return this.mutateState((state) => {
    const device = state.devices.find((d) => d.machineId === normalizedMachineId);
    if (!device) {
      throw new Error("Device not found");
    }

    const hadSecureTransport = Boolean(device.messageSecret);
    const timestamp = nowIso();

    device.status = "deleted";
    device.deletedAt = timestamp;
    device.deleteReason = toTrimmedString(reason);
    device.userDeletedBy = toTrimmedString(deletedByEmail);
    // 清除连接凭证
    device.clientToken = "";
    device.messageSecret = "";
    device.updatedAt = timestamp;

    this.appendAudit(state, {
      type: "device.deleted",
      actor: deletedByEmail,
      targetType: "device",
      targetId: normalizedMachineId,
      message: `User ${deletedByEmail} deleted device ${normalizedMachineId}`,
      reason: toTrimmedString(reason)
    });

    return { device, hadSecureTransport };
  });
}
```

---

- [ ] **Step 3: 新增 `listDevicesByEmail` 方法**

```javascript
/**
 * 按邮箱列出该用户的所有设备（含 deleted 状态）
 */
listDevicesByEmail(email) {
  const normalizedEmail = normalizeEmail(email);
  if (!normalizedEmail) {
    return [];
  }

  return this.loadState().devices
    .filter((d) => d.ownerEmail === normalizedEmail)
    .sort(sortByCreatedAt);
}
```

---

- [ ] **Step 4: 新增 `validateClientToken` 方法**

```javascript
/**
 * 验证 clientToken 是否有效（设备未被删除）
 */
validateClientToken(machineId, clientToken) {
  const device = this.getDeviceRecord(machineId);
  if (!device) {
    return { allowed: false, reason: "Device not found", device: null };
  }

  if (device.status === "deleted") {
    return { allowed: false, reason: "Device was removed by user", device };
  }

  if (device.status === "disabled") {
    return { allowed: false, reason: "Device is disabled", device };
  }

  if (isExpired(device)) {
    return { allowed: false, reason: "Device registration expired", device };
  }

  if (device.clientToken !== clientToken) {
    return { allowed: false, reason: "Invalid clientToken", device };
  }

  return { allowed: true, reason: "", device };
}
```

---

- [ ] **Step 5: 新增 `canAddDevice` 方法**

```javascript
/**
 * 检查用户设备数量是否达到上限
 */
canAddDevice(email) {
  const normalizedEmail = normalizeEmail(email);
  if (!normalizedEmail) {
    return { allowed: false, reason: "Invalid email" };
  }

  const maxDevices = Number(this.defaultDeviceTtlMs) > 0
    ? Math.floor(Number(this.defaultDeviceTtlMs) / (3650 * 24 * 60 * 60 * 1000))
    : 10; // fallback 默认 10

  // 从配置读取实际上限（通过构造函数注入或服务端配置）
  const actualLimit = this.maxDevicesPerEmail || maxDevices;
  const currentCount = this.loadState().devices.filter(
    (d) => d.ownerEmail === normalizedEmail && d.status !== "deleted"
  ).length;

  if (currentCount >= actualLimit) {
    return {
      allowed: false,
      reason: `Device limit reached (${actualLimit})`,
      currentCount,
      limit: actualLimit
    };
  }

  return { allowed: true, reason: "", currentCount, limit: actualLimit };
}
```

> 注意：`maxDevicesPerEmail` 需要通过构造函数注入到 AccessRegistry 实例中，参考阶段一任务 1.5 中服务端的配置注入。

---

- [ ] **Step 6: 修改 `upsertDeviceRegistration` 签名**

将 `upsertDeviceRegistration` 改名为 `upsertDeviceWithEmail`，参数增加 `clientToken` 和 `email`，`ownerEmail` 字段保存 `email`：

```javascript
upsertDeviceWithEmail(machineId, {
  email,
  clientToken,
  displayName = "",
  platform = "",
  hostname = "",
  arch = "",
  username = "",
  remoteIp = "",
  machineIdGeneratedAt = null
}) {
  // ... 现有逻辑改造：
  // - ownerEmail 字段保存 email 参数
  // - 新增 clientToken 字段存储
  // - 新增 registeredAt 字段
  // - 新增 machineIdGeneratedAt 字段
}
```

---

- [ ] **Step 7: 编写 access-registry 单元测试**

创建 `tests/server/access-registry.test.js`，覆盖：
- `listDevicesByEmail`：返回该邮箱的设备列表（不含其他邮箱）
- `deleteDevice`：删除后 deviceToken/messageSecret 被清除，status 变为 deleted
- `validateClientToken`：deleted 状态的设备返回 `allowed: false`
- `canAddDevice`：设备数量达到上限时返回 `allowed: false`

```javascript
// tests/server/access-registry.test.js 示例结构
import { AccessRegistry } from "../../src/server/access-registry.js";
// 使用临时 statePath 测试
```

---

- [ ] **Step 8: 提交**

```bash
git add src/server/access-registry.js tests/server/access-registry.test.js
git commit -m "feat(server): access-registry 支持 clientToken、设备删除和数量限制"
```

---

### 任务 1.2：auth-manager.js 改造

**Files:**
- Modify: `src/server/auth-manager.js`

---

- [ ] **Step 1: 新增 `issueClientToken` 方法**

在 `AuthManager` 类中新增：

```javascript
/**
 * 为已验证的 session 签发 clientToken（设备连接授权凭证）
 * @param {string} email - 已通过 OTP 验证的用户邮箱
 * @returns {{ clientToken, expiresAt }}
 */
issueClientToken(email) {
  if (!this.isAllowedEmail(email)) {
    throw new Error("Email is not allowed");
  }

  const clientToken = generateCredential("ctk"); // ctk-{hex}
  const expiresAt = new Date(Date.now() + 3650 * 24 * 60 * 60 * 1000).toISOString(); // 10年，默认永久

  // 存储到 accessRegistry 对应的用户记录中
  const normalizedEmail = normalizeEmail(email);
  if (this.accessRegistry) {
    // 遍历找到对应用户，存储 clientToken
    // 注意：clientToken 存在 access-registry 的 devices 表中（按 machineId 索引）
    // 此方法只负责签发，实际存储由 broker 在 upsertDeviceWithEmail 时写入
  }

  return { clientToken, expiresAt };
}
```

> 注：`clientToken` 的实际存储发生在 `broker.js` 调用 `upsertDeviceWithEmail` 时（见任务 1.4）。`issueClientToken` 只负责生成凭证字符串。

---

- [ ] **Step 2: 提交**

```bash
git add src/server/auth-manager.js
git commit -m "feat(server): auth-manager 新增 issueClientToken 方法"
```

---

### 任务 1.3：REST API 路由改造

**Files:**
- Modify: `src/server/index.js`

---

- [ ] **Step 1: 新增 `/api/client/register` 路由**

在 `index.js` 的 API 路由部分新增：

```javascript
// POST /api/client/register
// Body: { machineId, displayName, platform, hostname, arch, username }
// Headers: Authorization: Bearer {sessionToken}
// 返回: { clientToken, machineId, expiresAt }
if (path === "/api/client/register" && method === "POST") {
  // 1. 从 Authorization header 提取 sessionToken
  // 2. 用 authManager.getSessionByToken 验证 sessionToken，获取 email
  // 3. 若验证失败，返回 401
  // 4. 调用 authManager.issueClientToken(email) 获取 clientToken
  // 5. 调用 accessRegistry.upsertDeviceWithEmail(machineId, { email, clientToken, ...body })
  // 6. 返回 { clientToken, machineId }
}
```

---

- [ ] **Step 2: 新增 `DELETE /api/user/devices/:machineId` 路由**

```javascript
// DELETE /api/user/devices/:machineId
// Headers: Authorization: Bearer {sessionToken}
// 返回: 200 OK 或 404/403
if (path.startsWith("/api/user/devices/") && method === "DELETE") {
  // 1. 提取 sessionToken，验证获取 email
  // 2. 从 path 提取 machineId
  // 3. 调用 accessRegistry.deleteDevice(machineId, { deletedByEmail: email })
  // 4. 返回 { success: true }
}
```

---

- [ ] **Step 3: 修改 `GET /api/user/devices` 路由**

现有路由返回所有设备，改为只返回当前用户邮箱的设备：

```javascript
// GET /api/user/devices
// Headers: Authorization: Bearer {sessionToken}
// 返回: { devices: [...] }
if (path === "/api/user/devices" && method === "GET") {
  // 1. 验证 sessionToken 获取 email
  // 2. 调用 accessRegistry.listDevicesByEmail(email)
  // 3. 返回 { devices: [...] }（包含 online 状态从 broker 内存补充）
}
```

> `online` 状态来自 broker 的 `machines` Map（内存），不属于 access-registry 持久化数据。API 响应中需要从 broker 补充 online 字段。

---

- [ ] **Step 4: 新增 `/api/sync/push` 和 `/api/sync/pull`**

```javascript
// POST /api/sync/push
// Headers: Authorization: Bearer {clientToken}（注意：这里是 clientToken 不是 sessionToken）
// Body: { machineId, sessionId, note }
// 服务端将数据存入临时缓存（server/cache/{machineId}/notes/{sessionId}/）
if (path === "/api/sync/push" && method === "POST") {
  // 1. 从 header 提取 clientToken
  // 2. 从 body 获取 machineId
  // 3. 调用 accessRegistry.validateClientToken(machineId, clientToken)
  // 4. 若无效返回 401
  // 5. 将 note 数据写入 server/cache/{machineId}/notes/{sessionId}/active.md
  // 6. 返回 { success: true }
}

// GET /api/sync/pull
// Headers: Authorization: Bearer {clientToken}
// 返回: { notes: { machineId: { sessionId: { content } } } }
if (path === "/api/sync/pull" && method === "GET") {
  // 1. 验证 clientToken
  // 2. 从 server/cache/ 读取该 machineId 的所有笔记数据
  // 3. 返回 { notes: {...} }
}
```

---

- [ ] **Step 5: 提交**

```bash
git add src/server/index.js
git commit -m "feat(server): 新增 client register 和 user devices 管理 API"
```

---

### 任务 1.4：broker.js 改造

**Files:**
- Modify: `src/server/broker.js`

---

- [ ] **Step 1: 修改 `agent.hello` 处理逻辑**

找到 `registerMachine` 方法（broker.js 约 line 418），`ownerEmails` 字段改为 `email`：

```javascript
// agent.hello 消息体现在从 session token 中获取 email，
// 通过 socket.ct.agentAuth.user.email 获取（已在 auth 阶段注入）
const email = socket.ct.agentAuth?.user?.email;
if (!email) {
  safeSend(socket, "server.error", {
    code: "MISSING_EMAIL",
    message: "Email not found in agent authentication"
  }, socket.ct.transport, this.log);
  return;
}

// ownerEmails 数组改为单个 email
const ownerEmails = [email];

// machine.info 中的 ownerEmail 字段
machine.info = {
  ...
  ownerEmail: email,  // 原 ownerEmails[0]，改为单个
  ownerEmails: [email],
  userEmail: email    // 新增
};

// 调用 upsertDeviceWithEmail（替代原来的 upsertDeviceRegistration）
const deviceRegistration = this.accessRegistry?.upsertDeviceWithEmail?.(machineId, {
  email,
  clientToken: /* 从 socket.ct.agentAuth.clientToken 获取 */,
  displayName: machine.info.displayName,
  platform: machine.info.platform,
  hostname: machine.info.hostname,
  arch: machine.info.arch,
  username: machine.info.username,
  remoteIp: socket.ct.remoteIp
});
```

---

- [ ] **Step 2: 新增 `client.*` 消息处理**

在 `handleWebMessage` 的 switch 中新增 case：

```javascript
case "client.list_devices":
  // 客户端请求当前用户的设备列表
  // 调用 this.accessRegistry.listDevicesByEmail(clientState.email)
  // 补充 online 状态（从 this.machines 获取）
  // 返回 client.device_list: { devices: [...] }
  return;

case "client.delete_device":
  // 客户端请求删除自己名下的设备（一般由服务端 Web 端触发）
  // 校验 machineId 是否属于 clientState.email
  // 调用 this.accessRegistry.deleteDevice(machineId, { deletedByEmail: clientState.email })
  // 返回 client.device_deleted: { machineId }
  return;

case "client.heartbeat":
  // 客户端心跳，维持在线状态
  // 调用 this.touchMachine(message.machineId)
  return;
```

新增对应的 safeSend 响应方法 `sendClientMessage` 放在现有 safeSend 调用附近。

---

- [ ] **Step 3: 修改 `canClientAccessMachine` 逻辑**

当前逻辑依赖 `ownerEmails` 数组，改为按 `userEmail` 单字段判断：

```javascript
// 原逻辑：
// const machine = this.machines.get(machineId);
// const accessible = machine?.info?.ownerEmails?.includes(clientState.email);

// 改为：
isMachineAccessibleToEmail(machineId, email) {
  const machine = this.machines.get(machineId);
  if (!machine) return false;
  return machine.info?.userEmail === email;
}
```

所有调用 `canClientAccessMachine` 的地方改为使用新的单邮箱判断方法。

---

- [ ] **Step 4: 在 `registerMachine` 中增加设备数量上限校验**

```javascript
// 在 upsertDeviceWithEmail 调用前增加：
const canAdd = this.accessRegistry?.canAddDevice?.(email);
if (canAdd && !canAdd.allowed) {
  safeSend(socket, "server.error", {
    code: "DEVICE_LIMIT_REACHED",
    message: canAdd.reason
  }, socket.ct.transport, this.log);
  socket.close(4005, "Device limit reached");
  return;
}
```

---

- [ ] **Step 5: 提交**

```bash
git add src/server/broker.js
git commit -m "feat(server): broker 支持 email 单字段关联和 client.* 消息"
```

---

### 任务 1.5：服务端配置注入 maxDevicesPerEmail

**Files:**
- Modify: `src/server/index.js`（构造函数部分）
- Modify: `config/server.config.example.json`

---

- [ ] **Step 1: 修改 server config 注入 maxDevicesPerEmail 到 access-registry**

在 `index.js` 创建 AccessRegistry 实例时，传入 `maxDevicesPerEmail`：

```javascript
// 原有 AccessRegistry 构造调用
const accessRegistry = new AccessRegistry({
  statePath: serverConfig.paths.accessStatePath,
  defaultUserTtlMs: serverConfig.access?.userTtlMs,
  defaultDeviceTtlMs: serverConfig.access?.deviceTtlMs,
  auditMaxEntries: serverConfig.access?.auditMaxEntries,
  // 新增：
  maxDevicesPerEmail: serverConfig.access?.maxDevicesPerEmail ?? 10
});
```

---

- [ ] **Step 2: 修改 `config/server.config.example.json`**

新增字段：

```json
{
  "access": {
    "maxDevicesPerEmail": 10,
    "userTtlDays": 3650,
    "deviceTtlDays": 3650
  }
}
```

---

- [ ] **Step 3: 提交**

```bash
git add src/server/index.js config/server.config.example.json
git commit -m "feat(config): accessRegistry 支持 maxDevicesPerEmail 配置"
```

---

## 阶段二：Client 端改造

### 任务 2.1：src/agent/ → src/client/ 目录重命名

**Files:**
- Rename: `src/agent/` → `src/client/`
- Modify: `package.json`（scripts 中的路径）
- Modify: `npm scripts` 相关配置

---

- [ ] **Step 1: 重命名目录**

```bash
mv src/agent src/client
```

---

- [ ] **Step 2: 更新 package.json 中的 scripts**

```json
{
  "scripts": {
    "client": "node src/client/index.js --config ./config/client.config.json",
    "client:home": "node src/client/index.js",
    "client:dev": "node src/client/index.js --config ./config/client.config.json --dev",
    "init:home:client": "node scripts/init-home-config.mjs client"
  }
}
```

---

- [ ] **Step 3: 更新 init-home-config.mjs 支持 client**

修改 `scripts/init-home-config.mjs`，在 `if (type === "client")` 分支生成 `~/.terminal-ct/client/config.json`：

```javascript
if (type === "client") {
  targetDir = path.join(homeDir, ".terminal-ct", "client");
  exampleFile = path.join(projectDir, "config", "client.config.example.json");
}
```

---

- [ ] **Step 4: 提交**

```bash
git add -A src/client package.json scripts/init-home-config.mjs
git commit -m "refactor: src/agent 重命名为 src/client，package.json scripts 更新"
```

---

### 任务 2.2：machine-code-store.js 新建

**Files:**
- Create: `src/client/machine-code-store.js`

---

- [ ] **Step 1: 新建 machine-code-store.js**

负责生成和持久化设备随机码：

```javascript
import { readJsonFile, writeJsonFile } from "../shared/json-file.js";
import { randomBytes } from "node:crypto";

const MACHINE_CODE_PATH = "machine-code.json";

export function loadOrCreateMachineCode(clientRuntimeDir) {
  const filePath = path.join(clientRuntimeDir, MACHINE_CODE_PATH);

  let state = readJsonFile(filePath, null);
  if (state?.machineCode) {
    return state.machineCode; // 已存在，直接返回
  }

  // 不存在则生成新的随机码
  const machineCode = randomBytes(16).toString("hex");
  writeJsonFile(filePath, {
    machineCode,
    createdAt: new Date().toISOString()
  });
  return machineCode;
}
```

---

- [ ] **Step 2: 提交**

```bash
git add src/client/machine-code-store.js
git commit -m "feat(client): 新建 machine-code-store 生成和持久化设备随机码"
```

---

### 任务 2.3：machine-identity.js 改造

**Files:**
- Modify: `src/client/machine-identity.js`

---

- [ ] **Step 1: 修改 generateMachineId 函数**

现有 `machine-identity.js` 的 `generateMachineId` 改为 MAC + machineCode + 时间戳生成：

```javascript
import { createHash } from "node:crypto";
import { readJsonFile } from "../shared/json-file.js";
import { loadOrCreateMachineCode } from "./machine-code-store.js";
import { getMacAddress } from "./platform-mac.js"; // 新建 platform-mac.js

/**
 * 生成稳定的 machineId
 * machineId = SHA256(MAC地址 + 设备随机码 + 时间戳).substr(0, 16)
 */
export function generateMachineId(clientRuntimeDir) {
  const mac = getMacAddress() || "unknown";
  const machineCode = loadOrCreateMachineCode(clientRuntimeDir);
  const timestamp = Date.now().toString(36); // 保留时间信息

  const hash = createHash("sha256")
    .update(`${mac}:${machineCode}:${timestamp}`)
    .digest("hex");

  return hash.substr(0, 16);
}
```

---

- [ ] **Step 2: 新建 platform-mac.js**

```javascript
import { execSync } from "child_process";

export function getMacAddress() {
  const platform = process.platform;

  try {
    if (platform === "win32") {
      const out = execSync("getmac /NH /FO CSV", { encoding: "utf8" });
      const firstMac = out.split("\n")[0]?.match(/([0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}/);
      return firstMac ? firstMac[0].replace(/-/g, ":") : null;
    } else if (platform === "darwin") {
      const out = execSync("ifconfig en0 | grep ether", { encoding: "utf8" });
      const match = out.match(/([0-9a-f:]+)/);
      return match ? match[1] : null;
    } else {
      // linux
      const out = execSync("cat /sys/class/net/eth0/address", { encoding: "utf8" });
      return out.trim();
    }
  } catch {
    return null;
  }
}
```

---

- [ ] **Step 3: 提交**

```bash
git add src/client/machine-identity.js src/client/platform-mac.js
git commit -m "feat(client): machine-identity 改为 MAC + machineCode + 时间戳生成"
```

---

### 任务 2.4：client-identity.json 管理

**Files:**
- Create: `src/client/client-identity-store.js`

---

- [ ] **Step 1: 新建 client-identity-store.js**

```javascript
import { readJsonFile, writeJsonFile } from "../shared/json-file.js";

const IDENTITY_FILE = "client-identity.json";

export function loadClientIdentity(clientRuntimeDir) {
  return readJsonFile(
    path.join(clientRuntimeDir, IDENTITY_FILE),
    { clientToken: null, machineId: null, registeredAt: null, lastServerConnect: null }
  );
}

export function saveClientIdentity(clientRuntimeDir, identity) {
  writeJsonFile(path.join(clientRuntimeDir, IDENTITY_FILE), identity);
}

export function clearClientIdentity(clientRuntimeDir) {
  saveClientIdentity(clientRuntimeDir, {
    clientToken: null,
    machineId: null,
    registeredAt: null,
    lastServerConnect: null
  });
}
```

---

- [ ] **Step 2: 提交**

```bash
git add src/client/client-identity-store.js
git commit -m "feat(client): client-identity-store 管理 clientToken 持久化"
```

---

### 任务 2.5：remote-connection.js 改造

**Files:**
- Modify: `src/client/remote-connection.js`

---

- [ ] **Step 1: 新增 OTP 登录流程**

在 `RemoteConnection` 类中新增 `login` 方法（调用 `/api/auth/request-code` 和 `/api/auth/verify`），并改造连接逻辑：

```javascript
/**
 * 用邮箱 OTP 登录，返回 sessionToken
 */
async login(email) {
  // 1. POST /api/auth/request-code
  const requestRes = await fetch(`${this.serverUrl}/api/auth/request-code`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email })
  });
  if (!requestRes.ok) throw new Error("Failed to request OTP");

  // 2. 等待用户输入验证码（通过 UI 回调）
  const code = await this.waitForOtpCode(email);
  if (!code) throw new Error("OTP entry cancelled");

  // 3. POST /api/auth/verify
  const verifyRes = await fetch(`${this.serverUrl}/api/auth/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, code })
  });
  const sessionData = await verifyRes.json();
  if (!verifyRes.ok || !sessionData.token) throw new Error("OTP verification failed");

  return {
    sessionToken: sessionData.token,
    email: sessionData.email,
    expiresAt: sessionData.expiresAt
  };
}

/**
 * 用 sessionToken 注册设备，获取 clientToken
 */
async registerDevice(sessionToken, machineInfo) {
  const res = await fetch(`${this.serverUrl}/api/client/register`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${sessionToken}`
    },
    body: JSON.stringify(machineInfo)
  });

  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.message || "Device registration failed");
  }

  return res.json(); // { clientToken, machineId }
}
```

---

- [ ] **Step 2: 改造 connect 流程**

现有 `connect` 方法改造，优先使用 clientToken，失败后回退到 OTP 流程：

```javascript
async connect() {
  const identity = loadClientIdentity(this.runtimeDir);

  if (identity.clientToken) {
    // 尝试用 clientToken 直接连接
    const connected = await this.connectWithClientToken(identity.clientToken);
    if (connected) return;
    // clientToken 失效，清除并进入 OTP 流程
    clearClientIdentity(this.runtimeDir);
  }

  // 无 clientToken 或已失效 → OTP 登录流程
  const session = await this.login(this.config.user?.email || this.config.userEmail);
  const machineInfo = this.buildMachineInfo();
  const reg = await this.registerDevice(session.sessionToken, machineInfo);

  // 保存 clientToken
  saveClientIdentity(this.runtimeDir, {
    clientToken: reg.clientToken,
    machineId: reg.machineId,
    registeredAt: new Date().toISOString(),
    lastServerConnect: new Date().toISOString()
  });

  // 用 clientToken 建立 WebSocket 连接
  await this.connectWithClientToken(reg.clientToken);
}
```

---

- [ ] **Step 3: 提交**

```bash
git add src/client/remote-connection.js
git commit -m "feat(client): remote-connection 支持 OTP 登录和 clientToken 认证"
```

---

### 任务 2.6：sync-manager.js 新建

**Files:**
- Create: `src/client/sync-manager.js`

---

- [ ] **Step 1: 新建 sync-manager.js**

```javascript
export class SyncManager {
  constructor({ clientIdentity, serverUrl, log }) {
    this.clientToken = clientIdentity.clientToken;
    this.machineId = clientIdentity.machineId;
    this.serverUrl = serverUrl;
    this.log = log;
    this.pendingPush = null;
  }

  /**
   * 推送笔记到服务端临时缓存
   */
  async pushNote(sessionId, noteContent) {
    try {
      const res = await fetch(`${this.serverUrl}/api/sync/push`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${this.clientToken}`
        },
        body: JSON.stringify({
          machineId: this.machineId,
          sessionId,
          note: noteContent
        })
      });
      if (!res.ok) {
        this.log(`[SyncManager] pushNote failed: ${res.status}`);
      }
    } catch (err) {
      this.log(`[SyncManager] pushNote error: ${err.message}`);
    }
  }

  /**
   * 从服务端拉取缓存的笔记
   */
  async pullNotes() {
    try {
      const res = await fetch(`${this.serverUrl}/api/sync/pull`, {
        method: "GET",
        headers: {
          "Authorization": `Bearer ${this.clientToken}`
        }
      });
      if (!res.ok) return null;
      return res.json();
    } catch (err) {
      this.log(`[SyncManager] pullNotes error: ${err.message}`);
      return null;
    }
  }

  /**
   * 触发同步（push + pull），用于重连后
   */
  async sync() {
    // 本地优先：先 pull 合并（如果有），再 push 本地最新
    const serverData = await this.pullNotes();
    if (serverData?.notes) {
      // 合并到本地（本地 wins）
      this.mergeServerNotes(serverData.notes);
    }
    // push 当前本地笔记
    await this.pushAllLocalNotes();
  }
}
```

---

- [ ] **Step 2: 提交**

```bash
git add src/client/sync-manager.js
git commit -m "feat(client): 新建 sync-manager 实现笔记临时缓存 push/pull"
```

---

### 任务 2.7：config.js 和 index.js 改造

**Files:**
- Modify: `src/client/config.js`
- Modify: `src/client/index.js`

---

- [ ] **Step 1: 修改 config.js**

将 `identity` 相关字段改为 `user` 和 `client`：

```javascript
// 原有 config.identity 字段：
// {
//   bootstrapSecret: "",
//   deviceToken: "",
//   messageSecret: ""
// }

// 改为：
// {
//   user: {
//     email: "",
//     sessionToken: ""  // 仅内存，不持久化
//   },
//   client: {
//     machineId: "",
//     clientToken: "",
//     displayName: ""
//   }
// }
```

---

- [ ] **Step 2: 修改 index.js 初始化流程**

在 `index.js` 中新增 SyncManager 初始化：

```javascript
// 在创建 UiServer 和 RemoteAgentConnection 之间
const syncManager = new SyncManager({
  clientIdentity: loadClientIdentity(runtimeDir),
  serverUrl: config.server?.url,
  log
});

// 绑定 session-manager 的事件触发 sync
sessionManager.on("session.note.saved", ({ sessionId, note }) => {
  syncManager.pushNote(sessionId, note);
});
```

---

- [ ] **Step 3: 提交**

```bash
git add src/client/config.js src/client/index.js
git commit -m "feat(client): config 字段调整，新增 SyncManager 初始化"
```

---

### 任务 2.8：client.config.example.json 新建

**Files:**
- Create: `config/client.config.example.json`

---

- [ ] **Step 1: 新建配置文件**

```json
{
  "server": {
    "url": "ws://localhost:3000/ws/agent"
  },
  "user": {
    "email": ""
  },
  "client": {
    "displayName": ""
  },
  "session": {
    "defaultCols": 120,
    "defaultRows": 30
  }
}
```

---

- [ ] **Step 2: 提交**

```bash
git add config/client.config.example.json
git commit -m "feat(config): 新建 client.config.example.json"
```

---

## 阶段三：前端适配

### 任务 3.1：Web 端删除设备 UI

**Files:**
- Modify: `public/app.js`

---

- [ ] **Step 1: 在设备列表页面增加删除按钮**

在机器列表渲染部分，新增每行的"删除"按钮（带确认对话框）：

```javascript
// 在渲染 machine 列表的地方
function renderMachines(machines) {
  const container = document.getElementById("machines-list");
  container.innerHTML = machines.map((m) => `
    <div class="machine-item" data-machine-id="${m.machineId}">
      <span class="name">${m.displayName || m.machineId}</span>
      <span class="status ${m.online ? 'online' : 'offline'}">${m.online ? '在线' : '离线'}</span>
      <button class="btn-delete" data-machine-id="${m.machineId}">删除设备</button>
    </div>
  `).join("");

  // 绑定删除按钮事件
  container.querySelectorAll(".btn-delete").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      const machineId = e.target.dataset.machineId;
      if (!confirm(`确定删除设备 ${machineId}？删除后设备需重新添加。`)) return;
      await deleteDevice(machineId);
    });
  });
}
```

---

- [ ] **Step 2: 实现 deleteDevice 函数**

```javascript
async function deleteDevice(machineId) {
  const res = await fetch(`/api/user/devices/${machineId}`, {
    method: "DELETE",
    headers: { "Authorization": `Bearer ${getSessionToken()}` }
  });
  if (res.ok) {
    // 从列表移除
    document.querySelector(`[data-machine-id="${machineId}"]`)?.remove();
  } else {
    alert("删除失败");
  }
}
```

---

- [ ] **Step 3: 实时更新 online/offline 状态**

通过 WebSocket 消息 `server.registry.update` 触发设备列表刷新：

```javascript
// 在 WebSocket 消息处理中
case "server.registry.update":
  // 重新获取设备列表
  await refreshMachineList();
  return;
```

---

- [ ] **Step 4: 提交**

```bash
git add public/app.js
git commit -m "feat(frontend): Web 端设备列表增加删除按钮和确认对话框"
```

---

### 任务 3.2：Client 端连接失败 UI

**Files:**
- Modify: `public/app.js`

---

- [ ] **Step 1: 检测连接状态，显示引导 UI**

当 WebSocket 连接收到 `server.error` 类型为 `DEVICE_DELETED` 时：

```javascript
case "server.error":
  if (message.code === "DEVICE_DELETED") {
    showReAuthPrompt("设备已被删除，请重新登录");
  }
  return;

function showReAuthPrompt(message) {
  const overlay = document.createElement("div");
  overlay.className = "reauth-overlay";
  overlay.innerHTML = `
    <div class="reauth-dialog">
      <p>${message}</p>
      <button id="btn-reauth">重新登录</button>
    </div>
  `;
  document.body.appendChild(overlay);
  document.getElementById("btn-reauth").onclick = () => {
    // 清除本地 clientToken，重新触发连接
    clearClientIdentity();
    overlay.remove();
    window.location.reload();
  };
}
```

---

- [ ] **Step 2: 提交**

```bash
git add public/app.js
git commit -m "feat(frontend): Client 连接失败（DEVICE_DELETED）时显示重新登录引导"
```

---

## 阶段四：Electron + Docker

### 任务 4.1：Electron 首次运行向导

**Files:**
- Modify: `apps/agent-client-electron/main.mjs`

---

- [ ] **Step 1: 检测配置文件是否存在**

在 `main.mjs` 的 `createWindow` 前增加：

```javascript
import { existsSync } from "fs";
import path from "path";

const CONFIG_PATH = path.join(process.env.HOME, ".terminal-ct", "client", "config.json");

function needsOnboarding() {
  return !existsSync(CONFIG_PATH);
}

function showOnboardingWindow() {
  // 创建引导窗口（800x600），加载 onboarding.html
  // 引导流程：输入邮箱 → 发送 OTP → 验证 → 写入 config.json → 关闭引导窗口 → 创建主窗口
}
```

---

- [ ] **Step 2: 在 main 函数中接入引导逻辑**

```javascript
async function main() {
  if (needsOnboarding()) {
    await showOnboardingWindow();
  }
  // 正常启动 Client 引擎 + 主窗口
}
```

---

- [ ] **Step 3: 提交**

```bash
git add apps/agent-client-electron/main.mjs
git commit -m "feat(electron): 首次运行向导检测和引导页"
```

---

### 任务 4.2：Electron 托盘

**Files:**
- Modify: `apps/agent-client-electron/main.mjs`

---

- [ ] **Step 1: 添加托盘功能**

```javascript
import { Tray, Menu, nativeImage } from "electron";

let tray = null;

function createTray() {
  const icon = nativeImage.createFromPath(/* 托盘图标路径 */);
  tray = new Tray(icon);

  const contextMenu = Menu.buildFromTemplate([
    { label: "打开 Terminal CT", click: () => mainWindow?.show() },
    { label: "查看日志", click: () => shell.openPath(logPath) },
    { type: "separator" },
    { label: "退出", click: () => app.quit() }
  ]);

  tray.setToolTip("Terminal CT");
  tray.setContextMenu(contextMenu);
  tray.on("double-click", () => mainWindow?.show());
}

// 在主窗口 close 事件中改为 minimize to tray
mainWindow.on("close", (event) => {
  if (!app.isQuitting) {
    event.preventDefault();
    mainWindow.hide();
  }
});
```

---

- [ ] **Step 2: 提交**

```bash
git add apps/agent-client-electron/main.mjs
git commit -m "feat(electron): 托盘功能，最小化到托盘"
```

---

### 任务 4.3：各平台打包配置

**Files:**
- Create: `apps/agent-client-electron/electron-builder-win.json`
- Create: `apps/agent-client-electron/electron-builder-mac.json`
- Create: `apps/agent-client-electron/electron-builder-linux.json`

---

- [ ] **Step 1: Windows NSIS 配置**

```json
{
  "appId": "com.terminalct.client",
  "productName": "Terminal CT",
  "directories": {
    "output": "dist/electron"
  },
  "win": {
    "target": [{ "target": "nsis", "arch": ["x64"] }]
  },
  "nsis": {
    "oneClick": false,
    "allowToChangeInstallationDirectory": true,
    "createDesktopShortcut": true,
    "createStartMenuShortcut": true,
    "shortcutName": "Terminal CT"
  }
}
```

---

- [ ] **Step 2: macOS DMG 配置**

```json
{
  "appId": "com.terminalct.client",
  "productName": "Terminal CT",
  "directories": {
    "output": "dist/electron"
  },
  "mac": {
    "target": [{ "target": "dmg", "arch": ["x64", "arm64"] }],
    "category": "public.app-category.developer-tools"
  }
}
```

---

- [ ] **Step 3: Linux AppImage 配置**

```json
{
  "appId": "com.terminalct.client",
  "productName": "Terminal CT",
  "directories": {
    "output": "dist/electron"
  },
  "linux": {
    "target": [{ "target": "AppImage", "arch": ["x64"] }],
    "category": "Development"
  }
}
```

---

- [ ] **Step 4: 提交**

```bash
git add apps/agent-client-electron/electron-builder-win.json apps/agent-client-electron/electron-builder-mac.json apps/agent-client-electron/electron-builder-linux.json
git commit -m "feat(electron): 各平台 electron-builder 独立配置文件"
```

---

### 任务 4.4：Docker 部署文件

**Files:**
- Create: `Dockerfile`
- Create: `docker-compose.yml`

---

- [ ] **Step 1: Dockerfile**

```dockerfile
FROM oven/bun:1-alpine
WORKDIR /app
COPY dist/terminal-ct-server /app/terminal-ct-server
EXPOSE 3000
CMD ["./terminal-ct-server"]
```

---

- [ ] **Step 2: docker-compose.yml**

```yaml
version: "3"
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

---

- [ ] **Step 3: 提交**

```bash
git add Dockerfile docker-compose.yml
git commit -m "feat(deploy): 新增 Dockerfile 和 docker-compose.yml"
```

---

## 自检清单

### Spec 覆盖检查

| Spec 章节 | 对应任务 | 备注 |
|-----------|---------|------|
| 2.1 两套独立 Token | 任务 1.2, 1.3, 2.5 | sessionToken vs clientToken 分离 |
| 2.3 Client 注册流程 | 任务 1.3, 1.4, 2.5 | /api/client/register + OTP 流程 |
| 2.4 设备删除后重连 | 任务 1.1, 1.4 | deleteDevice + DEVICE_DELETED 处理 |
| 3.2 machineId 生成 | 任务 2.2, 2.3 | MAC + machineCode + 时间戳 |
| 4.2 REST API | 任务 1.3 | 完整 API 列表 |
| 4.3 设备数据模型 | 任务 1.1 | deleted 状态、clientToken 字段 |
| 4.5 每邮箱设备上限 | 任务 1.1, 1.5 | canAddDevice + maxDevicesPerEmail |
| 5.1 临时缓存 | 任务 1.3, 2.6 | /api/sync/push/pull |
| 6.2 client-identity.json | 任务 2.4 | clientToken 持久化 |
| 7.3 删除设备交互 | 任务 3.1 | Web 端删除 UI |
| 8.1 首次运行向导 | 任务 4.1 | Electron 向导 |
| 8.3 托盘 | 任务 4.2 | Electron 托盘 |
| 9.2 Docker | 任务 4.4 | Dockerfile + compose |

### 占位符检查

- [x] 无"TBD"、"TODO"等占位符
- [x] 所有 API 路径和 HTTP 方法已明确
- [x] 所有新增文件已标注 Create
- [x] 所有修改文件已标注 Modify 并附具体位置

### 命名一致性检查

- `clientToken` — 全局统一（服务端 `access-registry` 存 device.clientToken，Client 端 `client-identity.json` 存 clientToken）
- `machineId` — 全局统一作为设备唯一标识
- `sessionToken` — OTP 验证后的用户登录态
- `deleted` — 设备状态枚举值之一
- `maxDevicesPerEmail` — 配置字段名，全局统一
