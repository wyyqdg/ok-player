const { accounts } = require('/workspace/accounts.js');
const account3 = accounts.find(a => a.id === 'account3');
const API = 'http://localhost:3000';
const CK = encodeURIComponent(account3.cookie);
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function apiGet(path) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(`${API}${path}`, { signal: ctrl.signal });
    return await res.json();
  } catch (e) {
    return {};
  } finally {
    clearTimeout(timer);
  }
}
async function apiPost(path, params) {
  const qs = new URLSearchParams(params).toString();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(`${API}${path}?${qs}`, { signal: ctrl.signal });
    return await res.json();
  } catch (e) {
    return {};
  } finally {
    clearTimeout(timer);
  }
}

const PER_SONG_MS = 60000;
const MAX_SONGS = 60;
const TARGET_SECS = 1800; // 30分钟

async function getFmSongs() {
  const res = await apiGet(`/personal_fm?cookie=${CK}`);
  const list = res.data || res.result || [];
  return list.map(s => ({
    id: s.id,
    name: s.name || '',
    artist: (s.artists || s.ar || []).map(a => a.name).join(','),
    duration: s.duration || s.dt || 200000,
  })).filter(s => s.id);
}

async function taskProgress() {
  const d = await apiGet(`/yunbei/tasks?cookie=${CK}`);
  for (const t of (d.data || [])) {
    if (t.taskName === '听音乐30分钟') {
      const dt = (t.taskPointDetail || [{}])[0];
      return { rate: dt.progressRate || 0, target: dt.sumTarget || 1800 };
    }
  }
  return null;
}

(async () => {
  let seq = 0;
  let elapsedSecs = 0; // 本地计时，不依赖API延迟
  for (let i = 0; i < MAX_SONGS; i++) {
    // 本地计时已满30分钟即退出
    if (elapsedSecs >= TARGET_SECS) {
      console.log(`本地计时已达 ${TARGET_SECS}s（30分钟），退出`);
      break;
    }

    // API 进度仅供参考（有延迟）
    const p = await taskProgress();
    if (p) {
      console.log(`进度: ${p.rate}/${p.target} | 本地: ${elapsedSecs}/${TARGET_SECS}s`);
      if (p.rate >= p.target) { console.log('API进度已达标'); return; }
    }

    let songs = await getFmSongs();
    if (!songs.length) songs = [{ id: 3425638996, name: '', artist: '', duration: 200000 }];
    const song = songs[seq % songs.length];
    seq++;
    // 安全：播放时长随机 45-90s，非固定60s
    const playSecs = 45 + Math.floor(Math.random() * 46);
    const waitMs = Math.min(playSecs * 1000, song.duration);
    const secs = Math.round(waitMs / 1000);
    console.log(`#${seq} 私人漫游 ${song.id} ${song.name} (${secs}s)`);

    await sleep(waitMs);
    elapsedSecs += secs;
    await apiPost('/scrobble/v1', {
      id: song.id,
      sourceid: song.id,
      time: secs,
      total: Math.round(song.duration / 1000),
      name: song.name,
      artist: song.artist,
      source: 'personal_fm',
      cookie: account3.cookie,
    });
    // 安全：间隔随机 2-8s
    await sleep(2000 + Math.floor(Math.random() * 6000));
  }
  console.log(`本轮结束：共播放 ${seq} 首，本地计时 ${elapsedSecs}s（${Math.round(elapsedSecs / 60)} 分钟）`);
})();
