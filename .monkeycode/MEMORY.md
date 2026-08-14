# User Instruction Memory

本文件记录用户指令、偏好和教学，供未来交互参考。

## 格式

### 用户指令条目
用户指令条目应遵循以下格式：

[用户指令摘要]
- 日期: [YYYY-MM-DD]
- 场景: [提及场景或时间]
- 指令:
  - [用户教学内容，逐行描述]

### 项目知识条目
Agent 在执行任务过程中发现的条目应遵循以下格式：

[项目知识摘要]
- 日期: [YYYY-MM-DD]
- 场景: Agent 在执行 [具体任务描述] 时发现
- 类别: [操作与部署|构建方法|测试方法|排错调试|工作流程|环境配置]
- 指令:
  - [具体知识点，逐行描述]

## 去重策略
- 添加新条目前，检查是否存在类似或相同的指令
- 如果找到重复条目，跳过新条目或与现有条目合并
- 合并时，更新上下文或日期信息
- 这有助于避免冗余条目，保持记忆文件整洁

## 条目

[用户指令: 播放器必须调用 API 加上 cookie]
- 日期: 2026-07-29
- 场景: 用户要求播放器使用账号 cookie 调用 API
- 指令:
  - 播放器获取歌曲 URL 时必须带上选中账号的 cookie
  - 签到/多线程执行时从后端获取对应账号的 cookie
  - 用户可以选择使用哪个账号执行播放/签到任务

[项目知识: backend-api 自动更新机制]
- 日期: 2026-08-14
- 场景: Agent 配置上游 api-enhanced 自动同步时确定
- 类别: 操作与部署
- 指令:
  - backend-api 是 submodule，指向 https://github.com/NeteaseCloudMusicApiEnhanced/api-enhanced.git
  - 自动同步脚本：`/workspace/auto-update-backend-api.sh`（fetch → merge 保留本地增强 → 更新主项目引用并提交）
  - 后台守护：`/workspace/auto-update-backend-api-watcher.sh`，每 30 分钟检查一次，日志在 `logs/backend-autoupdate.log`
  - 服务启动时 start.sh 会先同步一次上游并拉起守护进程
  - 本地有增强提交（如 listentogether_room_create 的 type/refer 参数），用 merge 而非 reset，避免丢失本地改动

[项目知识: 三个网易云账号及用途]
- 日期: 2026-08-14
- 场景: Agent 收集账号信息时确定
- 类别: 操作与部署
- 指令:
  - 账号集中配置在 `/workspace/accounts.js`，字段含 nickname/userId/cookie/role/files
  - 账号1「星球开广播剧原声_u」(userId 9439891228)：一起听房主 + 云贝推歌，用于 listen-loop.js / yunbei-push-all.js / monitor.js
  - 账号2「天空中的脏东西」(userId 17771993897)：一起听成员 + 云贝任务 + 云贝推歌，用于 listen-loop.js / tasks-account2.js / tasks-account2-room.js / yunbei-push-all.js
  - 账号3「听海-_-_-_」(userId 1468692004)：唯一音乐人账号，用于音乐人签到/云豆/VIP任务，即 musician-page.html 页面登录的账号
  - 音乐人相关 API 只对账号3 有效；账号1/2 调用会返回"不是音乐人"
  - 音乐人页面 cookie 存在浏览器 localStorage（key: musician_cookie）

[项目知识: 账号存储架构]
- 日期: 2026-07-30
- 场景: Agent 重构账号存储时确定
- 类别: 操作与部署
- 指令:
  - 账号数据存储在 localStorage（key: ncm_accounts），无后端账号服务
  - 没有 account-server，没有端口 3001，没有密码锁（PasswordGate）
  - 前端代理仅配置 `/api` → localhost:3000（网易云 API 后端）
  - 通过 `accounts.ts` 中的 `addAccount/getAccountCookie/getAllAccounts` 等函数操作 localStorage
  - `addAccount` 按手机号/邮箱去重，匹配时更新 cookie 而非插入新记录
