# Linux 服务器直接跑源码版 `server`

日期：2026-05-14

## 目标

这份文档适用于你不打服务端发行包，直接把仓库放到 Linux 服务器上运行 `server` 的场景。

适用结论：

- 服务端不再额外依赖 Bun
- 直接在服务器上拉源码、装依赖、改配置、启动
- 更适合你当前这类单机部署和快速验证

## 当前注意点

当前仓库里 `server` 和 `agent` 共用一个 `package.json`，所以即使你只跑服务端，执行 `npm ci` 时仍然会安装：

- `ws`
- `nodemailer`
- `node-pty`

这意味着 Linux 服务器最好提前具备基础编译环境，避免 `node-pty` 安装失败。

## 一、服务器准备

以下示例以 Debian / Ubuntu 为主。

### 1. 安装基础工具

```bash
sudo apt update
sudo apt install -y curl git build-essential python3 make g++
```

### 2. 安装 Node.js 22+

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
node -v
npm -v
```

## 二、拉源码并安装依赖

### 1. 拉取仓库

```bash
git clone <你的仓库地址> /opt/terminal-ct-tool
cd /opt/terminal-ct-tool
```

### 2. 安装依赖

```bash
npm ci
```

如果这里失败，优先检查：

- `node -v` 是否是 22+
- `build-essential` / `python3` / `g++` 是否安装完整

## 三、初始化服务端配置

推荐直接用偏生产样例：

```bash
npm run init:home:server:prod
```

如果你只想用最基础样例：

```bash
npm run init:home:server
```

生成后的配置路径：

```text
~/.terminal-ct/server/config.json
```

## 四、修改配置

编辑：

```text
~/.terminal-ct/server/config.json
```

至少要改这些项：

- `port`
- `agentToken`
- `trustedIps`
- `auth.allowedEmails`
- `smtp.host`
- `smtp.port`
- `smtp.secure`
- `smtp.user`
- `smtp.pass`
- `smtp.from`

如果你希望日志、配置、运行态放到别的目录，也可以在启动前设置：

```bash
export TERMINAL_CT_HOME=/data/terminal-ct
```

## 五、启动方式

### 方式 A：前台直接启动

推荐第一次先这样跑，便于观察日志。

```bash
cd /opt/terminal-ct-tool
npm run server:home
```

这个命令会优先读取：

```text
~/.terminal-ct/server/config.json
```

而不是仓库里的示例配置。

如果你不想走 `npm` 包装，也可以直接执行：

```bash
node src/server/index.js
```

### 方式 B：`nohup` 后台启动

只适合临时跑，不建议当正式守护方案。

```bash
cd /opt/terminal-ct-tool
nohup npm run server:home > /tmp/terminal-ct-server.out 2>&1 &
```

## 六、启动后验证

### 1. 健康检查

```bash
curl http://127.0.0.1:3000/api/health
```

期望返回：

```json
{
  "ok": true,
  "now": "2026-05-14T..."
}
```

### 2. 查看运行日志

默认日志目录：

```text
~/.terminal-ct/server/logs/server.log
~/.terminal-ct/server/logs/server-error.log
```

### 3. 验证控制页

浏览器打开：

```text
http://<server-ip>:3000
```

如果白名单、SMTP 都配置对了，应该能进入邮箱验证码登录流程。

## 七、systemd 托管源码版服务

如果前台验证通过，再改成 `systemd`。

### 1. 查看 `node` 路径

```bash
which node
```

假设输出：

```text
/usr/bin/node
```

### 2. 创建 service 文件

编辑：

```text
/etc/systemd/system/terminal-ct-server.service
```

示例内容：

```ini
[Unit]
Description=Terminal CT Server (Source)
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

你需要按实际环境替换：

- `User`
- `Group`
- `WorkingDirectory`
- `ExecStart` 中的 `node` 路径和仓库路径
- `HOME`
- `TERMINAL_CT_HOME`

### 3. 启用并启动

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now terminal-ct-server
sudo systemctl status terminal-ct-server
```

### 4. 常用运维命令

```bash
sudo systemctl restart terminal-ct-server
sudo systemctl stop terminal-ct-server
sudo systemctl start terminal-ct-server
sudo journalctl -u terminal-ct-server -f
```

## 八、开放端口

如果你先直接对外暴露 `3000`：

```bash
sudo ufw allow 3000/tcp
sudo ufw status
```

## 九、Nginx 反代

如果你希望对外入口更规整，建议让 Nginx 对外暴露 `80`，再把请求转到本机 `3000`。

最小示例：

```nginx
server {
    listen 80;
    server_name your.domain.or.ip;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location /ws/web {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location /ws/agent {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

注意：

- 反代后 `trustedIps` 仍然要填最终访问者公网 IP
- Nginx 必须透传 `X-Forwarded-For`

## 十、推荐上线顺序

建议按这个顺序：

1. `npm ci`
2. `npm run init:home:server:prod`
3. 修改 `~/.terminal-ct/server/config.json`
4. 前台执行 `npm run server:home`
5. `curl /api/health` 验证
6. 浏览器验证邮箱登录
7. 接入一台测试 Agent
8. 再切到 `systemd`
9. 最后开放公网入口

## 十一、相关文档

- [linux-server-deploy-from-zero.md](./linux-server-deploy-from-zero.md)
- [server-linux-packaging.md](./server-linux-packaging.md)
- [deployment-checklist.md](./deployment-checklist.md)
