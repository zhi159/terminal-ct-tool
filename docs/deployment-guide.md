# Terminal CT 部署文档

## 1. 部署架构

### 1.1 组件说明

| 组件 | 说明 | 端口 |
|------|------|------|
| Server | WebSocket 中继、REST API、认证 | 3000 |
| Client | PTY 会话管理、本地 UI、笔记存储 | 3080 |
| Web UI | 浏览器端访问（桌面/移动） | 继承 Server |

### 1.2 网络拓扑

```
┌─────────────────────────────────────────────────────────┐
│                      用户浏览器                          │
└────────────────────────┬────────────────────────────────┘
                         │ HTTP/WebSocket
                         ▼
┌─────────────────────────────────────────────────────────┐
│                     Server (:3000)                       │
│  ├── REST API (/api/*)                                 │
│  ├── WebSocket (/ws/web) → 浏览器                      │
│  └── WebSocket (/ws/agent) → Client                    │
│                                                          │
│  数据存储:                                               │
│  - 设备注册表 (access-registry)                         │
│  - 审计日志                                             │
│  - 临时笔记缓存 (连接期间)                               │
└────────────────────────┬────────────────────────────────┘
                         │ WebSocket
                         ▼
┌─────────────────────────────────────────────────────────┐
│                   Client (:3080)                        │
│  ├── PTY 会话管理 (node-pty)                            │
│  ├── 本地笔记存储 (session-notes)                        │
│  └── 本地 UI (离线可用)                                 │
└─────────────────────────────────────────────────────────┘
```

### 1.3 数据归属

| 数据类型 | 存储位置 | 说明 |
|----------|----------|------|
| 会话历史 | Client 本地 | 不上传 Server |
| 笔记 | Client 本地 | 可同步到 Server 临时缓存 |
| 设备注册 | Server | 设备归属用户 |
| 设备凭证 | Client 本地 | 长期有效 |
| 用户认证 | Server | sessionToken |

## 2. Server 部署

### 2.1 环境要求

- **操作系统**: Linux (x64 / arm64)
- **运行时**: Bun 1.x 或 Node.js 22+
- **内存**: 512MB 以上
- **端口**: 3000（可自定义）

### 2.2 Docker 部署（推荐）

#### 快速启动

```bash
# 克隆代码
git clone <repo-url> /opt/terminal-ct-tool
cd /opt/terminal-ct-tool

# 构建镜像
docker build -t terminal-ct/server:latest .

# 创建数据目录
mkdir -p data/server

# 运行容器
docker run -d \
  --name terminal-ct-server \
  -p 3000:3000 \
  -v $(pwd)/data/server:/root/.terminal-ct/server \
  -e TZ=Asia/Shanghai \
  terminal-ct/server:latest
```

#### docker-compose 部署

```yaml
# docker-compose.yml
services:
  terminal-ct-server:
    image: terminal-ct/server:latest
    container_name: terminal-ct-server
    ports:
      - "3000:3000"
    volumes:
      - ./data/server:/root/.terminal-ct/server
    environment:
      - TZ=Asia/Shanghai
    restart: unless-stopped
    healthcheck:
      test: ["CMD", "wget", "-q", "--spider", "http://localhost:3000/api/health"]
      interval: 30s
      timeout: 10s
      retries: 3
```

启动：
```bash
docker-compose up -d
```

### 2.3 源码部署

```bash
# 安装依赖
npm ci

# 初始化配置
npm run init:home:server

# 编辑配置
vim ~/.terminal-ct/server/config.json

# 启动服务
npm run server:home
```

### 2.4 Linux 包部署

```bash
# 解压
tar -xzf terminal-ct-server-<target>.tar.gz
cd terminal-ct-server-<target>

# 安装
./install-server.sh

# 配置
vim /etc/terminal-ct/server.json

# 启动
systemctl start terminal-ct-server
```

### 2.5 Server 配置说明

```json
{
  "port": 3000,
  "agentToken": "your-secret-token",
  "trustedIps": ["127.0.0.1"],
  "auth": {
    "devBypassAuth": false,
    "sessionTtlMs": 43200000
  },
  "access": {
    "maxDevicesPerEmail": 10
  },
  "publicRegistration": {
    "enabled": true
  },
  "smtp": {
    "host": "smtp.example.com",
    "port": 465,
    "user": "you@example.com",
    "pass": "app-password"
  }
}
```

## 3. Client 部署

### 3.1 环境要求

- **操作系统**: Windows / macOS / Linux
- **运行时**: Node.js 22+
- **端口**: 3080（可自定义）

### 3.2 便携包部署

```bash
# 解压
unzip terminal-ct-agent-<platform>-<arch>.zip
cd terminal-ct-agent-<platform>-<arch>

# Windows
.\run-agent.ps1

# Linux/macOS
./run-agent.sh
```

### 3.3 Electron 桌面客户端

下载对应平台的安装包：

- Windows: `Terminal-CT-Setup-x.x.x.exe`
- macOS: `Terminal-CT-x.x.x.dmg`
- Linux: `Terminal-CT-x.x.x.AppImage`

安装后：
1. 首次启动显示欢迎向导
2. 输入邮箱完成 OTP 验证
3. Client 自动注册到 Server

### 3.4 Client 配置说明

```json
{
  "server": {
    "url": "ws://your-server:3000/ws/agent"
  },
  "user": {
    "email": "user@example.com"
  },
  "client": {
    "displayName": "my-device"
  },
  "ui": {
    "port": 3080
  }
}
```

### 3.5 客户端运行时目录

```
~/.terminal-ct/client/
├── config.json              # 用户配置
├── logs/                    # 日志
└── runtime/
    ├── client-identity.json  # 设备凭证 (clientToken)
    ├── machine-code.json     # 设备随机码
    ├── sessions.json         # 会话列表
    └── notes/                # 笔记目录
```

## 4. 分布式部署

### 4.1 多 Client 部署

同一 Server 可连接多个 Client：

```
Server (:3000)
├── Client-A (:3080) ──→ 设备 1
├── Client-B (:3080) ──→ 设备 2
└── Client-C (:3080) ──→ 设备 3
```

每个 Client 使用不同的 `clientIdentity.json`，设备间数据隔离。

### 4.2 负载均衡

如需多 Server 实例，使用 Nginx WebSocket 代理：

```nginx
upstream terminal_ct_backend {
    server 127.0.0.1:3000;
    # server 127.0.0.1:3001;
}

server {
    listen 80;
    server_name your.domain.com;

    location / {
        proxy_pass http://terminal_ct_backend;
    }

    location /ws/ {
        proxy_pass http://terminal_ct_backend;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
    }
}
```

## 5. Nginx 反向代理

### 5.1 完整配置

```nginx
server {
    listen 80;
    server_name your.domain.com;

    # HTTP → HTTPS 重定向（生产环境）
    # return 301 https://$server_name$request_uri;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location /ws/web {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }

    location /ws/agent {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
}
```

### 5.2 HTTPS 配置

```nginx
server {
    listen 443 ssl http2;
    server_name your.domain.com;

    ssl_certificate /path/to/cert.pem;
    ssl_certificate_key /path/to/key.pem;

    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_ciphers ECDHE-ECDSA-AES128-GCM-SHA256:ECDHE-RSA-AES128-GCM-SHA256;
    ssl_prefer_server_ciphers off;

    # ... 同上的 location 配置
}
```

## 6. systemd 服务配置

### 6.1 Server 服务

```ini
[Unit]
Description=Terminal CT Server
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=ubuntu
Group=ubuntu
WorkingDirectory=/opt/terminal-ct-tool
ExecStart=/usr/bin/node /opt/terminal-ct-tool/src/server/index.js
Restart=always
RestartSec=3
Environment=HOME=/home/ubuntu
Environment=TERMINAL_CT_HOME=/home/ubuntu/.terminal-ct

[Install]
WantedBy=multi-user.target
```

### 6.2 Client 服务 (Linux)

```ini
[Unit]
Description=Terminal CT Client
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=ubuntu
Group=ubuntu
WorkingDirectory=/opt/terminal-ct-tool
ExecStart=/usr/bin/node /opt/terminal-ct-tool/src/client/index.js
Restart=always
RestartSec=5
Environment=HOME=/home/ubuntu
Environment=TERMINAL_CT_HOME=/home/ubuntu/.terminal-ct

[Install]
WantedBy=multi-user.target
```

## 7. 运维命令

### 7.1 查看状态

```bash
# Docker
docker ps
docker logs terminal-ct-server

# systemd
systemctl status terminal-ct-server
journalctl -u terminal-ct-server -f
```

### 7.2 健康检查

```bash
curl http://127.0.0.1:3000/api/health
```

### 7.3 日志位置

| 部署方式 | 日志位置 |
|----------|----------|
| Docker | `docker logs terminal-ct-server` |
| systemd | `journalctl -u terminal-ct-server` |
| 源码/包 | `~/.terminal-ct/{server,client}/logs/` |

### 7.4 备份

```bash
# 备份 Server 数据
tar -czf backup-server-$(date +%Y%m%d).tar.gz \
  ~/.terminal-ct/server/runtime/

# 备份 Client 数据
tar -czf backup-client-$(date +%Y%m%d).tar.gz \
  ~/.terminal-ct/client/
```

## 8. 常见问题

### 8.1 Client 无法连接 Server

1. 检查 Server 是否运行：`curl http://server:3000/api/health`
2. 检查 `server.url` 配置是否正确
3. 检查防火墙/端口是否开放
4. 查看 Client 日志中的错误信息

### 8.2 设备显示离线

1. 检查 Client 进程是否运行
2. 检查网络连接
3. 查看 Client 日志中的心跳信息

### 8.3 无法删除设备

设备删除需要：
1. sessionToken 认证
2. 设备归属于当前用户

### 8.4 笔记同步失败

1. 检查 Client 是否在线
2. 检查 `sync-manager` 日志
3. 确认 Server 的 `/api/sync/*` API 可访问

## 9. 安全建议

### 9.1 生产环境

- 启用 HTTPS
- 设置 `auth.devBypassAuth: false`
- 配置 SMTP 以发送验证码
- 设置 `trustedIps` 限制访问
- 使用强 `agentToken`

### 9.2 防火墙

```bash
# 仅允许必要端口
ufw allow 22/tcp   # SSH
ufw allow 80/tcp   # HTTP
ufw allow 443/tcp  # HTTPS
ufw enable
```

### 9.3 定期更新

```bash
# Docker
docker pull terminal-ct/server:latest
docker-compose down
docker-compose up -d

# 源码
cd /opt/terminal-ct-tool
git pull
npm ci
# 重启服务
```
