# 接口契约

## 管理面板 HTTP

`GET /healthz` 返回 `{ "ok": true }`；首页和构建资源不含账号数据。其他请求走同源 `/control`。除登录外，管理请求都要携带有效的 HttpOnly 管理会话。非 GET/HEAD 请求需 `Content-Type: application/json`、`X-OK-Player: panel` 和合法来源，空操作也发送 `{}`。JSON 请求上限 4 KiB。不要把管理密钥或平台凭据放到 URL。

| 路径（省略 `/control`） | 请求                                                                        | 结果                                                                                       |
| ----------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `/login`、`/logout`     | POST，登录传 `secret`                                                       | 设置或撤销管理会话，不操作平台账号                                                         |
| `/overview`             | GET                                                                         | 服务器时间、北京时间日期、计划、账号摘要、最近 60 条运行、后台状态和接口版本               |
| `/routes`               | GET                                                                         | 路径、模块名、说明和本地兼容标识，不转发业务请求                                           |
| `/schedule`             | PUT，`enabled` 布尔值、`time` 24 小时制 `HH:mm`、`profile`，可选 `revision` | 保存每日计划，返回版本和下次运行时间；关闭时 `nextAt` 为 null                              |
| `/runs`                 | POST，`profile` 和 `mode`（`run` / `check`）                                | 202 和 `id` 仅表示已启动，并非任务完成                                                     |
| `/runs/:id`             | GET                                                                         | 运行详情、阶段状态、摘要、计数和时间                                                       |
| `/runs/:id/stop`        | POST                                                                        | 仅取消对应总控，不撤销已发出的请求                                                         |
| `/workers/:kind/stop`   | POST，`kind` 为 `together` 或 `a3`                                          | 总控空闲时停止已核对身份的独立播放进程                                                     |
| `/accounts/import`      | POST                                                                        | 从固定服务器文件导入，核验通过后只补空位                                                   |
| `/accounts/:id/qr`      | POST                                                                        | 返回 `ticket`、`expires`（毫秒时间戳）、`ttlMs`（剩余毫秒）和二维码图片，不返回平台 Cookie |
| `/accounts/:id/poll`    | POST，`ticket`                                                              | `waiting`、`scanned`、`bound` 或 `expired`                                                 |
| `/accounts/:id/cancel`  | POST，`ticket`                                                              | 仅撤销当前会话在该位置的票据                                                               |
| `/accounts/:id/verify`  | POST                                                                        | 比对原账号身份并更新核验时间                                                               |
| `/accounts/:id`         | DELETE                                                                      | 解除本地绑定，不注销平台账号                                                               |

账号位置为 `account1`、`account2`、`account3`；范围为 `signin`、`rewards`、`full`。错误响应为 `{ "error": "…" }`。400 表示参数或格式不对，401 需重新登录，403 来源或请求格式不符，409 运行、二维码生成或身份冲突，422 账号或运行环境不满足要求，429 表示面板登录频率限制或上游明确限流。管理 API 和 HTML 禁止缓存；带哈希的构建资产可缓存。

概览与计划响应始终包含 `revision`，旧数据库读取时从 0 开始。新面板保存时回传该值；如果其他窗口已更新，返回 409，旧草稿保留供重新确认。成功保存递增版本，定时运行写入当天名额不改变编辑版本。旧客户端可省略版本，但不具备防覆盖能力。二维码以服务端到期为准，前端使用 `ttlMs` 倒计时，不依赖浏览器时钟准确性。

## 上游业务适配

`lib/ncm/routes.js` 根据 `backend-api/module` 文件生成目录，`daily_signin` 保留特殊路径。当前基线包含 461 个上游模块和 1 个本地兼容入口。目录不等于在线实测清单；`/musician/mission/visit/page` 是兼容模块，未加入每日流程。

| 上游路径                                                           | 账号和约束                                                                                                         |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `/login/qr/key`、`/login/qr/create`、`/login/qr/check`             | 本地生成二维码；800 失效、801 等待、802 已扫、803 确认后再核验身份                                                 |
| `/user/account`                                                    | 每个必需账号单独请求，对照 `profile.userId` 或 `data.profile.userId`                                               |
| `/daily_signin`                                                    | A3，`type: 1`。内置传输仅对该端点恢复上游 HTTP 400 包装的 `code: -2` 且 `msg: 重复签到` 结果，仍拒绝冲突的失败标志 |
| `/vip/sign`                                                        | A3，外层成功且 `signed === true`，并校验 `taskSign` 与 `checkinDetail`                                             |
| `/yunbei/sign`、`/vip/growthpoint/getall`、`/musician/sign`        | A3，其余三项签到；成长值领取不代表新版 VIP 任务全部完成                                                            |
| `/musician/cloudbean`、`/musician/tasks`、`/musician/tasks/new`    | A3，余额、周期任务、阶段任务。兼容层去除阶段接口路径尾部空格                                                       |
| `/musician/cloudbean/obtain`                                       | A3，使用 `userMissionId` 作为 `id` 并传 `period`，领取前保存意图                                                   |
| `/yunbei/info`、`/yunbei/task/list/v1`                             | A3，余额与平台广告进度。面板不调用 `/yunbei/task/finish/v1`                                                        |
| `/yunbei/tasks`、`/yunbei/task/finish`                             | A3，核验任务和 FM 进度；仅对满足条件的奖励传 `userTaskId`                                                          |
| `/radio/fm/personal`、`/user/record`                               | A3，私人 FM 队列及只读周历史；接口路径与来源字段 `personal_fm` 不同                                                |
| `/listentogether/status`、`/listentogether/room/check`             | A1、A2 分别核验同一房间和成员，不允许 A3 加入                                                                      |
| `/listentogether/room/create`、`/listentogether/sync/list/command` | 执行模式，适配来源和列表格式；不在只读模式调用                                                                     |

默认服务通过工作线程调用本地模块。`createApi` 的超时默认 15000 ms，允许 1–120000 ms；传入 `PROJECT_API_URL` 或测试传输时采用 HTTP POST JSON，查询参数只有防缓存标识，不自动跟随重定向。通用业务成功要求明确返回码和无失败标志，HTTP 200 本身不是成功证明。

已知 HTTP 状态或业务返回码 `429` 统一转为不含上游正文的 `RateLimitError`。复合上游模块遇到限流不继续发后续子请求。总控中止本次后续阶段并保存中断状态；后台播放中止后不做自动恢复。二维码接口遇到限流返回 429，查询票据失效；前端停止轮询，不自动刷新二维码。没有根据不确定的提示文案猜测限制，也没有切换账号或其他绕过逻辑。

## 命令行与服务

- `node daily-ctl.js [--profile=signin|rewards|full] [--check | --status | --help]`：默认完整执行。`--status` 不访问平台，仅解释最近快照；`--check` 查询平台但不写业务状态。使用同一 Linux 文件锁，帮助和状态查询也可能创建锁文件。
- `node listen-loop.js --check`、`node acct3-listen-0822.js --check`、`node a3-random-play.js --check` 分别只核验一起听、私人 FM 和随机历史。省略 `--check` 将实际执行，独立入口不代替总控的依赖编排。
- `PROJECT_STATE_DIR` 指定状态目录，`PROJECT_ACCOUNTS_FILE` 指定 CLI 账号文件。`DAILY_SETTLE_ATTEMPTS` 与 `DAILY_SETTLE_INTERVAL_MS` 默认分别为 6 和 25000，范围分别为 0–30 和 0–300000；`DAILY_STOP_AFTER_MINUTES` 只用于旧完整总控 CLI，并非面板计划开关。
- 业务 CLI 退出码：0 完成或跳过，2 待完成，1 失败，75 外层锁冲突，130 / 143 收到取消信号。服务监督脚本的锁冲突为 1。
- `bash start.sh` / `bash stop.sh` 管理 Compose。旧开发启动、同步与 watcher 见 `.monkeycode/docs/模块/服务同步.md`。

## 更新 API

子模块初始化仓库 `https://github.com/wyyqdg/NeteaseCloudMusicApi.git`；更新源 `https://github.com/MFC-Creations/NeteaseCloudMusicApi.git` 的 `main`。父仓库锁定具体提交，生产启动不会跟随上游自动升级。先检查路由文件、实际请求参数、接口文档和响应语义，再核对 `lib/ncm`、总控及账号调用点。同步修改契约测试与说明，运行 `npm run test:panel` 和 `npm run check:web`；变更依赖时遵循子模块的 pnpm 规范。
