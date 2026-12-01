const http = require('http');

const { accounts } = require('./accounts.js')
const COOKIE1 = accounts.find(account => account.id === 'account1')?.cookie
const COOKIE2 = accounts.find(account => account.id === 'account2')?.cookie
if (!COOKIE1 || !COOKIE2) throw new Error('账号1/2 Cookie 未配置，请在被忽略的 accounts.js 中配置')

const API = 'http://localhost:3000';

const SONG_IDS = [
  3411994905, 3411994809, 3411994496, 3411994294, 3411993624, 3411993543,
  3411978360, 3411978343, 3411978320, 3411978311, 3411978298, 3411978177,
  3411978153, 3411978060, 3411977396, 3411977388, 3411977365, 3411977251,
  3411977201, 3411976394, 3411976351, 3411976342, 3411975455, 3411975386,
  3411975342, 3411975155, 3411974767, 3411974721, 3411974677, 3411974662,
  3411974581, 3411974506, 3411974477, 3411973756, 3411973716, 3411973548,
  3411966218, 3411966192, 3411966110, 3411965270, 3411965209, 3411965205,
  3411965201, 3411965115, 3411036110, 3411032545, 3410971186, 3410971161,
  3410969721, 3410962841, 3410962711, 3410766237, 3410766182, 3410766102,
  3410766079, 3410766065, 3410765960, 3410765893, 3410765838, 3410765623,
  3410765555, 3410765466, 3410765368, 3410765069, 3410764984, 3410764866,
  3410764755, 3410764645, 3410764520, 3410764331, 3410764244, 3410763833,
  3410763782, 3410763749, 3410495687, 2706486524
];

function fmtTime() {
  return new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
}

function get(path, cookie) {
  const url = new URL(path, API)
  if (cookie) url.searchParams.set('cookie', cookie)
  return new Promise((resolve, reject) => {
    const req = http.get(url, res => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          reject(new Error(`HTTP ${res.statusCode}`));
          return;
        }
        resolve(d);
      });
    });
    const t = setTimeout(() => req.destroy(new Error('timeout')), 15000);
    req.on('close', () => clearTimeout(t));
    req.on('error', reject);
  });
}

function getBalance(ck) {
  return get('/yunbei/info', ck)
    .then(r => JSON.parse(r))
    .then(d => {
      const balance = Number(d.data?.userPoint?.balance)
      if (d.code !== 200 || !Number.isFinite(balance) || balance < 0) throw new Error('云贝余额响应无效')
      return balance
    });
}

function rcmdSong(ck, songId) {
  return get(`/yunbei/rcmd/song?id=${songId}&reason=${encodeURIComponent('大好人')}&yunbeiNum=10`, ck)
    .then(r => JSON.parse(r))
    .then(d => d);
}

async function doAccount(name, ck) {
  console.log(`\n=== ${name} ===`);
  let balance = await getBalance(ck);
  if (balance === null || balance === undefined) throw new Error('无法确认云贝余额，停止推歌以避免超额扣费')
  console.log(`[${fmtTime()}] 云贝余额: ${balance}`);

  if (balance <= 0) {
    console.log(`[${fmtTime()}] 云贝不足，跳过`);
    return;
  }

  const canPush = Math.floor(balance / 10);
  const toPush = Math.min(canPush, SONG_IDS.length);
  let pushed = 0;
  let failed = 0;

  for (let i = 0; i < toPush; i++) {
    const sid = SONG_IDS[i];
    try {
      const r = await rcmdSong(ck, sid);
      if (r.code === 200) {
        pushed++;
        const msg = r.data ? r.data : '';
        console.log(`[${fmtTime()}] 推歌 #${pushed} ${sid} OK`);
      } else {
        failed++;
        console.log(`[${fmtTime()}] 推歌 #${i+1} ${sid} 失败: ${JSON.stringify(r).substring(0, 120)}`);
      }
    } catch (e) {
      failed++;
      console.log(`[${fmtTime()}] 推歌 #${i+1} ${sid} 异常: ${e}`);
    }
    const jitter = 800 + Math.random() * 1200;
    await new Promise(r => setTimeout(r, jitter));
  }

  const finalBalance = await getBalance(ck);
  console.log(`[${fmtTime()}] 推歌完成: 成功${pushed} 失败${failed} 余额${finalBalance}`);
}

async function main() {
  console.log(`[${fmtTime()}] 云贝全推大好人 - 开始`);

  // Account 1
  await doAccount('账号1 星球', COOKIE1);

  // Account 2
  await doAccount('账号2 天空', COOKIE2);

  console.log(`\n[${fmtTime()}] 全部完成`);
}

main().catch(e => { console.error('ERR:', e); process.exit(1); });
