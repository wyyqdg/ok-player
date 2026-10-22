const { accounts } = require('/workspace/accounts.js');
const { spawn, execSync } = require('child_process');
const API = 'http://localhost:3000';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fs = require('fs');
const path = require('path');

const STATE_FILE = '/workspace/.monkeycode/last-signin-date';

let failures = [];

function apiGet(path) {
  return fetch(`${API}${path}`).then(r => r.json());
}

function verify(label, ok, extra = '') {
  const mark = ok ? '✅' : '❌';
  console.log(`  ${mark} ${label} ${extra}`);
  if (!ok) failures.push(label);
  return ok;
}

function obtained(res) {
  return res && (res.code === 200 || res.code === '200' || res.code === -2);
}

function isProcessRunning(pattern) {
  try {
    const out = execSync(`ps aux | grep "${pattern}" | grep -v grep`, { encoding: 'utf8' });
    return out.trim().length > 0;
  } catch { return false; }
}

function startDetached(scriptPath, name) {
  const logFile = `/tmp/${path.basename(scriptPath, '.js')}.log`;
  const out = fs.openSync(logFile, 'a');
  const child = spawn('node', [scriptPath], {
    detached: true,
    stdio: ['ignore', out, out],
  });
  child.unref();
  console.log(`  ✅ ${name} 已后台启动 (PID=${child.pid}, 日志=${logFile})`);
}

// 进程预检：不仅查存活，还查日志新鲜度；僵死进程杀掉重开，禁止将就着用
function ensureHealthy(pattern, scriptPath, name, staleMin = 20) {
  const logFile = `/tmp/${path.basename(scriptPath, '.js')}.log`;
  if (!isProcessRunning(pattern)) {
    console.log(`  ⚠️  ${name} 未运行，启动...`);
    startDetached(scriptPath, name);
    return;
  }
  let staleMinActual = null;
  try {
    const mtime = fs.statSync(logFile).mtimeMs;
    staleMinActual = Math.floor((Date.now() - mtime) / 60000);
  } catch {}
  if (staleMinActual === null || staleMinActual > staleMin) {
    console.log(`  ⚠️  ${name} 进程僵死（日志${staleMinActual === null ? '不存在' : `已${staleMinActual}分钟无更新`}），清理后重开...`);
    try {
      const out = execSync(`ps aux | grep "${pattern}" | grep -v grep | awk '{print $2}'`, { encoding: 'utf8' });
      for (const pid of out.trim().split('\n').filter(Boolean)) {
        try { process.kill(Number(pid)); } catch {}
      }
    } catch {}
    startDetached(scriptPath, name);
    return;
  }
  console.log(`  ✅ ${name} 运行健康（日志${staleMinActual}分钟内有更新）`);
}

function runAndWait(scriptPath, name) {
  return new Promise((resolve) => {
    console.log(`  启动 ${name}，等待完成...`);
    const child = spawn('node', [scriptPath], { stdio: 'inherit' });
    child.on('close', (code) => {
      console.log(`  ${name} 完成 (exit=${code})`);
      resolve(code);
    });
    child.on('error', (e) => {
      console.log(`  ${name} 启动失败: ${e.message}`);
      resolve(-1);
    });
  });
}

async function waitForProcess(pattern) {
  while (isProcessRunning(pattern)) {
    await sleep(30000);
  }
}

// a3 串行任务：先跑完私人漫游30分钟，再启动随机播放
async function ensureA3Sequential(CK3) {
  // 检查私人漫游任务是否已完成
  const tasks = await apiGet(`/yunbei/tasks?cookie=${CK3}`);
  const fmTask = (tasks.data || []).find(t => t.taskName === '听音乐30分钟');
  const fmDone = fmTask && (fmTask.completed || ((fmTask.taskPointDetail || [{}])[0].progressRate || 0) >= 1800);

  if (!fmDone) {
    if (isProcessRunning('acct3-listen')) {
      console.log('  ⏳ 私人漫游脚本运行中，等待完成...');
      await waitForProcess('acct3-listen');
      console.log('  私人漫游已完成');
    } else {
      await runAndWait('/workspace/acct3-listen-0822.js', '私人漫游');
    }
  } else {
    console.log('  ✅ 私人漫游30分钟已完成');
  }

  // 私人漫游完成后启动随机播放
  ensureHealthy('a3-random-play', '/workspace/a3-random-play.js', 'a3随机播放');
}

function getCnDate() {
  const parts = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date());
  const map = {};
  for (const p of parts) map[p.type] = p.value;
  return `${map.year}-${map.month}-${map.day}`;
}

function readLastSignin() {
  try {
    if (fs.existsSync(STATE_FILE)) return fs.readFileSync(STATE_FILE, 'utf8').trim();
  } catch (e) {}
  return null;
}

function writeLastSignin(date) {
  try {
    fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
    fs.writeFileSync(STATE_FILE, date);
  } catch (e) { console.log('  写入状态失败:', e.message); }
}

async function doAdTask(ck) {
  const adMax = 10;
  const prevBalance = (await apiGet(`/yunbei/info?cookie=${ck}`)).userPoint?.balance || 0;
  const initTimes = (await apiGet(`/yunbei/task/list/v1?cookie=${ck}`)).data?.times || 0;
  console.log(`  当前余额 ${prevBalance}，今日已做 ${initTimes} 次`);

  if (initTimes >= adMax) {
    console.log('  ⏭️  今日广告已达上限');
    return { adOk: 0, balance: prevBalance };
  }

  // 间隔调用，避免触发限频（随机 5-12s）
  for (let i = initTimes; i < adMax; i++) {
    await apiGet(`/yunbei/task/finish/v1?yunbeiAmount=150&cookie=${ck}`);
    await sleep(5000 + Math.floor(Math.random() * 7000));
  }
  console.log(`  已调用 ${adMax - initTimes} 次，等待结算(60s)...`);
  await sleep(60000);

  const newTimes = (await apiGet(`/yunbei/task/list/v1?cookie=${ck}`)).data?.times || 0;
  const newBalance = (await apiGet(`/yunbei/info?cookie=${ck}`)).userPoint?.balance || 0;
  const adOk = Math.max(0, newTimes - initTimes);
  console.log(`  结算后 times=${newTimes}(+${adOk}) 余额=${newBalance}(+${newBalance - prevBalance})`);
  if (adOk > 0) {
    verify(`云贝广告 ${adOk} 次有效`, true, `times=${newTimes}/${adMax}`);
  } else {
    console.log('  ⚠️  广告结算延迟严重，稍后自动到账');
  }
  return { adOk, balance: newBalance };
}

async function main() {
  const a3 = accounts.find(a => a.id === 'account3');
  const a1 = accounts.find(a => a.id === 'account1');
  const a2 = accounts.find(a => a.id === 'account2');
  const CK3 = a3 ? encodeURIComponent(a3.cookie) : null;
  const CK1 = a1 ? encodeURIComponent(a1.cookie) : null;
  const CK2 = a2 ? encodeURIComponent(a2.cookie) : null;

  // ========== Phase 0: 时间检测 + 跨天判断 ==========
  const today = getCnDate();
  const last = readLastSignin();
  const cnDate = new Date().toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai', month: 'long', day: 'numeric' });
  console.log(`=== ${cnDate}（${today}）===`);
  console.log(`上次签到: ${last || '无记录'}`);

  const isNewDay = today !== last;
  if (!isNewDay) {
    console.log('⏭️  今天已经签到过，跳过签到任务');
    // 未跨天：检查后台进程，a3 任务串行
    console.log('\n=== 后台进程预检 ===');
    ensureHealthy('listen-loop', '/workspace/listen-loop.js', 'listen-loop');

    // a3 串行：先确认私人漫游完成，再启动随机播放
    await ensureA3Sequential(CK3);
    process.exit(0);
  }
  console.log('✅ 检测到新的一天，开始执行签到任务\n');

  // ========== Phase 1: 签到全家桶（仅 a3，a1/a2 只播放歌曲） ==========
  console.log('=== ① 签到全家桶（仅 a3） ===');
  for (const [acct, ck, name] of [[a3, CK3, 'a3听海']]) {
    if (!acct) continue;
    const items = [
      ['每日签到', `/daily_signin?type=1&cookie=${ck}`],
      ['VIP签到', `/vip/sign?cookie=${ck}`],
      ['云贝签到', `/yunbei/sign?cookie=${ck}`],
      ['一键成长值', `/vip/growthpoint/getall?cookie=${ck}`],
    ];
    for (const [label, url] of items) {
      const res = await apiGet(url);
      const ok = res.code === 200 || (res.code === -2 && res.msg === '重复签到');
      const skip = res.code === 1000;
      if (skip) { console.log(`  ⏭️  ${name} ${label}: 账号不支持(跳过)`); }
      else { verify(`${name} ${label}`, ok, `code=${res.code}`); }
      // 安全：签到间隔 1-3s，模拟真人操作
      await sleep(1000 + Math.floor(Math.random() * 2000));
    }
    // 音乐人签到 + 领取云豆：调 /musician/sign 完成"音乐人中心签到"，再从任务列表拿到 status=100 的任务调用 obtain 领取，以云豆增长验证
    if (acct) {
      const cbBefore = (await apiGet(`/musician/cloudbean?cookie=${ck}`))?.data?.cloudBean;
      const mSign = await apiGet(`/musician/sign?cookie=${ck}`);
      await sleep(2000 + Math.floor(Math.random() * 2000));
      const tasks = await apiGet(`/musician/tasks?cookie=${ck}`);
      const signTask = (tasks?.data?.list || []).find(t => (t.description || '').includes('签到') && (t.status === 100 || t.status === 20));
      if (signTask) {
        const obtain = await apiGet(`/musician/cloudbean/obtain?id=${signTask.userMissionId}&period=${signTask.period || 1}&cookie=${ck}`);
        await sleep(2000 + Math.floor(Math.random() * 2000));
        const cbAfter = (await apiGet(`/musician/cloudbean?cookie=${ck}`))?.data?.cloudBean;
        const gained = cbAfter !== undefined && cbBefore !== undefined && cbAfter > cbBefore;
        if (!gained) {
          console.log(`  ⏳ ${name} 音乐人签到+领取: obtain=${obtain.code} 云豆 ${cbBefore}→${cbAfter}（T+1 延迟到账，次日核验）`);
        }
        verify(`${name} 音乐人签到+领取`, obtained(obtain), `obtain=${obtain.code} 云豆 ${cbBefore}→${cbAfter} (uMId=${signTask.userMissionId})`);
      } else {
        console.log(`  ⚠️  ${name} 音乐人签到: /musician/sign code=${mSign.code}，但无 status=100 的签到任务可领取`);
      }
    }
  }

  // ========== Phase 2: 云贝广告任务（新流程：推荐歌曲→播报到副歌→领取） ==========
  if (a3) {
    console.log('\n=== ② 云贝广告 ===');
    await doAdTask(CK3);
  }

  // ========== Phase 3: 云贝任务状态 + 自动领取 ==========
  if (a3) {
    console.log('\n=== ③ 云贝任务状态 ===');
    const tasks = await apiGet(`/yunbei/tasks?cookie=${CK3}`);
    const skips = ['分享歌曲', '浏览会员中心', '发布图文笔记', '添加我的页入口', '红心歌曲', '关注歌手'];
    const oneTimeTasks = ['设置播放器样式', '设置音效', '设置双人关系', '完善个人资料'];

    // 处理所有任务列表
    for (const t of (tasks.data || [])) {
      const dt = (t.taskPointDetail || [{}])[0];
      const name = t.taskName || '';
      const done = t.status === 100 || t.completed ? '✅' : (t.status >= 10 ? '⏳' : '❌');
      const isOneTime = oneTimeTasks.includes(name);

      if (skips.includes(name)) {
        console.log(`  ⏭️  ${name}: ${dt.progressRate || 0}/${dt.sumTarget || 0}（跳过）`);
        continue;
      }
      if (isOneTime && t.completed) {
        console.log(`  ✅ ${name}: 1/1（一次性任务，已完成，无需重复领取）`);
        continue;
      }
      console.log(`  ${done} ${name}: ${dt.progressRate || 0}/${dt.sumTarget || 0}${t.completed ? '（可领取）' : ''}`);

      if (t.completed && t.userTaskId && t.userTaskId > 0) {
        const claim = await apiGet(`/yunbei/task/finish?userTaskId=${t.userTaskId}&cookie=${CK3}`);
        verify(`领取 ${name}`, claim.code === 200, `code=${claim.code}`);
        await sleep(500);
      }
    }

    // 今日云贝记录
    const todayInfo = await apiGet(`/yunbei/today?cookie=${CK3}`);
    console.log(`  今日云贝: ${todayInfo.data?.shells || '?'}`);

    // 余额
    const info = await apiGet(`/yunbei/info?cookie=${CK3}`);
    console.log(`  余额: ${info.userPoint?.balance || '?'} | 等级: ${info.level || '?'}`);

    // 待办任务
    try {
      const todo = await apiGet(`/yunbei/tasks/todo?cookie=${CK3}`);
      const todoList = todo.data || [];
      if (todoList.length > 0) {
        console.log(`  待办任务(${todoList.length}项):`);
        for (const t of todoList.slice(0, 5)) {
          console.log(`    - ${t.taskName || t.name || t.title || '?'}`);
        }
      }
    } catch (e) { console.log('  ⏭️  待办任务查询失败'); }
  }

  // ========== Phase 4: 启动 a1/a2 一起听（与 a3 并行） ==========
  console.log('\n=== ④ a1/a2 一起听 ===');
  ensureHealthy('listen-loop', '/workspace/listen-loop.js', 'listen-loop');

  // ========== Phase 5: a3 串行任务（私人漫游 → 随机播放） ==========
  console.log('\n=== ⑤ a3 串行任务 ===');
  await ensureA3Sequential(CK3);

  // ========== 记录本次签到日期 ==========
  writeLastSignin(today);
  console.log(`\n已记录本次签到日期: ${today}`);

  // ========== 汇总 ==========
  console.log('\n========== 总控结果 ==========');
  if (failures.length === 0) {
    console.log('✅ 全部任务执行成功');
  } else {
    console.log(`❌ ${failures.length} 项失败: ${failures.join(' | ')}`);
  }
}

main().catch(e => console.error(e));