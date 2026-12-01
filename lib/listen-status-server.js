const http = require('node:http');
const path = require('node:path');
const runtime = require('./task-runtime');

const defaultStateFile = path.resolve(__dirname, '..', '.monkeycode', 'listen-status.json');
const text = (value, fallback = '') => (typeof value === 'string' ? value : fallback);
const number = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
const id = (value) => (typeof value === 'string' ? value : number(value));
const seconds = (value) => ({
  account1: number(value?.account1),
  account2: number(value?.account2),
});

function readStatus(stateFile) {
  let state;
  try {
    state = runtime.readJson(stateFile, { running: false, status: 'idle' });
  } catch {
    state = { running: false, status: 'idle' };
  }
  if (!state || typeof state !== 'object' || Array.isArray(state)) state = {};
  const updatedAt = typeof state.updatedAt === 'string' ? state.updatedAt : number(state.updatedAt);
  const timestamp = typeof updatedAt === 'string' ? Date.parse(updatedAt) : updatedAt;
  const stale = Boolean(updatedAt) && Number.isFinite(timestamp) && Date.now() - timestamp > 60000;
  return {
    pid: number(state.pid),
    running: stale ? false : state.running === true,
    status: stale ? 'unknown' : text(state.status, 'idle'),
    updatedAt,
    stale,
    roomId: id(state.roomId),
    members: Array.isArray(state.members)
      ? state.members.filter(
          (member) =>
            typeof member === 'string' || (typeof member === 'number' && Number.isFinite(member)),
        )
      : [],
    artistId: id(state.artistId),
    totalSongs: number(state.totalSongs),
    totalPlayed: number(state.totalPlayed),
    maxSongs: number(state.maxSongs),
    currentSongId: id(state.currentSongId),
    currentSongName: text(state.currentSongName),
    progress: seconds(state.progress),
    lastError: text(state.lastError),
    history: Array.isArray(state.history)
      ? state.history
          .filter((entry) => entry && typeof entry === 'object' && !Array.isArray(entry))
          .map((entry) => ({
            songId: id(entry.songId),
            songName: text(entry.songName),
            seconds: seconds(entry.seconds),
            completedAt:
              typeof entry.completedAt === 'string' ? entry.completedAt : number(entry.completedAt),
          }))
      : [],
  };
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character];
  });
}

function renderPage(state) {
  const beijingTime = (value) => {
    const date = new Date(value);
    return value && Number.isFinite(date.getTime())
      ? date.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) + ' UTC+8'
      : '—';
  };
  const show = (value) => escapeHtml(value || '—');
  const history = state.history
    .map(
      (entry) => `<tr><td>${show(entry.songName)}</td><td>${show(entry.songId)}</td>
<td>${entry.seconds.account1} 秒 / ${entry.seconds.account2} 秒</td><td>${show(beijingTime(entry.completedAt))}</td></tr>`,
    )
    .join('');
  return `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>听歌状态</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f3f5f8;color:#17243a;font:1rem/1.6 system-ui,sans-serif}
main{max-width:960px;margin:auto;padding:24px}header,section{margin-bottom:20px}section{background:white;padding:24px;border-radius:12px}
h1,h2,p{margin:0 0 12px}h2{font-size:1.2rem}.big{font-size:clamp(1.6rem,5vw,2.5rem);font-weight:700}
dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:16px}dt{color:#43536b}dd{margin:0;font-weight:600}
.table-wrap{overflow-x:auto}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:12px;border-bottom:1px solid #d6dce5}
.song-name,dd,td,#last-error{overflow-wrap:anywhere}#last-error{white-space:pre-wrap}footer{color:#43536b}
@media(max-width:480px){main{padding:12px}section{padding:16px}}
</style></head>
<body><main><header><h1>听歌状态</h1><p id="clock"></p><p id="connection" role="status">每 3 秒自动更新</p></header>
<section aria-labelledby="current-heading"><h2 id="current-heading">当前播放</h2>
<p id="song-name" class="song-name big">${show(state.currentSongName)}</p>
<dl><div><dt>运行状态</dt><dd id="status">${show(state.status)}</dd></div>
<div><dt>正在运行</dt><dd id="running">${state.running ? '是' : '否'}</dd></div>
<div><dt>数据状态</dt><dd id="stale">${state.stale ? '已过期，状态未知' : '正常'}</dd></div>
<div><dt>房间 ID</dt><dd id="room-id">${show(state.roomId)}</dd></div>
<div><dt id="members-label">房间用户(${state.members.length})</dt><dd id="members">${show(state.members.join('、'))}</dd></div>
<div><dt>歌曲 ID</dt><dd id="song-id">${show(state.currentSongId)}</dd></div>
<div><dt>歌手 ID</dt><dd id="artist-id">${show(state.artistId)}</dd></div>
<div><dt>已播 / 总歌曲数 / 上限</dt><dd id="counts">${state.totalPlayed} / ${state.totalSongs} / ${state.maxSongs}</dd></div>
<div><dt>账号 1 进度</dt><dd id="account1">${state.progress.account1} 秒</dd></div>
<div><dt>账号 2 进度</dt><dd id="account2">${state.progress.account2} 秒</dd></div>
<div><dt>最后更新（北京时间）</dt><dd id="updated-at">${show(beijingTime(state.updatedAt))}</dd></div></dl></section>
<section aria-labelledby="history-heading"><h2 id="history-heading">播放历史</h2>
<div class="table-wrap" tabindex="0" role="region" aria-label="播放历史表格，可横向滚动"><table>
<caption>已完成歌曲及账号播放秒数</caption><thead><tr><th scope="col">歌曲</th><th scope="col">歌曲 ID</th><th scope="col">账号 1 / 账号 2</th><th scope="col">完成时间</th></tr></thead>
<tbody id="history">${history || '<tr><td colspan="4">暂无播放历史</td></tr>'}</tbody></table></div></section>
<section aria-labelledby="error-heading"><h2 id="error-heading">最近错误</h2><p id="last-error">${show(state.lastError || '无')}</p></section>
<footer>状态仅供查看</footer></main>
<script>
const put = (id, value) => { document.getElementById(id).textContent = String(value || '—'); };
const beijingTime = ${beijingTime.toString()};
function render(state) {
  put('song-name', state.currentSongName);
  put('status', state.status);
  put('running', state.running ? '是' : '否');
  put('stale', state.stale ? '已过期，状态未知' : '正常');
  put('room-id', state.roomId);
  put('members-label', '房间用户(' + state.members.length + ')');
  put('members', state.members.join('、'));
  put('song-id', state.currentSongId);
  put('artist-id', state.artistId);
  put('counts', state.totalPlayed + ' / ' + state.totalSongs + ' / ' + state.maxSongs);
  put('account1', state.progress.account1 + ' 秒');
  put('account2', state.progress.account2 + ' 秒');
  put('updated-at', beijingTime(state.updatedAt));
  put('last-error', state.lastError || '无');
  const rows = state.history.map(entry => {
    const row = document.createElement('tr');
    [entry.songName, entry.songId, entry.seconds.account1 + ' 秒 / ' + entry.seconds.account2 + ' 秒', beijingTime(entry.completedAt)].forEach(value => {
      const cell = document.createElement('td');
      cell.textContent = String(value || '—');
      row.appendChild(cell);
    });
    return row;
  });
  if (!rows.length) {
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = 4;
    cell.textContent = '暂无播放历史';
    row.appendChild(cell);
    rows.push(row);
  }
  document.getElementById('history').replaceChildren(...rows);
}
let pending = false;
async function poll() {
  if (pending) return;
  pending = true;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const endpoint = new URL('api/status', location.href);
    endpoint.searchParams.set('_t', Date.now());
    const response = await fetch(endpoint, { cache: 'no-store', signal: controller.signal });
    if (!response.ok) throw new Error('status');
    render(await response.json());
    put('connection', '已同步 ' + new Date().toLocaleTimeString('zh-CN', {timeZone: 'Asia/Shanghai'}) + ' · 每 3 秒自动更新');
  } catch {
    put('connection', '更新失败，正在重试；当前显示上次数据');
  } finally {
    clearTimeout(timeout);
    pending = false;
  }
}
setInterval(poll, 3000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
poll();
function clock() { put('clock', '北京时间 ' + new Date().toLocaleString('zh-CN', {timeZone: 'Asia/Shanghai', hour12: false})); }
clock();
setInterval(clock, 1000);
</script></body></html>`;
}

function startStatusServer({ stateFile = defaultStateFile, port = 8001, host = '0.0.0.0' } = {}) {
  const server = http.createServer((request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    if (request.method !== 'GET') {
      response.writeHead(405, { Allow: 'GET', 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('Method Not Allowed');
      return;
    }
    const pathname = request.url.split('?')[0];
    if (pathname !== '/' && pathname !== '/api/status') {
      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('Not Found');
      return;
    }
    const state = readStatus(stateFile);
    response.setHeader(
      'Content-Type',
      pathname === '/' ? 'text/html; charset=utf-8' : 'application/json; charset=utf-8',
    );
    response.end(pathname === '/' ? renderPage(state) : JSON.stringify(state));
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.removeListener('error', reject);
      resolve(server);
    });
  });
}

module.exports = { startStatusServer };

if (require.main === module) {
  startStatusServer({
    stateFile: process.env.LISTEN_STATUS_STATE_FILE || defaultStateFile,
    port: Number(process.env.LISTEN_STATUS_PORT || process.env.PORT || 8001),
    host: process.env.LISTEN_STATUS_HOST || process.env.HOST || '0.0.0.0',
  })
    .then((server) => console.log(`听歌状态服务已启动，端口 ${server.address().port}`))
    .catch(() => {
      console.error('听歌状态服务启动失败');
      process.exitCode = 1;
    });
}
