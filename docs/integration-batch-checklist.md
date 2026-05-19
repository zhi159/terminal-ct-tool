# 分批联调文档

这份文档专门给下一轮上班测试使用。

说明：

- 每一批都按“前置条件 / 测试步骤 / 预期结果 / 重点日志”组织
- 其中 Batch 2 到 Batch 4 是这轮代码最值得优先验证的部分
- Batch 5 的 Electron 打包建议放在前几批稳定后再测

## 增量验证（2026-05-15）

### 场景 A：已配置 `ownerEmails` 但服务端界面看不到设备

### 前置条件

- Agent 已连接并日志出现 `registered as <machineId>`
- 登录邮箱已包含在 Agent 的 `machine.ownerEmails` 中

### 测试步骤

1. 在 `agent.config.json` 中将 `machine.ownerEmails` 改为多个邮箱（可混用 `,` `;` `，` `；` 分隔），重启 Agent。
2. 登录服务端界面，检查左侧设备列表是否出现该 Agent（无会话时也应出现设备卡片）。
3. 使用同一 token 调用：

```bash
curl http://127.0.0.1:3000/api/devices \
  -H "Authorization: Bearer <clientToken>"
```

### 预期结果

- 设备在服务端界面可见。
- `/api/devices` 仅返回当前登录邮箱可见的设备。
- 禁用或过期设备不会出现在可见设备聚合中。

### 场景 B：`npm run electron:dev` 提示找不到 `electron`

### 前置条件

- 在项目根目录执行命令

### 测试步骤

1. 直接执行：

```bash
npm run electron:dev
```

2. 若依赖不完整，按提示执行：

```bash
npm install --include=dev
```

3. 再次执行 `npm run electron:dev`。

### 预期结果

- 不再依赖全局 `electron` 命令。
- 若 Electron 二进制缺失，会显示明确错误（postinstall 下载失败）而不是“不是内部或外部命令”。

### 场景 C：首次进入只读终端时内容不实时

### 前置条件

- 至少有一个运行中的远程会话

### 测试步骤

1. 在 Web 或移动端首次打开该会话（只读状态）。
2. 观察终端加载层是否自动消失。
3. 保持只读状态下从被控端持续输出内容，观察是否实时刷新。
4. 进入“更多历史”确认历史在弹框展示，不回灌黑窗。

### 预期结果

- 收到实时输出后，加载层会自动关闭。
- 初始化慢时会自动重试订阅，避免首次空白卡住。
- 历史内容仅在弹框中加载，不影响当前终端视图。

## Batch 2：审批流与基础 API

### 前置条件

- Server 已启动
- `smtp.*` 已正确配置
- `publicRegistration.enabled = true`

### 测试步骤

1. 浏览器打开 `/apply`
2. 提交一个测试邮箱申请
3. 服务端执行：

```bash
npm run admin -- pending list
```

4. 记录 `requestId`
5. 审批通过：

```bash
npm run admin -- pending approve <requestId>
```

6. 查看用户详情：

```bash
npm run admin -- user show <email>
```

7. 用审批邮件中的 `clientToken` 调用：

```bash
curl http://127.0.0.1:3000/api/me \
  -H "Authorization: Bearer <clientToken>"
```

8. 再调用：

```bash
curl http://127.0.0.1:3000/api/devices \
  -H "Authorization: Bearer <clientToken>"
```

### 预期结果

- `/apply` 提交成功
- `pending list` 能看到申请
- `pending approve` 后收到审批邮件
- `user show` 能看到：
  - `clientToken`
  - `bootstrapSecret`
- `/api/me` 返回已认证用户
- `/api/devices` 返回空数组或当前该邮箱可见设备

### 重点日志 / 文件

- `~/.terminal-ct/server/logs/server.out.log`
- `~/.terminal-ct/server/runtime/access-state.json`

## Batch 3：Agent 首次 bootstrap 与设备凭据

### 前置条件

- 已完成 Batch 2
- 已拿到审批邮件中的 `bootstrapSecret`
- Agent 配置已写入：
  - `machine.ownerEmails`
  - `identity.bootstrapSecret`

### 测试步骤

1. 启动 Agent
2. 观察 Agent 日志
3. 检查是否生成：

```text
~/.terminal-ct/agent/runtime/remote-identity.json
```

4. 服务端执行：

```bash
npm run admin -- device list
npm run admin -- device show <machineId>
```

5. 停掉 Agent，再重新启动一次
6. 第二次启动时，确认它仍然能接入服务端

### 预期结果

- 第一次 Agent 可以接入
- 服务端会自动创建设备记录
- `remote-identity.json` 被写入
- `device show` 能看到：
  - `deviceToken`
  - `messageSecret`
  - `credentialsIssuedAt`
- 第二次启动会优先用设备固定凭据接入，而不是继续依赖 bootstrap

### 重点日志 / 文件

- `~/.terminal-ct/agent/logs/agent.out.log`
- `~/.terminal-ct/agent/runtime/remote-identity.json`
- `~/.terminal-ct/server/runtime/access-state.json`

## Batch 4：远端 WebSocket 加密与 REST 会话 API

### 前置条件

- 已完成 Batch 3
- 浏览器能够正常 OTP 登录
- 或者你手里有 `clientToken`

### 测试步骤

1. 打开服务端桌面页 `/`
2. 使用邮箱验证码登录
3. 打开浏览器开发者工具 Network
4. 观察 `/ws/web`
5. 创建一个远端终端
6. 进入终端，执行几条命令
7. 再用 API 创建和控制会话：

```bash
curl http://127.0.0.1:3000/api/sessions \
  -H "Authorization: Bearer <clientToken>" \
  -H "Content-Type: application/json" \
  -d '{"machineId":"<machineId>","session":{"title":"api-smoke"}}'
```

8. 获取会话列表：

```bash
curl http://127.0.0.1:3000/api/sessions \
  -H "Authorization: Bearer <clientToken>"
```

9. 如果需要，再调：
   - `POST /api/sessions/:machineId/:sessionId/control`
   - `POST /api/sessions/:machineId/:sessionId/input`
   - `GET /api/sessions/:machineId/:sessionId/history`

### 预期结果

- 浏览器仍能正常打开终端和收发输出
- WebSocket 帧不再是直接明文终端 JSON，而会出现 `secure.frame`
- API 可以创建会话、查询会话、读取历史
- Agent 仍能正常收发输入输出

### 重点日志 / 文件

- 浏览器开发者工具里的 `/ws/web`
- `~/.terminal-ct/server/logs/server.out.log`
- `~/.terminal-ct/agent/logs/agent.out.log`

## Batch 5：用户 / 设备禁用与凭据轮换

### 前置条件

- 已完成 Batch 3

### 测试步骤

1. 禁用用户：

```bash
npm run admin -- user disable <email> --reason "smoke"
```

2. 再尝试 OTP 登录或 `clientToken` 调用 `/api/me`
3. 启用用户：

```bash
npm run admin -- user enable <email>
```

4. 禁用设备：

```bash
npm run admin -- device disable <machineId> --reason "smoke"
```

5. 重启 Agent，观察是否被拒绝
6. 重新启用设备：

```bash
npm run admin -- device enable <machineId>
```

7. 重新发设备凭据：

```bash
npm run admin -- device issue <machineId>
```

8. 查看：

```bash
npm run admin -- device show <machineId>
```

### 预期结果

- 禁用用户后：
  - OTP 登录失效
  - `clientToken` 访问失效
- 禁用设备后：
  - Agent 接入被拒绝
- `device issue` 后：
  - `deviceToken`
  - `messageSecret`
  会变化

### 重点日志 / 文件

- `~/.terminal-ct/server/runtime/access-state.json`
- `~/.terminal-ct/agent/logs/agent.out.log`

## Batch 6：Electron 桌面壳层

### 前置条件

- 已重新执行 `npm install`
- `electron` 与 `electron-builder` 已安装
- `~/.terminal-ct/agent/config.json` 已准备好

### 测试步骤

1. 启动开发模式：

```bash
npm run electron:dev
```

2. 观察是否：
   - 自动启动本地 Agent
   - 自动打开本地 UI
3. 在 Electron 窗口里创建终端并执行命令
4. 测试菜单项：
   - 打开 Agent 配置目录
   - 打开 Agent 日志目录
   - 在外部浏览器打开本地 UI

### 预期结果

- Electron 能拉起窗口
- 本地 UI 能正常显示
- 内嵌启动的 Agent 能工作

### 说明

- 这条线这轮主要是脚手架验证
- 安装包 `package:desktop:win` / `package:desktop:mac` 建议放在开发模式通过后再测

## 当前我已经做过的本地验证

这轮在当前开发环境里我已经实际跑过：

- `node --check` 静态校验
- 动态用户启用与设备启用 CLI 冒烟
- 设备凭据查看 CLI 冒烟
- `clientToken` 服务端识别冒烟
- 协议层 AES-GCM 加解密 roundtrip 冒烟

但我还没有在真实“服务端 + 浏览器 + Agent”三端环境下替你跑整套联调，所以明天仍建议按上面批次逐条验证。

## Batch 7：会话笔记落盘与历史轮转

### 前置条件

- Agent 已升级到包含 `notes.*` 配置的版本
- 本地 UI `http://127.0.0.1:3080` 可打开
- 远端服务端 UI 也可正常连到该 Agent

### 测试步骤

1. 在本地 UI 打开一个会话
2. 点击该终端右上角 `笔记`
3. 输入几行文本，等待自动保存，或点 `保存`
4. 检查 Agent 目录：

```text
~/.terminal-ct/agent/data/session-notes/<machineId>/<sessionId>/
```

5. 确认至少会生成：
   - `active.md`
   - `meta.json`
6. 再往笔记里连续粘贴较长内容，故意超过：
   - `notes.inlineMaxBytes`
   - 或 `notes.inlineMaxLines`
7. 重新打开笔记面板，查看：
   - 活动笔记是否只保留最近内容
   - 历史条目是否出现
8. 点击历史条目，确认能看到旧内容
9. 再到远端服务端桌面页打开同一个会话
10. 点击 `笔记`，确认能看到同一份活动笔记和历史记录

### 预期结果

- 本地保存后，笔记真实落在 Agent 本地目录
- 超限内容会自动进入 `history/*.md`
- `active.md` 只保留最近一段活动内容
- 本地 UI 与远端 UI 看到的是同一份笔记
- 刷新页面后笔记仍然存在

### 重点日志 / 文件

- `~/.terminal-ct/agent/data/session-notes/<machineId>/<sessionId>/active.md`
- `~/.terminal-ct/agent/data/session-notes/<machineId>/<sessionId>/meta.json`
- `~/.terminal-ct/agent/logs/agent.out.log`
- `~/.terminal-ct/server/logs/server.out.log`

## Batch 8：临时只读分享

### 前置条件

- 已完成 Batch 4
- 服务端已升级到包含 `share.*` 配置的版本
- 远端服务端 UI 可正常打开会话

### 测试步骤

1. 在服务端桌面页登录邮箱
2. 打开一个远端终端
3. 点击终端上的 `分享`
4. 输入例如 `60` 分钟
5. 记录弹出的分享链接
6. 用无痕窗口或另一台设备直接打开分享链接
7. 确认分享页能看到：
   - 会话标题
   - 当前状态
   - 最近历史
   - 后续实时输出
8. 在原控制页继续输入命令，确认分享页实时跟随刷新
9. 在分享页尝试输入或接管，确认没有对应入口
10. 回到控制页执行：

```bash
curl http://127.0.0.1:3000/api/shares \
  -H "Authorization: Bearer <clientToken>"
```

11. 确认能看到当前用户创建的活动分享
12. 调用撤销：

```bash
curl -X POST http://127.0.0.1:3000/api/shares/<shareId>/revoke \
  -H "Authorization: Bearer <clientToken>"
```

13. 确认分享页会提示已失效或被撤销

### 预期结果

- 服务端能生成只读分享链接
- 分享页无需邮箱登录即可访问，但必须带有效 token
- 分享页只能看，不能输入
- 原会话有新输出时，分享页能实时收到
- 撤销后，分享页会断开或提示失效

### 重点日志 / 文件

- `~/.terminal-ct/server/runtime/share-state.json`
- `~/.terminal-ct/server/logs/server.out.log`
- 浏览器开发者工具里的 `/ws/share`

## 本批本地冒烟

这轮我在当前开发环境已额外做过两条小自测：

- 会话笔记超限后会把旧内容滚入历史，活动内容保留尾部
- 临时分享 registry 可创建、校验和读取活动分享

但浏览器层面的按钮、分享页和三端联调，仍需要你明天按 Batch 7 / 8 在真实环境里过一遍。
