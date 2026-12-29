'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
function markdown(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    return entry.isDirectory()
      ? markdown(file)
      : entry.isFile() && file.endsWith('.md')
        ? [file]
        : [];
  });
}
const files = [
  path.join(root, 'README.md'),
  path.join(root, 'frontend/README.md'),
  ...markdown(path.join(root, '.monkeycode/docs')),
];

test('公开文档的相对链接均指向仓库内存在的文件', () => {
  const failures = [];
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8').replace(/^```[^\n]*\n[\s\S]*?^```\s*$/gm, '');
    for (const match of content.matchAll(/\[[^\]\n]+\]\(([^\s)]+)\)/g)) {
      const target = match[1].split('#')[0];
      if (!target || /^[a-z]+:/i.test(target)) continue;
      const resolved = path.resolve(path.dirname(file), decodeURIComponent(target));
      const relative = path.relative(root, resolved);
      if (relative.startsWith('..') || path.isAbsolute(relative) || !fs.existsSync(resolved))
        failures.push(path.relative(root, file) + ' -> ' + target);
    }
  }
  assert.deepEqual(failures, []);
});

test('公开文档中的 Bash 示例均可解析且不会被执行', () => {
  let snippets = 0;
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8').replace(/\r/g, '');
    for (const match of content.matchAll(/^```bash\n([\s\S]*?)^```\s*$/gm)) {
      snippets++;
      const result = spawnSync('bash', ['-n'], {
        input: match[1],
        encoding: 'utf8',
        timeout: 10000,
      });
      assert.equal(
        result.status,
        0,
        path.relative(root, file) + ': ' + (result.error?.code || result.stderr),
      );
    }
  }
  assert.ok(snippets > 0);
});
