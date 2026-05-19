# 方案文档：安全加密、注册审批、Agent-Client 化与移动端重构

## 1. 背景

当前项目已经具备这些能力：

- `server` 提供远程 Web UI、邮箱验证码登录、Agent 接入、会话转发
- `agent` 提供本地 PTY 管理、本地 UI、远程接入
- 已支持按邮箱隔离设备可见性
- 已支持会话历史预览与懒加载

你这轮想推进的是下一阶段能力：

1. 引入更强的安全模型和注册审批流程
2. 将当前 `agent` 演进为更完整的 `agent-client`
3. 保留服务端 Web UI，同时开放 API
4. 提供 Electron 桌面客户端
5. 重构服务端移动端界面

这组需求整体是合理的，但有几处需要先澄清概念，否则后续实现容易走偏。

## 2. 需求合理性评估

### 2.1 关于“端到端加盐加密”

这个表述需要修正。

- “加盐”主要用于口令派生、哈希存储，不是传输加密方案本身
- 如果“密钥由服务端发放，并且服务端保留 Web UI 可直接查看终端内容”，那它不是严格意义上的“端到端加密”
- 严格 E2EE 的含义是：服务端无法解密业务内容，只负责转发

结合你当前目标，更合理的表述应分成两层：

1. `必须做`
   传输层安全：`HTTPS/WSS`
2. `建议做`
   应用层消息加密：Agent-Client 与 Server 之间对终端消息做额外加密与完整性校验

推荐结论：

- 现阶段目标不应定义为“零信任 E2EE”
- 应定义为“服务端信任模型下的双层安全”
  - TLS 保护链路
  - 应用层会话密钥保护终端消息

这样既符合你的真实使用方式，也与服务端保留 Web UI 的要求不冲突。

### 2.2 关于“邮箱申请 + 审批 + 发放 token 和密钥”

这个需求合理，而且很适合当前项目演进。

它能解决当前几个问题：

- `allowedEmails` 纯手工维护，不利于扩展
- `agentToken` 目前是共享式，粒度太粗
- 没有设备注册审批流
- 没有用户到设备的正式发放链路

推荐将其改造成：

- 用户先申请邮箱
- 管理员在服务端侧审批
- 审批通过后，系统生成该用户/设备的接入凭据
- Agent-Client 用这套凭据注册绑定

### 2.3 关于将 `agent` 演进为 `agent-client`

这个方向合理。

建议概念上拆成两层，而不是直接把现有 `agent` 一次性推翻：

- `agent-core`
  负责 PTY、会话管理、远程连接、加密、日志、配置
- `agent-client`
  在 Windows/macOS 上提供 GUI 壳层
  内部启动并管理 `agent-core`

这样有几个好处：

- Linux 仍可保留无界面的 headless 运行方式
- Windows/macOS 可以得到桌面安装包和本地 GUI
- 代码职责更清晰

### 2.4 关于服务端保留界面并开放 API

这个需求合理，且基本是必须做。

建议把 Server 明确定位为：

- `Control Plane`
- `REST API + WebSocket API`
- `Web Console`
- `Admin CLI`

也就是说，Web UI 以后应只是一层前端消费 API，而不是“唯一入口”。

### 2.5 关于服务端移动界面重构

你的移动端诉求是合理的，而且方向明确：

- 顶部信息收进侧边栏
- 登录前必须先过登录遮罩
- 终端区域优先级最高
- 控件更紧凑
- 可滚动区域要给出明显可拖拽暗示

这里没有架构风险，属于纯前端交互优化，可以放在安全和接入模型稳定之后做。

## 3. 需要先修正的关键设计点

### 3.1 不建议继续使用“共享 agentToken”

当前共享 `agentToken` 模型不适合下一阶段。

建议改成：

- 服务端仍可保留一个“初始注册入口令牌”作为可选功能
- 正式接入使用“每个 Agent-Client 自己的 client token / device token”

### 3.2 不建议把“邮箱登录”和“设备接入密钥”混成一个东西

应明确区分两类身份：

- `用户身份`
  邮箱验证码登录得到的 Web / Client 登录态
- `设备身份`
  Agent-Client 注册后得到的设备凭据

二者职责不同：

- 用户身份决定“谁能看/控”
- 设备身份决定“谁能接入”

### 3.3 如果要真正做到“服务端也看不到终端内容”，当前服务端 Web UI 会被重构得非常重

因为那意味着：

- 服务端不能解密终端输出
- 浏览器要自行持有解密材料
- Web UI 的很多状态处理要改成“仅元数据明文、终端正文密文”

这会显著增加复杂度。

推荐结论：

- `V2` 不做真正零信任 E2EE
- `V2` 做“TLS + 应用层加密 + 细粒度身份 + 审批流”

## 4. 推荐目标架构

## 4.1 角色划分

### Server

负责：

- 用户申请与审批
- 邮箱验证码登录
- 设备注册与绑定
- REST / WS API
- Web 控制台
- Admin CLI
- 密钥与令牌管理

### Agent-Core

负责：

- PTY 会话管理
- 本地运行态与日志
- 与 Server 建立加密连接
- 暴露本地控制接口给 GUI 层

### Agent-Client

负责：

- 桌面登录与注册
- 配置管理
- 启动/停止 `agent-core`
- 本地终端查看与控制
- 远程绑定、设备状态展示

### Browser Web Client

负责：

- 服务端登录
- 查看自己权限下的设备和会话
- 消费服务端 API / WS

## 4.2 身份与权限模型

建议引入四类实体：

- `pending_user_request`
  邮箱申请记录
- `approved_user`
  已批准用户
- `device_registration`
  设备注册记录
- `device_binding`
  设备归属与共享关系

建议权限关系：

- 一个用户可拥有多个设备
- 一个设备可授权多个邮箱访问
- 一个设备有唯一设备身份
- 一个用户登录后，只能看到自己被授权的设备

## 4.3 注册审批流程

### 用户申请

公开接口：

- `POST /api/public/apply`

字段建议：

- `email`
- `displayName`
- `reason`
- `deviceName` 可选

### 管理员审批

管理员通过服务端 CLI 执行：

- `list-pending-users`
- `approve-user <requestId>`
- `reject-user <requestId>`

审批通过后，服务端生成：

- `userId`
- `clientToken`
- `bootstrapSecret`

说明：

- `clientToken` 用于 Agent-Client 或 Web Client 的后续身份证明
- `bootstrapSecret` 用于首次设备绑定或换机导入

### 设备注册

Agent-Client 首次登录后：

1. 输入批准邮箱
2. 邮箱验证码登录
3. 使用 `bootstrapSecret` 或服务端下发的设备注册凭据完成绑定
4. 服务端签发：
   - `deviceId`
   - `deviceToken`
   - `deviceKeyEnvelope`

## 5. 加密与传输方案

## 5.1 推荐分层

### 第一层：TLS

必须启用：

- `HTTPS`
- `WSS`

这是公网环境下最基础的一层，不建议跳过。

### 第二层：应用层消息加密

终端数据帧建议采用：

- `AES-256-GCM` 或 `ChaCha20-Poly1305`
- `HKDF-SHA256` 做会话密钥派生
- 每次连接使用新的随机 `nonce` / `session salt`

推荐流程：

1. Agent-Client 使用设备长期密钥与服务端做握手
2. 双方协商本次连接的短期会话密钥
3. 终端输入/输出帧用会话密钥加密
4. 元数据与正文分离

明文元数据建议保留：

- `machineId`
- `sessionId`
- `messageType`
- `timestamp`
- `sequence`

密文字段：

- 终端输出
- 用户输入
- 历史回放正文

### 第三层：完整性与重放保护

建议增加：

- 帧序号 `sequence`
- 时间戳 `timestamp`
- GCM tag
- 过期窗口校验

## 5.2 关于“密钥由服务端发放”的推荐实现

建议使用：

- 服务端保存用户/设备主记录
- 客户端首次注册时生成本地设备密钥对
- 服务端只保存公钥和加密后的密钥包

这样比“服务端直接明文发一个固定对称密钥”更合理。

推荐模式：

- 设备本地生成密钥对
- 服务端下发绑定授权与密钥包
- 后续连接使用短期会话密钥

## 5.3 关于服务端 Web UI 的加密关系

如果服务端 Web UI 还要直接展示终端内容，推荐采用：

- 浏览器与服务端：TLS
- 服务端与 Agent-Client：TLS + 应用层消息加密
- 服务端内部解密后再转给 Web UI

这是“服务端可信模型”。

## 6. API 方案

建议显式提供两类 API。

### 公共接口

- `POST /api/public/apply`
- `GET /api/public/apply-status/:id`

### 用户接口

- `POST /api/auth/request-code`
- `POST /api/auth/verify`
- `POST /api/auth/logout`
- `GET /api/me`
- `GET /api/registry`
- `GET /api/devices`
- `GET /api/sessions`
- `POST /api/sessions`
- `POST /api/sessions/:id/control`
- `POST /api/sessions/:id/input`
- `POST /api/sessions/:id/resize`
- `POST /api/sessions/:id/history`

### 设备接口

- `POST /api/device/register`
- `POST /api/device/refresh-token`
- `POST /api/device/heartbeat`

### 管理员 CLI

- `node src/server/admin-cli.js list-pending-users`
- `node src/server/admin-cli.js approve-user <id>`
- `node src/server/admin-cli.js reject-user <id>`
- `node src/server/admin-cli.js list-devices`
- `node src/server/admin-cli.js revoke-device <deviceId>`

## 7. 配置建议

## 7.1 Server 配置建议新增

```json
{
  "publicRegistration": {
    "enabled": true,
    "requireApproval": true
  },
  "crypto": {
    "transportTlsRequired": true,
    "applicationEncryptionEnabled": true,
    "keyRotationDays": 30
  },
  "ui": {
    "maxOpenPanes": 4,
    "historyPreviewBytes": 65536,
    "historyPageBytes": 131072
  },
  "sessionDefaults": {
    "cols": 140,
    "rows": 40
  }
}
```

## 7.2 Agent-Client 配置建议新增

```json
{
  "identity": {
    "email": "you@example.com",
    "deviceId": "",
    "deviceToken": "",
    "bootstrapSecret": ""
  },
  "crypto": {
    "applicationEncryptionEnabled": true
  },
  "ui": {
    "enabled": true,
    "port": 3080,
    "maxOpenPanes": 4,
    "historyPreviewBytes": 65536,
    "historyPageBytes": 131072
  },
  "sessionDefaults": {
    "cols": 140,
    "rows": 40
  }
}
```

## 8. Electron 桌面客户端方案

这个需求合理，建议只覆盖：

- Windows
- macOS

Linux 暂时保留 headless `agent-core` 即可。

## 8.1 推荐实现

Electron 只做 GUI 壳层：

- 主进程启动 `agent-core`
- Renderer 负责本地界面
- 本地界面通过 `preload + IPC` 调用主进程
- 主进程再与 `agent-core` 通信

不建议把现有浏览器页面直接“裸嵌入”后就算完成，因为后面你还要做：

- 登录注册
- 本地设备绑定
- 系统托盘
- 自动更新
- 安装包签名

推荐结构：

- `apps/agent-client-electron`
- `src/agent-core`
- `src/shared`

## 8.2 打包建议

Windows / macOS 建议：

- 继续用 `bun` 做应用资源打包
- Electron 安装包使用：
  - `electron-builder` 或 `electron-forge`

原因：

- Bun 适合打包 Node 资源
- 真正的 `.exe` / `.dmg` / `.pkg` / `.msi` 生成，Electron 生态工具更成熟

## 9. 服务端移动端重构方案

## 9.1 布局目标

移动端原则应改为：

- 主区域几乎全部留给终端
- 所有辅助信息统一收进顶部抽屉式侧边栏
- 未登录时先登录，终端区不可操作

## 9.2 具体调整

### 登录前

- 使用全屏半透明遮罩
- 登录表单位于最前层
- 设备、终端、命令栏仅展示背景，不允许交互

### 侧边栏

统一收纳：

- 标题
- 登录状态
- 设备当前状态
- 已打开终端 tab
- 面板入口

细节：

- 设备当前状态和标题在同一行
- 超出宽度时该行允许横向滚动
- Tab 区允许横向滚动
- 滚动条细且可见，给出“可拖拽”暗示

### 终端区

- 字体不强制追求 `120` 列
- 改为“保证最小可读字号优先”
- 横屏时优先增列
- 竖屏时优先保证可读性

### 命令侧边栏

- 去掉“快速输入文字”
- 保留：
  - 唤起键盘
  - 回车
- 两者放一行
- 竖屏时允许更高
- 横屏时允许更长

## 10. 推荐实施顺序

不建议按你原始列表顺序直接开工。

推荐分五期：

### Phase 1：身份与审批基础设施

- 邮箱申请
- 管理员 CLI 审批
- 用户记录与设备记录模型
- 每设备独立 token

### Phase 2：Server API 化

- REST/WS API 抽象
- 现有 Web UI 改成 API 消费者
- 本地 UI / 远程 UI 共用协议

### Phase 3：TLS + 应用层加密

- HTTPS/WSS
- 握手、会话密钥、消息加密
- 设备密钥轮换与失效

### Phase 4：Electron Agent-Client

- Windows/macOS GUI
- 登录注册
- 本地 agent-core 托管
- Bun + Electron 打包链

### Phase 5：移动端重构

- 登录遮罩
- 顶部侧边栏重构
- 终端与控制区压缩

## 11. 当前最推荐的结论

如果只看合理性与可落地性，推荐定稿为：

1. 不把目标定义成“严格 E2EE”
2. 定义成“TLS + 应用层消息加密 + 用户审批 + 设备独立凭据”
3. 现有 `agent` 演进为 `agent-core`
4. Windows/macOS 新增 `agent-client` Electron GUI
5. Server 同时提供 Web UI 与 API
6. 移动端放到后一阶段独立重构

## 12. 待确认问题

在正式实现前，建议先确认这几个决策：

1. 你是否接受“服务端可信模型”，而不是严格零信任 E2EE
2. 管理员审批是否只需要 CLI，不需要先做 Web 管理后台
3. Agent-Client 的首次接入，是采用“批准后直接给 bootstrap secret”，还是“批准后邮箱登录再自助拉取”
4. Electron 安装包是否需要：
   - 系统托盘
   - 开机自启
   - 自动更新
5. 移动端是否接受“未登录前完全遮罩，不允许预览任何设备信息”

---

这份文档是讨论版方案，不代表已经开始按此重构实现。

## 13. 已确认增量：终端笔记与临时只读分享

这两项是当前阶段已经确认并应先落地的功能增量。

### 13.1 会话笔记

目标：

- 每个终端会话都可以记录“想法 / 步骤 / 待办”
- 数据持久化在 `agent` 安装运行环境中
- 本地 UI 与远端 Web UI 都可以查看和编辑

当前方案：

- 笔记只存 `agent` 本地，不存服务端
- 存储路径：
  - `~/.terminal-ct/agent/data/session-notes/<machineId>/<sessionId>/active.md`
  - `~/.terminal-ct/agent/data/session-notes/<machineId>/<sessionId>/history/*.md`
  - `~/.terminal-ct/agent/data/session-notes/<machineId>/<sessionId>/meta.json`
- 当前活动笔记只保留“最近一段可见内容”
- 超出阈值的旧内容自动滚入历史文件，不继续挤占终端面板

建议配置项：

- `notes.inlineMaxBytes`
- `notes.inlineMaxLines`
- `notes.maxHistoryEntries`

当前默认值：

- `inlineMaxBytes = 8192`
- `inlineMaxLines = 120`
- `maxHistoryEntries = 100`

同步链路：

- 本地 UI：
  - `web.note.get`
  - `web.note.save`
  - `web.note.history`
- 远端 UI：
  - 浏览器请求先到 `server`
  - `server` 转发给对应 `agent`
  - `agent` 读取本地笔记后回传

实现取舍：

- 当前版本采用最后写入覆盖
- 不做多人协同编辑冲突处理
- 不做全文检索

### 13.2 临时只读分享

目标：

- 对单个会话生成临时只读链接
- 链接有效期可配置
- 访问者只能看，不允许输入、接管、关闭、改笔记

当前方案：

- 分享记录保存在 `server` 运行环境：
  - `~/.terminal-ct/server/runtime/share-state.json`
- 分享链接基于：
  - `shareId`
  - `shareToken`
- 链接页单独使用 `/share`
- 分享访问不要求邮箱登录
- 但必须携带有效分享令牌

分享范围：

- 可见：
  - 会话标题
  - 终端实时输出
  - 最近历史与继续加载更早历史
  - 会话退出 / 断开状态
- 不可见 / 不可做：
  - 输入
  - 接管控制
  - 关闭会话
  - 编辑笔记
  - 文件查看与下载

建议配置项：

- `share.defaultTtlMs`
- `share.maxTtlMs`
- `share.maxActiveSharesPerSession`
- `share.maxActiveSharesPerUser`

当前默认值：

- `defaultTtlMs = 4h`
- `maxTtlMs = 7d`
- `maxActiveSharesPerSession = 5`
- `maxActiveSharesPerUser = 20`

### 13.3 本批不做

这次先明确不做，避免范围继续扩散：

- Markdown 文件在线查看 / 下载
- 带带宽限制的文件流量控制
- 只读分享的文件附件能力
- 分享管理后台

### 13.4 本批联调重点

明天优先验证这四件事：

1. 本地 UI 与远端 UI 都能写笔记，且内容真正落盘到 `agent`
2. 笔记超过阈值后会自动滚入历史，而不是无限占满活动区
3. 服务端能生成临时只读分享链接，分享页能看到实时输出
4. 分享页确实不能输入，也会按到期时间失效
