# 服务端命令操作指南

## 一、概述

Terminal CT 服务端提供了一个命令行管理工具（Admin CLI），用于管理用户、设备、审批注册请求和查看审计日志。

Admin CLI 直接读写服务端的数据文件，**不需要服务端处于运行状态**即可执行。

## 二、调用方式

### 2.1 源码环境

在项目根目录下：

```bash
npm run admin -- <命令> [参数]
```

或直接调用：

```bash
node src/server/admin-cli.js <命令> [参数]
```

### 2.2 自定义配置路径

默认读取 `~/.terminal-ct/server/config.json`。如需指定其他配置文件：

```bash
npm run admin -- --config /path/to/config.json <命令> [参数]
```

## 三、命令详解

### 3.1 待审批请求管理（pending）

#### 查看待审批列表

```bash
npm run admin -- pending list
```

输出示例：

```
req-abc123  zhang@example.com  张三  张三的笔记本  2026-05-15T10:30:00Z
  reason: 需要远程访问开发服务器
  ip: 192.168.1.100
```

字段说明：
| 字段 | 含义 |
|------|------|
| requestId | 请求唯一标识 |
| email | 申请人邮箱 |
| displayName | 申请人显示名称 |
| deviceName | 申请的设备名称 |
| createdAt | 申请时间 |
| reason | 申请理由 |
| ip | 申请人 IP 地址 |

#### 审批通过

```bash
npm run admin -- pending approve <requestId>
```

审批通过后：
- 创建用户记录（状态为 enabled）
- 自动生成 `clientToken`（用户登录凭据）和 `bootstrapSecret`（设备首次注册凭据）
- 如果配置了 SMTP，会自动发送审批通知邮件

**指定用户有效期（天）：**

```bash
npm run admin -- pending approve <requestId> --ttl-days 365
```

> 不指定 `--ttl-days` 时，使用配置中的 `access.defaultUserTtlMs`（默认约 10 年）。

**输出示例：**

```
Approved zhang@example.com
  expiresAt: 2027-05-15T10:30:00Z
  clientToken: ct_a1b2c3d4e5f6...
  bootstrapSecret: bs_x7y8z9...
```

> 请妥善保存输出的 `clientToken` 和 `bootstrapSecret`，它们是用户和设备的关键凭据。

#### 审批拒绝

```bash
npm run admin -- pending reject <requestId>
```

**附带拒绝理由：**

```bash
npm run admin -- pending reject <requestId> --reason "非授权人员"
```

如果配置了 SMTP，会自动发送拒绝通知邮件。

---

### 3.2 用户管理（user）

#### 查看所有用户

```bash
npm run admin -- user list
```

输出示例：

```
admin@example.com    enabled   管理员   2036-05-10T00:00:00Z  -
zhang@example.com    enabled   张三     2027-05-15T10:30:00Z  -
li@example.com       disabled  李四     -                     2026-03-01T08:00:00Z
```

字段说明：
| 字段 | 含义 |
|------|------|
| email | 用户邮箱 |
| status | 状态：enabled（启用）/ disabled（禁用） |
| displayName | 显示名称 |
| expiresAt | 过期时间（- 表示未设置或永不过期） |
| disabledAt | 禁用时间（- 表示未禁用） |

#### 查看用户详情

```bash
npm run admin -- user show <email>
```

输出示例：

```
email: zhang@example.com
displayName: 张三
status: enabled
approvedAt: 2026-05-15T10:30:00Z
expiresAt: 2027-05-15T10:30:00Z
clientToken: ct_a1b2c3d4e5f6...
bootstrapSecret: bs_x7y8z9...
disabledAt: -
disableReason: -
```

#### 手动启用/创建用户

当不使用公开注册时，管理员可手动创建用户：

```bash
npm run admin -- user enable <email>
```

**指定显示名称和有效期：**

```bash
npm run admin -- user enable zhang@example.com --display-name "张三" --ttl-days 365
```

输出示例：

```
Created zhang@example.com
  expiresAt: 2027-05-15T10:30:00Z
  clientToken: ct_a1b2c3d4e5f6...
  bootstrapSecret: bs_x7y8z9...
```

> 如果用户已存在，此命令会将其状态从 disabled 改为 enabled。

#### 禁用用户

```bash
npm run admin -- user disable <email>
```

**附带禁用理由：**

```bash
npm run admin -- user disable zhang@example.com --reason "离职"
```

禁用后该用户无法登录，但其数据不会被删除。

---

### 3.3 设备管理（device）

#### 查看所有设备

```bash
npm run admin -- device list
```

输出示例：

```
win11-work      enabled   Win11 Work PC   admin@example.com,zhang@example.com  2026-05-15T12:00:00Z
linux-server01  enabled   Linux 服务器 01  admin@example.com                    2026-05-15T11:30:00Z
old-macbook     disabled  旧 MacBook       zhang@example.com                    2026-01-10T08:00:00Z
```

字段说明：
| 字段 | 含义 |
|------|------|
| machineId | 设备唯一标识 |
| status | 状态：enabled / disabled |
| displayName | 显示名称 |
| ownerEmails | 拥有者邮箱列表 |
| lastSeenAt | 最后在线时间 |

#### 查看设备详情

```bash
npm run admin -- device show <machineId>
```

输出示例：

```
machineId: win11-work
displayName: Win11 Work PC
status: enabled
ownerEmails: admin@example.com, zhang@example.com
deviceToken: dt_abc123...
messageSecret: ms_def456...
credentialsIssuedAt: 2026-05-15T10:30:00Z
firstSeenAt: 2026-05-15T10:30:00Z
lastSeenAt: 2026-05-15T12:00:00Z
```

#### 启用设备

```bash
npm run admin -- device enable <machineId>
```

#### 禁用设备

```bash
npm run admin -- device disable <machineId>
```

**附带禁用理由：**

```bash
npm run admin -- device disable old-macbook --reason "设备退役"
```

#### 重新签发设备凭据

当设备凭据泄露或需要重置时：

```bash
npm run admin -- device issue <machineId>
```

输出示例：

```
machineId: win11-work
displayName: Win11 Work PC
status: enabled
ownerEmails: admin@example.com, zhang@example.com
deviceToken: dt_new_abc123...
messageSecret: ms_new_def456...
credentialsIssuedAt: 2026-05-15T14:00:00Z
firstSeenAt: 2026-05-15T10:30:00Z
lastSeenAt: 2026-05-15T12:00:00Z
```

> 签发新凭据后，旧凭据立即失效。Agent 需要重新连接，届时会自动获取新凭据。

---

### 3.4 审计日志（audit）

#### 查看最近的审计记录

```bash
npm run admin -- audit tail
```

默认显示最近 50 条。**指定条数：**

```bash
npm run admin -- audit tail 100
```

输出示例：

```
2026-05-15T14:30:00Z  user.approved    cli  user    zhang@example.com        approved pending request
2026-05-15T14:31:00Z  device.issued    cli  device  win11-work               issued new credentials
2026-05-15T15:00:00Z  user.disabled    cli  user    li@example.com           -
  reason: 离职
2026-05-15T16:00:00Z  device.disabled  cli  device  old-macbook              -
  reason: 设备退役
```

字段说明：
| 字段 | 含义 |
|------|------|
| at | 操作时间 |
| type | 操作类型 |
| actor | 操作者（cli 表示通过命令行操作） |
| targetType | 操作对象类型（user / device） |
| targetId | 操作对象标识 |
| message | 操作描述 |
| reason | 操作理由（如有） |

---

## 四、典型操作流程

### 4.1 新用户注册审批流程

1. 用户访问 `http://服务器:3000/apply` 提交注册申请
2. 管理员查看待审批列表：

```bash
npm run admin -- pending list
```

3. 审批通过：

```bash
npm run admin -- pending approve req-abc123 --ttl-days 365
```

4. 将输出的 `clientToken` 和 `bootstrapSecret` 告知用户
5. 用户在 Agent 配置中填入 `bootstrapSecret`，首次连接时自动完成设备注册

### 4.2 手动添加用户和设备（不使用公开注册）

1. 将 `publicRegistration.enabled` 设为 `false`
2. 手动创建用户：

```bash
npm run admin -- user enable zhang@example.com --display-name "张三" --ttl-days 365
```

3. 记录输出的 `clientToken` 和 `bootstrapSecret`
4. 在 Agent 配置中使用 `bootstrapSecret`，首次连接后设备自动注册
5. 如需查看设备注册情况：

```bash
npm run admin -- device list
```

### 4.3 回收用户权限

```bash
npm run admin -- user disable zhang@example.com --reason "离职"
```

该用户名下的所有设备仍保持 enabled 状态。如需同时禁用设备：

```bash
npm run admin -- device disable win11-work --reason "跟随用户禁用"
```

### 4.4 设备凭据重置

当怀疑设备凭据泄露时：

```bash
npm run admin -- device issue win11-work
```

旧凭据立即失效，Agent 下次连接时自动获取新凭据。

---

## 五、完整命令速查表

| 命令 | 说明 |
|------|------|
| `pending list` | 列出所有待审批的注册请求 |
| `pending approve <requestId> [--ttl-days N]` | 审批通过，可指定有效期（天） |
| `pending reject <requestId> [--reason "text"]` | 审批拒绝，可附带理由 |
| `user list` | 列出所有用户 |
| `user show <email>` | 查看用户详情（含凭据） |
| `user enable <email> [--display-name "Name"] [--ttl-days N]` | 启用或创建用户 |
| `user disable <email> [--reason "text"]` | 禁用用户 |
| `device list` | 列出所有设备 |
| `device show <machineId>` | 查看设备详情（含凭据） |
| `device enable <machineId>` | 启用设备 |
| `device disable <machineId> [--reason "text"]` | 禁用设备 |
| `device issue <machineId>` | 重新签发设备凭据 |
| `audit tail [count]` | 查看最近 N 条审计日志（默认 50） |
| `--config <path>` | 全局选项：指定配置文件路径 |

## 六、注意事项

1. Admin CLI 直接操作数据文件，执行时**不需要服务端运行**
2. 如果服务端正在运行，CLI 修改的数据会在下次读取时生效（无热加载机制），建议修改后重启服务端
3. `clientToken` 和 `bootstrapSecret` 是敏感凭据，请妥善保管
4. `device issue` 会导致旧凭据立即失效，确保在维护窗口执行
5. 审计日志有上限（由 `access.auditMaxEntries` 控制，默认 5000 条），超出后最旧的记录会被丢弃
