# Server Linux 可执行包

日期：2026-05-13

## 目标

为服务端生成 Linux 可执行发行包，不依赖目标机器上的 Node.js 源码目录。

当前实现方式：

- 使用 Bun 编译 `src/server/index.js`
- 生成 Linux x64 可执行文件
- 同时打出部署目录和 `tar.gz`

## 打包命令

默认：

```bash
bun run package:server:linux
```

快捷命令：

```text
npm run package:server:linux:x64
npm run package:server:linux:x64:baseline
npm run package:server:linux:x64:musl
npm run package:server:linux:arm64
npm run package:server:linux:arm64:musl
```

推荐在 Linux x64 主机上执行。

默认 target：

```text
bun-linux-x64
```

可切换 target：

```bash
TCT_SERVER_BUN_TARGET=bun-linux-x64-baseline bun run package:server:linux
```

其它可用场景例如：

- `bun-linux-x64`
- `bun-linux-x64-baseline`
- `bun-linux-x64-musl`

## 产物

```text
dist/
  terminal-ct-server-<target>/
  terminal-ct-server-<target>.tar.gz
```

目录中包含：

- `terminal-ct-server`
- `public/`
- `config/server.config.example.json`
- `config/server.config.production.example.json`
- `install-server.sh`
- `run-server.sh`
- `render-systemd-unit.sh`
- `render-systemd-user-unit.sh`
- `install-systemd-user-service.sh`
- `install-systemd-system-service.sh`
- `uninstall-systemd-user-service.sh`
- `uninstall-systemd-system-service.sh`
- `packaging/terminal-ct-server.service.template`
- `packaging/terminal-ct-server.user.service.template`
- `uninstall-server.sh`

## 安装步骤

1. 解压 `tar.gz`
2. 执行：

```bash
chmod +x ./terminal-ct-server ./install-server.sh ./run-server.sh ./render-systemd-unit.sh ./render-systemd-user-unit.sh ./install-systemd-user-service.sh ./install-systemd-system-service.sh
./install-server.sh
```

3. 修改：

```text
~/.terminal-ct/server/config.json
```

如果你想直接从生产样例开始：

```bash
cp ./config/server.config.production.example.json ~/.terminal-ct/server/config.json
```

4. 启动：

```bash
./run-server.sh
```

卸载运行态：

```bash
./uninstall-server.sh --purge
```

## systemd

生成 unit：

```bash
./render-systemd-unit.sh > terminal-ct-server.service
```

再复制到：

```text
/etc/systemd/system/terminal-ct-server.service
```

然后执行：

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now terminal-ct-server
```

默认会把当前渲染用户写入 `User` / `Group`。

也可以直接执行：

```bash
./install-systemd-system-service.sh
```

卸载：

```bash
./uninstall-systemd-system-service.sh
```

## systemd --user

如果你希望服务端以当前用户运行：

```bash
./install-systemd-user-service.sh
```

查看：

```bash
systemctl --user status terminal-ct-server
```

卸载：

```bash
./uninstall-systemd-user-service.sh
```

## 说明

- 服务端包只面向 Linux
- 产物名里会带 target
- 静态前端资源 `public/` 保持外置，不内嵌到二进制
- 默认配置仍写入 `~/.terminal-ct/server`
- 如果在 Windows 上交叉编译，Bun 需要额外下载 Linux 运行时目标，稳定性取决于该下载链路
