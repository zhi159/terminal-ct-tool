# Linux 安装命令清单

日期：2026-05-13

## 1. Linux 上打 `agent` 包

```bash
cd /path/to/terminal-ct-tool
npm ci
bun run package:agent
```

产物：

```text
dist/terminal-ct-agent-linux-x64/
dist/terminal-ct-agent-linux-x64.tar.gz
```

## 2. 安装 `agent`

```bash
tar -xzf terminal-ct-agent-linux-x64.tar.gz
cd terminal-ct-agent-linux-x64
chmod +x ./install-agent.sh ./run-agent.sh ./render-systemd-unit.sh ./render-systemd-user-unit.sh ./install-systemd-user-service.sh ./install-systemd-system-service.sh
./install-agent.sh
```

修改：

```text
~/.terminal-ct/agent/config.json
```

前台启动：

```bash
./run-agent.sh
```

## 3. 用 `systemd --user` 托管 `agent`

```bash
./install-systemd-user-service.sh
```

查看状态：

```bash
systemctl --user status terminal-ct-agent
```

如果希望登出后继续运行：

```bash
sudo loginctl enable-linger "$(id -un)"
```

## 4. 生成系统级 `agent` service

```bash
./render-systemd-unit.sh > terminal-ct-agent.service
sudo cp terminal-ct-agent.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now terminal-ct-agent
```

或者：

```bash
./install-systemd-system-service.sh
```

## 5. Linux 上打 `server` 包

```bash
cd /path/to/terminal-ct-tool
npm ci
bun run package:server:linux
```

默认 target：

```text
bun-linux-x64
```

如果要换 target：

```bash
TCT_SERVER_BUN_TARGET=bun-linux-x64-baseline bun run package:server:linux
```

如果你要一段式完成“打包 + 解压 + 初始化配置”：

```bash
cd /path/to/terminal-ct-tool
npm ci
bun run package:server:linux
PKG_DIR="$(find dist -maxdepth 1 -type d -name 'terminal-ct-server-*' | sort | tail -n 1)"
cd "${PKG_DIR}"
chmod +x ./terminal-ct-server ./install-server.sh ./run-server.sh ./render-systemd-unit.sh ./render-systemd-user-unit.sh ./install-systemd-user-service.sh ./install-systemd-system-service.sh ./uninstall-server.sh ./uninstall-systemd-user-service.sh ./uninstall-systemd-system-service.sh
./install-server.sh
echo "edit ~/.terminal-ct/server/config.json, then run ./install-systemd-system-service.sh"
```

产物：

```text
dist/terminal-ct-server-<target>/
dist/terminal-ct-server-<target>.tar.gz
```

## 6. 安装 `server`

```bash
tar -xzf terminal-ct-server-<target>.tar.gz
cd terminal-ct-server-<target>
chmod +x ./terminal-ct-server ./install-server.sh ./run-server.sh ./render-systemd-unit.sh ./render-systemd-user-unit.sh ./install-systemd-user-service.sh ./install-systemd-system-service.sh
./install-server.sh
```

修改：

```text
~/.terminal-ct/server/config.json
```

前台启动：

```bash
./run-server.sh
```

## 7. 用 `systemd --user` 托管 `server`

```bash
./install-systemd-user-service.sh
```

查看状态：

```bash
systemctl --user status terminal-ct-server
```

## 8. 生成系统级 `server` service

```bash
./render-systemd-unit.sh > terminal-ct-server.service
sudo cp terminal-ct-server.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now terminal-ct-server
```

或者：

```bash
./install-systemd-system-service.sh
```

## 9. 卸载 `agent`

```bash
./uninstall-systemd-user-service.sh || true
./uninstall-systemd-system-service.sh || true
./uninstall-agent.sh --purge
```

## 10. 卸载 `server`

```bash
./uninstall-systemd-user-service.sh || true
./uninstall-systemd-system-service.sh || true
./uninstall-server.sh --purge
```

## 11. 完整部署说明

如果你需要一份从 Linux 服务器准备、打包、配置、systemd、Nginx 反代到 Agent 接入的完整文档，见：

- [linux-server-deploy-from-zero.md](./linux-server-deploy-from-zero.md)
