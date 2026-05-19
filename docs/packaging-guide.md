# 打包文档

## 1. 打包线概览

当前项目有四条打包线：

| 打包线 | 产物 | 目标平台 |
|--------|------|----------|
| Agent 便携包 | `terminal-ct-agent-<platform>-<arch>.zip` | Windows / macOS / Linux |
| Server Linux 包 | `terminal-ct-server-<target>.tar.gz` | Linux |
| Electron 桌面壳层 | NSIS / DMG / AppImage | Windows / macOS / Linux |
| Docker | `terminal-ct/server:latest` | Linux 容器 |

## 2. 打包前提

### 2.1 通用依赖

```bash
# 安装 Node.js 依赖
npm ci

# 确认 Bun 已安装（用于打包脚本）
bun -v
```

### 2.2 各打包线额外依赖

**Agent 便携包**:
- `node-pty` 是原生模块，必须在目标 OS/架构本机构建
- 跨平台打包需要在目标平台执行

**Electron 桌面壳层**:
```bash
npm install
```
新增依赖：`electron`、`electron-builder`

**Docker**:
- Docker 和 Docker Compose

## 3. Agent 便携包

### 3.1 打包命令

**自动检测当前平台**:
```bash
bun run package:agent
```

**手动指定平台**:
```bash
bun run package:agent:win32:x64      # Windows x64
bun run package:agent:win32:arm64    # Windows ARM64
bun run package:agent:linux:x64      # Linux x64
bun run package:agent:linux:arm64    # Linux ARM64
bun run package:agent:darwin:x64     # macOS x64
bun run package:agent:darwin:arm64   # macOS ARM64
```

### 3.2 产物位置

```
dist/
├── terminal-ct-agent-win32-x64/
│   ├── terminal-ct-agent.exe
│   ├── run-agent.ps1
│   └── ...
├── terminal-ct-agent-win32-x64.zip
```

### 3.3 包内结构

```
terminal-ct-agent-<platform>-<arch>/
├── src/agent/index.js           # 入口
├── public/                       # 前端资源
├── config/
│   ├── agent.config.example.json
│   └── agent.unix.config.example.json
├── node_modules/
│   └── node-pty/                 # 原生 PTY 模块
├── run-agent.ps1                 # Windows 启动脚本
├── run-agent.sh                  # Unix 启动脚本
├── install-agent.ps1             # Windows 安装脚本
├── install-agent.sh              # Unix 安装脚本
└── systemd/                      # Linux systemd 服务文件
```

### 3.4 首次运行行为

Agent 包首次启动后，服务端签发的设备凭据写入：

```
~/.terminal-ct/agent/runtime/remote-identity.json
```

## 4. Server Linux 包

### 4.1 打包命令

```bash
bun run package:server:linux              # 自动检测
bun run package:server:linux:x64           # x64
bun run package:server:linux:x64:baseline # x64-baseline
bun run package:server:linux:x64:musl      # x64-musl
bun run package:server:linux:arm64        # ARM64
bun run package:server:linux:arm64:musl   # ARM64-musl
```

### 4.2 产物位置

```
dist/
├── terminal-ct-server-bun-linux-x64/
│   ├── terminal-ct-server
│   ├── public/
│   └── config/
├── terminal-ct-server-bun-linux-x64.tar.gz
```

### 4.3 包内结构

```
terminal-ct-server-<target>/
├── terminal-ct-server           # 可执行文件
├── public/                      # 前端资源
├── apply.html
├── secure-channel.js
├── config/
│   ├── server.config.example.json
│   └── server.config.production.example.json
├── run-server.sh                # 启动脚本
└── install-server.sh            # 安装脚本
```

## 5. Electron 桌面壳层

### 5.1 开发模式

```bash
npm run electron:dev
```

前提：
- `~/.terminal-ct/client/config.json` 已配置
- 仓库源码完整

### 5.2 打包命令

**Windows**:
```bash
bun run package:electron:win32
# 或使用独立配置
electron-builder --config apps/agent-client-electron/electron-builder-win.json
```

**macOS**:
```bash
bun run package:electron:mac
# 或使用独立配置
electron-builder --config apps/agent-client-electron/electron-builder-mac.json
```

**Linux**:
```bash
bun run package:electron:linux
# 或使用独立配置
electron-builder --config apps/agent-client-electron/electron-builder-linux.json
```

### 5.3 平台独立配置

| 平台 | 配置文件 | 产物 |
|------|----------|------|
| Windows | `electron-builder-win.json` | NSIS + Portable |
| macOS | `electron-builder-mac.json` | DMG |
| Linux | `electron-builder-linux.json` | AppImage |

### 5.4 产物位置

```
dist/
├── win-unpacked/                    # Windows 便携版
├── Terminal CT-0.1.0.exe            # Windows 安装包
├── Terminal CT-0.1.0.dmg            # macOS 安装包
└── Terminal CT-0.1.0.AppImage       # Linux 安装包
```

## 6. Docker 部署

### 6.1 构建镜像

```bash
# 构建
docker build -t terminal-ct/server:latest .

# 或使用 docker-compose
docker-compose build
```

### 6.2 运行容器

```bash
# 单独运行
docker run -d \
  --name terminal-ct-server \
  -p 3000:3000 \
  -v $(pwd)/data/server:/root/.terminal-ct/server \
  -e TZ=Asia/Shanghai \
  terminal-ct/server:latest

# 使用 docker-compose
docker-compose up -d
```

### 6.3 docker-compose.yml

```yaml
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

## 7. 跨平台打包注意事项

### 7.1 node-pty 原生模块

Agent 必须在目标 OS/架构本机打包：

| 源平台 | 目标平台 | 是否可行 |
|--------|----------|----------|
| Windows | Linux | ❌ |
| macOS | Linux | ❌ |
| Linux | Windows | ❌ |

### 7.2 Server Linux 包

建议在目标 Linux 主机本机打包，避免 Bun target 或系统 ABI 差异。

### 7.3 Electron

必须在对应对应目标平台打包：
- Windows 打包 → Windows
- macOS 打包 → macOS
- Linux 打包 → Linux

## 8. 常见问题

### 8.1 Linux Agent 报 `Cannot find module './prebuilds/linux-x64//pty.node'`

修复：
```bash
rm -rf node_modules package-lock.json
npm install
bun run package:agent:linux:x64
```

### 8.2 Electron 启动提示找不到 Client 配置

```bash
npm run init:home:client
```

然后编辑 `~/.terminal-ct/client/config.json`

### 8.3 Docker 容器内无法访问

检查：
- 端口映射 `-p 3000:3000`
- 防火墙规则
- 容器健康状态 `docker ps`

## 9. 快速参考

```bash
# Agent 便携包
bun run package:agent

# Server Linux 包
bun run package:server:linux

# Electron（当前平台）
bun run package:electron

# Electron Windows
bun run package:electron:win32

# Docker
docker build -t terminal-ct/server:latest .
docker run -p 3000:3000 terminal-ct/server:latest
```
