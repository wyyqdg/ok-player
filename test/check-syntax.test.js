'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

function fixture(context) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ok-syntax-'));
  context.after(() => fs.rmSync(root, { recursive: true, force: true }));
  function write(file, contents) {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, contents);
  }
  write(
    'scripts/check-syntax.cjs',
    fs.readFileSync(path.join(__dirname, '../scripts/check-syntax.cjs')),
  );
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { stdio: 'pipe' });
  git('init', '--quiet');
  write('.gitignore', 'accounts*.js\ndata/\nnode_modules/\ndist/\n');
  write('root.js', 'void 0;');
  write('lib/deep/module.js', 'module.exports = 1;');
  write('scripts/valid.sh', '#!/usr/bin/env bash\nexit 0\n');
  git('add', '.');
  const run = () => {
    const result = spawnSync(process.execPath, ['scripts/check-syntax.cjs'], {
      cwd: root,
      encoding: 'utf8',
      timeout: 30000,
    });
    return { status: result.status, output: result.stdout + result.stderr };
  };
  return { root, write, git, run };
}

test('语法发现涵盖未忽略的新文件，不读取私有账号、依赖、产物和其他项目目录', (context) => {
  const { write, run } = fixture(context);
  for (const file of [
    'accounts.js',
    'accounts.local.js',
    'data/private.js',
    'node_modules/private.js',
    'dist/private.js',
    'backend-api/private.js',
    'frontend/private.js',
  ])
    write(file, 'invalid ignored fixture {');
  write('test/new.test.js', 'void 0;');
  const result = run();
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /Syntax checked 4 JavaScript and 1 shell files/);
});

test('语法发现包含旧入口和带连字符的文件，拒绝新文件的语法错误', (context) => {
  const { write, run } = fixture(context);
  write('musician-server.js', 'invalid fixture {');
  assert.notEqual(run().status, 0);
  write('musician-server.js', 'void 0;');
  write('-new.js', 'void 0;');
  assert.equal(run().status, 0);
  write('lib/new.js', 'invalid fixture {');
  assert.notEqual(run().status, 0);
});

test('已删除的跟踪文件不被再次解析，脚本不执行有效源文件', (context) => {
  const { root, write, run } = fixture(context);
  fs.unlinkSync(path.join(root, 'lib/deep/module.js'));
  write('test/not-executed.js', "throw new Error('must not execute');");
  const result = run();
  assert.equal(result.status, 0, result.output);
  assert.doesNotMatch(result.output, /must not execute/);
});
