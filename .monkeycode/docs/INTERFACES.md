# 接口契约

## 总控 CLI

从当前工作区运行 `node daily-ctl.js [--check | --status | --help]`，业务参数最多一个。

| 模式       | API 与业务状态                                                         |
| ---------- | ---------------------------------------------------------------------- |
| 无参数     | 验证三个账号；执行 a3 签到、成长值及满足条件的奖励领取，逐阶段写快照   |
| `--check`  | 请求真实查询 API；签到和领取作为待办核验，保留签到标记、快照和回执文件 |
| `--status` | 只解释既有快照，不加载账号、不请求 API；缺失或旧日快照返回 `pending`   |
| `--help`   | 输出用法，不请求 API                                                   |

所有模式均先进入 `runCli` 总控锁流程，可能创建状态目录中的 `runtime/daily-ctl.lock`。`--lock-held` 是内部交接参数，须验证继承 FD 实际持有该文件的 `flock` 写锁；用户不得把它作为绕过锁的选项。

## 播放 CLI 与配置作用域

| 入口                        | 模式与账号        |
| --------------------------- | ----------------- |
| `node listen-loop.js`       | `together`，a1/a2 |
| `node acct3-listen-0822.js` | `private-fm`，a3  |
| `node a3-random-play.js`    | `random`，a3      |

三个入口使用 `runCli`，均不传 `lockName`，不获得总控文件锁。它们未解析业务参数，包括 `--help`；运行 CLI 会进行真实只读 API 核验。作为模块导入只导出 `checkPlayback`，没有登录配置读取、网络或启动副作用。

| 配置                       | 总控 CLI                             | 三个独立播放 CLI                            |
| -------------------------- | ------------------------------------ | ------------------------------------------- |
| `PROJECT_API_URL`          | 支持，默认 `http://127.0.0.1:3000`   | 支持，使用同一 `createApi` 默认值           |
| `PROJECT_STATE_DIR`        | 支持，默认 `当前工作区/.monkeycode/` | 未读取，随机核验仍使用默认状态目录          |
| `PROJECT_ACCOUNTS_FILE`    | 支持，默认 `当前工作区/accounts.js`  | 未读取，仍调用默认 `loadAccounts()`         |
| `createApi({ timeoutMs })` | 编程选项，默认 15000 ms              | 各入口显式传 15000 ms；没有对应超时环境变量 |

库调用 `runDaily` 的状态目录取 `stateDir` 选项或默认目录；未注入 `accounts` 时，该函数读取 `PROJECT_ACCOUNTS_FILE`。`PROJECT_STATE_DIR` 的读取位置是总控 CLI 入口。

`PROJECT_*` 不修改 frontend / musician 的固定 backend 目标。服务端口使用独立的 `SERVICE_*` 配置。

本地账号配置的已知契约为 CommonJS 导出的 `accounts` 数组，包含唯一 `account1` / `account2` / `account3`、正安全整数 UID 和非空 cookie；UID 要与服务端资料一致且三个账号互异。本文仅说明结构，真实配置和忽略规则由账号所有者维护。

## 可注入接口

| 导出                              | 调用契约                                                                                                       |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `runDaily(options)`               | 接受 `accounts` 数组、`api`、`stateDir`、`now`、`signal`、`readOnly`、`playback`、`log`；函数自身不获得 CLI 锁 |
| `checkPlayback(mode, options)`    | `mode` 为三个核验模式；接收已核验的账号 map、`api`、`stateDir`、`now`、`signal`；异常转换成失败结果            |
| `verifyPlaybackAccounts(options)` | 接受账号数组、`accountIds`、`api`、`signal`，复用运行时 UID 核验，返回账号 map                                 |
| `createApi(options)`              | 接收 `baseUrl`、`fetchImpl`、`signal`、`timeoutMs`，返回 `api(endpoint, parameters)`                           |

注入传输由调用方绑定超时及取消。`createApi` 超时范围为整数 `1..120000` ms；API 地址须为无凭据、查询串和 fragment 的 HTTP(S) 地址，允许部署路径前缀。端点必须为独立路径，参数统一放 POST JSON body，包含账号 cookie；错误输出隔离参数和原始传输异常。

结果结构为 `{ status, message, details }`。结果和日志会包含业务任务 ID、账号 UID 或金额，分享前须脱敏；cookie 与原始响应不应作为结果输出。

## 根调用的业务端点

后端动态 API 已移除全局两分钟响应缓存，并返回 `Cache-Control: no-store`。身份、任务进度和领取请求每次进入实际路由，覆盖 POST body、query 和 Cookie header 三种账号传参方式。静态资源沿用 Express 静态服务策略。修改后端后须重启原实例才能生效。

根 `createApi` 仍携带唯一 `_nocache` 查询参数，兼容尚未更新的旧后端；业务参数及 cookie 保持放在 POST JSON body。新后端正确性已通过同一固定 URL、无 `_nocache` 的三账号连续身份核验验证。

下表描述代码在真实执行时调用的端点。所有调用均携带对应账号 cookie，真实结果以运行日志和快照为准。

| 端点                         | 账号、参数和用途                                                      |
| ---------------------------- | --------------------------------------------------------------------- |
| `/user/account`              | 所选账号；校验 `profile.userId` 或 `data.profile.userId`              |
| `/daily_signin`              | a3；`type: 1`                                                         |
| `/vip/sign`                  | a3；外层成功、`signed === true`、`taskSign` 和 `checkinDetail` 均成功 |
| `/yunbei/sign`               | a3；云贝签到                                                          |
| `/vip/growthpoint/getall`    | a3；一键成长值                                                        |
| `/musician/sign`             | a3；音乐人签到                                                        |
| `/musician/cloudbean`        | a3；读取 `data.cloudBean`，记录前后余额                               |
| `/musician/tasks`            | a3；读取周期任务 `data.list`                                          |
| `/musician/tasks/new`        | a3；读取阶段任务 `data.list` 及 `userStageTargetList`                 |
| `/musician/cloudbean/obtain` | a3；`id: <USER_MISSION_ID>`、`period: 0 或 1`，条件领取               |
| `/yunbei/task/list/v1`       | a3；仅读取官方广告 `data.times`                                       |
| `/yunbei/info`               | a3；读取 `userPoint.balance`                                          |
| `/yunbei/tasks`              | a3；任务完成、奖励发放及 FM 进度；FM 完成后再次独立核验奖励           |
| `/yunbei/task/finish`        | a3；`userTaskId: <USER_TASK_ID>`，领取已完成的每日任务奖励            |
| `/listentogether/status`     | a1/a2 分别查询房间及成员                                              |
| `/listentogether/room/check` | a1/a2 分别传 `roomId: <ROOM_ID>`，核验同一房间                        |
| `/user/record`               | a3；`uid: <A3_UID>`、`type: 1`，读取最近一周 `weekData`               |

`/yunbei/task/finish` 的后端路由映射到积分领取 `/api/usertool/task/point/receive`，与广告 finish 分开解释。音乐人领取的 `id` 映射到 `userMissionId`，阶段任务使用子阶段 ID；`period: 0` 保留永久周期。

通用成功判断要求明确 `code: 200` 或合法整数字符串 `"200"`，并检查外层 / 内层失败标志及内部返回码。签到只特许 `code: -2` 且 `msg: "重复签到"`；`1000` 和其他错误码保留失败。

相关路由：`当前工作区/backend-api/module/vip_sign.js`、`当前工作区/backend-api/module/musician_cloudbean_obtain.js`、`当前工作区/backend-api/module/yunbei_task_finish.js`。新音乐人路由 `当前工作区/backend-api/module/musician_tasks_new.js:7` 的上游路径字符串含尾随空格；真实上游兼容性尚待单独验证，该路由保持原样。

## 服务 CLI

| 入口                                      | 接受参数                                                                                        |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `bash start.sh`                           | `[backend frontend musician] [--watcher] [--ack-dependencies]`；无角色时默认 backend / frontend |
| `bash stop.sh`                            | 无参数，停止所属控制器、服务和可验证后代                                                        |
| `bash auto-update-backend-api.sh`         | `[--check]`；检查会 fetch 专用 ref，实际应用只允许快进                                          |
| `bash auto-update-backend-api-watcher.sh` | 无参数；周期、轮数、整轮超时通过环境变量配置                                                    |

服务脚本未实现 `--help`。内部 `serve` / `lock-holder` 入口用于监督器和锁交接，不作为用户启动接口。详细配置范围见 `当前工作区/.monkeycode/docs/模块/服务同步.md`。

## 退出码

| 代码          | 范围与含义                                                              |
| ------------- | ----------------------------------------------------------------------- |
| `0`           | 业务结果 `completed` / `skipped`；服务命令成功                          |
| `2`           | 业务结果 `pending`                                                      |
| `1`           | 业务或服务失败；服务 `BUSY_LOCK`；有限 watcher 任一轮失败后最终保留失败 |
| `75`          | 总控非阻塞文件锁冲突                                                    |
| `130` / `143` | CLI 收到 SIGINT / SIGTERM 并取消；覆盖普通结果退出码                    |

库级 `checkPlayback` 遇取消返回 `failed`，CLI 信号处理层仍使用 `130` / `143`；北京跨日中断属于失败。完整判据见 `当前工作区/.monkeycode/docs/专有概念/完成证据.md`。
