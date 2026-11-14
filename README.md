# NCM 三账号每日总控与状态核验

项目负责 a3 签到与奖励领取、a1/a2 一起听房间核验、a3 私人 FM 与随机模式状态核验，以及 API 配套服务的显式生命周期管理。当前三个播放 CLI 均为短生命周期、只读、有界的核验入口；实际媒体播放和广告观看由官方客户端或具备可靠媒体完成信号的客户端完成。

## 账号与执行顺序

| 账号            | 总控职责                                               |
| --------------- | ------------------------------------------------------ |
| a1 / `account1` | 身份核验、与 a2 的一起听房间和成员核验                 |
| a2 / `account2` | 身份核验、与 a1 的一起听房间和成员核验                 |
| a3 / `account3` | 唯一签到账号；音乐人、云贝、广告次数及独立播放状态核验 |

a3 保持独立，禁止加入别人的一起听房间。所有阶段按以下顺序完整串行：

`signin -> musician-rewards -> advertisements -> yunbei-rewards -> together -> private-fm -> [yunbei-rewards-after-fm] -> random`

FM 明确完成后执行独立的后置云贝阶段，再核验随机模式；FM 为 `pending` / `failed` 时，随机阶段记录依赖状态，保留待执行。普通阶段失败会保留结果并继续核验后续独立阶段；跨日、取消和状态写入失败会终止本轮。

## 命令与副作用

以下是运行契约说明，真实执行结果以当日快照和运行日志为准。

| 命令                         | 实际行为                                                                                         |
| ---------------------------- | ------------------------------------------------------------------------------------------------ |
| `node daily-ctl.js --help`   | 输出用法；进入总控锁流程，可能创建锁目录和锁文件                                                 |
| `node daily-ctl.js --status` | 读取已有快照，缺失或旧日快照为待完成；不请求 API，锁流程仍可能写文件                             |
| `node daily-ctl.js --check`  | 查询真实身份、任务、余额及播放状态 API；保持签到标记、业务快照和领取回执原样，锁流程仍可能写文件 |
| `node daily-ctl.js`          | 查询真实 API；按条件执行 a3 签到、成长值及奖励领取，并持久化逐项结果、领取意图和总控快照         |
| `node listen-loop.js`        | 仅读取 a1/a2 身份及房间状态；完整媒体进度保持 `pending`                                          |
| `node acct3-listen-0822.js`  | 仅读取 a3 身份及官方 FM 任务秒数、目标                                                           |
| `node a3-random-play.js`     | 仅读取 a3 身份、历史及遗留账本；完整媒体进度保持 `pending`                                       |

三个播放 CLI 不发送 scrobble、广告 finish、建房、加入、心跳或播放控制请求，不更新播放账本，也不启动后台播放器。它们未实现 `--help`、`--check`、`--status` 参数解析；这些字符串仍会进入默认核验流程。

业务 CLI 退出码：`0` 完成或跳过，`2` 待完成，`1` 失败，`130` / `143` 取消；总控锁冲突额外返回 `75`。服务脚本失败及锁冲突返回 `1`。

## 完成证据与状态

- HTTP 200、房间存在、播放控制状态、计时结束和旧账本均不能证明媒体完成。一起听的 300 首、随机模式的每日 200 首仅为遗留预算约束。
- FM 完成要求官方任务明确提供至少 1800 秒进度、至少 1800 秒目标，并达到服务端目标；显式未完成标志会保留 `pending`。
- 广告阶段只查询官方 `data.times`，达到 10 次才完成；实际观看留给客户端。
- 奖励先持久化 `uncertain` 意图，再记录接口受理的 `accepted`；匹配平台 `hasSendWorth === true` 或 `1` 后才结清为 `settled` 并写 `confirmedAt`。
- 同日签到日期仅为历史签到标记。完整快照要求全部必需阶段完成，包含已完成 FM 后的独立云贝阶段；逐项签到缓存和回执绑定 a3 UID。

默认状态目录为 `当前工作区/.monkeycode/`。总控使用 `daily-state.json`、`last-signin-date` 和 `runtime/daily-ctl.lock`；随机核验只读 `a3-daily-count.json`、`a3-played-songs.json`。损坏缓存应保留原文件并排查。

`PROJECT_API_URL` 影响总控和三个播放 CLI 的 API 地址。`PROJECT_STATE_DIR` 由总控 CLI 读取；`PROJECT_ACCOUNTS_FILE` 用于 `runDaily` 未注入 `accounts` 时的账号加载。独立播放 CLI 使用默认目录和默认账号文件。`createApi({ timeoutMs })` 是编程选项，默认 15000 ms。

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

待客户端完成项包括真实广告观看、a1/a2 各自可靠的媒体完成证明、a3 FM 官方任务达标，以及随机模式可靠的完整播放和新歌证据。

## 开发与文档

当前 Node 为 v22.22.0；根质量工具支持 Node 22.13+ 或 24+，服务机制依赖 Linux `/proc`、`flock`、Bash 和 Git。根运行层使用 Node 内置模块；全局 ESLint 10.15.0 / Prettier 3.10.1 与子项目业务依赖分别管理。

根 `package.json` 提供 `npm run check:syntax`、`npm run lint`、`npm run format`、`npm run format:check`、`npm test`、`npm run check`。总检查串行执行语法、格式、lint、全测试；格式与 lint 只覆盖新总控、核验入口、`lib/`、`test/`、质量脚本和配置，文档也纳入格式检查。账号、旧脚本、运行账本、前端和子模块保持隔离。工具安装规范和子模块 pnpm 边界见 `当前工作区/.monkeycode/docs/DEVELOPER_GUIDE.md`。

```bash
# 根离线测试，串行运行文件
node --test --test-concurrency=1 --test-reporter=spec test/*.test.js
```

验收运行 `npm run check` 并查看实际输出。根测试使用隔离的 API、时钟、状态和服务替身；测试中的完成结果只验证编排，真实签到、余额和收听结果须另行核验。

文档入口：`当前工作区/.monkeycode/docs/INDEX.md`。本地文档使用代码路径引用；账号与金额示例均使用占位符。
