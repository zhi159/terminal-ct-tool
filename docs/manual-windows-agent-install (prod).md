# Windows 端 Agent 安装配置说明书

## 一、概述

Terminal CT Agent 是一个终端远程查看与控制工具的客户端组件。它在本地机器上运行，开启多个 PTY 终端会话，用户可通过浏览器进行本地或远程访问。

Windows 端以 **便携式 ZIP 包** 形式分发，无需安装，解压即用。

## 二、环境要求

| 项目 | 要求 |
|------|------|
| 操作系统 | Windows 10 / 11（64 位） |
| Node.js | 22.0 或更高版本 |
| 网络 | 能访问服务端地址（如需远程连接） |

### 安装 Node.js

1. 访问 https://nodejs.org/ 下载 LTS 版本（22.x 或更高）
2. 运行安装程序，按默认选项完成安装
3. 打开 PowerShell，验证安装：

```powershell
node --version
# 应输出 v22.x.x 或更高
```

## 三、安装步骤

### 3.1 获取安装包

获取 Windows 平台的 Agent 便携包文件：

```
terminal-ct-agent-win32-x64.zip
```

> 如果目标机器是 ARM64 架构（如 Surface Pro X），请使用 `terminal-ct-agent-win32-arm64.zip`。

### 3.2 解压

将 ZIP 包解压到任意目录，例如：

```
D:\terminal-ct-agent\
```

解压后的目录结构如下：

```
terminal-ct-agent-win32-x64\
├── config\
│   ├── agent.config.example.json        # Windows 配置示例
│   ├── agent.windows.config.example.json # Windows 配置示例（同上）
│   └── agent.unix.config.example.json    # Unix 配置示例（仅供参考）
├── node_modules\                         # 运行时依赖（含 node-pty 原生模块）
├── packaging\                            # systemd/launchd 模板（Windows 不使用）
├── public\                               # Web UI 静态资源
├── src\agent\                            # Agent 核心代码（已打包）
├── run-agent.ps1                         # 启动脚本
├── install-agent.ps1                     # 初始化配置脚本
├── uninstall-agent.ps1                   # 卸载脚本
└── README.package.md
```

### 3.3 初始化配置

打开 PowerShell，进入解压目录，运行初始化脚本：

```powershell
cd D:\terminal-ct-agent\terminal-ct-agent-win32-x64
.\install-agent.ps1
```

该脚本会自动：
1. 在用户目录下创建 `~\.terminal-ct\agent\` 目录
2. 将配置示例文件复制为 `~\.terminal-ct\agent\config.json`

> `~` 代表当前用户的主目录，例如 `C:\Users\你的用户名`。

初始化成功后会输出：

```
initialized config: C:\Users\你的用户名\.terminal-ct\agent\config.json
start agent with: .\run-agent.ps1
```

### 3.4 编辑配置

用文本编辑器打开配置文件：

```powershell
notepad "$HOME\.terminal-ct\agent\config.json"
```

**必须修改的字段：**

```jsonc
{
  "server": {
    // 改为实际的服务端地址，例如 ws://192.168.1.100:3000/ws/agent
    // 如果服务端使用了 Nginx 反向代理且配置了 /ws/agent 路径，则填写对应地址
    "url": "ws://118.196.80.35:3000/ws/agent",
    // 改为服务端配置的 agentToken（需与服务端一致）
    "agentToken": "ak-zbty1199992410120149yt"
  },
  "machine": {
    // 唯一标识符，每台机器不同，建议使用有意义的名称
    "machineId": "my-windows-pc",
    // 显示名称，用于在 Web UI 中展示
    "displayName": "我的 Windows 电脑",
    // 拥有此设备的用户邮箱列表（需在服务端已注册）
    "ownerEmails": [
      "admin@example.com"
    ]
  }
}
```

**可选调整的字段：**

```jsonc
{
  // 终端历史记录缓冲区大小（字节），默认 5MB
  "historyLimitBytes": 5242880,

  // 本地 Web UI 配置
  "ui": {
    "enabled": true,       // 是否启用本地 Web UI
    "host": "127.0.0.1",   // 监听地址（仅本机访问）
    "port": 3080,          // 本地 Web UI 端口
    "maxOpenPanes": 4      // 最大同时打开的终端面板数
  },

  // 终端默认尺寸
  "sessionDefaults": {
    "cols": 140,
    "rows": 40
  },

  // 与服务端的心跳间隔（毫秒）
  "heartbeatMs": 15000,
  // 断线重连初始延迟（毫秒）
  "reconnectDelayMs": 3000,
  // 断线重连最大延迟（毫秒）
  "maxReconnectDelayMs": 30000,
  // 最大重连次数
  "maxReconnectAttempts": 8
}
```

> `identity` 字段（`bootstrapSecret`、`deviceToken`、`messageSecret`）**无需手动填写**。Agent 首次连接服务端时会自动完成身份注册，这些凭据会被自动写入并持久化到 `~\.terminal-ct\agent\runtime\remote-identity.json`。

### 3.5 启动 Agent

```powershell
.\run-agent.ps1
```

启动成功后会看到类似输出：

```
Agent UI listening on http://127.0.0.1:3080
Connected to server ws://你的服务器IP:3000/ws/agent
```

此时：
- **本地访问**：浏览器打开 http://127.0.0.1:3080/ 即可使用本地终端
- **远程访问**：通过服务端 Web UI（http://服务器IP:3000/）选择该设备的终端会话

## 四、访问入口

| 地址 | 说明 |
|------|------|
| `http://127.0.0.1:3080/` | Agent 本机桌面版 Web UI |
| `http://127.0.0.1:3080/m` | Agent 本机移动版 Web UI |
| `http://<服务端IP>:3000/` | 服务端桌面版（远程查看所有设备） |
| `http://<服务端IP>:3000/m` | 服务端移动版 |
| `http://<服务端IP>:3000/apply` | 公开注册申请页（如已开启） |

## 五、运行目录结构

Agent 运行后，所有状态数据存储在用户主目录下：

```
~\.terminal-ct\agent\
├── config.json                    # 配置文件
├── logs\
│   ├── agent.out.log              # 标准输出日志
│   └── agent.err.log              # 错误日志
├── runtime\
│   ├── agent.pid                  # 进程 PID
│   ├── sessions.json              # 动态会话持久化
│   └── remote-identity.json       # 设备身份凭据（自动生成）
└── data\
    └── session-notes\             # 会话笔记数据
```

## 六、首次连接流程

1. Agent 启动后，使用配置中的 `agentToken` 和 `machineId` 向服务端发起 WebSocket 连接
2. 服务端验证 `agentToken` 后，检查该设备是否已注册
3. 如果是新设备：
   - Agent 使用 `bootstrapSecret`（如已配置）完成首次认证
   - 服务端签发 `deviceToken` + `messageSecret` 并返回给 Agent
   - Agent 将凭据持久化到 `runtime/remote-identity.json`
4. 如果是已注册设备：
   - Agent 使用已保存的 `deviceToken` + `messageSecret` 直接认证
5. 连接建立后，用户即可通过服务端 Web UI 远程查看和操作该设备的终端

## 七、常见问题

### Q: 启动时报 "node: command not found" 或 "node 不是内部或外部命令"

Node.js 未安装或未加入 PATH。请重新安装 Node.js 22+ 并确保勾选 "Add to PATH" 选项。

### Q: 启动时报 "node-pty native binary is missing"

ZIP 包可能损坏或不完整。请重新下载并解压。注意必须使用与目标平台匹配的包（x64 或 arm64）。

### Q: 无法连接到服务端

1. 检查 `config.json` 中 `server.url` 是否正确
2. 检查 `agentToken` 是否与服务端一致
3. 检查网络连通性：`ping 服务器IP` 或 `Test-NetConnection 服务器IP -Port 3000`
4. 检查服务端防火墙是否放行了 3000 端口

### Q: 浏览器打开本地页面白屏

检查 `ui.enabled` 是否为 `true`，以及 `ui.port`（默认 3080）是否被其他程序占用。

### Q: 如何让 Agent 开机自启动？

Windows 端可通过任务计划程序实现：

1. 打开"任务计划程序"（taskschd.msc）
2. 创建基本任务，触发器选择"登录时"
3. 操作选择"启动程序"，程序填写 `powershell`，参数填写：

```
-ExecutionPolicy Bypass -WindowStyle Hidden -File "D:\terminal-ct-agent\terminal-ct-agent-win32-x64\run-agent.ps1"
```

## 八、卸载

```powershell
# 进入解压目录
cd D:\terminal-ct-agent\terminal-ct-agent-win32-x64

# 卸载（保留配置和数据）
.\uninstall-agent.ps1

# 彻底卸载（删除所有配置和数据）
.\uninstall-agent.ps1 -Purge
```

卸载后，手动删除解压目录即可。
