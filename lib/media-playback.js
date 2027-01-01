'use strict';

const { spawn } = require('node:child_process');
const { Readable } = require('node:stream');
const runtime = require('./task-runtime');

async function playMedia({
  url,
  signal,
  onProgress = () => {},
  spawnImpl = spawn,
  stallTimeoutMs = 90000,
} = {}) {
  signal?.throwIfAborted();
  if (!Number.isSafeInteger(stallTimeoutMs) || stallTimeoutMs < 1000 || stallTimeoutMs > 300000)
    throw new runtime.TaskError('媒体停滞超时需要在1000至300000毫秒之间');
  const address = new URL(url);
  if (!['https:', 'http:'].includes(address.protocol) || address.username || address.password)
    throw new runtime.TaskError('媒体地址必须是无凭据的 HTTP(S) URL');
  // Download before real-time decoding so a stalled CDN cannot strand FFmpeg's input.
  const downloadSignal = signal
    ? AbortSignal.any([signal, AbortSignal.timeout(60000)])
    : AbortSignal.timeout(60000);
  let audio;
  try {
    const response = await fetch(address, { signal: downloadSignal });
    if (!response.ok || !response.body)
      throw new runtime.TaskError(`媒体下载失败: HTTP ${response.status}`);
    const chunks = [];
    let bytes = 0;
    for await (const chunk of Readable.fromWeb(response.body)) {
      bytes += chunk.length;
      if (bytes > 64 * 1024 * 1024) throw new runtime.TaskError('媒体下载超过64MiB上限');
      chunks.push(chunk);
    }
    if (!bytes) throw new runtime.TaskError('媒体下载内容为空');
    audio = Buffer.concat(chunks, bytes);
  } catch (error) {
    if (signal?.aborted) throw new runtime.TaskError('媒体播放已取消');
    if (error instanceof runtime.TaskError) throw error;
    throw new runtime.TaskError(
      downloadSignal.aborted ? '媒体下载超过60秒，已停止' : '媒体下载连接失败，已停止',
    );
  }
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawnImpl(
      process.env.PROJECT_FFMPEG_PATH || require('ffmpeg-static'),
      [
        '-nostdin',
        '-hide_banner',
        '-loglevel',
        'error',
        '-re',
        '-protocol_whitelist',
        'pipe',
        '-i',
        'pipe:0',
        '-map',
        '0:a:0',
        '-vn',
        '-progress',
        'pipe:1',
        '-f',
        'null',
        '-',
      ],
      { stdio: ['pipe', 'pipe', 'ignore'] },
    );
    const transfer = new AbortController();
    child.stdin.on('error', () => {});
    const source = Readable.from([audio]);
    source.on('error', () => child.kill('SIGTERM'));
    source.pipe(child.stdin);
    let seconds = 0;
    let lastAdvance = Date.now();
    let stalled = false;
    let invalidProgress = false;
    let killTimer;
    const abort = () => {
      if (killTimer) return;
      child.kill('SIGTERM');
      killTimer = setTimeout(() => child.kill('SIGKILL'), 2000);
      killTimer.unref();
    };
    const watchdog = setInterval(() => {
      if (Date.now() - lastAdvance > stallTimeoutMs) {
        stalled = true;
        abort();
        transfer.abort();
      }
    }, 5000);
    watchdog.unref();
    let ended = false;
    let buffer = '';
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    child.stdout.on('data', (chunk) => {
      buffer += chunk.toString();
      if (buffer.length > 65536) {
        invalidProgress = true;
        abort();
        return;
      }
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        const match = /^out_time_us=(\d+)$/.exec(line.trim());
        if (match) {
          const next = Number(match[1]) / 1000000;
          if (next > seconds) {
            lastAdvance = Date.now();
            seconds = next;
            onProgress(seconds);
          }
        }
        if (line.trim() === 'progress=end') ended = true;
      }
    });
    const cleanup = () => {
      clearInterval(watchdog);
      transfer.abort();
      clearTimeout(killTimer);
      signal?.removeEventListener('abort', abort);
    };
    child.once('error', () => {
      cleanup();
      reject(new runtime.TaskError('无法启动 FFmpeg 媒体解码器'));
    });
    child.once('close', (code) => {
      cleanup();
      if (signal?.aborted) return reject(new runtime.TaskError('媒体播放已取消'));
      if (invalidProgress) return reject(new runtime.TaskError('媒体进度响应无效，已停止'));
      if (stalled)
        return reject(
          new runtime.TaskError(`媒体进度超过${stallTimeoutMs / 1000}秒未推进，已停止`),
        );
      if (code !== 0 || !ended || !Number.isFinite(seconds) || seconds <= 0)
        return reject(new runtime.TaskError('媒体未完整解码，停止播放上报'));
      resolve({ seconds, completed: true });
    });
  });
}

module.exports = { playMedia };
