# NCM 三账号每日总控与状态核验

项目负责 a3 签到与奖励领取、a1/a2 一起听、a3 独立私人 FM 与随机播放，以及 API 配套服务的显式生命周期管理。总控和三个播放 CLI 的默认模式会执行有副作用的任务；`--check` 才是业务只读核验模式。媒体由已安装的 `ffmpeg-static` 实时解码到 null 输出，不连接本地扬声器，也不代表远端设备可听见声音。

## 账号与执行顺序

| 账号            | 总控职责                                                    |
| --------------- | ----------------------------------------------------------- |
| a1 / `account1` | 身份核验、创建全新一起听房间、与 a2 同曲解码及上报          |
| a2 / `account2` | 身份核验、加入 a1 的同一个新房间、独立取流及上报            |
| a3 / `account3` | 唯一签到账号；音乐人、云贝、广告任务领取及独立 FM、随机播放 |

a3 保持独立，不创建或加入一起听房间。总控先串行执行：

`signin -> musician-rewards -> advertisements -> yunbei-rewards`

随后并行运行 a1/a2 的 `together` 与 a3 的串行分支 `private-fm -> yunbei-rewards-after-fm -> random`，最终等待两条分支结束。仅当 FM 服务端任务明确完成，才执行后置云贝阶段和随机播放；FM 为 `pending` / `failed` 时，随机阶段只记录依赖状态。普通阶段失败会保留结果并继续后续独立阶段；跨日、取消和总控状态写入失败会终止本轮。独立随机 CLI 直接运行随机模式，不替调用者执行 FM 前置阶段。

## 命令与副作用

以下是运行契约说明，真实执行结果以当日快照和运行日志为准。

| 命令                                | 实际行为                                                                                                          |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `node daily-ctl.js --help`          | 输出用法；进入总控锁流程，可能创建锁目录和锁文件                                                                  |
| `node daily-ctl.js --status`        | 读取已有快照，缺失或旧日快照为待完成；不请求 API，锁流程仍可能写文件                                              |
| `node daily-ctl.js --check`         | 查询真实身份、任务、余额及播放状态 API；保持签到标记、业务快照和领取回执原样，锁流程仍可能写文件                  |
| `node daily-ctl.js`                 | 执行 a3 签到、成长值及奖励领取、广告任务 finish 请求和三个播放阶段，持久化逐项结果、领取意图、播放账本和总控快照  |
| `node listen-loop.js`               | a1/a2 清理旧房间、创建并加入同一个新房间，同曲取流解码，发送列表、播放控制、心跳及 scrobble，结束时尝试关闭新房间 |
| `node acct3-listen-0822.js`         | a3 独立读取 FM 队列、解码完整媒体并上报，每曲后重新核验官方 FM 任务进度                                           |
| `node a3-random-play.js`            | a3 从私人 FM 队列筛选账本未记录的新歌，完整解码及上报后更新每日计数和歌曲账本                                     |
| `node listen-loop.js --check`       | 只读核验 a1/a2 身份、房间和成员；不据此宣告完整媒体完成                                                           |
| `node acct3-listen-0822.js --check` | 只读核验 a3 身份和官方 FM 任务秒数、目标                                                                          |
| `node a3-random-play.js --check`    | 只读核验 a3 身份、最近一周历史及播放账本；不据此宣告完整媒体完成                                                  |

三个播放 CLI 只接受无参数或单个 `--check`，不支持 `--help`、`--status`，未知参数返回失败。总控接受无参数或单个 `--help`、`--status`、`--check`。`--lock-held` 是验证继承文件锁的内部交接参数，不是手动运行选项。默认执行在前台等待媒体子进程，可持续数小时。

业务 CLI 退出码：`0` 完成或跳过，`2` 待完成，`1` 失败，`130` / `143` 取消。总控和三个播放 CLI 默认执行的外层 `flock` 锁冲突返回 `75`；总控内部一起听锁冲突、随机账本锁冲突记录为 `pending`。三个独立播放 CLI 的 `--check` 不获取外层任务锁，也不写播放账本；总控的 `--check` 仍会进入总控锁流程。只读核验发现同名播放 CLI 进程时可返回 `pending`。服务脚本失败及锁冲突返回 `1`。

## 播放执行与媒体证据

- a1/a2 使用 `lib/together-playback.js`：分页读取歌手 **大好人（98481840）** 的全部歌曲，每页 100 首并去重，再从完整曲库随机选曲，单轮最多 300 次，可重复选中同一首。先观察并结束双方旧房间，由 a1 创建不同于旧 ID 的全新房间，a2 加入；旧房间 ID 重复或返回 `ALREADY_IN_ROOM` 时最多尝试 5 次，重试间隔 60 秒。双方状态必须指向同一新房间，成员必须恰好为 a1/a2，排除 a3。
- 每曲由 a1/a2 **各自的 cookie** 分别请求 `/song/url`，并同时解码各自取得的完整媒体 URL；不共用一个账号的授权流。列表、`GOTO` 播放控制和每 15 秒心跳配合房间运行，心跳进度来自各自解码进度，单位为毫秒。双方均完整解码才计为一首双账号完成，各自完成后以实测秒数调用 `/scrobble/v1`，并核对该路由明确的成功回执。媒体或心跳失败会取消同曲其他任务，结束时尝试关闭本轮创建的房间，并记录 `roomEnded`。
- a3 使用 `lib/a3-playback.js`，不调用房间接口，所有队列、媒体 URL 和上报均使用 a3 自己的 cookie。FM 从 `/personal_fm` 取歌，逐曲完整解码、上报并重新查询 `/yunbei/tasks`，每轮最多尝试 40 首；官方任务达标才完成。随机模式同样从 `/personal_fm` 取候选，排除已记录和本轮已尝试歌曲；完整解码且上报成功后才增加北京时间当日计数，先写每日计数再写歌曲 ID 账本，每日上限 200 首。连续 5 次空候选后保留 `pending`；跨日停止，跨日中的歌曲不计入当日账本。
- `lib/media-playback.js` 使用 `ffmpeg-static` 提供的二进制，以 `-re` 按媒体速率读取并解码音轨，输出为 `-f null -`；没有本地扬声器输出，也不能据此声称远端已听到声音。`-progress pipe:1` 的 `out_time_us` 提供实际媒体秒数；仅退出码为 0、收到 `progress=end` 且实测秒数大于零才返回完整完成。上报使用该秒数，不使用歌曲标称时长或等待定时器代替进度。媒体读取超时为 15 秒；取消先发送 `SIGTERM`，2 秒后仍未退出则发送 `SIGKILL`。

## 完成证据与状态

- HTTP 200、房间存在、播放控制状态、计时结束和旧账本均不能单独证明媒体完成。默认 runner 的证据是完整媒体解码结果及实际秒数，再记录接口上报结果；一起听 300 首为单轮上限，随机 200 首为北京时间每日账本上限。`--check` 不执行媒体解码，一起听和随机核验仍保留 `pending`，不把历史或旧计数升级为完整播放证明。
- FM 完成要求官方任务明确提供至少 1800 秒进度、至少 1800 秒目标，并达到服务端目标；显式未完成标志会保留 `pending`。
- 广告阶段默认读取官方 `data.times` 和 `singleAmount`，按距 10 次的剩余额度调用 `/yunbei/task/finish/v1`，传入 `yunbeiAmount: singleAmount`；后续请求间隔随机 5–12 秒，首次失败后停止。重新查询次数和余额后，只有无领取失败且官方次数至少为 10 才完成。该流程没有广告视频播放或观看完成信号，finish 请求受理不能证明实际观看；`--check` 仅查询，不发送 finish。
- 奖励先持久化 `uncertain` 意图，再记录接口受理的 `accepted`；匹配平台 `hasSendWorth === true` 或 `1` 后才结清为 `settled` 并写 `confirmedAt`。
- 同日签到日期仅为历史签到标记。完整快照要求全部必需阶段完成，包含已完成 FM 后的独立云贝阶段；逐项签到缓存和回执绑定 a3 UID。

默认状态目录为项目根目录的 `.monkeycode/`。总控使用 `daily-state.json`、`last-signin-date` 和 `runtime/daily-ctl.lock`；一起听使用 `runtime/listen-loop.lock`，独立 FM / 随机 CLI 默认执行另有各自的 `runtime/*.lock`。随机 runner 使用排他创建的 `a3-playback.lock` 保护 `a3-daily-count.json`、`a3-played-songs.json`，退出时释放账本锁。损坏缓存应保留原文件并排查；异常退出遗留的账本锁需先核对运行中的任务。

| 环境变量                | 适用范围与默认值                                                                                                                                                      |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PROJECT_API_URL`       | 总控和三个播放 CLI 的 API 地址，默认 `http://127.0.0.1:3000`                                                                                                          |
| `PROJECT_STATE_DIR`     | 总控和三个播放 CLI 的状态、账本及锁目录，默认项目根目录 `.monkeycode/`                                                                                                |
| `PROJECT_ACCOUNTS_FILE` | 总控和三个播放 CLI 的账号文件，默认项目根目录 `accounts.js`；需导出 `accounts` 数组，包含匹配的 `id`、`userId`、`cookie`；`runDaily` 注入 `accounts` 时优先使用注入值 |
| `PROJECT_FFMPEG_PATH`   | 默认媒体 runner 使用的 FFmpeg 二进制路径；未设置时使用已安装的 `ffmpeg-static`                                                                                        |

`createApi({ timeoutMs })` 是编程选项，默认 15000 ms，允许 1–120000 ms，不是 CLI 参数。独立播放 CLI 显式使用 15000 ms。一起听的 `maxSongs` 是 `runTogether` 编程选项，允许 1–300，CLI 没有对应旗标；FM 40 首和随机每日 200 首上限固定在 runner 中。

backend 动态 API 已移除全局两分钟响应缓存，并返回 `Cache-Control: no-store`，保证账号身份、任务状态和领取请求每次到达实际处理器。根 `createApi` 同时保留唯一 `_nocache` 参数，兼容旧后端。后端修改须重启服务后生效；可用固定 URL 连续核验三个账号身份，测试覆盖见 `当前工作区/test/backend-cache.test.js`。

## 服务与上游

- `bash start.sh` 默认显式启动 backend / frontend，按归属和就绪状态决定复用；`musician` 与 `--watcher` 均需显式选择。启动流程不自动同步上游。
- `bash stop.sh` 只处理本项目可验证的注册实例及其后代；平台或未注册进程由原管理者处理。健康检查有时限，启动失败仅回滚本轮新建实例。
- backend 单独启动可自定义端口；frontend / musician 配套固定要求 backend 3000，已运行的其他端口 backend 也会被拒绝。musician 固定 8002；frontend 默认 5173，支持 `SERVICE_FRONTEND_PORT`，使用 `--strictPort`。
- `bash auto-update-backend-api.sh --check` 会向固定官方仓库 `main` fetch 专用 ref，属于联网且有 Git 写入的检查。实际更新仅允许停服后的可确认快进，保留 fork origin、父仓库索引和本地增强；依赖变更后的 backend 启动需显式 `--ack-dependencies`。
- watcher 仅检查和提示，服务运行时延后同步。常驻任务须使用平台 `background_terminal_create` 管理；使用对应终端 ID 查看日志和取消。

参数、超时范围、归属记录和失败处理见 `当前工作区/.monkeycode/docs/模块/服务同步.md`。

## 前端边界

React / Vite 页面与根总控是独立路径。`PlaygroundPage`、`TasksPage` 仍保留模拟打卡、接口受理即显示成功、可选并发任务等旧行为；VIP 只判断外层 200，音乐人领取调用传 `{}`，调用点缺少 `id` / `period`。`ListenTogetherPage` 提供浏览器音频及房间操作，尚未接入总控完成证据。页面结果不得用作新总控完成证明。

真实广告观看与可听声音仍需相应客户端提供证据。CLI 的媒体解码完成、平台任务进度、上报受理及奖励结算是分别记录的证据，不能互相替代；a3 FM 仍以官方任务达标为准，随机模式“新歌”仅表示未出现在本地歌曲账本中。

## 开发与文档

当前 Node 为 v22.22.0；根质量工具支持 Node 22.13+ 或 24+，服务机制依赖 Linux `/proc`、`flock`、Bash 和 Git。根运行层除 Node 内置模块外，已安装 `ffmpeg-static`（根依赖 `^5.3.0`）用于媒体解码；全局 ESLint 10.15.0 / Prettier 3.10.1 与子项目业务依赖分别管理。

根 `package.json` 提供 `npm run check:syntax`、`npm run lint`、`npm run format`、`npm run format:check`、`npm test`、`npm run check`。总检查串行执行语法、格式、lint、全测试；格式与 lint 只覆盖新总控、核验入口、`lib/`、`test/`、质量脚本和配置，文档也纳入格式检查。账号、旧脚本、运行账本、前端和子模块保持隔离。工具安装规范和子模块 pnpm 边界见 `当前工作区/.monkeycode/docs/DEVELOPER_GUIDE.md`。

```bash
# 根离线测试，串行运行文件
node --test --test-concurrency=1 --test-reporter=spec test/*.test.js
```

验收运行 `npm run check` 并查看实际输出。根测试使用隔离的 API、时钟、状态和服务替身；测试中的完成结果只验证编排，真实签到、余额和收听结果须另行核验。

文档入口：`当前工作区/.monkeycode/docs/INDEX.md`。本地文档使用代码路径引用；账号与金额示例均使用占位符。
