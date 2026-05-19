# Terminal CT 测试指南

## 1. 测试环境概述

### 1.1 测试配置

项目提供独立的测试配置文件，与本地开发配置隔离：

| 配置 | 路径 | 用途 |
|------|------|------|
| Server 测试配置 | `config/server.config.test.json` | 服务端测试参数 |
| Client 测试配置 | `config/client.config.test.json` | 客户端测试参数 |

### 1.2 测试环境特点

- **独立运行时目录**: `test-runtime/`（项目目录下，不使用 `~/.terminal-ct/`）
- **开发模式认证**: `auth.devBypassAuth: true`（跳过邮件验证，任何邮箱可直接登录）
- **无 SMTP 依赖**: 测试配置不发送真实邮件
- **本地回环网络**: 仅监听 `127.0.0.1`

## 2. 快速启动

### 2.1 前台运行（推荐开发测试）

```bash
node scripts/test-start.mjs
```

输出示例：
```
╔═══════════════════════════════════════════════════════════╗
║           Terminal CT 测试环境                           ║
╠═══════════════════════════════════════════════════════════╣
║  Server:  http://127.0.0.1:3000                         ║
║  Client:  http://127.0.0.1:3080                         ║
║                                                           ║
║  Web UI:  http://127.0.0.1:3000/                         ║
║  Mobile:  http://127.0.0.1:3000/m                       ║
║  Apply:   http://127.0.0.1:3000/apply                   ║
╚═══════════════════════════════════════════════════════════╝

正在检查配置文件...
启动 Server...
等待 Server 就绪...
Server 已就绪

启动 Client...
等待 Client 就绪...
Client 已就绪
```

按 `Ctrl+C` 停止。

### 2.2 后台运行

```bash
node scripts/test-start.mjs --background
```

停止后台进程：
```bash
node scripts/test-start.mjs --stop
```

### 2.3 单独启动 Server

```bash
TERMINAL_CT_HOME=$(pwd)/test-runtime node src/server/index.js --config config/server.config.test.json
```

### 2.4 单独启动 Client

```bash
TERMINAL_CT_HOME=$(pwd)/test-runtime node src/client/index.js --config config/client.config.test.json
```

## 3. 测试配置说明

### 3.1 Server 测试配置 (`server.config.test.json`)

```json
{
  "port": 3000,
  "agentToken": "test-agent-token-2026",
  "trustedIps": ["127.0.0.1", "::1"],
  "auth": {
    "devBypassAuth": true,      // 跳过邮件验证
    "codeTtlMs": 600000,
    "sessionTtlMs": 43200000,
    "requestCooldownMs": 0       // 无请求冷却
  },
  "publicRegistration": {
    "enabled": true              // 允许公开注册
  }
}
```

### 3.2 Client 测试配置 (`client.config.test.json`)

```json
{
  "server": {
    "url": "ws://127.0.0.1:3000/ws/agent"
  },
  "user": {
    "email": "test@example.com"
  },
  "client": {
    "displayName": "test-client-dev"
  },
  "ui": {
    "port": 3080
  }
}
```

## 4. 测试场景

### 4.1 基本连接测试

1. 启动测试环境
2. 打开浏览器访问 `http://127.0.0.1:3000/`
3. 输入任意邮箱（如 `test@example.com`）
4. 点击获取验证码（由于 `devBypassAuth: true`，验证码会打印在服务端日志）
5. 输入验证码完成登录

### 4.2 设备注册测试

1. 启动 Server 和 Client
2. Client 应该自动连接到 Server
3. 在 Web UI 查看设备列表，应能看到已注册的测试设备

### 4.3 会话管理测试

1. 在 Client UI 创建新会话
2. 在 Web UI 应能看到会话列表
3. 测试输入、输出、控制权切换

### 4.4 删除设备测试

1. 在 Web UI 设备列表点击"删除设备"
2. Client 应该收到 `DEVICE_DELETED` 错误
3. Client 应显示重新登录提示

## 5. API 测试

### 5.1 获取验证码

```bash
curl -X POST http://127.0.0.1:3000/api/auth/request-code \
  -H "Content-Type: application/json" \
  -d '{"email":"test@example.com"}'
```

### 5.2 验证登录

```bash
# 验证码从服务端日志获取
curl -X POST http://127.0.0.1:3000/api/auth/verify \
  -H "Content-Type: application/json" \
  -d '{"email":"test@example.com","code":"123456"}'
```

### 5.3 注册设备

```bash
curl -X POST http://127.0.0.1:3000/api/client/register \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <sessionToken>" \
  -d '{"machineId":"test-machine-001","displayName":"Test Device"}'
```

### 5.4 获取设备列表

```bash
curl http://127.0.0.1:3000/api/user/devices \
  -H "Authorization: Bearer <sessionToken>"
```

### 5.5 删除设备

```bash
curl -X DELETE http://127.0.0.1:3000/api/user/devices/test-machine-001 \
  -H "Authorization: Bearer <sessionToken>"
```

## 6. 故障排查

### 6.1 Server 启动失败

检查端口是否被占用：
```bash
lsof -i :3000
```

### 6.2 Client 连接失败

检查 Server 是否正常运行：
```bash
curl http://127.0.0.1:3000/api/health
```

### 6.3 验证码获取失败

确认 `auth.devBypassAuth: true` 已设置，验证码会打印在 Server 日志中。

### 6.4 清理测试环境

```bash
# 删除测试运行时目录
rm -rf test-runtime/

# 或者使用停止脚本
node scripts/test-start.mjs --stop
```

## 7. 测试环境结构

```
test-runtime/                    # 测试运行时目录（项目内）
├── server/
│   ├── config.json
│   ├── logs/
│   └── runtime/
│       ├── auth-state.json
│       └── access-state.json
└── client/
    ├── config.json
    ├── logs/
    └── runtime/
        ├── sessions.json
        ├── client-identity.json
        └── machine-code.json
```

## 8. 持续集成测试

### 8.1 快速验证脚本

```bash
#!/bin/bash
set -e

# 启动测试环境
node scripts/test-start.mjs --background
sleep 5

# 等待服务就绪
for i in {1..30}; do
  if curl -s http://127.0.0.1:3000/api/health | grep -q "ok"; then
    echo "Server ready"
    break
  fi
  sleep 1
done

# 运行测试
# npm test

# 清理
node scripts/test-start.mjs --stop
```

### 8.2 环境变量

| 变量 | 说明 |
|------|------|
| `TERMINAL_CT_HOME` | 运行时目录，测试时设为项目 `test-runtime/` |
| `NODE_ENV` | 设为 `test` 启用测试模式 |
