# 接口契约

## 管理面板 HTTP

`GET /control/listening-lists` 返回当前已绑定账号的作品清单及清单版本、`accountsRevision`，不返回 UID 或登录信息。`PUT` 接收 `{accountsRevision, accountIds, revisions, operation, songs}`；`operation` 为 `append` 或 `replace`，`revisions` 为账号位置到各自清单版本的映射。每人最多 500 首，作品仅存 `{id,name,artists,album}`，额外字段丢弃；不接收音频文件。多账号分配在同一事务提交，任何版本冲突返回 409 且全批不写；未绑定账号或重复真实身份返回 422。所有请求需管理登录，写请求沿用同源和专用请求头保护；只为已授权会话放宽此路由的 JSON 上限至 512KB，其他路由仍为 4KB。清单按真实身份隔离，重新绑定其他身份不会读到前任清单，同身份换槽可恢复。移除账号不会销毁其历史清单，随私有数据目录备份及删除；清单本身不会启动播放、签到或调用上游。

`GET /healthz` 返回 `{ "ok": true }`；首页和构建资源不含账号数据。其他请求走同源 `/control`。除登录外，管理请求都要携带有效的 HttpOnly 管理会话。非 GET/HEAD 请求需 `Content-Type: application/json`、`X-OK-Player: panel` 和合法来源，空操作也发送 `{}`。JSON 请求上限 4 KiB。不要把管理密钥或平台凭据放到 URL。

| 路径（省略 `/control`）     | 请求                                                                                        | 结果                                                                                                                                   |
| --------------------------- | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `/login`、`/logout`         | POST，登录传 `secret`                                                                       | 设置或撤销管理会话，不操作平台账号                                                                                                     |
| `/overview`                 | GET                                                                                         | 服务器时间、北京时间日期、各账号计划、账号摘要、排队位置、最近 60 条运行、后台状态和接口版本                                           |
| `/routes`                   | GET                                                                                         | 路径、模块名、说明和本地兼容标识，不转发业务请求                                                                                       |
| `/schedule`                 | PUT，`enabled` 布尔值、`time` 24 小时制 `HH:mm`、`profile`、`accountId`、`pair`、`revision` | 保存每日计划，返回版本和下次运行时间；关闭时 `nextAt` 为 null                                                                          |
| `/runs`                     | POST，`profile`、`mode`（`run` / `check`）、`accountIds`、`pair`                            | 202 和 `id` 仅表示已启动，并非任务完成                                                                                                 |
| `/runs/:id`                 | GET                                                                                         | 运行详情、阶段状态、摘要、计数和时间                                                                                                   |
| `/runs/:id/stop`            | POST                                                                                        | 取消当前总控和同批排队位置，不撤销已发出的请求                                                                                         |
| `/workers/:id/stop`         | POST，`id` 为明确进程 ID，附 `instance`                                                     | 总控空闲时停止已核对身份的独立播放进程；支持 `solo-account6`、`together-account1-account4`、`queue-account6`，不隐式停止同类型其他实例 |
| `/accounts/import`          | POST                                                                                        | 从固定服务器文件导入，核验通过后只补空位                                                                                               |
| `/accounts/:id/qr`          | POST                                                                                        | 返回 `ticket`、`expires`（毫秒时间戳）、`ttlMs`（剩余毫秒）和二维码图片，不返回平台 Cookie                                             |
| `/accounts/:id/sms`         | POST，`phone`、`countrycode`（区号默认字符串 86）                                           | 发送本人短信，返回 `ticket`、`ttlMs` 和 `resendMs`，时间单位毫秒                                                                       |
| `/accounts/:id/sms/confirm` | POST，原号码和区号、`ticket`、`captcha`（4–8 位数字字符串）                                 | 平台验证后再核对身份，仅成功返回 `status: bound`                                                                                       |
| `/accounts/:id/session`     | POST，`userId`、`cookie`、`ownAccount: true`                                                | 仅本人已授权登录信息，比对 UID 后绑定，不回传凭据                                                                                      |
| `/accounts/:id/poll`        | POST，`ticket`                                                                              | `waiting`、`scanned`、`bound` 或 `expired`                                                                                             |
| `/accounts/:id/cancel`      | POST，`ticket`                                                                              | 仅撤销当前会话在该位置的二维码或短信票据                                                                                               |
| `/accounts/:id/verify`      | POST，面板带 `accountsRevision`，可选 `artist`（歌手 ID 字符串或网易云歌手主页）            | 核验账号并更新关联，返回 `verified`、`artistStatus` 和可选的 `artistIssue`                                                             |
| `/accounts/:id/tasks`       | GET，`group` 为 `musician`（默认）、`yunbei`、`vip` 或 `editor`                             | 本人绑定账号的只读任务清单，先核验身份，再串行查询该组固定接口                                                                         |
| `/accounts/:id`             | DELETE                                                                                      | 解除本地绑定，不注销平台账号                                                                                                           |
| `/accounts/:id`             | PUT，`remark`                                                                               | 更新本地备注，最多 32 个字符，空字符串清除                                                                                             |
| `/runs?accountId=account4`  | GET                                                                                         | 按执行位置读取最近 60 条，省略时返回整体最近 60 条                                                                                     |

`accounts` 为旧客户端保留 A3、A1、A2 的位置元数据，并附已绑定扩展位置。账号数和展示列表只取 `bound: true`，不存在三账号门槛。添加时默认选择编号最小的空位，也可直接使用 `nextAccountId`（如 `account4`）新增；身份核验通过前不创建账号。`schedules` 列出各位置计划，`schedule` 为兼容旧客户端的 A3 计划。`queued` 只含当前手动批次尚未启动的账号位置，`historyAccountIds` 包括保留历史的已删除位置。历史按位置记录，重新绑定不会抹去过往记录。 多个活跃后台进程的 `workers[].id` 分别为 `solo-account6` 或 `together-account1-account4`；`kind` 仅为兼容协议。停止应同时传唯一 `id` 和 `instance`，旧 kind 存在多个实例时拒绝歧义。

- 手动 `accountIds` 为非空、去重的位置数组，定时 `accountId` 为一个位置；兼容旧请求，省略时默认 A3。`signin`、`basic`、`musician`、`cloudbean`、`yunbei`、`growth` 、`rewards` 和 `solo` 支持批量，`pair` 为空数组。批次返回首个运行编号，后续账号各自创建记录，未启动的账号不记作已运行。
- `full` 只选一个执行账号，另传 `pair` 为 [房主位置, 成员位置]，三人不得相同。`full` 与 `together` 必须附 `target: {"artistId":123}`，目标歌手写入运行记录与计划，不接受未知字段或省略目标。旧完整请求不传搭档时默认 A1/A2。`together` 只启动一起听，执行账号同时是 `pair` 第一位，例如 `{"mode":"check","profile":"together","accountIds":["account4"],"pair":["account4","account1"],"target":{"artistId":123}}`。

错误响应为 `{ "error": "…" }`。400 表示参数或格式不对，401 需重新登录，403 来源或请求格式不符，409 运行、二维码生成或身份冲突，422 账号或运行环境不满足要求，429 表示面板登录频率限制或上游明确限流。管理 API 和 HTML 禁止缓存；带哈希的构建资产可缓存。

概览中的 `accountsRevision` 标识当前绑定列表，新增、解绑或重启服务时变化。新版面板在登录、运行、保存计划、编辑备注、解绑时回传该值，旧选择返回 409，须刷新后重新确认。概览与计划响应始终包含 `revision`，旧数据库读取时从 0 开始。新面板保存时回传该值；如果其他窗口已更新，返回 409，旧草稿保留供重新确认。成功保存递增版本，定时运行写入当天名额不改变编辑版本。旧客户端可省略版本，但不具备防覆盖能力。二维码以服务端到期为准，前端使用 `ttlMs` 倒计时，不依赖浏览器时钟准确性。

短信及本人 CK 接口额外要求安全来源（HTTPS 或 localhost / 127.0.0.1 / ::1），显式配置的外部 API 也须 HTTPS 或回环地址。短信与二维码票据互不通用，绑定管理会话和账号位置；重登比对原 UID，各方式不能换号或重复绑定。短信最多验证 3 次，号码只保存摘要到进程内票据和频率计数，不写入账号文件。请求体不得写入反向代理或监控日志。面板及接口请求不自动重试；业务需额外验证时使用扫码。

### 歌手和作品选择

- 扫码、短信或本人 CK 绑定和手动刷新都先查询 `/user/account`。从 `profile` 或 `data.profile` 核对 `userId`，若返回 `account.id` 也必须一致。未提供有效 `artistId` 时用同一账号的 `uid` 请求 `/user/detail`。手动刷新时，旧版路径返回 404、缺少资料对象或本人资料未附关联时才补查 `/user/detail/new`。不猜测歌手身份；限流、安全验证、账号不符均不继续尝试另一条接口。
- 用户详情必须返回匹配的 `profile.userId`。有歌手 ID 但缺名称，或手动刷新时，用 `/artist/detail` 查询公开资料，不带账号凭据。校验 `data.artist.id` 和返回的 `data.user.userId`，只提取名称与非负整数的歌曲、专辑、MV 数量。若没有直接关联 ID，内嵌的 `profile.artist.id`、`data.artist.id` 或 `artist.id` 只作为候选，必须由主页同时确认歌手 ID 和归属才能新增关联。已登录用户无需重新绑定，升级后点「刷新音乐人资料」即可。批量迁入旧账号时只核验身份，不批量拉取资料。
- 显式提交 `artist` 时必须带当前 `accountsRevision`。只从网易云歌手主页解析数字 ID，不请求粘贴的网址或保存链接。必须由 `data.user.userId` 确认主页归属且歌手 ID 一致，否则返回 422，不改写绑定。与角色选择、任务权限和播放清单无关。
- `artistStatus`：`linked` 已关联，`unlinked` 本人资料未附歌手 ID（不代表没有音乐人权限），`cached` 仅保留上次关联，`unavailable` 未取得可信资料。`artistSource` 为关联来源或本次尝试的资料接口，`artistIssue` 为脱敏的失败分类。旧记录可能没有这些字段。只读任务、定时执行和面板轮询不触发资料补查。
- `GET /control/artists?q=…`：按名字搜索，或用歌手 ID、网易云歌手主页查详情。用户 UID 和个人主页不是歌手 ID。只调用 `/cloudsearch`（`type=100`）或 `/artist/detail`，不访问输入的链接。
- `GET /control/artists/:id/songs?offset=0`：每页最多 30 首署名包含目标歌手的歌曲，返回名称、编号、歌手和专辑文字、下一页偏移。只调用 `/artist/songs`。两个接口都要求登录面板，但不使用绑定账号的凭据或调用播放接口。
- `overview.musicianSchedules` 为绑定账号的独立音乐人计划，`schedules` 仍为常规计划。保存时使用原 `PUT /control/schedule`，`profile: 'musician'` 选择音乐人计划；其他范围保存到常规计划。手动 `basic` 和 `musician` 都支持账号批次，`pair` 为空。

### 听众清单执行与独立计划

- 手动 `POST /control/runs` 传 `profile: 'queue'`、`mode: 'check' | 'run'`、非空 `accountIds`、空 `pair`、当前 `accountsRevision` 和 `listRevisions: {account6: 2}`。不接受客户端 `target`；先核对全部所选账号的清单版本，再从私有存储捕获各自的歌曲 ID 快照。旧版本返回 409，空清单返回 422。
- 只读模式仅核验账号和快照，不获取媒体、不上报、不启动 worker。执行模式启动独立 `queue-account6` worker；启动成功仍是待确认，不代表媒体完成。实例和 UID 租约阻止重叠播放。
- `PUT /control/schedule` 的 `profile: 'queue'` 使用独立计划键；概览 `queueSchedules` 返回绑定账号的清单计划。启用时从当前清单捕获快照，独立保存，不覆盖常规签到或音乐人计划。后续修改清单不改变旧计划；要采用新作品，应关闭并重新启用保存。与另外两类分别每天只调度一次，服务重启不重放已启动计划。
- worker 顺序处理清单一轮即退出，无循环和自动重试。不接受无权、下架、仅试听或畸形媒体。仅完整按实时速率处理后提交测得时长；必须收到 `/scrobble/v1` 明确的 PLV/PLD 成功标记，单独 `code: 200` 不算确认。完成不代表平台记账或奖励达标，不执行签到、领取或发布。
- `workers[].state` 仅公开固定阶段、脱敏原因和更新时间，按 `instance` 隔离。需平台验证、失效登录、限流、账号不符或状态保存失败时停止；部分阶段不再继续试其他接口。完成和退出后的状态仍可查看，不返回原始错误、Cookie 或媒体地址。

### 播放换号规则

- `solo` 使用一个执行账号，不传搭档或传空数组。例如 `{"profile":"solo","mode":"check","accountIds":["account6"],"pair":[]}`。只读核验不会切换进程。
- `solo` 和 `together` 手动执行时，替换同类播放需同时传最新 `accountsRevision` 和 `replaceWorker`，后者取概览中原播放的 `workers[].instance`。原实例已变化时不停止新实例。停止接口也支持传 `instance` 指定要停止的实例。
- 定时计划仅这两种模式可设置 `autoSwitch: true`，省略或 `false` 表示不主动接替。手动请求不接受 `autoSwitch`。换号会先校验所选角色、检查跨模式冲突、等待原进程退出，再启动新进程。另一模式占用目标账号时，需先手动停止或重新选择。

## 上游业务适配

下表 A1、A2、A3 是引擎内部角色（房主、成员、执行主账号），不限定面板中的同名编号。仅一起听不使用主账号角色。

`lib/ncm/routes.js` 根据 `backend-api/module` 文件生成目录，`daily_signin` 保留特殊路径。当前基线包含 461 个上游模块和 1 个本地兼容入口。目录不等于在线实测清单；`/musician/mission/visit/page` 是兼容模块，未加入每日流程。

`overview.apiMode` 表示实际调用方式：`builtin` 直接加载锁定的子模块，`external` 使用 `PROJECT_API_URL`，`custom` 表示注入的适配器。`apiVersion`、`routeCount` 和 `upstreamCount` 都来自**内置目录**；不探测外接服务版本，不返回外接地址。

| 上游路径                                                           | 账号和约束                                                                                                            |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| `/login/qr/key`、`/login/qr/create`、`/login/qr/check`             | 本地生成二维码；800 失效、801 等待、802 已扫、803 确认后再核验身份                                                    |
| `/captcha/sent`、`/login/cellphone`                                | 发短信传 phone、ctcode；确认传 phone、countrycode、captcha。仅使用验证码分支，登录成功后调用身份核验。                |
| `/user/account`                                                    | 每个必需账号单独请求，对照 `profile.userId` 或 `data.profile.userId`                                                  |
| `/daily_signin`                                                    | A3，`type: 1`。内置与外接 API 仅对该端点恢复 HTTP 400 包装的 `code: -2` 且 `msg: 重复签到` 结果，仍拒绝冲突的失败标志 |
| `/vip/sign`                                                        | A3，外层成功且 `signed === true`，并校验 `taskSign` 与 `checkinDetail`                                                |
| `/yunbei/sign`、`/vip/growthpoint/getall`、`/musician/sign`        | A3，其余三项签到；成长值领取不代表新版 VIP 任务全部完成                                                               |
| `/musician/cloudbean`、`/musician/tasks`、`/musician/tasks/new`    | A3，余额、周期任务、阶段任务。内置兼容层去除阶段接口路径尾部空格，外接 API 需自行适配                                 |
| `/musician/cloudbean/obtain`                                       | A3，使用 `userMissionId` 作为 `id` 并传 `period`；缺少有效周期不提交，领取前保存意图                                  |
| `/yunbei/info`、`/yunbei/task/list/v1`                             | A3，余额与平台广告进度。面板不调用 `/yunbei/task/finish/v1`                                                           |
| `/yunbei/tasks`、`/yunbei/task/finish`                             | A3，核验任务和 FM 进度；合格奖励传 `userTaskId` 及平台提供的有效 `depositCode`                                        |
| `/radio/fm/personal`、`/user/record`                               | A3，私人 FM 队列及只读周历史；接口路径与来源字段 `personal_fm` 不同                                                   |
| `/listentogether/status`、`/listentogether/room/check`             | A1、A2 分别核验同一房间和成员，不允许 A3 加入                                                                         |
| `/listentogether/room/create`、`/listentogether/sync/list/command` | 执行模式，适配来源和列表格式；不在只读模式调用                                                                        |

默认服务通过工作线程调用本地模块。`createApi` 的超时默认 15000 ms，允许 1–120000 ms；传入 `PROJECT_API_URL` 或测试传输时采用 HTTP POST JSON，查询参数只有防缓存标识，不自动跟随重定向。通用业务成功要求明确返回码和无失败标志，HTTP 200 本身不是成功证明。

已知 HTTP 状态或业务返回码 `429` 统一转为不含上游正文的 `RateLimitError`。复合上游模块遇到限流不继续发后续子请求。总控中止本次后续阶段并保存中断状态；后台播放中止后不做自动恢复。二维码接口遇到限流返回 429，查询票据失效；前端停止轮询，不自动刷新二维码。没有根据不确定的提示文案猜测限制，也没有切换账号或其他绕过逻辑。

平台要求安全验证（`-460`）时，总控中止本次批次，不再尝试其他账号。内置复合模块也停止后续子请求；外接服务的内部请求不受面板控制。会员清单此时不回退旧版。账号接口同时返回 `account.id` 和 `profile.userId` 时须一致。音乐人及云贝清单、任务或子阶段明确带有 `userId` 时也要与所选账号一致；不一致不展示、不提交领取。没有该字段时，只能依靠已核验的登录身份及请求上下文。

## 任务接口对照表

**新版会员路径以服务实际注册为准。** [上游说明](https://github.com/MFC-Creations/NeteaseCloudMusicApi/blob/9140952dd469dbd3a8d1979fc3ea03bb3582eb9c/public/docs/home.md#L5628-L5636)写的是 `/vip/task/v1`，但 [路由生成规则](https://github.com/MFC-Creations/NeteaseCloudMusicApi/blob/9140952dd469dbd3a8d1979fc3ea03bb3582eb9c/server.js#L68-L90) 将 [vip_tasks_v1.js](https://github.com/MFC-Creations/NeteaseCloudMusicApi/blob/9140952dd469dbd3a8d1979fc3ea03bb3582eb9c/module/vip_tasks_v1.js) 注册为 `/vip/tasks/v1`。面板调用后者；外接服务也应核对它实际提供的路由，不要只按文档示例配置代理。

[上游文档（锁定版本）](https://github.com/MFC-Creations/NeteaseCloudMusicApi/blob/9140952dd469dbd3a8d1979fc3ea03bb3582eb9c/public/docs/home.md#L3916-L3958)与模块实现一起核对。任务由平台按账号、资格、日期返回，路径数不是任务数；这里不承诺所有账号都能读到完整活动列表。

| 范围       | 只读来源                                 | 自动执行边界                                                                                                                                                                                                                                  |
| ---------- | ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 音乐人     | `/musician/tasks`、`/musician/tasks/new` | `/musician/sign` 访问中心；有奖励的模式再核对周期与子阶段，按[奖励回执](专有概念/奖励回执.md)领取云豆                                                                                                                                         |
| 音乐人黑胶 | `/musician/vip/tasks`                    | 查询 `hasOpen`、`canOpen` 与 `furtherTask.children` 任务树，兼容列表。`missionStatus=100` 表示任务完成，不证明权益到账                                                                                                                        |
| 会员       | `/vip/tasks/v1`、`/vip/tasks`            | 新版的 `id` 取自当前已核验身份。读取 `data` 数组的 `basicMissionDTO`、`schemaContent.taskTitle` 和当前阶段，或 `userMissionProgressList`。无可读任务时才回退到 `taskList[].taskItems[].currentInfo`，不重复显示两套列表。只读查询不领取成长值 |
| 云贝       | `/yunbei/tasks`、`/yunbei/tasks/todo`    | 仅以全部任务判断奖励，待办可能重复，不直接调用 finish                                                                                                                                                                                         |
| 广告       | `/yunbei/task/list/v1`                   | 面板只读次数及可用的今日累计和单次云贝数，不提交广告发放                                                                                                                                                                                      |
| 图文笔记   | 平台任务名称和状态                       | [`/share/resource`](https://github.com/MFC-Creations/NeteaseCloudMusicApi/blob/9140952dd469dbd3a8d1979fc3ea03bb3582eb9c/public/docs/home.md#L859) 只支持文字与资源，模块仅传 `type/msg/id`。声音封面、头像、歌单封面不是笔记上传；请用 App    |
| 云小编     | `/rep/ugc/user/get`、`/rep/ugc/user/vip` | 仅查看签到情况和一日会员进度；独立活动不加入每日总控，不自动签到、答题或兑换会员                                                                                                                                                              |

任务清单返回分区标题、来源 `route`、可选结构摘要 `shape`（仅白名单结构和条数）、分区提示 `note` 与错误 `issue`。行含脱敏名称、状态、说明，按可用字段补充 `requirement`、`progress`、`reward`、`hint`。不返回原始任务、账号 UID、奖励 ID、登录信息或上游错误正文。`ready` 是列表符合条件，不检查本地领取记录；`pending` 仍需核实；`sent` 为平台标记已领或已发放；`done` 只确认任务完成；`client` 为未达标的 App 任务；`covered` 仅表示主任务已领取，不推断子阶段独立发放；`manual` 仅供查看。

清单本身不触发领取。确认后另行 `POST /control/runs`，传 `profile: 'cloudbean'`、`'yunbei'` 或 `'growth'`、`mode: 'run'`、单个所选账号的 `accountIds`、空 `pair` 和当前 `accountsRevision`。云豆、云贝重新读取该账号本类全部任务，沿用同一份防重回执。成长值只向 `/vip/growthpoint/getall` 请求领取，由平台核定，复用当天签到阶段的成长值回执。三种范围均不提交签到、广告或播放，也可用于 `PUT /control/schedule` 的常规计划，不占独立音乐人计划。

查询不写入业务状态。未知名称的会员条目合并为数量提示，失败与空清单分开显示。会员清单或子项明确返回的用户 ID 必须与当前核验身份一致，不一致时整份结果作废且不尝试旧版。登录失效、需要安全验证或限流时中止后续请求。切换分类不在后台继续轮询。

## 命令行与服务

- `node daily-ctl.js --accounts=account6,account1 --profile=basic [--check|--run]`：批量处理明确选择的账号，默认只读；`--accounts=account6 --status` 仅读取对应身份的快照。`full` 必须是单一主账号，另传 `--pair=account4,account1 --artist=123`。所有账号先核验，通过后才逐个执行。
- `node playback-ctl.js --account=account6 --mode=private-fm --check` 核验所选账号的私人 FM，`--mode=random` 核验该账号的历史和预算。账号与模式均必填；默认只读，`--check` 与 `--run` 互斥，只有 `--run` 才实际执行。独立入口不代替总控的依赖编排，单独随机模式不会补做 FM 前置步骤。
- `node listen-loop.js --host=account6 --member=account1 --artist=123 [--check|--run]`：显式选择房主、成员和目标歌手，默认只读，只有 `--run` 实际执行。根目录 `playback-leases/` 中的 UID 文件锁阻止不同入口同时占用一个身份，房间状态隔离在 `rooms/<房主UID>-<成员UID>/`。
- `lib/solo-playback.js` 的 `runSolo(mode, { account, ...options })` 显式接收已核验账号。新独立播放 CLI 与面板共用按 UID 选择账本的规则：旧根快照的主账号 UID 一致时复用根账本，否则使用 `profiles/<uid>/`；存在归属不明的旧根播放账本时，随机 CLI 拒绝自动创建空账本。保留旧 `a3-*.json`、`a3-playback.lock` 和 worker `kind: a3` 以识别旧进程、预算及锁，这些兼容名称不限制所选账号。
- `PROJECT_STATE_DIR` 指定状态目录，`PROJECT_ACCOUNTS_FILE` 指定 CLI 账号文件。`DAILY_SETTLE_ATTEMPTS` 与 `DAILY_SETTLE_INTERVAL_MS` 默认分别为 6 和 25000，范围分别为 0–30 和 0–300000；`DAILY_STOP_AFTER_MINUTES` 只用于旧完整总控 CLI，并非面板计划开关。
- 业务 CLI 退出码：0 完成或跳过，2 待完成，1 失败，75 外层锁冲突，130 / 143 收到取消信号。服务监督脚本的锁冲突为 1。
- `bash start.sh` / `bash stop.sh` 管理 Compose。旧开发启动、同步与 watcher 见 `docs/模块/服务同步.md`。

## 更新 API

子模块初始化仓库 `https://github.com/wyyqdg/NeteaseCloudMusicApi.git`；更新源 `https://github.com/MFC-Creations/NeteaseCloudMusicApi.git` 的 `main`。父仓库锁定具体提交，生产启动不会跟随上游自动升级。先检查路由文件、实际请求参数、接口文档和响应语义，再核对 `lib/ncm`、总控及账号调用点。同步修改契约测试与说明，运行 `npm run test:panel` 和 `npm run check:web`；变更依赖时遵循子模块的 pnpm 规范。
