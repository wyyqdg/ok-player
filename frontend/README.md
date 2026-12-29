# OK Player 管理面板

React 19 + TypeScript + Vite。生产由根服务直接提供 `frontend/dist` 和同源 `/control`。面板不用浏览器定时器触发每日任务，也不在 localStorage 保存网易云登录信息。

## 本地开发

在根目录按 `README.md` 安装三处依赖、配置测试用管理密钥，先 `npm run build`，再 `npm start` 启动回环服务。开发时另开终端执行 `npm --prefix frontend run dev`，访问 Vite 输出的回环地址。`/control` 默认代理到 `http://127.0.0.1:8787`，不改写 Host；本地开发请不要使用生产 `PANEL_ORIGIN` 或生产数据卷。

- `src/App.tsx` 管理会话、刷新和哈希路由；`src/api.ts` 统一处理同源请求。
- `src/pages/Home.tsx`、`Schedule.tsx`、`Accounts.tsx`、`Runs.tsx`、`Routes.tsx` 对应总控、计划、账号、历史和接口目录。
- 手动和定时范围彼此独立。账号二维码由服务端签发并核验；关闭对话框时取消本次绑定。接口目录仅显示元信息。
- 根目录 `npm run check:web` 执行 oxlint、离线 DOM 交互测试、TypeScript 检查及生产构建。开发服务器不是部署入口。
