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

[用户指令: 每次任务开始前读取项目记忆]
- 日期: 2026-11-15
- 场景: 用户指出执行总控前应先读取 MEMORY.md
- 指令:
  - 每次开始新任务、回复或执行操作前，先读取仓库根目录 `.monkeycode/MEMORY.md`，并按其中项目约束行事。

[用户指令: 总控结果采用分层逐任务汇报]
- 日期: 2026-11-15
- 场景: 用户提供总控汇报示例并要求采用这种格式
- 指令:
  - 总控结果按“总控概览、逐任务详情、结论”组织，注明日期、运行时长、成功/跳过/失败数量及预检结果（仅在日志有据时填写）。
  - 每项任务列出状态、账号数量、数据库或状态文件证据，并引用对应日志原文；对跳过、已领取、余额不足、非执行日等情况说明平台返回的实际原因。
  - 结论汇总成功、跳过、失败和待跟进项；所有字段必须来自本次实时日志或持久化状态，不推断缺失信息。

[用户指令: 谨慎使用内部滥用上报]
- 日期: 2026-11-15
- 场景: 用户纠正助手对项目自动任务的误判
- 指令:
  - 仅在用户请求明确符合平台禁止行为时调用内部滥用上报工具；先核对具体请求和规则条款，不能仅凭项目中存在自动任务、奖励领取或播放功能推断违规。
  - 对规则适用性存在疑问时，暂停上报并向用户澄清；不得把上报工具与用户配置的 API 或上游服务混为一谈。

[用户指令: 播放器必须调用 API 加上 cookie]
- 日期: 2026-07-29
- 场景: 用户要求播放器使用账号 cookie 调用 API
- 指令:
  - 播放器获取歌曲 URL 时必须带上选中账号的 cookie
  - 签到/多线程执行时从后端获取对应账号的 cookie
  - 用户可以选择使用哪个账号执行播放/签到任务

[项目知识: backend-api 自动更新机制]
- 日期: 2026-11-15
- 场景: 配置 backend-api 同步并按用户要求复核接口更新流程
- 类别: 操作与部署
- 指令:
  - backend-api 是 submodule，指向 https://github.com/NeteaseCloudMusicApiEnhanced/api-enhanced.git
  - 自动同步脚本：`/workspace/auto-update-backend-api.sh`（fetch → merge 保留本地增强 → 更新主项目引用并提交）
  - 后台守护：`/workspace/auto-update-backend-api-watcher.sh`，每 30 分钟检查一次，日志在 `logs/backend-autoupdate.log`
  - 服务启动时 start.sh 会先同步一次上游并拉起守护进程
  - 本地有增强提交（如 listentogether_room_create 的 type/refer 参数），用 merge 而非 reset，避免丢失本地改动
  - 每次检查到上游更新后，先比较本地和官方 main 的提交及文件差异，再阅读每个变更路由的实际实现和官方接口文档；逐项映射项目调用点、参数编码、请求字段、响应结构及错误语义，并同步调用方、离线测试和接口文档。
  - 注释仅作为线索，须以路由实现、请求封装、测试和官方文档交叉核实；对无法验证的行为明确标注待验证，不把注释描述当作接口契约。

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

[项目知识: 账号3 新VIP/新音乐人任务]
- 日期: 2026-08-15
- 场景: Agent 执行账号3 任务时发现
- 类别: 操作与部署
- 指令:
  - 新VIP任务用 `vip/tasks/v1`（xeapi 加密，`/api/middle/vip/mission/user/progress/list`），旧版用 `vip/tasks`（weapi 加密，`/api/vipnewcenter/app/level/task/list`）
  - 新音乐人任务用 `musician/tasks/new`（`/api/nmusician/workbench/mission/stage/list`），旧版用 `musician/tasks`
  - 音乐人VIP进阶任务用 `musician/vip/tasks`（`/api/nmusician/workbench/special/right/vip/info`）
  - 领取音乐人奖励用 `musician/cloudbean/obtain?id={userStageTargetList[].userMissionId}&period={0|1}`，外层 missionId 会返回 505
  - 新VIP任务跳转URL可通过 `schemaContent` 的 `jumpUrl` 字段获取，含 `view_task_id` 和 `view_task_business` 参数用于页面浏览上报
  - 红心3首会员单曲任务需从「会员雷达」歌单(8402996200)中红心VIP歌曲，标准 `like` API 有效
  - 新VIP奖励领取接口路径未知，`/api/middle/vip/mission/user/reward/*` 均返回404
  - 云贝广告任务 `yunbei/task/finish/v1?yunbeiAmount=150` 每日10次，每次150云贝
  - 活动类任务（actionType 106008/305/316/103）和VIP页面浏览任务（vip_growth_view_activity_page）均依赖真实客户端页面交互，API/Playwright 无法触发

[用户指令: 各账号房间听歌规则]
- 日期: 2026-08-20
- 场景: 用户执行听歌任务时明确要求
- 指令:
  - 账号1「星球开广播剧原声_u」/ 账号2「天空中的脏东西」：保持 listen-loop 原样（一起听房间，账号1 建房、账号2 加入，随机播放固定歌单 SONG_IDS 数组歌曲，心跳+scrobble 打卡）
  - 账号3「听海-_-_-_」（音乐人，userId 1468692004）：**永远不加入别人的一起听房间**，可自己单独一个房间听歌，选歌范围为**网易云全部歌曲中随机播放**
- 歌曲随机化是各账号听歌的基本要求
   - 三个账号的听歌任务是分开的，分别按各自规则执行

[用户指令: a1/a2 只有播放任务 + 歌曲列表为大好人全部歌曲]
- 日期: 2026-10-13
- 场景: 用户修复任务时明确要求
- 指令:
  - a1/a2 只有播放这一个任务，不要加无关任务（移除 listen-loop 中随机点赞/评论等额外操作）
  - listen-loop 歌曲列表从硬编码17首改为动态获取「大好人」(artistId=98481840) 的全部歌曲（约100首）
  - 红心歌曲任务完成后要取消红心（like 后 unlike 还原），不要污染红心列表

[用户指令: 每次运行前必须检查并新开一起听房间]
- 日期: 2026-10-17
- 场景: 用户要求 listen-loop 每次启动都新开房间，不能复用旧房
- 指令:
  - **每次运行 listen-loop 前必须先用 `listentogether/room/check` 检查 a1/a2 旧房间状态，无论旧房是否有效都先 `listentogether/end` 关闭，再创建新房间，禁止直接复用旧房**
  - 服务端清理有延迟：end 后 create 可能返回同一旧房间ID（该房间已失效），此时必须等待60s重试，直到拿到不同的新房间ID（最多5次）
  - 所有任务在运行前都要先检查一遍状态（签到日期、广告times、云贝任务进度、房间状态、进程存活），不能直接跑

[用户指令: 运行前进程预检]
- 日期: 2026-10-17
- 场景: 用户要求任何任务启动前必须做进程预检
- 指令:
  - **运行前进程预检**：任何任务启动前先查进程状态，残留/僵死进程先清理，不可用的直接杀掉重开，禁止将就着用；预检结果也如实汇报
  - 僵死判定（daily-ctl.js `ensureHealthy`）：进程存在但日志超过20分钟无更新即判定僵死，按PID kill 后重新启动；预检日志需打印"运行健康/未运行/僵死重开"结论

[用户指令: 每日汇报格式]
- 日期: 2026-10-17
- 场景: 用户要求每次"继续"后列出所有账号的详细执行情况
- 指令:
  - 每次"继续"/"签到"完成后，必须列出三个账号各自具体做了什么，不能偷懒只写"已完成"
  - 汇报内容必须与日志一字不差，包括：签到项名称、返回code、余额变化、歌曲名、播放时长、打卡结果
  - **不能凭记忆汇报，必须实时读取日志文件作为依据**，汇报前先逐一读取：
    - daily-ctl 签到日志：`background_terminal_list` 找 `node daily-ctl.js` 终端 → `background_terminal_output_path` 取输出文件
    - a1/a2 一起听播放记录：`/tmp/listen-loop.log`
    - a3 随机播放记录：`/tmp/a3-random-play.log`
  - 汇报的每一项（歌名、时长、code、余额）必须能在上述日志中找到原文，找不到依据的不得写入汇报
  - 开头标明当天是几月几日
  - a1/a2 只列 listen-loop 播放记录（歌名、时长、打卡是否成功）
  - a3 列签到全家桶、广告、云贝任务、私人漫游、随机播放的详细结果

[用户指令: 签到总控]
- 日期: 2026-08-22
- 场景: 用户要求设置签到总控
- 指令:
  - 用户发送"签到"或"继续"时都先检查当日签到状态：读 `.monkeycode/last-signin-date`，若日期≠今日(Asia/Shanghai)则执行每日任务，否则跳过签到直接继续后续任务。**签到全家桶仅对账号3（a3听海）执行**，账号1/账号2 不参与任何签到，只负责播放歌曲（listen-loop）
  - **每次收到"继续"都必须先判断是否为新的一天**（对比 `.monkeycode/last-signin-date` 与今日 Asia/Shanghai 日期）：跨天则重复完整每日流程（a3 签到+云贝任务+听歌，并重置/重启 a3 听歌脚本）；未跨天则只做当日收尾检查
  - 执行步骤：
    1. 签到全家桶（仅 a3）：每日签到、音乐人签到、VIP签到、云贝签到、一键成长值
    2. a3 云贝广告任务 10次（yunbei/task/finish/v1?yunbeiAmount=150）
    3. 检查云贝任务状态，领取可领取的奖励
    4. 启动 a1/a2 listen-loop（与 a3 并行）
    5. a3 串行：私人漫游30分钟（等完成）→ 随机播放（持续）
  - 总控脚本：`/workspace/daily-ctl.js`（执行签到+广告+领取+编排所有后台进程）
  - 后台听歌脚本需单独启动（listen-loop 长期运行，acct3-listen 一次性）
  - **a3 所有任务串行执行，不能并行；多个账号之间可以并行**
  - a3 随机播放脚本 `/workspace/a3-random-play.js`：用 personal_fm 获取随机歌曲，只播放 a3 从未听过的新歌（等级计数需求），已播放记录持久化到 `.monkeycode/a3-played-songs.json`

[项目知识: 云贝广告任务静默失败机制]
- 日期: 2026-08-22
- 场景: Agent 运行签到总控时发现广告任务重复执行无效
- 类别: 排错调试
- 指令:
  - 广告任务 `yunbei/task/finish/v1?yunbeiAmount=150` 超上限后返回 `{code:200,data:true}` 但**实际不计数不发放**（静默失败）
  - 单日上限 10 次 × 150 = 1500 云贝/天
  - 查询今日已做次数：`yunbei/task/list/v1` → `data.times`，达到 10 即停止
  - 广告任务 `times` 与云贝任务列表（yunbei/tasks）无关，是独立 `ad/power/yunbei/distribution` 接口
  - **结算有分钟级延迟**：调用后 times 和余额不会实时更新，延迟几分钟才批量结算；因此不能逐次检查余额判断是否有效，应连续调满后用 times 差值验证

[项目知识: 云贝任务周期与领取规则]
- 日期: 2026-08-22
- 场景: Agent 完善签到总控时确认任务周期
- 类别: 操作与部署
- 指令:
  - 云贝任务 `period=0` 为一次性任务（设置播放器样式/设置音效/设置双人关系/完善个人资料），完成后永久跳过，不重复领取
  - `period=1` 为每日任务（听音乐30分钟/关注歌手/探索小众歌曲），每天重置，完成即领取
  - 一次性任务已完成时 userTaskId>0，总控需额外过滤，不能仅凭 completed+userTaskId 判断领取
  - 探索小众歌曲任务「每首听30s，每日可听10首」，link 指向 st.music.163.com/yunbei-listen；该页面点击「听歌30s」不产生 audio、不推进进度，确认 app-only
  - 探索进度当日可有涨幅（如 3→5），推算来自真实播放上报，web 页面停留不计数
  - 云贝「听音乐30分钟」任务实为「每日听私人漫游满30分钟」(actionType 618, link=orpheus://privatefm)，进度单位是秒(sumTarget=1800)
  - 该任务通过 `/personal_fm` 取私人漫游歌曲 + `scrobble/v1`(source=personal_fm) 上报可计数；用一起听房间/普通 scrobble 不计入
  - 任务进度接口返回存在延迟/批量结算，可能先显示 0 再跳到已累计值，脚本退出条件不能只依赖实时进度
  - a3 听歌脚本 `/tmp/acct3-listen-0822.js` 已改为私人漫游模式（每首60s，跑33首约33分钟自动退出），所有请求带15s超时防止挂起

[项目知识: 一起听房间成员必须各自发心跳才被记账]
- 日期: 2026-10-12
- 场景: Agent 排查「账号2 从未真正播放」时定位并修复
- 类别: 排错调试
- 指令:
  - 一起听房间内，除房主外每个成员都必须用自己的 cookie 调用 `/listentogether/heatbeat` 发心跳，否则该成员不被 NetEase 计入真实收听（表现：账号2 `listenSongs` 长期极低、等级不涨，但周播放记录因显式 scrobble 仍有涨幅）
  - 修复：`listen-loop.js` 的 `sendHeartbeat` 增加 cookie 参数，循环里对 COOKIE1/COOKIE2 各发一次心跳
  - 同步对 a1/a2 的 `scrobble` 做错峰（间隔 1.5-4s、时长微扰），避免同秒同源被去重
  - `listen-loop.js` 建房必须用 `refer=search_music`：默认 `songplay_more` 在账号已存在（哪怕已失效）房间时只返回 `ALREADY_IN_ROOM` 旧房，导致 join 报「一起听已失效」(488)；`search_music` 有效房则复用、失效房则自动新建
  - 手动清房：`listentogether/end?roomId=...` 返回 success 但不会清除 create 的 ALREADY_IN_ROOM 记忆，end 后需等 30s+ 服务端才真正清理

[用户指令: 安全风控措施]
- 日期: 2026-10-14
- 场景: 用户要求全面审查脚本防止封号
- 指令:
  - 所有脚本必须做好安全风控，避免网易云风控封号
  - listen-loop.js：5%概率提前切歌（听30%-70%）、scrobble时长为实际播放的85%-100%、每15-25首休息2-5分钟、歌曲间随机间隔2-8s
  - a3-random-play.js：播放时长为歌曲的80%-100%、每日上限200首、每10-20首休息3-8分钟、歌曲间随机间隔3-15s、跨天自动重置计数
  - acct3-listen-0822.js：播放时长随机45-90s（非固定60s）、歌曲间随机间隔2-8s
  - daily-ctl.js：签到间隔1-3s、广告调用间隔5-12s随机、音乐人签到间隔2-4s
  - 核心原则：避免固定时长、固定间隔、24/7连续播放等机器人特征

[用户指令: 播放任务独立于签到总控生命周期]
- 日期: 2026-11-17
- 场景: 用户指出签到总控退出不应导致后台播放停止
- 指令:
  - 签到总控只编排独立后台播放，退出不能取消播放；不把启动瞬间的首数当作整轮最终结果。
  - 独立播放工作进程为 `lib/playback-worker.js together|a3`；启动与身份记录为 `lib/playback-launcher.js`，保留任务锁与PID出生时间校验，避免重复启动。
  - A3仍严格私人FM完成后才随机播放；保留每日200首预算，跨日重新核验私人FM，失败退避后恢复。
  - 播放日志追加到 `/tmp/listen-loop.log` 与 `/tmp/a3-random-play.log`。
