# 开发者指南

## 环境与依赖

当前运行时已核对为 Node v22.22.0。根质量工具支持 Node 22.13+ 或 24+；服务管理器要求 Linux 与 Node 22+，并依赖 `/proc`、`flock`、Bash、Git 和路径解析工具。测试临时工作区为 `/tmp/opencode/`。

根总控、播放核验和服务管理使用 Node 内置模块，无根业务依赖。质量工具为全局 ESLint 10.15.0 / Prettier 3.10.1，按平台规范供应：

```bash
# 全局安装质量工具
npm install -g eslint@10.15.0 prettier@3.10.1 --no-audit --no-fund
```

API 子模块开发 / CI 遵循 pnpm 规范，参见 `当前工作区/backend-api/AGENTS.md`。当前平台安装模式为全局；本文不提供根或子项目本地安装步骤。根工具供应与子项目既有业务依赖分别处理，全局质量工具不会补齐前端业务依赖。

服务预检要求子项目依赖已经可解析；frontend 还要求 `当前工作区/frontend/node_modules/vite/bin/vite.js` 存在。缺失时保留 `MISSING_ENTRY` / `MISSING_DEPENDENCY`，由维护者按平台约束准备运行环境。

## 根质量入口

根 `当前工作区/package.json` 定义以下入口。工具从 PATH 调用，全局安装不在根清单中引入业务依赖。

| 命令                   | 约定职责                                                    |
| ---------------------- | ----------------------------------------------------------- |
| `npm run check:syntax` | Node `--check` 与 Bash `-n`，仅解析受控源码，不执行业务入口 |
| `npm run lint`         | ESLint 核心正确性规则，警告也使命令失败                     |
| `npm run format`       | Prettier 修复受控 JS、配置和文档的格式，会写这些文件        |
| `npm run format:check` | 格式检查                                                    |
| `npm test`             | 根离线全测试                                                |
| `npm run check`        | 串行执行语法、格式检查、lint、全测试                        |

`当前工作区/frontend/package.json` 的 lint 使用 `oxlint`，build 使用 `tsc -b && vite build`；API 子模块的脚本和工具版本独立管理。根门禁与子项目命令分别解释。

根格式与 lint 范围为四个任务入口、`lib/`、`test/`、`scripts/` 及 ESLint 配置；格式另外检查根 JSON 清单、Prettier 配置、README 和 Wiki。Shell 入口使用独立语法检查。`.prettierignore` / ESLint 配置隔离账号、环境文件、旧脚本、运行状态、前端和子模块；运行账本不参与格式化。使用这些限定命令，保持其他协作者文件原样。

## 离线测试

`当前工作区/test/backend-cache.test.js` 使用实际 Express 路由装配及虚拟账号处理器，验证三种 cookie 传参方式、连续账号切换、重复请求执行次数和 `no-store` 响应。测试屏蔽 dotenv 加载与上游传输，监听临时回环端口；它不会读取真实账号配置或调用网易云。

单独运行根测试：

```bash
# 根测试使用离线替身，并串行运行测试文件
node --test --test-concurrency=1 --test-reporter=spec test/*.test.js
```

| 夹具                                            | 覆盖边界                                                                                            |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `当前工作区/test/daily-ctl.test.js`             | 注入账号、API、时钟、播放结果与临时状态；CLI 使用本地 HTTP 替身，验证签到重试、回执、跨日、收尾及锁 |
| `当前工作区/test/task-runtime.test.js`          | 日期、参数置于 POST body、严格成功判定、原子状态、身份、超时与取消                                  |
| `当前工作区/test/service-process-races.test.js` | 命令退出后延迟清理的超时归因、受控 session 切换后的进程身份连续性                                   |
| `当前工作区/test/playback-checks.test.js`       | 阻断真实网络与写入，注入传输 / 账本 / `/proc`；实际 CLI 使用 preload 替身，验证自然退出和取消       |
| `当前工作区/test/service-scripts.test.js`       | 临时项目、本地 Git 上游、明确 Node shebang 替身及临时端口 HTTP 服务；原工作树和真实服务隔离         |

服务夹具只在复制出的临时项目中替换固定端口契约，生产源码没有端口契约绕过开关。测试中的 Git 操作、服务启停和状态写入作用于替身，不应移用到当前真实工作区。

API 子模块 `pnpm test` 包含真实服务器和真实网易云集成请求，离线验证应使用根 `当前工作区/test/`。总控单测注入的 `fixture-completed` 播放结果只证明编排；当前生产 together / random 核验仍保持 `pending`。

完整验收运行 `npm run check`，以该次输出的通过数和退出码为准。服务夹具包含有界超时、取消与后代清理，执行通常比纯函数单测长；外部执行器应预留至少 180 秒。测试结果不构成真实签到、余额变化或收听成功证明。

## 调试顺序

1. 先在离线夹具中定位阶段、账号和失败类型，保持真实凭据及三个运行账本隔离。
2. 对照 `status`、失败 / 待完成阶段和完成证据。总控 `--status` 不访问 API，CLI 锁仍可能创建文件。
3. 奖励超时先检查意图 / 回执周期和日期，保留 `uncertain`，避免未知结果重发。损坏缓存保持原文件并报错。
4. 进程问题按完整归属记录确认，平台终端按对应 ID 管理。服务就绪只说明本地 HTTP 可用，媒体任务另行核验。

排查资料须脱敏 UID、cookie、账号昵称、任务 ID 和余额。文档示例只使用 `<A3_UID>`、`<USER_TASK_ID>`、`<ROOM_ID>` 等占位符。

## 协作与运行边界

- 文档同步限于 README / Wiki，源码质量修正与文档工作分工；手工修改使用 `apply_patch`，每次 Read 最多 200 行。
- 修改前确认当前工作树，保留其他协作者改动。根门禁保持账号配置、环境凭据、旧脚本和原运行账本隔离。
- 根测试保持离线，真实 API、服务启停、上游同步和发布须单独明确授权；测试不能替代客户端真实完成证据。
- 保护三个原运行账本及子模块引用，完成后核对哈希和 Git 状态。Git 暂存 / 提交 / 推送须明确要求，文档生成不自动执行。
- 常驻任务通过平台 `background_terminal_create` 管理，日志用 `background_terminal_output_path`，取消用对应 ID 的 `background_terminal_kill`；禁止 shell 后台操作符和按进程名批量终止。
- 本地文档引用使用代码路径；Mermaid 标签单行并给特殊字符加双引号，Shell 注释放在独立上一行。

## 验收重点

运行完整串行门禁，并核对全局工具版本与受控范围。重点回归后置云贝阶段、未知回执跨日、finalization 中断、所属进程清理、端口契约、包装器预拒绝和 watcher 整轮失败恢复。

前端旧成功判断及新音乐人路由尾随空格的事实见 `当前工作区/.monkeycode/docs/ARCHITECTURE.md`、`当前工作区/.monkeycode/docs/INTERFACES.md`。真实客户端完成证明和上游响应兼容性仍须单独授权验证，本轮保持离线。
