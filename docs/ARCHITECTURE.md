# 运行结构

生产环境只启动一个面板服务。`scripts/server.cjs` 读取配置、设置私有文件权限、检查前端构建产物，监听成功才启动调度。浏览器关闭、切换页面、退出面板都不会停止服务器计划。

| 运行方式       | 服务入口                                                                                                                      | 状态目录                             |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| Linux 原生     | 用户级 `ok-player.service` 从仓库根目录运行 `.native/release.*/scripts/native.cjs`，解析配置后加载同一发布目录的 `server.cjs` | 仓库根目录 `data/`，不随构建目录替换 |
| Docker Compose | 容器运行 `node scripts/server.cjs`，由 Compose 注入配置                                                                       | 命名卷挂载至 `/data`                 |
| 前台调试       | `npm start` 加载当前克隆的 `.env` 后运行 `scripts/server.cjs`                                                                 | 默认为该克隆的 `data/`               |

三者共享同一套调度逻辑，但不自动同步数据库。不要在原生部署的仓库里另开 `npm start`，也不要同时启用两份相同账号的调度。切换方式见[部署运维](模块/部署运维.md)。

```mermaid
flowchart LR
    Web["React 管理面板"] --> HTTP["Express /control"]
    HTTP --> Auth["管理会话"]
    HTTP --> Accounts["扫码、短信、本人 CK 与身份核对"]
    HTTP --> Controller["手动与每日调度"]
    Controller --> Database["SQLite 计划及历史"]
    Controller --> Daily["lib/daily 总控"]
    CLI["daily-ctl.js"] --> Daily
    Daily --> State["业务快照与领取回执"]
    Daily --> Workers["Linux 独立播放进程"]
    Accounts --> API["lib/ncm 适配层"]
    Workers --> API
    Daily --> API
    API --> Upstream["backend-api 模块"]
```

## 服务和信任边界

- `lib/panel/server.js` 只提供静态构建产物、`/healthz` 和已定义的 `/control` 操作。接口目录是元数据，没有任意转发、命令执行或账号凭据下载入口。
- `lib/panel/auth.js` 校验管理密钥、来源、请求类型与防跨站请求头；管理会话保存在内存，12 小时过期，重启失效。它与网易云账号登录互相独立。
- `lib/panel/bindings.js` 为旧配置保留原三个编号（不是绑定要求），动态分配不重复使用的扩展编号，并保存本地备注。登录票据按方式、管理会话、位置与有效期隔离，短信另校验号码摘要。登录后统一查询身份，原位置重新登录必须匹配原 UID。只返回账号摘要，不回传网易云 Cookie。
- `lib/panel/artist-profile.js` 在绑定或手动核验时补查同一用户的关联歌手。`lib/panel/artists.js` 复用限流的公开主页查询，不接收账号凭据。只在账号仍未变更、登录票据仍有效时保存结果。任务执行、账号权限与歌手资料是否完整无关。
- `lib/panel/tasks.js` 只读查询各分组；`lib/panel/membership.js` 解析会员进度、旧版分组和音乐人黑胶任务树，不参与签到或领取决策。
- `lib/panel/account-login.js` 负责短信及本人 CK 的传输限制、字段筛选和进程内频率控制。短信同号每分钟至多一次、10 分钟至多 3 次，所有号码合计 10 分钟至多 6 次；本人 CK 每分钟至多 5 次。上游明确限流后两种入口暂停一分钟，不自动重试。
- `lib/ncm/routes.js` 从子模块构造目录并封装兼容差异。默认 `lib/ncm/client.js` 延迟启动工作线程加载上游模块；按请求传递账号，不缓存业务结果。显式设置 `PROJECT_API_URL` 则改用外部 HTTP 传输。更新子模块后需重启或重新构建镜像。
- 适配层保留明确的限流语义，不将 `429` 当成功或可重试的普通故障。总控与独立播放各自使用取消信号阻断后续请求；面板总控限流后停止本批，暂停当天剩余调度，次日恢复。二维码在同位置生成期间拒绝并发请求，限流票据失效。

## 调度和数据

`lib/panel/store.js` 在数据目录持有 `panel-owner.sqlite` 排他事务，阻止多实例同时调度。`panel.sqlite` 使用 WAL；启动定时运行时，在同一个事务写入运行记录和当天的 `lastDay`。按执行位置和北京日期建立部分唯一索引，每个位置保留最近 60 次运行。旧数据按 A3 迁移，旧完整总控保留 A1/A2 的顺序。异常重启后正在执行的记录展示为中断，不自动重发。

`lib/panel/controller.js` 负责校验范围、占用、取消和脱敏进度。`lib/panel/runner.js` 在 Linux 持有与 CLI 相同的 `runtime/daily-ctl.lock`。共用锁要求同一状态目录。服务首次启动不会自动导入旧配置或开启定时。

每个位置的常规、音乐人和听众清单计划分开保存，分别采用编辑版本及日期名额，但按真实身份共享签到和奖励账本。调度检查使用同一个时间快照，取得执行锁后再次核对北京日期；跨日则释放锁，不启动旧计划，也不占用次日名额。服务退出统一等待控制器收尾后再关闭数据库。

- `accounts.json` 是私有账号源，不在前端、Git 和镜像构建上下文中。账号更改会检查活跃总控和独立进程。
- `daily-state.json` 和 `last-signin-date` 按真实身份分目录存放，旧根目录快照仅对身份相符者复用。这些是业务状态，不是面板运行表。只读模式写面板历史，不写业务快照、签到标记或领取意图。
- `lib/daily/index.js` 协调 `signin.js`、`rewards.js`、`receipts.js`、`playback.js`；`state.js` 根据执行范围判定结果。`lib/task-runtime.js` 负责请求、时钟、文件和 CLI 锁。
- 奖励周期统一规范为每日或一次性；无法解释的周期保持待核验，不猜测领取参数。结算只轮询对应来源和有效日期的未结回执；客户端未完成且无领取意图的任务不占用结算等待。只读观察可以在本次结果中确认发放，但不改写磁盘回执。
- `lib/playback-launcher.js` 按明确槽位生成 `solo-accountN`、`together-accountN-accountM` 或 `queue-accountN` 进程 ID，通过入口、类型、ID 与出生时间验证。多个空闲账号或配对可并行，UID 级租约跨 CLI/worker 防止重叠。替换核对原实例，只处理同类型的明确冲突；旧 kind/账本仅为兼容。歌手或清单快照随计划和运行记录持久化。`lib/playback-state.js` 以实例隔离脱敏阶段与停止原因；重新启动不沿用旧实例原因。后台存活或媒体完成不证明平台已记账。自动停止只针对捕获实例。

## 前端

`frontend/src/App.tsx` 管理登录状态、哈希导航和状态刷新。数据总览只读；签到、音乐人、作品和听众、后台播放、定时各有独立入口。各页面共享 `api.ts`、`types.ts` 和组件，生产由 Express 同源托管。`lib/panel/listening-lists.js` 把作品元数据按真实 UID 存入私有 SQLite。批量写入在事务内核对所有版本，冲突全批拒绝。手动 `queue` 只接收账号位置和清单版本，服务端捕获曲目快照；每个听众启动独立 `queue-accountN` 进程，受 UID 租约与实例保护。清单计划使用 `queue-schedule:accountN`，与常规、音乐人计划独立保存及每日防重。保存计划会捕获当时作品，后续修改清单不会改写计划。本机音频及对象 URL 仅浏览器保留，不上传、不进入服务器清单。
