const http = require('http');

const COOKIE1 = 'MUSIC_U=REDACTED';
const COOKIE2 = 'MUSIC_U=REDACTED';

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

function get(url) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { reject('timeout'); clearTimeout(t); }, 15000);
    http.get(url, res => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => { clearTimeout(t); resolve(d); });
    }).on('error', e => { clearTimeout(t); reject(e.message); });
  });
}

function getBalance(ck) {
  return get(`${API}/yunbei/info?cookie=` + encodeURIComponent(ck))
    .then(r => JSON.parse(r))
    .then(d => d.userPoint.balance)
    .catch(() => -1);
}

function rcmdSong(ck, songId) {
  return get(`${API}/yunbei/rcmd/song?id=${songId}&reason=大好人&yunbeiNum=10&cookie=` + encodeURIComponent(ck))
    .then(r => JSON.parse(r))
    .then(d => d);
}

async function doAccount(name, ck) {
  console.log(`\n=== ${name} ===`);
  let balance = await getBalance(ck);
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
