# Terminal CT Configuration Guide

Complete configuration reference for Server and Client (Agent).

---

## Table of Contents

- [Server Configuration](#server-configuration)
  - [Basic](#server--basic)
  - [Auth](#server--auth)
  - [SMTP](#server--smtp)
  - [Access](#server--access)
  - [UI](#server--ui)
  - [Sessions](#server--sessions)
  - [Share](#server--share)
- [Client Configuration](#client-configuration)
  - [Basic](#client--basic)
  - [Identity](#client--identity)
  - [Auth](#client--auth)
  - [Machine](#client--machine)
  - [UI](#client--ui)
  - [Sessions](#client--sessions)
  - [Notes](#client--notes)
  - [Connection](#client--connection)

---

## Server Configuration

Server config file: `~/.terminal-ct/server/config.json`

### Server — Basic

```json
{
  "port": 3000,
  "trustedIps": ["127.0.0.1", "192.168.1.0/24"],
  "historyLimitBytes": 5242880
}
```

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `port` | number | `3000` | HTTP/WebSocket server port |
| `trustedIps` | string[] | `[]` | IP whitelist for bypassing auth (CIDR supported, e.g. `10.0.0.0/8`) |
| `historyLimitBytes` | number | `5242880` (5MB) | Max total session history storage |

**Example - Local development:**
```json
{
  "port": 3000,
  "trustedIps": ["127.0.0.1", "192.168.0.0/16"]
}
```

**Example - Production with VPN:**
```json
{
  "port": 3000,
  "trustedIps": ["10.8.0.0/16"]
}
```

---

### Server — Auth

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

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `mode` | string | `"identity"` | Auth mode: `"agentToken"` or `"identity"` |
| `agentToken` | string | `"change-me"` | Shared secret for `agentToken` mode |
| `allowedEmails` | string[] | `[]` | Email whitelist (only works in `identity` mode with `publicRegistration.enabled: false`) |
| `devBypassAuth` | boolean | `false` | Skip auth in dev mode (DANGEROUS, never use in production) |
| `codeTtlMs` | number | `600000` | OTP code validity time (10 minutes) |
| `sessionTtlMs` | number | `43200000` | WebSocket session validity (12 hours) |
| `requestCooldownMs` | number | `60000` | Min time between OTP requests (1 minute) |
| `maxVerifyAttempts` | number | `5` | Max wrong OTP attempts before lockout |

**Auth Modes:**

| Mode | Use Case | How it Works |
|------|----------|--------------|
| `"identity"` (default) | Production, multi-user | Email OTP + user approval workflow |
| `"agentToken"` | Quick setup, internal networks | Shared token, no approval needed |

**Example - agentToken mode (simple shared secret):**
```json
{
  "auth": {
    "mode": "agentToken",
    "agentToken": "your-long-random-secret-here"
  }
}
```

**Example - identity mode with email whitelist:**
```json
{
  "auth": {
    "mode": "identity",
    "allowedEmails": ["admin@company.com", "dev@company.com"]
  }
}
```

---

### Server — SMTP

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

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `host` | string | `""` | SMTP server hostname |
| `port` | number | `587` | SMTP port (465 for SSL, 587 for TLS) |
| `secure` | boolean | `false` | Use SSL/TLS (true for port 465) |
| `user` | string | `""` | SMTP username |
| `pass` | string | `""` | SMTP password or app password |
| `from` | string | `""` | Sender email address |

**Example - Gmail with app password:**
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

**Example - QQ mail:**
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

### Server — Access

```json
{
  "access": {
    "defaultUserTtlMs": 315360000000,
    "defaultDeviceTtlMs": 315360000000,
    "auditMaxEntries": 5000
  }
}
```

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `defaultUserTtlMs` | number | `315360000000` (10 years) | Default user account validity |
| `defaultDeviceTtlMs` | number | `315360000000` (10 years) | Default device registration validity |
| `auditMaxEntries` | number | `5000` | Max audit log entries to keep |

---

### Server — UI

```json
{
  "ui": {
    "maxOpenPanes": 4,
    "historyPreviewBytes": 65536,
    "historyPageBytes": 131072
  }
}
```

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `maxOpenPanes` | number | `4` | Max concurrent terminal panes per session |
| `historyPreviewBytes` | number | `65536` (64KB) | Initial history load size |
| `historyPageBytes` | number | `131072` (128KB) | Subsequent page load size |

---

### Server — Sessions

```json
{
  "sessionDefaults": {
    "cols": 140,
    "rows": 40
  }
}
```

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `cols` | number | `140` | Default terminal columns |
| `rows` | number | `40` | Default terminal rows |

---

### Server — Share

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

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `defaultTtlMs` | number | `14400000` (4 hours) | Default share link validity |
| `maxTtlMs` | number | `604800000` (7 days) | Max share link validity |
| `maxActiveSharesPerSession` | number | `5` | Max active shares per session |
| `maxActiveSharesPerUser` | number | `20` | Max active shares per user |

---

### Server — Public Registration

```json
{
  "publicRegistration": {
    "enabled": true
  }
}
```

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `enabled` | boolean | `true` | Allow public user registration via `/apply` |

**Example - Disable public registration:**
```json
{
  "publicRegistration": {
    "enabled": false
  }
}
```

---

## Client Configuration

Client/Agent config file: `~/.terminal-ct/agent/config.json`

### Client — Basic

```json
{
  "server": {
    "url": "ws://your-server:3000/ws/agent"
  }
}
```

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `server.url` | string | required | Server WebSocket URL |

**Example:**
```json
{
  "server": {
    "url": "ws://192.168.1.100:3000/ws/agent"
  }
}
```

---

### Client — Identity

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

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `bootstrapSecret` | string | `""` | Initial credential (matches server's `auth.agentToken` in `agentToken` mode) |
| `deviceToken` | string | `""` | Persistent device credential (auto-issued after first connection) |
| `messageSecretEnabled` | boolean | `false` | Enable end-to-end message encryption |
| `messageSecret` | string | `""` | Encryption key (auto-issued after first connection) |

**Example - agentToken mode:**
```json
{
  "identity": {
    "bootstrapSecret": "your-shared-secret"
  }
}
```

**Notes:**
- `deviceToken` and `messageSecret` are auto-generated and persisted after first successful connection
- After the first bootstrap connection, the client will receive and store these credentials automatically
- You don't need to set them manually unless you want to use the same credentials across reinstalls

---

### Client — Auth

```json
{
  "auth": {
    "mode": "auto"
  }
}
```

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `mode` | string | `"auto"` | Auth mode: `"auto"`, `"bootstrap"`, or `"otp"` |

**Auth Modes:**

| Mode | Behavior |
|------|----------|
| `"auto"` (default) | Try `bootstrapSecret` first, fall back to OTP |
| `"bootstrap"` | Only use `bootstrapSecret`, fail if missing/invalid |
| `"otp"` | Only use email OTP, fail if no email configured |

---

### Client — Machine

```json
{
  "machine": {
    "machineId": "my-machine",
    "displayName": "My Work PC"
  }
}
```

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `machineId` | string | auto-generated | Unique machine identifier (auto-generated if not set) |
| `displayName` | string | `machineId` | Display name shown in UI and server device list |

---

### Client — UI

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

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `enabled` | boolean | `true` | Enable local web UI |
| `host` | string | `"127.0.0.1"` | UI binding host (use `0.0.0.0` for external access) |
| `port` | number | `3080` | UI server port |
| `maxOpenPanes` | number | `4` | Max concurrent terminal panes |
| `historyPreviewBytes` | number | `65536` | Initial history load size |
| `historyPageBytes` | number | `131072` | Subsequent page load size |

**Example - Allow external access (dangerous, use firewall):**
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

### Client — Sessions

```json
{
  "sessionDefaults": {
    "cols": 140,
    "rows": 40
  },
  "sessions": []
}
```

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `sessionDefaults.cols` | number | `140` | Default terminal columns |
| `sessionDefaults.rows` | number | `40` | Default terminal rows |
| `sessions` | array | `[]` | Pre-configured static sessions |

**Static Session Example:**
```json
{
  "sessions": [
    {
      "sessionId": "main",
      "title": "Main Terminal",
      "shell": "/bin/bash",
      "cwd": "/home/user",
      "cols": 140,
      "rows": 40
    }
  ]
}
```

---

### Client — Notes

```json
{
  "notes": {
    "inlineMaxBytes": 8192,
    "inlineMaxLines": 120,
    "maxHistoryEntries": 100
  }
}
```

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `inlineMaxBytes` | number | `8192` | Max size for inline notes |
| `inlineMaxLines` | number | `120` | Max lines for inline notes |
| `maxHistoryEntries` | number | `100` | Max number of history entries |

---

### Client — Connection

```json
{
  "heartbeatMs": 15000,
  "reconnectDelayMs": 3000,
  "maxReconnectDelayMs": 30000,
  "maxReconnectAttempts": 8
}
```

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `heartbeatMs` | number | `15000` | Heartbeat interval (15 seconds) |
| `reconnectDelayMs` | number | `3000` | Initial reconnect delay (3 seconds) |
| `maxReconnectDelayMs` | number | `30000` | Max reconnect delay (30 seconds, exponential backoff) |
| `maxReconnectAttempts` | number | `8` | Max reconnect attempts before giving up (0 = infinite) |

---

## Quick Reference

### Minimal Server Config (agentToken mode)

```json
{
  "port": 3000,
  "auth": {
    "mode": "agentToken",
    "agentToken": "your-secret"
  }
}
```

### Minimal Client Config (agentToken mode)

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

### Production Server Config (identity mode)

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
