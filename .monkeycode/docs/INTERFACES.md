# 接口契约

## 管理面板 HTTP

`GET /healthz` 返回 `{ "ok": true }`；首页和构建资源不含账号数据。其他请求走同源 `/control`。除登录外，管理请求都要携带有效的 HttpOnly 管理会话。非 GET/HEAD 请求需 `Content-Type: application/json`、`X-OK-Player: panel` 和合法来源，空操作也发送 `{}`。JSON 请求上限 4 KiB。不要把管理密钥或平台凭据放到 URL。

| 路径（省略 `/control`）     | 请求                                                                                        | 结果                                                                                         |
| --------------------------- | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `/login`、`/logout`         | POST，登录传 `secret`                                                                       | 设置或撤销管理会话，不操作平台账号                                                           |
| `/overview`                 | GET                                                                                         | 服务器时间、北京时间日期、各账号计划、账号摘要、排队位置、最近 60 条运行、后台状态和接口版本 |
| `/routes`                   | GET                                                                                         | 路径、模块名、说明和本地兼容标识，不转发业务请求                                             |
| `/schedule`                 | PUT，`enabled` 布尔值、`time` 24 小时制 `HH:mm`、`profile`、`accountId`、`pair`、`revision` | 保存每日计划，返回版本和下次运行时间；关闭时 `nextAt` 为 null                                |
| `/runs`                     | POST，`profile`、`mode`（`run` / `check`）、`accountIds`、`pair`                            | 202 和 `id` 仅表示已启动，并非任务完成                                                       |
| `/runs/:id`                 | GET                                                                                         | 运行详情、阶段状态、摘要、计数和时间                                                         |
| `/runs/:id/stop`            | POST                                                                                        | 取消当前总控和同批排队位置，不撤销已发出的请求                                               |
| `/workers/:kind/stop`       | POST，`kind` 为 `together` 或 `a3`                                                          | 总控空闲时停止已核对身份的独立播放进程                                                       |
| `/accounts/import`          | POST                                                                                        | 从固定服务器文件导入，核验通过后只补空位                                                     |
| `/accounts/:id/qr`          | POST                                                                                        | 返回 `ticket`、`expires`（毫秒时间戳）、`ttlMs`（剩余毫秒）和二维码图片，不返回平台 Cookie   |
| `/accounts/:id/sms`         | POST，`phone`、`countrycode`（区号默认字符串 86）                                           | 发送本人短信，返回 `ticket`、`ttlMs` 和 `resendMs`，时间单位毫秒                             |
| `/accounts/:id/sms/confirm` | POST，原号码和区号、`ticket`、`captcha`（4–8 位数字字符串）                                 | 平台验证后再核对身份，仅成功返回 `status: bound`                                             |
| `/accounts/:id/session`     | POST，`userId`、`cookie`、`ownAccount: true`                                                | 仅本人已授权登录信息，比对 UID 后绑定，不回传凭据                                            |
| `/accounts/:id/poll`        | POST，`ticket`                                                                              | `waiting`、`scanned`、`bound` 或 `expired`                                                   |
| `/accounts/:id/cancel`      | POST，`ticket`                                                                              | 仅撤销当前会话在该位置的二维码或短信票据                                                     |
| `/accounts/:id/verify`      | POST                                                                                        | 比对原账号身份并更新核验时间                                                                 |
| `/accounts/:id/tasks`       | GET，`group` 为 `musician`（默认）、`yunbei`、`vip` 或 `editor`                             | 本人绑定账号的只读任务清单，先核验身份，再串行查询该组固定接口                               |
| `/accounts/:id`             | DELETE                                                                                      | 解除本地绑定，不注销平台账号                                                                 |
| `/accounts/:id`             | PUT，`remark`                                                                               | 更新本地备注，最多 32 个字符，空字符串清除                                                   |
| `/runs?accountId=account4`  | GET                                                                                         | 按执行位置读取最近 60 条，省略时返回整体最近 60 条                                           |

`accounts` 包含 A3、A1、A2 及已绑定扩展位置。使用 `nextAccountId`（如 `account4`）进行新账号登录；核验身份前不创建空账号。`schedules` 列出各位置计划，`schedule` 为兼容旧客户端的 A3 计划。`queued` 只含当前手动批次尚未启动的账号位置，`historyAccountIds` 包括保留历史的已删除位置。历史按位置记录，旧位置重新绑定不会抹去过往记录。

- 手动 `accountIds` 为非空、去重的位置数组，定时 `accountId` 为一个位置；兼容旧请求，省略时默认 A3。`signin`、`basic`、`musician` 和 `rewards` 支持批量，`pair` 为空数组。批次返回首个运行编号，后续账号各自创建记录，未启动的账号不记作已运行。
- `full` 只选一个执行账号，另传 `pair` 为 [房主位置, 成员位置]，三人不得相同。旧完整请求不传搭档时默认 A1/A2。`together` 只启动一起听，执行账号同时是 `pair` 第一位，例如 `{"mode":"check","profile":"together","accountIds":["account4"],"pair":["account4","account1"]}`。

错误响应为 `{ "error": "…" }`。400 表示参数或格式不对，401 需重新登录，403 来源或请求格式不符，409 运行、二维码生成或身份冲突，422 账号或运行环境不满足要求，429 表示面板登录频率限制或上游明确限流。管理 API 和 HTML 禁止缓存；带哈希的构建资产可缓存。

概览中的 `accountsRevision` 标识当前绑定列表，新增、解绑或重启服务时变化。新版面板在登录、运行、保存计划、编辑备注、解绑时回传该值，旧选择返回 409，须刷新后重新确认。概览与计划响应始终包含 `revision`，旧数据库读取时从 0 开始。新面板保存时回传该值；如果其他窗口已更新，返回 409，旧草稿保留供重新确认。成功保存递增版本，定时运行写入当天名额不改变编辑版本。旧客户端可省略版本，但不具备防覆盖能力。二维码以服务端到期为准，前端使用 `ttlMs` 倒计时，不依赖浏览器时钟准确性。

短信及本人 CK 接口额外要求安全来源（HTTPS 或 localhost / 127.0.0.1 / ::1），显式配置的外部 API 也须 HTTPS 或回环地址。短信与二维码票据互不通用，绑定管理会话和账号位置；重登比对原 UID，各方式不能换号或重复绑定。短信最多验证 3 次，号码只保存摘要到进程内票据和频率计数，不写入账号文件。请求体不得写入反向代理或监控日志。面板及接口请求不自动重试；业务需额外验证时使用扫码。

### 歌手和作品选择

- `GET /control/artists?q=…`：按名字搜索，或用歌手 ID、网易云歌手主页查详情。用户 UID 和个人主页不是歌手 ID。只调用 `/cloudsearch`（`type=100`）或 `/artist/detail`，不访问输入的链接。
- `GET /control/artists/:id/songs?offset=0`：每页最多 30 首署名包含目标歌手的歌曲，返回名称、编号、歌手和专辑文字、下一页偏移。只调用 `/artist/songs`。两个接口都要求登录面板，但不使用绑定账号的凭据或调用播放接口。
- `overview.musicianSchedules` 为绑定账号的独立音乐人计划，`schedules` 仍为常规计划。保存时使用原 `PUT /control/schedule`，`profile: 'musician'` 选择音乐人计划；其他范围保存到常规计划。手动 `basic` 和 `musician` 都支持账号批次，`pair` 为空。

### 播放换号

- `solo` 使用一个执行账号，不传搭档或传空数组。例如 `{"profile":"solo","mode":"check","accountIds":["account6"],"pair":[]}`。只读核验不会切换进程。
- `solo` 和 `together` 手动执行时，替换同类播放需同时传最新 `accountsRevision` 和 `replaceWorker`，后者取概览中原播放的 `workers[].instance`。原实例已变化时不停止新实例。停止接口也支持传 `instance` 指定要停止的实例。
- 定时计划仅这两种模式可设置 `autoSwitch: true`，省略或 `false` 表示不主动接替。手动请求不接受 `autoSwitch`。换号会先校验所选角色、检查跨模式冲突、等待原进程退出，再启动新进程。另一模式占用目标账号时，需先手动停止或重新选择。

## 上游业务适配

下表 A1、A2、A3 是引擎内部角色（房主、成员、执行主账号），不限定面板中的同名编号。仅一起听不使用主账号角色。

`lib/ncm/routes.js` 根据 `backend-api/module` 文件生成目录，`daily_signin` 保留特殊路径。当前基线包含 461 个上游模块和 1 个本地兼容入口。目录不等于在线实测清单；`/musician/mission/visit/page` 是兼容模块，未加入每日流程。

| 上游路径                                                           | 账号和约束                                                                                                         |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `/login/qr/key`、`/login/qr/create`、`/login/qr/check`             | 本地生成二维码；800 失效、801 等待、802 已扫、803 确认后再核验身份                                                 |
| `/captcha/sent`、`/login/cellphone`                                | 发短信传 phone、ctcode；确认传 phone、countrycode、captcha。仅使用验证码分支，登录成功后调用身份核验。             |
| `/user/account`                                                    | 每个必需账号单独请求，对照 `profile.userId` 或 `data.profile.userId`                                               |
| `/daily_signin`                                                    | A3，`type: 1`。内置传输仅对该端点恢复上游 HTTP 400 包装的 `code: -2` 且 `msg: 重复签到` 结果，仍拒绝冲突的失败标志 |
| `/vip/sign`                                                        | A3，外层成功且 `signed === true`，并校验 `taskSign` 与 `checkinDetail`                                             |
| `/yunbei/sign`、`/vip/growthpoint/getall`、`/musician/sign`        | A3，其余三项签到；成长值领取不代表新版 VIP 任务全部完成                                                            |
| `/musician/cloudbean`、`/musician/tasks`、`/musician/tasks/new`    | A3，余额、周期任务、阶段任务。兼容层去除阶段接口路径尾部空格                                                       |
| `/musician/cloudbean/obtain`                                       | A3，使用 `userMissionId` 作为 `id` 并传 `period`，领取前保存意图                                                   |
| `/yunbei/info`、`/yunbei/task/list/v1`                             | A3，余额与平台广告进度。面板不调用 `/yunbei/task/finish/v1`                                                        |
| `/yunbei/tasks`、`/yunbei/task/finish`                             | A3，核验任务和 FM 进度；合格奖励传 `userTaskId` 及平台提供的有效 `depositCode`                                     |
| `/radio/fm/personal`、`/user/record`                               | A3，私人 FM 队列及只读周历史；接口路径与来源字段 `personal_fm` 不同                                                |
| `/listentogether/status`、`/listentogether/room/check`             | A1、A2 分别核验同一房间和成员，不允许 A3 加入                                                                      |
| `/listentogether/room/create`、`/listentogether/sync/list/command` | 执行模式，适配来源和列表格式；不在只读模式调用                                                                     |

默认服务通过工作线程调用本地模块。`createApi` 的超时默认 15000 ms，允许 1–120000 ms；传入 `PROJECT_API_URL` 或测试传输时采用 HTTP POST JSON，查询参数只有防缓存标识，不自动跟随重定向。通用业务成功要求明确返回码和无失败标志，HTTP 200 本身不是成功证明。

已知 HTTP 状态或业务返回码 `429` 统一转为不含上游正文的 `RateLimitError`。复合上游模块遇到限流不继续发后续子请求。总控中止本次后续阶段并保存中断状态；后台播放中止后不做自动恢复。二维码接口遇到限流返回 429，查询票据失效；前端停止轮询，不自动刷新二维码。没有根据不确定的提示文案猜测限制，也没有切换账号或其他绕过逻辑。

## 任务接口对照表

[上游文档（锁定版本）](https://github.com/MFC-Creations/NeteaseCloudMusicApi/blob/9140952dd469dbd3a8d1979fc3ea03bb3582eb9c/public/docs/home.md#L3916-L3958)与模块实现一起核对。任务由平台按账号、资格、日期返回，路径数不是任务数；这里不承诺所有账号都能读到完整活动列表。

| 范围       | 只读来源                                 | 自动执行边界                                                                                                                                                                                                                               |
| ---------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 音乐人     | `/musician/tasks`、`/musician/tasks/new` | `/musician/sign` 访问中心；有奖励的模式再核对周期与子阶段，按[奖励回执](专有概念/奖励回执.md)领取云豆                                                                                                                                      |
| 音乐人黑胶 | `/musician/vip/tasks`                    | `missionStatus=100` 表示任务完成，不证明权益到账；权益页手动操作                                                                                                                                                                           |
| 会员       | `/vip/tasks/v1`、`/vip/tasks`            | 新旧清单分开显示。签到阶段有打卡和 `/vip/growthpoint/getall`，不重复调用逐项成长值领取                                                                                                                                                     |
| 云贝       | `/yunbei/tasks`、`/yunbei/tasks/todo`    | 仅以全部任务判断奖励，待办可能重复，不直接调用 finish                                                                                                                                                                                      |
| 广告       | `/yunbei/task/list/v1`                   | 面板只读次数，不提交广告发放                                                                                                                                                                                                               |
| 图文笔记   | 平台任务名称和状态                       | [`/share/resource`](https://github.com/MFC-Creations/NeteaseCloudMusicApi/blob/9140952dd469dbd3a8d1979fc3ea03bb3582eb9c/public/docs/home.md#L859) 只支持文字与资源，模块仅传 `type/msg/id`。声音封面、头像、歌单封面不是笔记上传；请用 App |
| 云小编     | `/rep/ugc/user/get`、`/rep/ugc/user/vip` | 仅查看签到情况和一日会员进度；独立活动不加入每日总控，不自动签到、答题或兑换会员                                                                                                                                                           |

任务清单响应仅包括分区标题、脱敏名称、状态、说明与可选错误提示，不返回原始任务、账号 UID、奖励 ID、登录信息或上游错误正文。`ready` 是列表符合条件，不检查本地领取记录；`pending` 需要补充操作或证据；`sent` 为平台明确发放；`done` 只确认任务完成；`manual` 仅供查看。查询不写入业务状态。请求失败与空列表分开显示；限流中止后续请求。切换分类不在后台继续轮询。

## 命令行与服务

- `node daily-ctl.js [--profile=signin|basic|musician|rewards|full] [--check | --status | --help]`：默认完整执行。`--status` 不访问平台，仅解释最近快照；`--check` 查询平台但不写业务状态。使用同一 Linux 文件锁，帮助和状态查询也可能创建锁文件。
- `node listen-loop.js --check`、`node acct3-listen-0822.js --check`、`node a3-random-play.js --check` 分别只核验一起听、私人 FM 和随机历史。省略 `--check` 将实际执行，独立入口不代替总控的依赖编排。
- `PROJECT_STATE_DIR` 指定状态目录，`PROJECT_ACCOUNTS_FILE` 指定 CLI 账号文件。`DAILY_SETTLE_ATTEMPTS` 与 `DAILY_SETTLE_INTERVAL_MS` 默认分别为 6 和 25000，范围分别为 0–30 和 0–300000；`DAILY_STOP_AFTER_MINUTES` 只用于旧完整总控 CLI，并非面板计划开关。
- 业务 CLI 退出码：0 完成或跳过，2 待完成，1 失败，75 外层锁冲突，130 / 143 收到取消信号。服务监督脚本的锁冲突为 1。
- `bash start.sh` / `bash stop.sh` 管理 Compose。旧开发启动、同步与 watcher 见 `.monkeycode/docs/模块/服务同步.md`。

## 更新 API

子模块初始化仓库 `https://github.com/wyyqdg/NeteaseCloudMusicApi.git`；更新源 `https://github.com/MFC-Creations/NeteaseCloudMusicApi.git` 的 `main`。父仓库锁定具体提交，生产启动不会跟随上游自动升级。先检查路由文件、实际请求参数、接口文档和响应语义，再核对 `lib/ncm`、总控及账号调用点。同步修改契约测试与说明，运行 `npm run test:panel` 和 `npm run check:web`；变更依赖时遵循子模块的 pnpm 规范。
