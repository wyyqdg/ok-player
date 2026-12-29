# OK Player · 每日签到总控

一个常驻的 Node.js 服务提供管理面板、登录、每日调度和运行记录。浏览器只负责操作和查看，不用一直开着网页、另外开 API 端口或让 AI 每天发命令。默认**不绑定账号、不启用计划**。

## 首次部署：Docker Compose

在 Linux 服务器上准备 Git、Docker Engine、支持 `up --wait` 的 Docker Compose v2、OpenSSL 和 curl。镜像自带 Node.js、FFmpeg 和接口模块，不需要另起 API 服务。如果还有清理历史之前的旧仓库，请停掉旧任务、备份私有数据，**在新目录重新克隆，不要合并旧历史**。

```bash
git clone https://github.com/wyyqdg/ok-player.git
cd ok-player
bash deploy.sh
```

[部署脚本](deploy.sh) 检查 Docker 和 Compose，自动拉取仓库锁定的接口子模块，首次生成私有 `.env`，构建并启动容器，最后检查 `/healthz`。脚本不会安装系统软件，不会打印密钥，也不会主动绑定账号或打开定时计划。请使用 Git 克隆，不要下载 ZIP。

部署成功后，在**自己的私密终端**查看 `.env`，复制 `PANEL_SECRET=` 后面的值登录面板。它不是网易云密码或 Cookie。已有 `.env` 时脚本保留原内容、设置权限为 `600`；请确保其中有 16–512 字符的 `PANEL_SECRET`，不要上传或提交。如果启动失败，运行 `docker compose ps` 和 `docker compose logs --tail=80 ok-player` 排查，修复后再次运行 `bash deploy.sh`。手动检查：`curl -fsS http://127.0.0.1:8787/healthz`，正常返回 `{"ok":true}`。

默认只对服务器回环地址开放 `8787`，本机访问 `http://127.0.0.1:8787`。远程访问可在自己的电脑上建立 SSH 隧道：

```bash
ssh -N -L 8787:127.0.0.1:8787 user@server
```

再打开本机同一地址。使用反向代理时，终止 TLS、保留原始 Host 和 Origin，转发整个站点，不缓存 `/control`。在 `.env` 设置 `PANEL_ORIGIN=https://panel.example.com`（换成实际访问来源，含非默认端口，不带路径和末尾斜杠），重新运行 `docker compose up -d`。设置 HTTPS 来源后，管理会话使用 Secure Cookie，应通过该来源访问。建议仅向内网或 VPN 开放。

## 登录并开启每天自动运行

1. 用管理密钥登录。面板会话有效期 12 小时，退出或重启服务后需重新登录面板，不会自动解绑网易云账号。
2. 打开 **账号管理**，先选 **扫码绑定 A3**，用网易云音乐 App 扫码并确认。二维码最多有效 2 分钟。只要签到和领奖，不需要 A1、A2。
3. 在 **总控概览** 选择范围，先点 **只读核验**。核验会查询平台并写入面板运行记录，但不提交签到、领奖，不启动播放，也不写总控业务快照。未执行的签到显示待完成属于正常现象。
4. 在 **定时计划** 选择北京时间和范围，打开 **自动运行**，点击 **保存计划**。确认“下次运行”时间。手动执行的范围不会自动改变定时计划。
5. 在 **运行记录** 查看最近 60 次运行的来源、时间、各阶段和回执情况。**接口目录** 可按路径、名称或模块搜索，仅供查看，不是任意请求代理。

| 执行范围             | 需要绑定          | 操作                                                      |
| -------------------- | ----------------- | --------------------------------------------------------- |
| 仅签到 `signin`      | A3                | 每日签到、VIP、云贝、一键成长值、音乐人签到               |
| 签到与领奖 `rewards` | A3                | 五项签到，另检查音乐人和云贝可领取奖励，不启动播放        |
| 完整总控 `full`      | A1、A2、A3；Linux | 签到与领奖、核验广告进度，调度 A1/A2 一起听和 A3 独立播放 |

A1 是一起听房主，A2 是成员；只有 A3 执行签到和奖励。三个位置不得重复绑定同一个 UID。音乐人相关操作要求账号具备相应权限。重新扫码只更新原身份；要换号，先关闭使用该位置的计划、停止相关总控和后台播放，再解绑重绑。

**计划规则**：默认关闭，预填 `08:30`。服务器按 `Asia/Shanghai` 每 10 秒检查。首次启用或改到当天已过的时间，从明天开始；已启用的服务重启后只补当天错过且未启动的计划。手动和定时总控互斥，手动操作不占用每日定时名额。当日定时运行一旦开始，即使中断或失败也不自动重试；请先核验，再决定是否手动重试。

**停止与结果**：关闭计划只影响后续调度。停止总控不会回滚已发请求，也不会终止独立播放；如需全部停止，请在概览分别停止总控和后台播放。面板只查询广告进度，不提交广告完成请求。后台进程启动不代表媒体或平台任务完成；A3 先核验私人 FM 达标，再进入随机阶段。接口受理也不等于奖励到账，遇到未知结果不要删除回执重试。

## 数据、迁移与备份

- Compose 使用命名卷 `ok-player-data` 挂载到 `/data`，直接运行默认使用项目下 `data/`。同一数据目录只运行一个实例。`panel.sqlite` 保存计划和运行历史，`accounts.json` 保存网易云登录信息，`daily-state.json`、`last-signin-date` 和播放账本记录业务状态。
- 登录信息在服务端以明文保存，限制数据目录权限并加密备份。网页不返回网易云 Cookie。不要分享 `.env`、数据卷、旧账号文件、二维码或未脱敏日志；曾公开过的登录信息请先在平台撤销旧会话，再重新扫码。删除本地绑定不等于让远端会话失效。
- 优先重新扫码。只有手上有**可信且仍有效**的旧文件时，才使用“从服务器导入旧账号”。直接运行默认查找根目录 `accounts.js`，或通过 `PROJECT_ACCOUNTS_FILE` 指定服务器文件；Compose 需另加只读挂载并显式传入该变量。JSON 文件顶层为 `accounts` 数组所在对象，条目含 `id`（`account1`、`account2`、`account3`）、`userId`、`cookie`。旧 JS 文件会执行，只能使用自己可信的文件。仅填充空位置，全部待导入身份核对通过才保存。
- 从旧 CLI 迁移业务状态时，先停用旧计划和进程。只在同一批账号且新目录为空时迁移必要的快照、签到标记和账本；不要复制旧锁、PID 文件或覆盖现有数据。新面板不会自动读取旧网页的浏览器存储。
- 升级或恢复前先停任务和服务，备份整个数据目录或卷，另行安全保存密钥。重建镜像后复用原卷；不要执行会删除数据卷的 `docker compose down -v`。健康检查只表示本地进程能响应，不证明账号或平台可用。

## 停止与更新

在原部署目录执行 `docker compose stop` 停止服务，`docker compose start` 恢复运行。`bash start.sh` 与 `bash stop.sh` 也可以启动和停止 Compose。更新前先停止任务并备份数据，确认主仓库和子模块没有待保存的修改。对已使用新版历史的克隆执行：

```bash
bash deploy.sh --update
```

`--update` 要求工作区干净、原 `.env` 存在，只允许快进更新当前跟踪分支，再运行新版脚本。若当前版本还没有 `deploy.sh`，先在新版历史的干净克隆里运行 `git pull --ff-only`，然后执行 `bash deploy.sh`。不带参数只重新部署当前版本，不拉取主仓库新代码。保留原目录、卷和 `.env`；更新失败时不要强制重置或删除数据卷。

## 不使用容器

推荐 Node.js 24、npm、pnpm 12。根项目和前端使用 npm，`backend-api` 只用 pnpm。不需要运行部署脚本。在已克隆的仓库根目录执行（已有 `.env` 时跳过生成密钥一行）：

```bash
git submodule sync -- backend-api
git submodule update --init --recursive -- backend-api
(umask 077; set -C; secret=$(openssl rand -hex 32) && printf 'PANEL_SECRET=%s\n' "$secret" > .env)
npm ci --ignore-scripts
npm --prefix frontend ci --ignore-scripts
pnpm --dir backend-api install --frozen-lockfile
npm run build
npm start
```

Linux 需要 `util-linux` 的 `flock`；完整模式还需要 `/proc` 与可执行的 FFmpeg。以上命令跳过 `ffmpeg-static` 的下载脚本，非容器完整模式需在 `.env` 指定已安装的 `PROJECT_FFMPEG_PATH`。其他平台面板只开放前两种范围。长期运行请使用服务管理器托管 `npm start`，不要同时再加 cron。

| 配置                                 | 含义                                                                                         |
| ------------------------------------ | -------------------------------------------------------------------------------------------- |
| `PANEL_SECRET` / `PANEL_SECRET_FILE` | 16–512 字符的管理密钥；直接运行时文件优先。随附 Compose 读取 `PANEL_SECRET`                  |
| `PANEL_HOST` / `PANEL_PORT`          | 本地默认 `127.0.0.1:8787`；Compose 的 `PANEL_PORT` 只改变宿主机端口                          |
| `PANEL_ORIGIN`                       | 外部面板来源；设为 HTTPS 时使用 Secure 管理会话                                              |
| `PROJECT_STATE_DIR`                  | 服务端可持久写入的私有目录，容器内固定为 `/data`                                             |
| `PROJECT_ACCOUNTS_FILE`              | 面板旧账号导入源；对 CLI 是直接读取的账号文件                                                |
| `PROJECT_API_URL`                    | 默认留空，直接使用本地子模块。指定后会把业务参数和账号凭据发给该后端，仅可使用自己可信的服务 |

## CLI 和开发

Linux 上保留 `node daily-ctl.js --status`、`node daily-ctl.js --profile=signin --check` 等入口。CLI 默认状态目录为 `.monkeycode/`，不自动加载 `.env`。若与本机面板共用账号和快照，请在根目录显式设置：

```bash
export PROJECT_STATE_DIR="$PWD/data"
export PROJECT_ACCOUNTS_FILE="$PWD/data/accounts.json"
node daily-ctl.js --status
```

无 `--check` 或 `--status` 的总控默认执行 **full**，会产生真实业务操作；旧 CLI 的广告操作与面板不同。源码结构、接口边界、测试和上游更新步骤见[文档索引](.monkeycode/docs/INDEX.md)。
