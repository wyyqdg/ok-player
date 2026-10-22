# NCM 三账号听歌自动化

三个网易云账号的每日任务自动化：签到、云贝任务、一起听播放、私人漫游、随机播放新歌。

## 快速开始（新环境拉取即用）

```bash
# 1. 拉取仓库（含 backend-api 子模块）
git clone --recurse-submodules <仓库地址>
cd ok

# 2. 安装依赖
npm install
cd backend-api && npm install && cd ..
cd frontend && npm install && cd ..

# 3. 配置账号：复制模板并登录
cp accounts.example.js accounts.js
# 登录方式二选一：
#   a) 启动前端登录页后在浏览器登录，运行 node get-cookie.js 提取并手动粘贴到 accounts.js
#   b) 直接把 MUSIC_U cookie 粘贴进 accounts.js 对应账号

# 4. 启动后端 API（默认端口可查 backend-api/app.js）
cd backend-api && node app.js &

# 5. 每日执行：发送"继续"或运行总控
node daily-ctl.js
```

## 核心脚本

| 脚本 | 用途 |
|------|------|
| `daily-ctl.js` | 每日总控：签到全家桶(仅a3) → 云贝广告 → 云贝任务 → listen-loop → a3串行任务；含进程预检（日志超20分钟无更新判定僵死并重启） |
| `listen-loop.js` | a1/a2 一起听播放大好人全部歌曲；每次启动检查并关闭旧房间、新建房间（旧ID重试最多5次） |
| `a3-random-play.js` | a3 持续随机播放仅未听过的新歌（等级听歌量计数），已播记录持久化 `.monkeycode/a3-played-songs.json`，每日上限200首 |
| `acct3-listen-0822.js` | a3 私人漫游30分钟（本地计时1800s，随机时长45-90s） |
| `accounts.js` | 三账号 cookie（本地文件，不入库，模板见 `accounts.example.js`） |
| `get-cookie.js` | 从前端登录页 localStorage 提取账号 cookie |

## 运行状态文件

- `.monkeycode/last-signin-date`：上次签到日期（跨天才执行签到全家桶）
- `.monkeycode/a3-played-songs.json`：a3 已播放歌曲ID集合（合并API历史去重）

## 安全策略

- 所有播放时长/间隔随机化（45-90s、80-100%时长、5%提前切歌），每10-25首休息2-8分钟
- 云贝广告：批量调用后等待60s用 times 差值验证（结算有分钟级延迟，单日上限10次×150）
- 签到全家桶仅对 a3 执行，a1/a2 只负责一起听播放
