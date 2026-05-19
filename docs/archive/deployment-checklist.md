# 部署步骤清单

> 目标：让 Win11 工作机上的受管 PowerShell 会话，通过互联网服务器在手机/其它电脑上访问。

## 0. 架构

- VPS：运行 `server`
- Win11 工作机：运行 `agent`
- 手机/其它电脑：只访问 VPS 的网页

## 1. 部署前准备

- [ ] 准备一台有公网 IP 的 VPS
- [ ] 准备一个可访问外网的 Win11 工作机
- [ ] 两台机器都安装 Node.js 22+
- [ ] Agent 打包阶段额外准备 Bun
- [ ] 选定一个访问域名或直接使用 VPS 公网 IP
- [ ] 准备一个 `AGENT_TOKEN`
- [ ] 准备要白名单放行的公网 IP
- [ ] 准备 SMTP 邮箱参数
- [ ] 准备允许登录的邮箱白名单

## 2. VPS 部署 `server`

> 下面以“直接跑 Node.js”为主，生产环境建议再套一层反向代理。

### 2.1 拉取代码

```bash
git clone <你的仓库地址>
cd terminal-ct-tool
npm ci
```

### 2.2 初始化配置

```bash
npm run init:home:server
```

服务端默认配置路径：

```text
~/.terminal-ct/server/config.json
```

### 2.3 只用配置文件

> 服务端现在只读取 `config.json`，不再读取环境变量覆盖。

#### 方式 A：Home 配置文件

修改 `~/.terminal-ct/server/config.json`，至少补这些字段：

- `port`
- `agentToken`
- `trustedIps`
- `auth.allowedEmails`
- `smtp.host`
- `smtp.user`
- `smtp.pass`
- `smtp.from`
- `historyLimitBytes`

### 2.4 启动服务器

```bash
npm run server:home
```

### 2.5 打开防火墙端口

- [ ] 放行 `3000` 端口
- [ ] 或者改用 `80/443`，再由反向代理转发到 `3000`

### 2.6 可选：反向代理到 HTTPS/WSS

如果要从手机稳定访问，建议加 HTTPS。

```nginx
location / {
  proxy_pass http://127.0.0.1:3000;
  proxy_http_version 1.1;
  proxy_set_header Host $host;
  proxy_set_header Upgrade $http_upgrade;
  proxy_set_header Connection "upgrade";
}
```

## 3. Win11 工作机部署 `agent`

### 3.1 拉取代码

```powershell
git clone <你的仓库地址>
cd terminal-ct-tool
npm ci
```

### 3.2 生成 Agent 配置

```powershell
npm run init:home:agent
```

Agent 默认配置路径：

```text
~/.terminal-ct/agent/config.json
```

### 3.3 修改配置

把下面几项改成你的实际值：

- `server.url`
  - 测试环境：`ws://<VPS公网IP>:3000/ws/agent`
  - 生产环境：`wss://<你的域名>/ws/agent`
- `server.agentToken`
  - 必须和 VPS 的 `AGENT_TOKEN` 一致
- `ui.enabled`
  - 保持 `true`
- `ui.host`
  - 保持 `127.0.0.1`
- `ui.port`
  - 默认 `3080`
- `sessions[*].cwd`
  - 默认建议改成 `D:\`

### 3.4 启动 Agent

```powershell
npm run agent:home
```

### 3.5 验证本机 UI

- 打开 `http://127.0.0.1:3080`

## 3A. macOS / Linux 部署 `agent`

如果 Agent 不是部署在 Win11，而是部署在 macOS / Linux 服务器：

1. 在目标机器上执行：

```bash
npm ci
bun run package:agent
```

2. 解压生成的 `dist/terminal-ct-agent-<platform>-<arch>.tar.gz`

3. 执行：

```bash
chmod +x ./install-agent.sh ./run-agent.sh
./install-agent.sh
```

4. 修改：

```text
~/.terminal-ct/agent/config.json
```

5. 启动：

```bash
./run-agent.sh
```

说明：

- 需要在目标 OS 上打目标包
- 不支持在 Windows 上直接打 Linux / macOS 可运行包

## 4. 远程访问测试

### 4.1 检查 VPS 注册状态

先打开控制界面并完成邮箱验证码登录。

如需额外检查，可在已登录浏览器里访问：

```text
http://<VPS公网IP>:3000/api/registry
```

确认能看到：

- `machineId`
- `online: true`
- 受管会话列表

### 4.2 打开控制界面

在手机或其它电脑打开：

```text
http://<VPS公网IP>:3000
```

首次进入需要：

- 输入白名单邮箱
- 收取验证码
- 验证通过后进入控制台

如果你用了 HTTPS，则改成：

```text
https://<你的域名>
```

### 4.3 远程操作

- [ ] 选中一个会话
- [ ] 点 `接管输入`
- [ ] 输入命令
- [ ] 观察输出是否回流

## 5. 推荐验证顺序

- [ ] VPS `server` 启动成功
- [ ] 工作机 `agent` 启动成功
- [ ] `api/registry` 能看到 `online: true`
- [ ] 本机 `localhost UI` 能打开
- [ ] 手机能打开 VPS 控制界面
- [ ] 能正常收到邮箱验证码
- [ ] 验证码通过后能进入控制台
- [ ] 能远程输入 `Write-Output hello`
- [ ] 能创建动态会话
- [ ] 能关闭动态会话
- [ ] 重启 Agent 后动态会话能恢复

## 6. 常见问题

### 6.1 3000 或 3080 端口占用

- 停掉旧的 `node` 进程，再重启

### 6.2 远程页面能打开，但 Agent 不在线

- 检查 `server.url`
- 检查 `AGENT_TOKEN`
- 检查 VPS 防火墙和安全组
- 检查是否使用了 `ws://` / `wss://` 的正确协议

### 6.3 `claude.ps1` 被执行策略拦截

当前 Agent 已默认给 PowerShell 会话加 `-ExecutionPolicy Bypass`。

如果你看到旧报错，通常表示：

- 还在跑旧版本 Agent
- 或者会话还没重建

### 6.4 `PSReadLine` 报错

当前默认会话已经切到 `pwsh.exe`。

如果你手动选了 `powershell.exe`，也会自动加执行策略和模块路径修正。

### 6.5 收不到验证码

- 检查 `smtp.host` / `smtp.user` / `smtp.pass`
- 检查发件邮箱是否允许 SMTP 或应用专用密码
- 检查 `auth.allowedEmails` 是否包含当前登录邮箱

## 7. 部署完成后的判定标准

- VPS 上能打开控制页
- 工作机 Agent 显示在线
- 手机上能看到这台 Win11 机器
- 能通过邮箱验证码登录
- 能远程打开并控制 PowerShell 会话
- 重启 Agent 后，动态会话仍会恢复
