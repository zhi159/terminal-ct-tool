# 打包命令清单

日期：2026-05-14

## 说明

- Agent 必须在目标 OS / 架构上本机打包，因为 `node-pty` 是原生模块。
- Server 目前只提供 Linux 可执行包。
- `package:agent:*` 脚本会校验当前机器平台和架构，不匹配会直接失败。
- `package:server:linux:*` 通过 Bun target 指定目标。

## Agent

### Windows

```powershell
npm run package:agent:win32:x64
npm run package:agent:win32:arm64
```

### Linux

```bash
npm run package:agent:linux:x64
npm run package:agent:linux:arm64
```

### macOS

```bash
npm run package:agent:darwin:x64
npm run package:agent:darwin:arm64
```

### 通用当前机器打包

```bash
npm run package:agent
```

## Server

### Linux glibc

```bash
npm run package:server:linux:x64
npm run package:server:linux:arm64
```

### Linux baseline

```bash
npm run package:server:linux:x64:baseline
```

### Linux musl

```bash
npm run package:server:linux:x64:musl
npm run package:server:linux:arm64:musl
```

## 产物位置

### Agent

```text
dist/terminal-ct-agent-<platform>-<arch>/
dist/terminal-ct-agent-<platform>-<arch>.zip
dist/terminal-ct-agent-<platform>-<arch>.tar.gz
```

Windows 产出 zip，Linux / macOS 产出 tar.gz。

### Server

```text
dist/terminal-ct-server-<target>/
dist/terminal-ct-server-<target>.tar.gz
```

## 典型选择

- Ubuntu / Debian x64：`npm run package:server:linux:x64`
- 老一点的 x64 Linux：`npm run package:server:linux:x64:baseline`
- Alpine x64：`npm run package:server:linux:x64:musl`
- ARM Linux 服务器：`npm run package:server:linux:arm64`
- Apple Silicon Mac 打 agent：`npm run package:agent:darwin:arm64`
- Win11 x64 打 agent：`npm run package:agent:win32:x64`
