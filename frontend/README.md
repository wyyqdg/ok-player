# 网易云自动管理面板 · 前端

React 19 + TypeScript + Vite。生产由根服务直接提供 `frontend/dist` 和同源 `/control`。面板不用浏览器定时器触发每日任务，也不在 localStorage 保存网易云登录信息。

## 本地开发

在根目录按 `README.md` 安装三处依赖、配置测试用管理密钥，先 `npm run build`，再 `npm start` 启动回环服务。开发时另开终端执行 `npm --prefix frontend run dev`，访问 Vite 输出的回环地址。`/control` 默认代理到 `http://127.0.0.1:8787`，不改写 Host；本地开发请不要使用生产 `PANEL_ORIGIN` 或生产数据卷。

- `src/App.tsx` 管理会话、刷新和哈希路由；`src/api.ts` 统一处理同源请求。
- `src/pages/Home.tsx`、`Schedule.tsx`、`Accounts.tsx`、`Runs.tsx`、`Routes.tsx` 对应总控、计划、账号、历史和接口目录。
- `src/components/AccountPicker.tsx` 提供批量执行勾选和一起听搭档选择。签到与领奖可批量；完整总控和仅一起听分别需要三个和两个不同账号。手动选择与各账号的独立定时计划互不覆盖。
- 账号弹窗先选择扫码、手机号验证码或本人 CK 导入；未选择时不请求二维码。短信及 CK 要求 HTTPS 或本机回环地址。切换方式时清空输入并取消已有票据，服务端核验身份后才创建扩展位置。登录后可编辑备注。运行记录按执行位置筛选，默认和单位置分别取最近 60 条。接口目录仅显示元信息。
- 计划草稿不随轮询被覆盖；保存回传编辑版本，遇到多窗口冲突保留草稿并允许使用最新计划。只有成功保存才改变服务器计划。
- 二维码按服务端剩余时间倒计时，到期或离开页面时撤销票据、移除图片并停止轮询；返回页面后需手动重新获取，不展示已撤销的旧二维码。不用浏览器时钟推算绝对到期时间。
- 根目录 `npm run check:web` 执行 oxlint、离线 DOM 交互测试、TypeScript 检查及生产构建。开发服务器不是部署入口。

全仓离线门禁为根目录 `npm run check:portable`；部署、升级和备份恢复见[运维手册](../.monkeycode/docs/模块/部署运维.md)。不要使用生产账号执行前端或后端测试。
