// 账号配置模板：复制本文件为 accounts.js 并填入真实值（accounts.js 已被 .gitignore 排除，不会入库）
// 登录方式：仓库拉取后运行 npm install && node get-cookie.js（需先启动前端登录页），或手动粘贴 cookie
const accounts = [
  {
    id: 'account1',
    nickname: '账号1昵称',
    userId: '填uid',
    cookie: '填MUSIC_U=xxx; 其它字段可选',
    role: 'account1',
    files: [''],
  },
  {
    id: 'account2',
    nickname: '账号2昵称',
    userId: '填uid',
    cookie: '填MUSIC_U=xxx; 其它字段可选',
    role: 'account2',
    files: [''],
  },
  {
    id: 'account3',
    nickname: '账号3昵称',
    userId: '填uid',
    cookie: '填MUSIC_U=xxx; 其它字段可选',
    role: 'account3',
    files: [''],
  },
]

const byUserId = {}
for (const acc of accounts) {
  byUserId[String(acc.userId)] = acc
}

module.exports = { accounts, byUserId }
