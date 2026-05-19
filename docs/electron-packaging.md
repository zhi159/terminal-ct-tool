# Terminal CT Electron 打包指南

本文档详细介绍如何使用 Electron + Bun 实现 Terminal CT 的跨平台打包。

## 目录结构

```
apps/agent-client-electron/
├── main.mjs              # Electron 主进程入口
├── electron-builder.json # electron-builder 配置
└── build/                # 构建资源目录（图标等）

scripts/
└── package-electron.mjs  # Electron 打包脚本

dist/electron/            # 构建输出目录
├── Terminal CT-0.1.0-win-x64.exe  # Windows 安装包
├── Terminal CT-0.1.0-win-x64.__uninstaller.exe
├── Terminal CT-0.1.0-win-x64.exe.blockmap
└── win-unpacked/         # 未打包版本（便携版）
```

## 前置要求

### 通用要求

- Node.js 22+
- Bun 1.x
- npm 或 yarn

### Windows 构建要求

- Windows 10/11 x64
- 已安装 Node.js 和 Bun
- 运行 `npm ci` 确保依赖完整

### macOS 构建要求

- macOS 10.15+
- 运行 `npm ci` 确保依赖完整

### Linux 构建要求

- Linux x64 (Ubuntu 18.04+, Debian 10+)
- 已安装基础库（可选）：
  ```bash
  # Ubuntu/Debian
  sudo apt-get install libgtk-3-0 libnotify4 libnss3 libxss1 libasound2
  ```

## 快速开始

### 1. 安装 Electron 依赖

首次打包前需要安装 electron 和 electron-builder：

```bash
npm install --save-dev electron@latest electron-builder@latest
```

### 2. 安装项目依赖

```bash
npm ci
```

注意：node-pty 是原生模块，需要在目标平台上编译。已在 Windows 上安装的 node-pty 无法在 macOS/Linux 使用。

### 3. 执行打包

```bash
# 构建并打包为 Windows 安装包（NSIS）
npm run package:electron:win32

# 构建并打包为 macOS DMG
npm run package:electron:mac

# 构建并打包为 Linux AppImage
npm run package:electron:linux

# 仅构建未打包版本（快速测试）
npm run package:electron
```

## 多平台交叉打包

### 跨平台限制

electron-builder 支持交叉打包，但存在以下限制：

| 目标平台 | macOS (Intel) | macOS (Apple Silicon) | Linux |
|---------|----------------|----------------------|-------|
| Windows | ✅ 支持 | ✅ 支持 | ❌ 不支持 |
| macOS (Intel) | ⬜ 原生 | ❌ 不支持 | ❌ 不支持 |
| macOS (Apple Silicon) | ❌ 不支持 | ⬜ 原生 | ❌ 不支持 |
| Linux | ✅ 支持 | ✅ 支持 | ⬜ 原生 |

### 建议的工作流程

1. **Windows 开发 → Windows 打包**：直接在本机运行
2. **macOS 开发 → macOS 打包**：在 macOS 机器上运行
3. **Linux 开发 → Linux 打包**：在 Linux 机器上运行

如果需要为其他平台打包，建议使用 CI/CD 服务（如 GitHub Actions、Azure Pipelines）。

## 构建输出

### Windows

| 文件 | 说明 |
|-----|------|
| `Terminal CT-0.1.0-win-x64.exe` | **NSIS 安装包**（约 100MB，推荐使用） |
| `win-unpacked/Terminal CT.exe` | **便携版**（无需安装，直接运行） |

### macOS

| 文件 | 说明 |
|-----|------|
| `Terminal CT-0.1.0-mac.dmg` | DMG 安装包 |

### Linux

| 文件 | 说明 |
|-----|------|
| `Terminal CT-0.1.0-linux-x64.AppImage` | AppImage 便携包 |

## 打包产物位置

所有打包产物位于项目根目录下的 `dist/electron/` 目录：

```
dist/electron/
├── Terminal CT-0.1.0-win-x64.exe              # Windows 安装包（NSIS）
├── Terminal CT-0.1.0-win-x64.exe.blockmap    # 更新校验文件
└── win-unpacked/                              # 便携版目录
    ├── Terminal CT.exe                        # 主程序（可直接运行）
    ├── chrome_100_percent.pak
    ├── chrome_200_percent.pak
    ├── d3dcompiler_47.dll
    ├── icudtl.dat
    ├── locales/
    ├── resources/
    │   ├── app.asar                          # 打包的应用代码
    │   └── app.asar.unpacked/                # 解压的原生模块（node-pty）
    └── ...
```

## 如何使用

### 方式一：安装包（推荐正式使用）

1. 找到生成的安装包：
   ```
   dist/electron/Terminal CT-0.1.0-win-x64.exe
   ```

2. 双击运行安装包，按照向导完成安装：
   - 选择安装目录（默认 `C:\Users\<用户名>\AppData\Local\Programs\terminal-ct-tool`）
   - 创建桌面快捷方式（可选）
   - 创建开始菜单快捷方式（可选）

3. 安装完成后，从开始菜单或桌面快捷方式启动应用

### 方式二：便携版（推荐测试使用）

1. 找到便携版目录：
   ```
   dist/electron/win-unpacked/
   ```

2. 直接运行 `Terminal CT.exe` 即可，无需安装

3. 配置文件和数据存储在 `~/.terminal-ct/` 目录

### 方式三：仅构建不打包（开发调试用）

```bash
npm run package:electron
```

这会在 `dist/electron/win-unpacked/` 生成未打包版本，可以快速测试修改。

## 首次运行

无论使用安装包还是便携版，首次运行时会自动：

1. **创建配置目录**：`~/.terminal-ct/agent/`
2. **生成默认配置**：自动创建 `config.json`，其中：
   - `machine.machineId`：自动生成为 `<平台>-<主机名>-<时间戳>`
   - `server.url`：默认为 `ws://127.0.0.1:3000/ws/agent`（需连接到 Server）
   - `machine.ownerEmails`：空数组（需要手动填写邮箱列表）
3. **启动内置 Agent**：自动启动 Agent 进程

## 配置文件位置

应用运行时配置存储在用户目录下：

| 平台 | 路径 |
|-----|------|
| Windows | `C:\Users\<用户名>\.terminal-ct\agent\config.json` |
| macOS | `~/.terminal-ct/agent/config.json` |
| Linux | `~/.terminal-ct/agent/config.json` |

### 最小配置示例

首次运行后，配置文件会自动生成。如需连接到远程 Server，编辑 `config.json`：

```json
{
  "server": {
    "url": "ws://你的服务器地址:3000/ws/agent",
    "agentToken": "你的agent-token"
  },
  "machine": {
    "machineId": "win11-work",
    "displayName": "我的电脑",
    "ownerEmails": ["your@email.com"]
  }
}
```

## 卸载

### 安装包卸载

- **Windows 10/11**：设置 → 应用 → 已安装的应用 → 找到 "Terminal CT" → 卸载
- 或运行安装包选择"卸载"

### 便携版卸载

直接删除 `win-unpacked/` 目录即可。

注意：卸载不影响用户数据目录 `~/.terminal-ct/`，如需完全清除，运行：

```powershell
Remove-Item -Recurse -Force ~/.terminal-ct
```

## 打包配置详解

### electron-builder.json

主配置文件位于 `apps/agent-client-electron/electron-builder.json`：

```json
{
  "appId": "com.terminalct.agentclient",
  "productName": "Terminal CT",
  "directories": {
    "output": "dist/electron",
    "buildResources": "apps/agent-client-electron/build"
  },
  "files": [
    "apps/agent-client-electron/**/*",
    "public/**/*",
    "src/**/*",
    "config/**/*",
    "!config/*.json",
    "package.json",
    "node_modules/node-pty/**/*",
    "node_modules/node-addon-api/**/*",
    "node_modules/ws/**/*",
    "node_modules/nodemailer/**/*"
  ],
  "extraMetadata": {
    "main": "apps/agent-client-electron/main.mjs"
  },
  "asar": true,
  "win": {
    "target": [
      { "target": "nsis", "arch": ["x64"] },
      { "target": "portable", "arch": ["x64"] }
    ]
  },
  "nsis": {
    "oneClick": false,
    "perMachine": false,
    "allowToChangeInstallationDirectory": true,
    "createDesktopShortcut": true,
    "createStartMenuShortcut": true
  },
  "mac": {
    "target": [
      { "target": "dmg", "arch": ["x64", "arm64"] }
    ],
    "category": "public.app-category.developer-tools"
  },
  "linux": {
    "target": [
      { "target": "AppImage", "arch": ["x64"] }
    ],
    "category": "Development"
  }
}
```

### 关键配置说明

| 配置项 | 说明 |
|-------|------|
| `appId` | 应用唯一标识符 |
| `productName` | 产品名称（显示在菜单和安装界面） |
| `asar` | 是否将文件打包为 asar 存档（建议开启） |
| `files` | 需要打包的文件和目录 |
| `extraMetadata.main` | Electron 主进程入口文件 |
| `nsis` | NSIS 安装向导配置 |
| `mac.category` | macOS 应用商店分类 |

### Windows NSIS 选项

| 选项 | 说明 |
|-----|------|
| `oneClick` | 是否一键安装（不推荐，建议 false） |
| `perMachine` | 是否安装为系统级应用（需要管理员权限） |
| `allowToChangeInstallationDirectory` | 允许用户选择安装目录 |
| `createDesktopShortcut` | 创建桌面快捷方式 |
| `createStartMenuShortcut` | 创建开始菜单快捷方式 |

## 自定义配置

### 修改应用图标

1. 准备图标文件（PNG 或 ICO 格式）：
   - Windows: 256x256 ICO
   - macOS: 512x512 和 1024x1024 PNG
   - Linux: 512x512 PNG

2. 放入 `apps/agent-client-electron/build/` 目录：
   - Windows: `icon.ico`
   - macOS: `icon.icns`
   - Linux: `icon.png`

3. 重新打包

### 修改安装包名称

编辑 `electron-builder.json` 中的 `artifactName`：

```json
{
  "win": {
    "artifactName": "${productName}-${version}-Windows-${arch}.${ext}"
  }
}
```

可用变量：
- `${productName}` - 产品名称
- `${version}` - 版本号
- `${arch}` - 架构（x64, arm64）
- `${ext}` - 文件扩展名

### 修改安装向导文本

NSIS 安装向导的文本可以在 `nsis` 配置项中自定义：

```json
{
  "nsis": {
    "installerIcon": "build/icon.ico",
    "uninstallerIcon": "build/icon.ico",
    "installerHeaderIcon": "build/icon.ico",
    "license": "LICENSE.txt"
  }
}
```

## 故障排除

### 问题：node-pty 找不到

```
Error: Cannot find module 'node-pty'
```

解决：
```bash
# 在当前平台重新安装 node-pty
npm rebuild node-pty
```

### 问题：Electron 下载失败

electron-builder 需要下载 Electron 二进制文件。如果网络受限，可以：

1. 使用镜像：
   ```bash
   export ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
   npm run package:electron:win32
   ```

2. 或预先下载 Electron：
   ```bash
   ./node_modules/.bin/electron-builder --win --dir
   ```

### 问题：签名失败

在 Windows 上，如果代码签名失败，打包仍会继续，但生成的 exe 会显示为"未知发布者"。

如需正式签名，需要：
1. 购买代码签名证书
2. 配置 `win.certificateSubjectName` 或 `win.signingHashAlgorithms`

### 问题：macOS DMG 构建失败

macOS DMG 需要 macOS 环境才能构建。在 Linux/Windows 上尝试构建 macOS 包会失败。

## CI/CD 集成

### GitHub Actions 示例

```yaml
name: Build Electron App

on:
  push:
    tags:
      - 'v*'

jobs:
  build:
    strategy:
      matrix:
        include:
          - os: windows-latest
            platform: win32
            arch: x64
          - os: macos-latest
            platform: darwin
            arch: x64
          - os: macos-latest
            platform: darwin
            arch: arm64
          - os: ubuntu-latest
            platform: linux
            arch: x64

    runs-on: ${{ matrix.os }}

    steps:
      - uses: actions/checkout@v4

      - name: Setup Node.js
        uses: actions/setup-node@v4
        with:
          node-version: '22'

      - name: Install Bun
        uses: oven-sh/setup-bun@v2

      - name: Install dependencies
        run: npm ci

      - name: Build Electron
        run: |
          bun run scripts/package-electron.mjs \
            --platform ${{ matrix.platform }} \
            --arch ${{ matrix.arch }}

      - name: Upload artifacts
        uses: actions/upload-artifact@v4
        with:
          name: terminal-ct-${{ matrix.platform }}-${{ matrix.arch }}
          path: dist/electron/*
```

## 首次运行行为

打包后的应用首次运行时会自动：

1. 创建配置目录 `~/.terminal-ct/agent/`
2. 生成默认配置文件 `config.json`
3. 自动分配机器 ID
4. 启动内置 Agent 进程

用户无需手动编辑配置文件即可开始使用。

## 相关文档

- [项目自述文件](../README.md)
- [打包指南](./packaging-guide.md) - Agent 和 Server 打包说明
- [初始化配置](./initialization.md) - 配置初始化说明
