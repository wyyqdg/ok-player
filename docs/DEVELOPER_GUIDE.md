# 开发与验证

## 工具链

建议 Node.js 24。根服务使用 Express 5 和 Node 内置 SQLite，前端使用 React 19、TypeScript、Vite。根目录和前端独立运行 `npm ci --ignore-scripts`；`backend-api` 是独立 Git 子模块，遵守其中的 `AGENTS.md`，只用 pnpm 12 和冻结锁文件。安装和启动顺序见根目录 `README.md`。

Linux 的 `flock` 和 `/proc` 用于 CLI、完整模式及开发服务监督器。容器提供系统 FFmpeg，原生部署脚本将宿主机 FFmpeg 路径写入用户服务；手动调试且跳过 npm 安装脚本时应自行指定 `PROJECT_FFMPEG_PATH`。不要用真实账号或复用生产数据卷调试。请用私有临时目录和本地替身，开发面板与真实服务使用不同的端口、密钥及状态目录。

## 质量入口

`.github/workflows/verify.yml` 在推送和 PR 时使用 Node 24、Linux 的 flock、/proc 和系统 FFmpeg 执行离线完整套件，再构建真实 Docker 镜像。Docker 冒烟使用正式 `docker-compose.yml`，只覆盖已构建镜像名，以随机项目名、回环随机端口和独立命名卷运行，保留只读根文件系统、能力限制、权限保护及临时目录配置。`scripts/smoke-panel.cjs` 检查健康、生产资源、未登录拒绝、登录登出和空数据；`test/fixtures/compose-persistence.cjs` 保存一项关闭的计划，强制重建容器后核验同一数据卷中的计划仍在、旧管理会话失效。退出时清理本次项目容器、网络、卷与私有临时文件，不调用网易云账号接口。这不等于生产部署或真实账号业务验证。Linux 进程级互斥另外由 `test/playback-linux.test.js` 验证不同身份并存、交叉身份拒绝、失败回滚和停止后释放。

听众清单通过 `test/panel-lists.test.js`、HTTP 和前端交互测试覆盖重启恢复、同槽换身份、同身份换槽、批量原子写入、版本冲突、超限和损坏记录拒绝。元数据留在现有私有 SQLite，沿用数据目录备份，不额外保存 Cookie、音频文件或 blob 地址。

| 根目录命令                               | 验证边界                                                                                            |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `npm run check:syntax`                   | 自动发现根目录及 `lib`、`scripts`、`test` 下的 JS、Bash 并解析，不执行任务                          |
| `node --test test/deploy.test.js`        | 在临时目录模拟 Compose 部署、重复启动、更新保护及健康检查，不接触真实容器或账号                     |
| `node --test test/deploy-native.test.js` | 模拟用户级 systemd、依赖安装和版本切换，验证真实回环端口占用检测、配置及数据保护；不安装系统服务    |
| `npm run lint` / `npm run format:check`  | 受控根代码 ESLint、Prettier，包含文档格式检查                                                       |
| `npm run test:panel`                     | 账号、扫码、身份、授权、运行历史、调度恢复、总控范围及上游接口契约                                  |
| `npm run check:web`                      | 前端 oxlint、DOM 交互测试、类型检查和 Vite 生产构建                                                 |
| `npm run check:portable`                 | 跨平台离线门禁：语法、全仓格式、根 lint、面板与接口测试、部署模拟、前端检查与构建；需要 Git 和 Bash |
| `npm test`                               | 根目录离线测试串行运行；完整套件需 Linux、Bash、Git、flock、/proc、FFmpeg                           |
| `npm run check`                          | 依次执行根语法、格式、lint、全套根测试。前端另跑 `npm run check:web`                                |

根测试只使用注入账号、时钟、临时状态、本地 HTTP 或进程替身。`test/backend-api-routes.test.js` 装载实际模块、替换网络调用，核对目录、二维码与签到回执。`test/panel-http.test.js` 用临时回环端口检查鉴权和账号变更；`test/panel-scheduler.test.js` 检查计划和重启行为。`test/daily-profiles.test.js` 验证不同范围无需不相关账号。

语法发现依据 Git 跟踪与未忽略的源文件，不递归私有数据或依赖目录；只解析根目录及 `lib`、`scripts`、`test` 的 JavaScript 与 Shell，不执行这些文件。前端的格式、lint、类型检查和交互测试纳入统一门禁。跨平台门禁不替代 Linux 完整测试，修改播放、锁或进程监督时仍需在对应环境运行 `npm run check`。

`test/check-syntax.test.js`、`test/docs.test.js` 分别核对源码发现边界、文档链接与 Bash 示例解析。限流回归覆盖 HTTP/业务 429、上游复合请求、签到和领取中断、后台进程退出及扫码票据失效；全部使用离线替身，不触发真实平台限流。

`test/daily-ctl.test.js` 和 `test/playback-checks.test.js` 覆盖回执、身份、跨日、锁和 CLI 信号；`test/service-scripts.test.js` 在隔离工作区内建立本地 Git 上游与服务替身。`test/media-playback.test.js` 的实际解码用例使用本地生成的静音 WAV。不要把 Linux 专用用例未执行说成已通过。子模块自己的集成套件可能访问真实平台，不属于根离线门禁。

## 服务冒烟检查

构建前端后，将 `PROJECT_STATE_DIR` 与 `PROJECT_ACCOUNTS_FILE` 指向临时目录和不存在的导入文件，使用独立测试密钥和回环端口。验证 `/healthz`、首页资源、未登录 401、登录后接口目录、未绑定运行被拒绝。只保存**关闭**的计划，再重启同一数据目录，确认计划持久化且旧管理会话失效。不要扫码或启用真实任务。

## 排查顺序

1. 先检查子模块版本、构建产物、私有目录权限、单实例占用和 `/healthz`。容器更新需重新构建，服务启动不自动同步 API。
2. 管理密钥错误与平台账号失效分开排查。反向代理 403 时确认外部来源、端口、Host、Origin 和请求头。HTTPS 来源必须通过 HTTPS 访问。
3. 在面板查看执行范围、北京日期、下次运行和各阶段。`--status` 只读已有业务快照；`--check` 会请求平台但不提交任务。
4. 领取超时先查 `uncertain`、周期和账号，保留原始快照；遇到损坏文件或异常退出后的锁，先停服务和相关进程再备份排查，不能通过删除账本强制重试。
5. 检查独立进程时验证 PID 及出生时间；不要批量停止同名进程。日志分享前移除身份、二维码、凭据、任务 ID 和余额。

业务执行、联网同步、发布和改写历史都不是离线测试的一部分。仓库只放示例与代码，不能提交真实账号、密钥、运行账本、备份或截图中的登录信息。
