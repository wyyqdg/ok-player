# 系统架构

## 职责分层

根运行层用 Node 内置模块编排每日任务和只读播放核验，文件状态承载结果及领取意图。服务层用 Bash 入口和独立 Node 管理器处理进程归属、文件锁、就绪、回滚及上游检测。API 子模块负责把项目端点转换为平台请求；真实执行会产生网络和业务副作用。

前端是独立的 React 19 / TypeScript / Vite 8 / Bootstrap 5 页面集合。当前页面任务实现与根总控各自执行，尚未共享完整的证据、回执和串行编排契约。

```mermaid
flowchart LR
    Daily["daily-ctl.js"] --> Runtime["lib/task-runtime.js"]
    Daily --> Checks["lib/playback-checks.js"]
    Entries["三个短生命周期核验 CLI"] --> Runtime
    Entries --> Checks
    Daily --> State["每日快照与奖励回执"]
    Checks --> Ledgers["遗留账本只读预算"]
    Runtime --> API["backend-api (默认3000)"]
    Checks --> API
    Front["frontend (默认5173)"] --> API
    Musician["musician-server.js (固定8002)"] --> API
    Shell["四个 shell 入口"] --> Services["lib/service-processes.cjs"]
    Services --> API
    Services --> Front
    Services --> Musician
    API --> Platform["网易云平台"]
    Client["真实媒体与广告客户端"] --> Platform
```

图中展示运行时依赖；根测试使用离线替身验证这些边界。

## 目录与入口

| 位置                                   | 职责                                                          |
| -------------------------------------- | ------------------------------------------------------------- |
| `当前工作区/daily-ctl.js`              | 三账号身份核验、a3 签到及奖励、阶段串行与汇总                 |
| `当前工作区/lib/task-runtime.js`       | 北京日期、POST 传输、成功判定、原子文件写入、CLI 信号与总控锁 |
| `当前工作区/lib/playback-checks.js`    | 进程预检、房间成员、官方 FM 进度、随机历史及只读预算          |
| `当前工作区/listen-loop.js`            | a1/a2 的 `together` 核验                                      |
| `当前工作区/acct3-listen-0822.js`      | a3 的 `private-fm` 核验                                       |
| `当前工作区/a3-random-play.js`         | a3 的 `random` 核验                                           |
| `当前工作区/lib/service-processes.sh`  | 从自身路径定位项目并交接给 Node 管理器                        |
| `当前工作区/lib/service-processes.cjs` | `start` / `stop` / `sync` / `watch` 及所属进程树清理          |
| `当前工作区/backend-api/`              | 已初始化 API 子模块；路由文件名映射端点                       |
| `当前工作区/frontend/`                 | 浏览器页面；开发配置将 `/api` 转给固定 backend 3000           |
| `当前工作区/test/`                     | 注入 API、时钟、临时状态、本地 Git 和服务替身                 |

## 状态边界

- 总控默认在 `当前工作区/.monkeycode/` 保存 `daily-state.json`、历史签到日期和总控锁。正常执行逐项持久化；检查模式保留业务状态文件，CLI 锁仍可能创建文件。
- 遗留每日计数和歌曲数组由随机核验只读。跨日只重新计算观察预算，原文件保持原样；损坏文件保留并失败。
- 服务状态独立位于 `当前工作区/logs/service-processes/`，包含归属记录、锁、日志和依赖确认信息。服务管理不以业务签到或播放账本作为进程依据。
- 身份与本地配置要经过 `/user/account` UID 对照。签到缓存按 a3 UID 与北京日期复用，回执按 a3 UID 及周期复用。

阶段状态采用 `completed`、`skipped`、`pending`、`failed`。`finished` 表示本轮完成收尾落盘，完整完成还要求全部必需阶段成功及未中断；FM 完成后必须存在独立的后置云贝阶段。

## 前端局限

| 源码                                                   | 当前行为与完成边界                                                                                                                          |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `当前工作区/frontend/src/pages/PlaygroundPage.tsx`     | 有真实音频路径，也保留模拟 scrobble；完整播放路径允许错误、超时或零播放后继续受理上报，多线程使用 `Promise.all`；VIP 任务列表按查询结果展示 |
| `当前工作区/frontend/src/pages/TasksPage.tsx`          | 选中账号共享任务队列，可并发；模拟打卡直接使用配置时长；VIP 任务列表按查询结果展示                                                          |
| `当前工作区/frontend/src/pages/ListenTogetherPage.tsx` | 有建房、加入、歌单和播放控制及浏览器音频；未接入根总控可靠媒体证据，也未强制 a3 房间角色约束                                                |

两个任务页面共用领取筛选逻辑：云贝待办仅对明确完成、未标记发放且带有效 `userTaskId` 的项目调用 `/yunbei/task/finish`；音乐人只处理周期 `status: 20` 或阶段 `status: 100` 且有 `rewardType` 的未发放奖励，并传入 `userMissionId` 对应的 `id` 和已知 `period`。领取接口受理只显示为待核验，不代表奖励已到账；前端页面尚未接入根总控的持久化领取回执机制。VIP 新版列表 `/vip/tasks/v1` 只提供任务进度；成长值通过独立的 `/vip/growthpoint/get` 或 `/vip/growthpoint/getall` 接口领取。

页面结果与总控快照分别解释。根 CLI 的只读保证覆盖根核验入口，前端按钮仍可能产生真实业务请求。可靠媒体完成、广告观看及严格角色限制属于待客户端完成项。

接口详见 `当前工作区/.monkeycode/docs/INTERFACES.md`；阶段、核验和服务细节分别见 `当前工作区/.monkeycode/docs/模块/每日总控.md`、`当前工作区/.monkeycode/docs/模块/播放核验.md`、`当前工作区/.monkeycode/docs/模块/服务同步.md`。
