# Terminal CT 配置指南

服务端与客户端（Agent）完整配置参考。

---

## 目录

- [服务端配置](#服务端配置)
  - [基础](#服务端--基础)
  - [认证](#服务端--认证)
  - [邮件 SMTP](#服务端--smtp)
  - [访问控制](#服务端--访问控制)
  - [界面 UI](#服务端--ui)
  - [会话](#服务端--会话)
  - [分享](#服务端--分享)
- [客户端配置](#客户端配置)
  - [基础](#客户端--基础)
  - [身份凭证](#客户端--身份凭证)
  - [认证](#客户端--认证)
  - [机器信息](#客户端--机器信息)
  - [界面 UI](#客户端--ui)
  - [会话](#客户端--会话)
  - [笔记](#客户端--笔记)
  - [连接](#客户端--连接)

---

## 服务端配置

服务端配置文件：`~/.terminal-ct/server/config.json`

### 服务端 — 基础

```json
{
  "port": 3000,
  "trustedIps": ["127.0.0.1", "192.168.1.0/24"],
  "historyLimitBytes": 5242880
}
```

| 字段 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `port` | number | `3000` | HTTP/WebSocket 服务端口 |
| `trustedIps` | string[] | `[]` | IP 白名单（跳过认证），支持 CIDR 如 `10.0.0.0/8` |
| `historyLimitBytes` | number | `5242880` (5MB) | 会话历史存储上限 |

**示例 - 本地开发：**
```json
{
  "port": 3000,
  "trustedIps": ["127.0.0.1", "192.168.0.0/16"]
}
```

**示例 - VPN 内网：**
```json
{
  "port": 3000,
  "trustedIps": ["10.8.0.0/16"]
}
```

---

### 服务端 — 认证

```json
{
  "auth": {
    "mode": "identity",
    "agentToken": "change-me",
    "allowedEmails": [],
    "devBypassAuth": false,
    "codeTtlMs": 600000,
    "sessionTtlMs": 43200000,
    "requestCooldownMs": 60000,
    "maxVerifyAttempts": 5
  }
}
```

| 字段 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `mode` | string | `"identity"` | 认证模式：`"agentToken"` 或 `"identity"` |
| `agentToken` | string | `"change-me"` | `agentToken` 模式下的共享密钥 |
| `allowedEmails` | string[] | `[]` | 邮箱白名单（仅在 `identity` 模式 + `publicRegistration.enabled: false` 时生效） |
| `devBypassAuth` | boolean | `false` | 开发模式下跳过认证（危险，生产环境勿用） |
| `codeTtlMs` | number | `600000` | OTP 验证码有效期（10 分钟） |
| `sessionTtlMs` | number | `43200000` | WebSocket 会话有效期（12 小时） |
| `requestCooldownMs` | number | `60000` | OTP 请求间隔（1 分钟） |
| `maxVerifyAttempts` | number | `5` | OTP 错误尝试次数上限 |

**认证模式：**

| 模式 | 适用场景 | 工作方式 |
|------|----------|----------|
| `"identity"`（默认） | 生产环境、多用户 | 邮箱 OTP + 用户审批流程 |
| `"agentToken"` | 快速部署、内网环境 | 共享令牌，无需审批 |

**示例 - agentToken 模式（共享密钥）：**
```json
{
  "auth": {
    "mode": "agentToken",
    "agentToken": "your-long-random-secret-here"
  }
}
```

**示例 - identity 模式 + 邮箱白名单：**
```json
{
  "auth": {
    "mode": "identity",
    "allowedEmails": ["admin@company.com", "dev@company.com"]
  }
}
```

---

### 服务端 — SMTP

```json
{
  "smtp": {
    "host": "smtp.example.com",
    "port": 465,
    "secure": true,
    "user": "noreply@example.com",
    "pass": "app-password",
    "from": "Terminal CT <noreply@example.com>"
  }
}
```

| 字段 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `host` | string | `""` | SMTP 服务器地址 |
| `port` | number | `587` | SMTP 端口（465 用 SSL，587 用 TLS） |
| `secure` | boolean | `false` | 是否使用 SSL/TLS（端口 465 时为 true） |
| `user` | string | `""` | SMTP 用户名 |
| `pass` | string | `""` | SMTP 密码或应用密码 |
| `from` | string | `""` | 发件人地址 |

**示例 - Gmail（应用密码）：**
```json
{
  "smtp": {
    "host": "smtp.gmail.com",
    "port": 465,
    "secure": true,
    "user": "your-email@gmail.com",
    "pass": "your-app-password",
    "from": "Terminal CT <your-email@gmail.com>"
  }
}
```

**示例 - QQ 邮箱：**
```json
{
  "smtp": {
    "host": "smtp.qq.com",
    "port": 465,
    "secure": true,
    "user": "your-email@qq.com",
    "pass": "your-auth-code",
    "from": "Terminal CT <your-email@qq.com>"
  }
}
```

---

### 服务端 — 访问控制

```json
{
  "access": {
    "defaultUserTtlMs": 315360000000,
    "defaultDeviceTtlMs": 315360000000,
    "auditMaxEntries": 5000
  }
}
```

| 字段 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `defaultUserTtlMs` | number | `315360000000`（10 年） | 用户账号默认有效期 |
| `defaultDeviceTtlMs` | number | `315360000000`（10 年） | 设备注册默认有效期 |
| `auditMaxEntries` | number | `5000` | 审计日志最大条目数 |

---

### 服务端 — 界面 UI

```json
{
  "ui": {
    "maxOpenPanes": 4,
    "historyPreviewBytes": 65536,
    "historyPageBytes": 131072
  }
}
```

| 字段 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `maxOpenPanes` | number | `4` | 每个会话最大并发终端面板数 |
| `historyPreviewBytes` | number | `65536` (64KB) | 初始历史记录加载大小 |
| `historyPageBytes` | number | `131072` (128KB) | 后续分页加载大小 |

---

### 服务端 — 会话

```json
{
  "sessionDefaults": {
    "cols": 140,
    "rows": 40
  }
}
```

| 字段 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `cols` | number | `140` | 默认终端列数 |
| `rows` | number | `40` | 默认终端行数 |

---

### 服务端 — 分享

```json
{
  "share": {
    "defaultTtlMs": 14400000,
    "maxTtlMs": 604800000,
    "maxActiveSharesPerSession": 5,
    "maxActiveSharesPerUser": 20
  }
}
```

| 字段 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `defaultTtlMs` | number | `14400000`（4 小时） | 分享链接默认有效期 |
| `maxTtlMs` | number | `604800000`（7 天） | 分享链接最大有效期 |
| `maxActiveSharesPerSession` | number | `5` | 每个会话最大活跃分享数 |
| `maxActiveSharesPerUser` | number | `20` | 每个用户最大活跃分享数 |

---

### 服务端 — 公开注册

```json
{
  "publicRegistration": {
    "enabled": true
  }
}
```

| 字段 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `enabled` | boolean | `true` | 是否允许通过 `/apply` 公开注册 |

**示例 - 关闭公开注册：**
```json
{
  "publicRegistration": {
    "enabled": false
  }
}
```

---

## 客户端配置

客户端/Agent 配置文件：`~/.terminal-ct/agent/config.json`

### 客户端 — 基础

```json
{
  "server": {
    "url": "ws://your-server:3000/ws/agent"
  }
}
```

| 字段 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `server.url` | string | 必填 | 服务端 WebSocket 地址 |

**示例：**
```json
{
  "server": {
    "url": "ws://192.168.1.100:3000/ws/agent"
  }
}
```

---

### 客户端 — 身份凭证

```json
{
  "identity": {
    "bootstrapSecret": "",
    "deviceToken": "",
    "messageSecretEnabled": false,
    "messageSecret": ""
  }
}
```

| 字段 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `bootstrapSecret` | string | `""` | 初始凭证（在 `agentToken` 模式下与服务端 `auth.agentToken` 匹配） |
| `deviceToken` | string | `""` | 持久化设备凭证（首次连接后自动颁发） |
| `messageSecretEnabled` | boolean | `false` | 启用端到端消息加密 |
| `messageSecret` | string | `""` | 加密密钥（首次连接后自动颁发） |

**示例 - agentToken 模式：**
```json
{
  "identity": {
    "bootstrapSecret": "your-shared-secret"
  }
}
```

**说明：**
- `deviceToken` 和 `messageSecret` 在首次连接成功后会自动生成并持久化
- 首次引导连接后，客户端会自动接收并保存这些凭证
- 无需手动设置，除非你想在重装后继续使用相同的凭证

---

### 客户端 — 认证

```json
{
  "auth": {
    "mode": "auto"
  }
}
```

| 字段 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `mode` | string | `"auto"` | 认证模式：`"auto"`、`"bootstrap"` 或 `"otp"` |

**认证模式：**

| 模式 | 行为 |
|------|------|
| `"auto"`（默认） | 先尝试 `bootstrapSecret`，失败则回退到 OTP |
| `"bootstrap"` | 只使用 `bootstrapSecret`，缺失或无效则失败 |
| `"otp"` | 只使用邮箱 OTP，没有配置邮箱则失败 |

---

### 客户端 — 机器信息

```json
{
  "machine": {
    "machineId": "my-machine",
    "displayName": "我的工作电脑"
  }
}
```

| 字段 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `machineId` | string | 自动生成 | 唯一机器标识符（未设置时自动生成） |
| `displayName` | string | `machineId` | 在 UI 和服务端设备列表中显示的名称 |

---

### 客户端 — 界面 UI

```json
{
  "ui": {
    "enabled": true,
    "host": "127.0.0.1",
    "port": 3080,
    "maxOpenPanes": 4,
    "historyPreviewBytes": 65536,
    "historyPageBytes": 131072
  }
}
```

| 字段 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `enabled` | boolean | `true` | 启用本地 Web UI |
| `host` | string | `"127.0.0.1"` | UI 绑定地址（外部访问设为 `0.0.0.0`，需配合防火墙） |
| `port` | number | `3080` | UI 服务端口 |
| `maxOpenPanes` | number | `4` | 最大并发终端面板数 |
| `historyPreviewBytes` | number | `65536` | 初始历史记录加载大小 |
| `historyPageBytes` | number | `131072` | 后续分页加载大小 |

**示例 - 允许外部访问（危险，请配合防火墙）：**
```json
{
  "ui": {
    "enabled": true,
    "host": "0.0.0.0",
    "port": 3080
  }
}
```

---

### 客户端 — 会话

```json
{
  "sessionDefaults": {
    "cols": 140,
    "rows": 40
  },
  "sessions": []
}
```

| 字段 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `sessionDefaults.cols` | number | `140` | 默认终端列数 |
| `sessionDefaults.rows` | number | `40` | 默认终端行数 |
| `sessions` | array | `[]` | 预配置的静态会话列表 |

**静态会话示例：**
```json
{
  "sessions": [
    {
      "sessionId": "main",
      "title": "主终端",
      "shell": "/bin/bash",
      "cwd": "/home/user",
      "cols": 140,
      "rows": 40
    }
  ]
}
```

---

### 客户端 — 笔记

```json
{
  "notes": {
    "inlineMaxBytes": 8192,
    "inlineMaxLines": 120,
    "maxHistoryEntries": 100
  }
}
```

| 字段 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `inlineMaxBytes` | number | `8192` | 行内笔记最大字节数 |
| `inlineMaxLines` | number | `120` | 行内笔记最大行数 |
| `maxHistoryEntries` | number | `100` | 历史记录最大条目数 |

---

### 客户端 — 连接

```json
{
  "heartbeatMs": 15000,
  "reconnectDelayMs": 3000,
  "maxReconnectDelayMs": 30000,
  "maxReconnectAttempts": 8
}
```

| 字段 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `heartbeatMs` | number | `15000` | 心跳间隔（15 秒） |
| `reconnectDelayMs` | number | `3000` | 初始重连延迟（3 秒） |
| `maxReconnectDelayMs` | number | `30000` | 最大重连延迟（30 秒，指数退避） |
| `maxReconnectAttempts` | number | `8` | 最大重连次数（0 = 无限） |

---

## 快速参考

### 最简服务端配置（agentToken 模式）

```json
{
  "port": 3000,
  "auth": {
    "mode": "agentToken",
    "agentToken": "your-secret"
  }
}
```

### 最简客户端配置（agentToken 模式）

```json
{
  "server": {
    "url": "ws://your-server:3000/ws/agent"
  },
  "identity": {
    "bootstrapSecret": "your-secret"
  }
}
```

### 生产环境服务端配置（identity 模式）

```json
{
  "port": 3000,
  "trustedIps": ["10.0.0.0/8"],
  "historyLimitBytes": 10485760,
  "auth": {
    "mode": "identity",
    "agentToken": "fallback-token",
    "allowedEmails": ["admin@company.com"]
  },
  "smtp": {
    "host": "smtp.company.com",
    "port": 465,
    "secure": true,
    "user": "noreply@company.com",
    "pass": "smtp-password",
    "from": "Terminal CT <noreply@company.com>"
  },
  "publicRegistration": {
    "enabled": false
  }
}
```
