# 运行结构

生产环境只启动一个面板服务。`scripts/server.cjs` 读取配置、设置私有文件权限、检查前端构建产物，监听成功才启动调度。浏览器关闭、切换页面、退出面板都不会停止服务器计划。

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
- `lib/panel/bindings.js` 保留原三个位置，动态分配不重复使用的扩展编号，并保存本地备注。登录票据按方式、管理会话、位置与有效期隔离，短信另校验号码摘要。登录后统一查询身份，原位置重新登录必须匹配原 UID。只返回账号摘要，不回传网易云 Cookie。
- `lib/panel/account-login.js` 负责短信及本人 CK 的传输限制、字段筛选和进程内频率控制。短信同号每分钟至多一次、10 分钟至多 3 次，所有号码合计 10 分钟至多 6 次；本人 CK 每分钟至多 5 次。上游明确限流后两种入口暂停一分钟，不自动重试。
- `lib/ncm/routes.js` 从子模块构造目录并封装兼容差异。默认 `lib/ncm/client.js` 延迟启动工作线程加载上游模块；按请求传递账号，不缓存业务结果。显式设置 `PROJECT_API_URL` 则改用外部 HTTP 传输。更新子模块后需重启或重新构建镜像。
- 适配层保留明确的限流语义，不将 `429` 当成功或可重试的普通故障。总控与独立播放各自使用取消信号阻断后续请求；面板总控限流后停止本批，暂停当天剩余调度，次日恢复。二维码在同位置生成期间拒绝并发请求，限流票据失效。

## 调度和数据

`lib/panel/store.js` 在数据目录持有 `panel-owner.sqlite` 排他事务，阻止多实例同时调度。`panel.sqlite` 使用 WAL；启动定时运行时，在同一个事务写入运行记录和当天的 `lastDay`。按执行位置和北京日期建立部分唯一索引，每个位置保留最近 60 次运行。旧数据按 A3 迁移，旧完整总控保留 A1/A2 的顺序。异常重启后正在执行的记录展示为中断，不自动重发。

`lib/panel/controller.js` 负责校验范围、占用、取消和脱敏进度。`lib/panel/runner.js` 在 Linux 持有与 CLI 相同的 `runtime/daily-ctl.lock`。共用锁要求同一状态目录。服务首次启动不会自动导入旧配置或开启定时。

每个位置的计划独立采用编辑版本防止多窗口覆盖。调度检查使用同一个时间快照，取得执行锁后再次核对北京日期；跨日则释放锁，不启动旧计划，也不占用次日名额。服务退出统一等待控制器收尾后再关闭存储。

- `accounts.json` 是私有账号源，不在前端、Git 和镜像构建上下文中。账号更改会检查活跃总控和独立进程。
- `daily-state.json` 和 `last-signin-date` 按真实身份分目录存放，旧根目录快照仅对身份相符者复用。这些是业务状态，不是面板运行表。只读模式写面板历史，不写业务快照、签到标记或领取意图。
- `lib/daily/index.js` 协调 `signin.js`、`rewards.js`、`receipts.js`、`playback.js`；`state.js` 根据执行范围判定结果。`lib/task-runtime.js` 负责请求、时钟、文件和 CLI 锁。
- 奖励周期统一规范为每日或一次性；无法解释的周期保持待核验，不猜测领取参数。结算只轮询对应来源和有效日期的未结回执；客户端未完成且无领取意图的任务不占用结算等待。只读观察可以在本次结果中确认发放，但不改写磁盘回执。
- `lib/playback-launcher.js` 按所选位置启动独立的 `together` 与 `a3` 进程，通过入口、任务类型和进程出生时间核对身份。每次启动分配独立实例编号。手动切换需要确认原实例，自动切换需要计划明确允许；两者只替换同类进程，不跨模式抢占。后台进程存活只代表正在运行，不是平台完成证明。定时关闭、停止总控、停止后台播放是三个不同操作。

## 前端

`frontend/src/App.tsx` 管理登录状态、哈希导航和状态刷新。五个页面共享 `api.ts`、`types.ts` 和组件，计划表单草稿不被轮询覆盖。生产由 Express 同源托管，开发时仅将 `/control` 代理到回环面板服务。浏览器没有单独的签到队列。
