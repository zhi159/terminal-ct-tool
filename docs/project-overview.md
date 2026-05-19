# 项目说明

## 1. 项目目标

`terminal-ct-tool` 用来把一台机器上的多个 PTY 终端托管出来，支持：

- 本机浏览器查看和控制终端
- 通过一台互联网服务器远程查看和控制多台 Agent
- 使用桌面浏览器、移动浏览器，或 Electron 桌面壳层访问

项目重点始终是“终端控制”，不是桌面远控。

## 2. 组成

### Server

服务端负责：

- 提供远端 Web UI 与移动 UI
- 提供公开申请页 `/apply`
- 提供公开申请 API、认证 API、会话 API
- 管理用户审批、设备记录、禁用状态和审计
- 给浏览器和 Agent 提供 WebSocket 中转
- 在可信服务端模型下处理远端终端数据

### Agent

Agent 负责：

- 启动和管理本机 PTY 会话
- 本地 UI 暴露
- 远端接入服务端
- 首次 bootstrap 注册
- 后续用设备固定凭据接入

### Electron Agent-Client

当前新增的是最小桌面壳层：

- 启动本地 Agent
- 等待本地 UI 就绪
- 打开 `http://127.0.0.1:3080/`

它现在更像“原生入口壳”，而不是独立重写的一套客户端。

## 3. 当前身份模型

### 用户

服务端支持：

- OTP 邮箱验证码登录
- `clientToken` 长期令牌认证

### 设备

Agent 支持：

- `bootstrapSecret` 首次引导
- `deviceToken` 固定设备令牌
- `messageSecret` 远端消息加密密钥

### 浏览器远端通道

远端浏览器登录后，服务端会给会话分配：

- `channelSecret`

它用于远端 WebSocket 的应用层消息加密。

## 4. 整体链路

典型链路如下：

1. 新用户访问 `/apply` 提交邮箱申请
2. 管理员 CLI 审批
3. 服务端给该用户生成 `clientToken + bootstrapSecret`
4. 用户用邮箱验证码登录服务端，或直接用 `clientToken` 访问 API
5. Agent 首次使用 `bootstrapSecret` 接入服务端
6. 服务端给 Agent 签发 `deviceToken + messageSecret`
7. Agent 将设备凭据保存到 `runtime/remote-identity.json`
8. 后续 Agent 用设备固定凭据接入
9. 浏览器和 Agent 都通过加密 WebSocket 与服务端交换终端消息

## 5. 已实现安全模型

当前已经实现：

- `trustedIps` 白名单
- OTP 登录
- `clientToken` 长期令牌
- 公开申请 + CLI 审批
- 用户/设备启用与禁用
- 审计日志
- Agent 首次 bootstrap 引导
- Agent 后续固定设备凭据
- 远端 WebSocket 应用层加密

当前还没有完整实现：

- HTTPS / WSS 生产级证书接入
- 严格零信任 E2EE
- 完整 RBAC
- 独立原生 Electron 设置页

## 6. 会话模型

- 一个 Agent 可托管多个终端
- 一个服务端可接入多个 Agent
- 按邮箱隔离设备可见性
- 同一会话可多端查看
- 同一时刻只允许一个控制端写入
- 动态创建会话可持久化恢复
- 终端历史先预览，旧历史按需加载

## 7. 运行目录

### Server

```text
~/.terminal-ct/server/
  config.json
  logs/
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
  runtime/
    agent.pid
    sessions.json
    remote-identity.json
```

## 8. 推荐使用方式

当前最稳妥的方式：

- Linux 服务器源码跑 Server
- Windows / macOS / Linux 本机打 Agent 包
- 浏览器统一走服务端
- 本地 UI 作为服务端离线时兜底
- Electron 先用于桌面壳层验证，不作为唯一入口

## 9. 文档索引

- [使用文档](./usage-guide.md)
- [部署文档](./deployment-guide.md)
- [打包文档](./packaging-guide.md)
- [分批联调文档](./integration-batch-checklist.md)
- [V2 讨论方案](./solution-v2-security-client-plan.md)
