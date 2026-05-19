# Linux 服务端从 0 到可访问部署

日期：2026-05-13

## 目标

这份文档用于把 `terminal-ct-server` 部署到一台 Linux 服务器，并让：

- 浏览器可通过该服务器访问 Web 控制台
- Windows / macOS / Linux Agent 可连接到该服务器
- 服务端通过 `IP 白名单 + 邮箱验证码 + 动态访问令牌` 控制访问

当前文档默认：

- 服务端运行在 Linux x64
- 先不启用 HTTPS / WSS
- 可选使用 Nginx 做 HTTP / WebSocket 反向代理

## 一、部署前确认

你至少需要准备这些信息：

- 服务器公网 IP 或域名
- 一个可用的 SMTP 发信账号
- 允许访问 Web 控制台的出口 IP 列表
- Agent 用于注册的共享密钥 `agentToken`

注意两点：

- `trustedIps` 只适合固定出口 IP。手机直连蜂窝网络时，公网 IP 可能频繁变化。
- 邮箱验证码和后续会话令牌都绑定请求 IP。同一登录流程中如果 IP 变了，验证会失败。

如果你需要手机长期稳定访问，优先建议：

- 手机走家庭 Wi-Fi
- 或者先接入你自己的固定出口/VPN，再访问服务端

## 二、Linux 机器准备

建议在 Linux 服务器本机完成打包和部署。

### 1. 安装基础依赖

Debian / Ubuntu 参考：

```bash
sudo apt update
sudo apt install -y curl unzip build-essential
```

### 2. 安装 Node.js 22+

如果机器上还没有 Node.js，参考一套常见安装方式：

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
node -v
npm -v
```

### 3. 安装 Bun

```bash
curl -fsSL https://bun.sh/install | bash
source ~/.bashrc
bun -v
```

如果你不想依赖 `~/.bashrc`，也可以直接补：

```bash
export PATH="$HOME/.bun/bin:$PATH"
```

## 三、拉代码并打服务端包

### 1. 拉取项目

```bash
git clone <你的仓库地址> terminal-ct-tool
cd terminal-ct-tool
```

### 2. 安装依赖

```bash
npm ci
```

### 3. 生成 Linux 服务端发行包

默认 target：

```bash
bun run package:server:linux
```

如果你的 Linux 环境更适合其它 target，例如 baseline 或 musl：

```bash
TCT_SERVER_BUN_TARGET=bun-linux-x64-baseline bun run package:server:linux
```

产物会出现在：

```text
dist/terminal-ct-server-<target>/
dist/terminal-ct-server-<target>.tar.gz
```

例如默认 target 下通常是：

```text
dist/terminal-ct-server-linux-x64/
dist/terminal-ct-server-linux-x64.tar.gz
```

## 四、安装服务端运行目录

### 1. 进入发行目录

```bash
cd dist/terminal-ct-server-*
```

### 2. 赋予执行权限并初始化配置

```bash
chmod +x ./terminal-ct-server ./install-server.sh ./run-server.sh \
  ./render-systemd-unit.sh ./render-systemd-user-unit.sh \
  ./install-systemd-user-service.sh ./install-systemd-system-service.sh \
  ./uninstall-server.sh ./uninstall-systemd-user-service.sh \
  ./uninstall-systemd-system-service.sh

./install-server.sh
```

执行后会生成：

```text
~/.terminal-ct/server/config.json
```

运行态、日志、PID、认证状态也都会写到：

```text
~/.terminal-ct/server/
```

如果你希望直接以“生产样例”作为起点，也可以覆盖成包内提供的样例：

```bash
cp ./config/server.config.production.example.json ~/.terminal-ct/server/config.json
```

## 五、修改服务端配置

编辑：

```text
~/.terminal-ct/server/config.json
```

最小示例：

```json
{
  "port": 3000,
  "agentToken": "replace-with-a-long-random-string",
  "trustedIps": [
    "1.2.3.4",
    "5.6.7.8"
  ],
  "historyLimitBytes": 5242880,
  "auth": {
    "allowedEmails": [
      "you@example.com"
    ],
    "codeTtlMs": 600000,
    "sessionTtlMs": 43200000,
    "requestCooldownMs": 60000,
    "maxVerifyAttempts": 5
  },
  "smtp": {
    "host": "smtp.example.com",
    "port": 465,
    "secure": true,
    "user": "you@example.com",
    "pass": "app-password",
    "from": "Terminal CT <you@example.com>"
  }
}
```

配置建议：

- `agentToken`：换成长度足够的随机字符串，给所有 Agent 共享使用
- `trustedIps`：填你家庭宽带出口 IP、办公室出口 IP，或其它稳定出口 IP
- `auth.allowedEmails`：只填允许登录控制台的邮箱
- `smtp.*`：必须真实可用，否则邮箱验证码无法发出

如果你暂时还没配好 SMTP，Web 页会提示认证未配置完成，无法正常登录。

仓库内还额外提供了：

```text
config/server.config.production.example.json
```

如果你是在源码仓库里初始化本地 Home 配置，也可以直接执行：

```bash
npm run init:home:server:prod
```

## 六、前台启动验证

先不要急着上 `systemd`，先前台确认服务能跑起来。

### 1. 启动

```bash
./run-server.sh
```

默认监听：

```text
http://0.0.0.0:3000
```

### 2. 本机健康检查

另开一个终端执行：

```bash
curl http://127.0.0.1:3000/api/health
```

期望返回：

```json
{
  "ok": true,
  "now": "2026-05-13T..."
}
```

### 3. 查看日志

日志默认在：

```text
~/.terminal-ct/server/logs/server.log
~/.terminal-ct/server/logs/server-error.log
```

## 七、systemd 托管

如果前台验证通过，再切换成守护进程。

### 方案 A：系统级 service

推荐用于正式部署。

```bash
./install-systemd-system-service.sh
sudo systemctl status terminal-ct-server
```

常用命令：

```bash
sudo systemctl restart terminal-ct-server
sudo systemctl stop terminal-ct-server
sudo systemctl start terminal-ct-server
sudo journalctl -u terminal-ct-server -f
```

### 方案 B：当前用户 service

适合没有 sudo 或只想跑个人服务的场景。

```bash
./install-systemd-user-service.sh
systemctl --user status terminal-ct-server
```

如果希望退出登录后仍然继续运行：

```bash
sudo loginctl enable-linger "$(id -un)"
```

## 八、开放端口

如果你打算直接暴露 `3000` 端口：

```bash
sudo ufw allow 3000/tcp
sudo ufw status
```

但更推荐：

- 服务端仍监听本机 `3000`
- 由 Nginx 对外暴露 `80`
- 浏览器和 Agent 都访问 Nginx

## 九、Nginx 反向代理

如果你希望对外访问更整洁，可以用 Nginx 转发：

- `/` 到静态 Web 页
- `/api/*` 到服务端 API
- `/ws/web` 到浏览器 WebSocket
- `/ws/agent` 到 Agent WebSocket

### 1. 安装 Nginx

```bash
sudo apt install -y nginx
```

### 2. 配置站点

示例：

```nginx
server {
    listen 80;
    server_name your.domain.or.ip;

    client_max_body_size 10m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location /api/ {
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

保存到：

```text
/etc/nginx/sites-available/terminal-ct.conf
```

启用：

```bash
sudo ln -sf /etc/nginx/sites-available/terminal-ct.conf /etc/nginx/sites-enabled/terminal-ct.conf
sudo nginx -t
sudo systemctl reload nginx
```

### 3. 反代场景下的 `trustedIps`

当前服务端优先读取 `X-Forwarded-For`，因此：

- Nginx 必须正确透传 `X-Forwarded-For`
- `trustedIps` 里仍然应该填写最终访问者的公网 IP
- 如果代理层没有传这个头，服务端看到的会是代理机 IP，白名单会误判

## 十、浏览器访问与登录

如果直接访问服务端端口：

```text
http://<server-ip>:3000
```

如果通过 Nginx：

```text
http://<your-domain-or-ip>
```

登录流程：

1. 请求先通过 `trustedIps` 校验
2. 输入白名单邮箱
3. 收到验证码
4. 输入验证码登录
5. 服务端签发动态访问令牌
6. 后续 HTTP / WebSocket 自动带上令牌

## 十一、Agent 如何接入

所有 Agent 只要知道两项即可：

- 服务端 WebSocket 地址
- 与服务端一致的 `agentToken`

例如 Windows Agent 配置：

```json
{
  "server": {
    "url": "ws://your.domain.or.ip/ws/agent",
    "agentToken": "replace-with-a-long-random-string"
  },
  "machine": {
    "machineId": "win11-work",
    "displayName": "Win11 Work PC"
  }
}
```

如果你没有走 Nginx，也可以直接连服务端端口：

```json
{
  "server": {
    "url": "ws://your.server.ip:3000/ws/agent",
    "agentToken": "replace-with-a-long-random-string"
  }
}
```

## 十二、推荐上线顺序

建议按这个顺序做：

1. Linux 本机前台启动 `./run-server.sh`
2. `curl /api/health` 验证通过
3. 本机浏览器打开 `http://127.0.0.1:3000`
4. 确认验证码邮件可正常收到
5. 用一台测试 Agent 接入
6. 再安装 `systemd`
7. 最后再开放外网端口或挂 Nginx

## 十三、常见问题

### 1. 打包失败

先确认：

- `bun -v`
- `node -v`
- `npm ci` 已成功执行

如果是 Bun 下载 Linux target 失败，优先直接在目标 Linux 主机上执行打包，不要在 Windows 交叉构建。

### 2. 浏览器能打开，但登录失败

优先检查：

- 当前访问 IP 是否在 `trustedIps`
- SMTP 是否可连通
- `allowedEmails` 是否包含当前邮箱
- 请求验证码和输入验证码时，出口 IP 是否变化

### 3. Agent 连不上

优先检查：

- `server.url` 是否指向 `/ws/agent`
- Agent 的 `agentToken` 是否与服务端一致
- 服务器防火墙 / Nginx 是否已放行 WebSocket

### 4. 页面能登录，但没有终端

说明 Web 到 Server 是通的，但 Agent 还没注册成功。去看：

- Agent 日志
- 服务端日志
- WebSocket 地址和 token 是否一致

## 相关文档

- [server-linux-packaging.md](./server-linux-packaging.md)
- [linux-install-command-cheatsheet.md](./linux-install-command-cheatsheet.md)
- [agent-cross-platform-packaging.md](./agent-cross-platform-packaging.md)
