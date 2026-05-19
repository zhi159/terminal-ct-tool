# Agent 跨平台打包与安装

日期：2026-05-13

## 结论

Agent 现在支持：

- Windows
- macOS
- Linux

但打包方式是“按目标平台分别打包”，不是一次构建全平台通用包。

原因：

- `node-pty` 是原生模块
- 不同 OS / CPU 架构需要对应的本地二进制

所以：

- Windows 包要在 Windows 上打
- macOS 包要在 macOS 上打
- Linux 包要在 Linux 上打

## 产物形式

运行：

```bash
bun run package:agent
```

或者直接按目标平台执行：

```text
npm run package:agent:win32:x64
npm run package:agent:win32:arm64
npm run package:agent:linux:x64
npm run package:agent:linux:arm64
npm run package:agent:darwin:x64
npm run package:agent:darwin:arm64
```

会得到：

```text
dist/
  terminal-ct-agent-<platform>-<arch>/
  terminal-ct-agent-<platform>-<arch>.zip
```

或在 Unix 上：

```text
dist/
  terminal-ct-agent-<platform>-<arch>/
  terminal-ct-agent-<platform>-<arch>.tar.gz
```

## 包内内容

- `src/agent`：Bun 打包后的 agent 入口
- `public`：本机 UI 页面
- `config/agent.config.example.json`：当前平台默认示例配置
- `config/agent.windows.config.example.json`
- `config/agent.unix.config.example.json`
- `node_modules/node-pty`
- `node_modules/ws`
- `run-agent.ps1`
- `install-agent.ps1`
- `run-agent.sh`
- `install-agent.sh`
- `render-systemd-unit.sh`
- `render-systemd-user-unit.sh`
- `install-systemd-user-service.sh`
- `install-systemd-system-service.sh`
- `uninstall-systemd-user-service.sh`
- `uninstall-systemd-system-service.sh`
- `render-launchd-plist.sh`
- `install-launchd-agent.sh`
- `uninstall-launchd-agent.sh`
- `uninstall-agent.sh`
- `uninstall-agent.ps1`

## 安装方式

### Windows

1. 解压 zip
2. 运行：

```powershell
.\install-agent.ps1
```

3. 修改：

```text
~/.terminal-ct/agent/config.json
```

4. 启动：

```powershell
.\run-agent.ps1
```

卸载：

```powershell
.\uninstall-agent.ps1 -Purge
```

### macOS / Linux

1. 解压 tar.gz
2. 赋权：

```bash
chmod +x ./install-agent.sh ./run-agent.sh ./render-systemd-unit.sh ./render-systemd-user-unit.sh ./install-systemd-user-service.sh ./install-systemd-system-service.sh ./render-launchd-plist.sh ./install-launchd-agent.sh
```

3. 初始化：

```bash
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

卸载运行态：

```bash
./uninstall-agent.sh --purge
```

### systemd

在 Linux 包目录中执行：

```bash
./render-systemd-unit.sh > terminal-ct-agent.service
```

再把生成文件放到：

```text
/etc/systemd/system/terminal-ct-agent.service
```

这会生成系统级 service，默认以当前渲染用户的 `User` / `Group` 运行。

也可以直接执行：

```bash
./install-systemd-system-service.sh
```

卸载：

```bash
./uninstall-systemd-system-service.sh
```

### systemd --user

推荐普通用户部署时优先使用：

```bash
./install-systemd-user-service.sh
```

查看：

```bash
systemctl --user status terminal-ct-agent
```

如果希望登出后继续运行：

```bash
sudo loginctl enable-linger "$(id -un)"
```

卸载：

```bash
./uninstall-systemd-user-service.sh
```

### launchd

在 macOS 包目录中执行：

```bash
./render-launchd-plist.sh > com.terminal-ct.agent.plist
```

再放到：

```text
~/Library/LaunchAgents/com.terminal-ct.agent.plist
```

或者直接执行：

```bash
./install-launchd-agent.sh
```

卸载：

```bash
./uninstall-launchd-agent.sh
```

## 配置默认值

### Windows 示例

- 默认 shell：`pwsh`
- 默认 cwd：`D:\`

### macOS / Linux 示例

- 默认 shell：`/bin/bash`
- 默认 cwd：`/`

如果你的 macOS 想默认走 `zsh`，可以直接把配置改成：

```json
{
  "shell": "/bin/zsh"
}
```

## 运行态目录

所有平台统一写入：

```text
~/.terminal-ct/agent/
```

包含：

- `config.json`
- `logs/agent.out.log`
- `logs/agent.err.log`
- `runtime/sessions.json`
- `runtime/agent.pid`

## 当前限制

- 不是单文件 EXE / 单文件二进制
- 需要目标机器已安装 Node.js
- 跨平台不能复用同一个打包产物
