# Linux / macOS 端编译打包与部署说明书

## 一、概述

Terminal CT 支持在 Linux 和 macOS 上进行源码编译、打包和部署。本文档涵盖：

- **服务端（Server）**：编译为独立可执行文件，部署到 Linux 服务器
- **客户端（Agent）**：打包为便携式 tar.gz 包，在 Linux/macOS 机器上运行

## 二、环境要求

| 项目 | 要求 |
|------|------|
| 操作系统 | Linux x64/arm64 或 macOS x64/arm64 |
| Node.js | 22.0 或更高版本（运行 Agent 必需） |
| Bun | 1.x（编译打包必需） |
| npm | 随 Node.js 安装 |
| 构建工具 | Linux 需要 `build-essential`（编译 node-pty 原生模块） |

### 2.1 安装 Node.js 22+

**Ubuntu / Debian：**

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs
```

**CentOS / RHEL / Fedora：**

```bash
curl -fsSL https://rpm.nodesource.com/setup_22.x | sudo bash -
sudo yum install -y nodejs
```

**macOS（Homebrew）：**

```bash
brew install node@22
```

验证：

```bash
node --version   # 应输出 v22.x.x
npm --version    # 应输出 10.x.x 或更高
```

### 2.2 安装 Bun

```bash
curl -fsSL https://bun.sh/install | bash
```

安装后重新加载 shell 配置，或执行 `source ~/.bashrc`，然后验证：

```bash
bun --version   # 应输出 1.x.x
```

### 2.3 安装构建工具（Linux）

```bash
# Ubuntu / Debian
sudo apt-get install -y build-essential python3

# CentOS / RHEL
sudo yum groupinstall -y "Development Tools"
sudo yum install -y python3
```

> macOS 需要安装 Xcode Command Line Tools：`xcode-select --install`

## 三、获取源码

```bash
git clone <仓库地址> terminal-ct-tool
cd terminal-ct-tool
```

## 四、安装依赖

```bash
npm ci
```

> 首次安装时 `node-pty` 会编译原生模块，需要构建工具链。如果编译失败，请检查 2.3 节的构建工具是否安装完整。

## 五、服务端编译与部署

### 5.1 编译服务端可执行文件

服务端使用 Bun 编译为独立的 Linux 可执行文件，部署时**无需安装 Node.js 或 Bun**。

```bash
# 编译默认目标（linux-x64）
npm run package:server:linux

# 指定目标平台
npm run package:server:linux:x64           # Linux x64
npm run package:server:linux:x64:baseline  # Linux x64（兼容旧 CPU）
npm run package:server:linux:x64:musl      # Linux x64（musl/Alpine）
npm run package:server:linux:arm64         # Linux ARM64
npm run package:server:linux:arm64:musl    # Linux ARM64（musl/Alpine）
```

编译成功后输出：

```
server package created at /path/to/terminal-ct-tool/dist/terminal-ct-server-linux-x64
server archive created at /path/to/terminal-ct-tool/dist/terminal-ct-server-linux-x64.tar.gz
```

### 5.2 部署到服务器

将打包产物传输到目标服务器：

```bash
scp dist/terminal-ct-server-linux-x64.tar.gz user@your-server:/opt/
```

在服务器上解压：

```bash
ssh user@your-server
cd /opt
tar -xzf terminal-ct-server-linux-x64.tar.gz
cd terminal-ct-server-linux-x64
```

解压后的目录结构：

```
terminal-ct-server-linux-x64/
├── terminal-ct-server                      # 独立可执行文件
├── config/
│   ├── server.config.example.json          # 基础配置示例
│   └── server.config.production.example.json # 生产环境配置示例
├── packaging/
│   ├── terminal-ct-server.service.template # systemd 系统服务模板
│   └── terminal-ct-server.user.service.template # systemd 用户服务模板
├── public/                                 # Web UI 静态资源
├── install-server.sh                       # 初始化配置脚本
├── run-server.sh                           # 启动脚本
├── uninstall-server.sh                     # 卸载脚本
├── render-systemd-unit.sh                  # 渲染 systemd 单元文件
├── render-systemd-user-unit.sh             # 渲染用户级 systemd 单元
├── install-systemd-system-service.sh       # 安装系统级服务
├── install-systemd-user-service.sh         # 安装用户级服务
├── uninstall-systemd-system-service.sh     # 卸载系统级服务
└── uninstall-systemd-user-service.sh       # 卸载用户级服务
```

### 5.3 初始化配置

```bash
chmod +x install-server.sh run-server.sh
./install-server.sh
```

该脚本会在 `~/.terminal-ct/server/` 下创建 `config.json`。

### 5.4 编辑配置

```bash
vim ~/.terminal-ct/server/config.json
```

**生产环境配置示例（参考 `config/server.config.production.example.json`）：**

```jsonc
{
  // 服务监听端口
  "port": 3000,

  // Agent 连接令牌（必须与 Agent 配置一致，建议生成长随机字符串）
  "agentToken": "替换为一个长随机字符串",

  // IP 白名单（仅允许这些 IP 访问 Web UI 和 API）
  // 留空 [] 表示不限制
  "trustedIps": [
    "198.51.100.23",
    "203.0.113.42"
  ],

  // 终端历史缓冲区大小（字节）
  "historyLimitBytes": 10485760,

  // Web UI 设置
  "ui": {
    "maxOpenPanes": 4,
    "historyPreviewBytes": 65536,
    "historyPageBytes": 131072
  },

  // 终端默认尺寸
  "sessionDefaults": {
    "cols": 140,
    "rows": 40
  },

  // 认证设置
  "auth": {
    "allowedEmails": [],           // 允许登录的邮箱（空=不限制）
    "codeTtlMs": 600000,           // 验证码有效期（10 分钟）
    "sessionTtlMs": 43200000,      // 会话有效期（12 小时）
    "requestCooldownMs": 60000,    // 请求冷却时间（1 分钟）
    "maxVerifyAttempts": 5         // 最大验证尝试次数
  },

  // 访问控制
  "access": {
    "defaultUserTtlMs": 315360000000,   // 用户默认有效期（10 年）
    "defaultDeviceTtlMs": 315360000000, // 设备默认有效期（10 年）
    "auditMaxEntries": 5000             // 审计日志最大条数
  },

  // 公开注册
  "publicRegistration": {
    "enabled": true   // 是否允许公开注册（false 则仅管理员手动添加）
  },

  // SMTP 邮件配置（用于发送验证码和审批通知）
  "smtp": {
    "host": "smtp.example.com",
    "port": 465,
    "secure": true,
    "user": "your-email@example.com",
    "pass": "替换为SMTP应用密码",
    "from": "Terminal CT <your-email@example.com>"
  }
}
```

> 如果不配置 SMTP，验证码无法发送，但管理员仍可通过 Admin CLI 手动管理用户和设备。

### 5.5 验证启动

```bash
./run-server.sh
```

看到类似输出表示启动成功：

```
Server listening on http://0.0.0.0:3000
```

按 `Ctrl+C` 停止，接下来配置 systemd 实现开机自启。

### 5.6 配置 systemd 服务（推荐）

**方式一：系统级服务（所有用户可用，推荐用于服务器）**

```bash
chmod +x install-systemd-system-service.sh render-systemd-unit.sh
./install-systemd-system-service.sh
```

**方式二：用户级服务（仅当前用户可用）**

```bash
chmod +x install-systemd-user-service.sh render-systemd-user-unit.sh
./install-systemd-user-service.sh
```

如果希望用户级服务在用户注销后仍然运行：

```bash
sudo loginctl enable-linger $(whoami)
```

**管理服务：**

```bash
# 查看状态
sudo systemctl status terminal-ct-server    # 系统级
systemctl --user status terminal-ct-server  # 用户级

# 启动/停止/重启
sudo systemctl start terminal-ct-server
sudo systemctl stop terminal-ct-server
sudo systemctl restart terminal-ct-server

# 查看日志
sudo journalctl -u terminal-ct-server -f
```

### 5.7 配置 Nginx 反向代理（可选但推荐）

生产环境建议使用 Nginx 作为反向代理，提供 HTTPS 和 WebSocket 支持：

```nginx
server {
    listen 443 ssl;
    server_name ct.example.com;

    ssl_certificate     /path/to/cert.pem;
    ssl_certificate_key /path/to/key.pem;

    # Web UI 和 API
    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    # 浏览器 WebSocket 连接
    location /ws/web {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_read_timeout 86400;
    }

    # Agent WebSocket 连接
    location /ws/agent {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_read_timeout 86400;
    }
}

# HTTP 重定向
server {
    listen 80;
    server_name ct.example.com;
    return 301 https://$host$request_uri;
}
```

使用 Nginx 后，Agent 配置中的 `server.url` 应改为：

```json
{
  "server": {
    "url": "wss://ct.example.com/ws/agent"
  }
}
```

## 六、Agent 编译与打包

Agent 包**必须在目标平台和架构上编译**，因为 `node-pty` 是原生模块。

### 6.1 打包 Agent

```bash
# 自动检测当前平台
npm run package:agent

# 指定平台
npm run package:agent:linux:x64
npm run package:agent:linux:arm64
npm run package:agent:darwin:x64
npm run package:agent:darwin:arm64
```

打包成功后输出：

```
agent package created at /path/to/terminal-ct-tool/dist/terminal-ct-agent-linux-x64
agent archive created at /path/to/terminal-ct-tool/dist/terminal-ct-agent-linux-x64.tar.gz
```

### 6.2 在目标机器上部署 Agent

将打包产物传输到目标机器：

```bash
scp dist/terminal-ct-agent-linux-x64.tar.gz user@target-machine:~/
```

在目标机器上解压并初始化：

```bash
ssh user@target-machine
tar -xzf terminal-ct-agent-linux-x64.tar.gz
cd terminal-ct-agent-linux-x64
chmod +x install-agent.sh run-agent.sh
./install-agent.sh
```

### 6.3 编辑 Agent 配置

```bash
vim ~/.terminal-ct/agent/config.json
```

关键配置（与 Windows 端相同）：

```jsonc
{
  "server": {
    "url": "ws://服务器IP:3000/ws/agent",
    "agentToken": "与服务端一致的agentToken"
  },
  "machine": {
    "machineId": "linux-server-01",
    "displayName": "Linux 服务器 01",
    "ownerEmails": ["admin@example.com"]
  }
}
```

> Unix 系统的默认 shell 会自动检测（优先使用 `$SHELL` 环境变量），无需额外配置。

### 6.4 启动 Agent

```bash
./run-agent.sh
```

### 6.5 配置 Agent 为 systemd 服务

**系统级：**

```bash
chmod +x install-systemd-system-service.sh render-systemd-unit.sh
./install-systemd-system-service.sh
```

**用户级：**

```bash
chmod +x install-systemd-user-service.sh render-systemd-user-unit.sh
./install-systemd-user-service.sh
```

### 6.6 macOS 特有：配置 launchd 服务

macOS 使用 launchd 代替 systemd：

```bash
chmod +x install-launchd-agent.sh render-launchd-plist.sh
./install-launchd-agent.sh
```

管理服务：

```bash
# 查看状态
launchctl list | grep terminal-ct

# 停止
launchctl unload ~/Library/LaunchAgents/com.terminal-ct.agent.plist

# 启动
launchctl load ~/Library/LaunchAgents/com.terminal-ct.agent.plist

# 卸载
./uninstall-launchd-agent.sh
```

## 七、运行目录结构

服务端和 Agent 的运行时数据均存储在 `~/.terminal-ct/` 下（可通过环境变量 `TERMINAL_CT_HOME` 自定义）。

**服务端：**

```
~/.terminal-ct/server/
├── config.json                  # 配置文件
├── logs/
│   ├── server.out.log           # 标准输出日志
│   └── server.err.log           # 错误日志
└── runtime/
    ├── server.pid               # 进程 PID
    ├── auth-state.json          # 认证状态
    ├── access-state.json        # 用户/设备数据
    └── share-state.json         # 分享链接数据
```

**Agent：**

```
~/.terminal-ct/agent/
├── config.json                  # 配置文件
├── logs/
│   ├── agent.out.log            # 标准输出日志
│   └── agent.err.log            # 错误日志
├── runtime/
│   ├── agent.pid                # 进程 PID
│   ├── sessions.json            # 动态会话持久化
│   └── remote-identity.json     # 设备身份凭据
└── data/
    └── session-notes/           # 会话笔记
```

## 八、卸载

### 卸载服务端

```bash
cd /opt/terminal-ct-server-linux-x64

# 卸载 systemd 服务
./uninstall-systemd-system-service.sh   # 或 uninstall-systemd-user-service.sh

# 停止进程并清理数据
./uninstall-server.sh --purge

# 删除安装目录
rm -rf /opt/terminal-ct-server-linux-x64
```

### 卸载 Agent

```bash
cd ~/terminal-ct-agent-linux-x64

# 卸载 systemd 服务
./uninstall-systemd-system-service.sh

# 停止进程并清理数据
./uninstall-agent.sh --purge

# 删除安装目录
rm -rf ~/terminal-ct-agent-linux-x64
```

## 九、常见问题

### Q: 编译 node-pty 失败

确保已安装构建工具链（gcc、g++、make、python3）。参考 2.3 节。

### Q: Bun 编译服务端报错 "Unsupported platform"

Bun 的 `compile` 功能仅支持 Linux。服务端无法编译为 macOS 或 Windows 的独立可执行文件，这些平台请直接使用源码运行。

### Q: Agent 连接服务端失败

1. 检查 `server.url` 格式是否正确（注意 `ws://` vs `wss://`）
2. 检查 `agentToken` 是否与服务端一致
3. 检查服务端防火墙是否放行了对应端口
4. 如果使用了 Nginx，检查 WebSocket 代理配置是否正确

### Q: systemd 服务启动失败

```bash
sudo journalctl -u terminal-ct-server -n 50 --no-pager
```

常见原因：
- Node.js 不在 PATH 中（systemd 环境 PATH 与交互式 shell 不同）
- 配置文件路径错误
- 端口被占用

### Q: 如何更新版本？

1. 拉取最新源码：`git pull`
2. 重新安装依赖：`npm ci`
3. 重新打包：`npm run package:server:linux` 或 `npm run package:agent`
4. 停止旧服务，替换文件，重启服务
