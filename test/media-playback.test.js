const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { ReadableStream } = require('node:stream/web');
const { playMedia } = require('../lib/media-playback');

for (const oversized of [false, true]) {
  test(
    oversized
      ? '异常媒体进度有界并终止不响应 SIGTERM 的解码器'
      : '媒体停滞后升级 SIGKILL，不会永久卡住后台账号锁',
    async (context) => {
      context.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'] });
      context.mock.method(globalThis, 'fetch', async () => new Response(new Uint8Array([1])));
      const child = new EventEmitter();
      child.stdin = new PassThrough();
      child.stdout = new PassThrough();
      const signals = [];
      child.kill = (signal) => {
        signals.push(signal);
        if (signal === 'SIGKILL') child.emit('close', null);
        return true;
      };
      let began;
      const started = new Promise((resolve) => {
        began = resolve;
      });
      const playing = playMedia({
        url: 'http://127.0.0.1/fixture',
        stallTimeoutMs: 1000,
        spawnImpl(_command, args) {
          assert.equal(args[args.indexOf('-protocol_whitelist') + 1], 'pipe');
          began();
          return child;
        },
      });
      const rejected = assert.rejects(playing, oversized ? /进度响应无效/ : /进度超过/);
      await started;
      if (oversized) child.stdout.write('x'.repeat(65537));
      else context.mock.timers.tick(5001);
      assert.deepEqual(signals, ['SIGTERM']);
      context.mock.timers.tick(2000);
      await rejected;
      assert.deepEqual(signals, ['SIGTERM', 'SIGKILL']);
    },
  );
}

test('真实 FFmpeg 按媒体时间解码本地音频并报告完成', async (t) => {
  const samples = 8000;
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(16000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(samples * 2, 40);
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'audio/wav', 'content-length': wav.length });
    res.end(wav);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const progress = [];
  const result = await playMedia({
    url: `http://127.0.0.1:${server.address().port}/song.wav`,
    onProgress: (seconds) => progress.push(seconds),
  });
  assert.equal(result.completed, true);
  assert.ok(result.seconds >= 0.9 && result.seconds <= 1.1);
  assert.ok(progress.length > 0);
});

test('已取消媒体不得启动解码器', async () => {
  await assert.rejects(playMedia({ url: 'https://example.com/song', signal: AbortSignal.abort() }));
});

test('下载失败不启动解码器，也不报告播放完成', async (t) => {
  const server = http.createServer((_req, res) => {
    res.writeHead(503);
    res.end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await assert.rejects(
    playMedia({
      url: `http://127.0.0.1:${server.address().port}/song`,
      spawnImpl: () => assert.fail('下载失败不得启动解码器'),
    }),
    /媒体下载失败: HTTP 503/,
  );
});

test('播放进度短暂停滞超过30秒仍允许媒体继续完成', async () => {
  const progress = new PassThrough();
  const input = new PassThrough();
  const child = new EventEmitter();
  child.stdin = input;
  child.stdout = progress;
  child.kill = () => true;
  const spawnImpl = () => {
    setTimeout(() => {
      progress.write('out_time_us=1000000\nprogress=continue\n');
      setTimeout(() => {
        progress.write('out_time_us=41000000\nprogress=continue\nprogress=end\n');
        child.emit('close', 0);
      }, 1100);
    }, 0).unref();
    return child;
  };
  const fetchImpl = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array([1]));
        controller.close();
      },
    }),
  });
  try {
    const result = await playMedia({
      url: 'http://127.0.0.1/audio',
      spawnImpl,
      stallTimeoutMs: 1000,
    });
    assert.equal(result.completed, true);
    assert.equal(result.seconds, 41);
  } finally {
    globalThis.fetch = fetchImpl;
  }
});
