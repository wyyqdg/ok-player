const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
let candidates;
try {
  candidates = execFileSync(
    'git',
    ['--no-optional-locks', 'ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 10000 },
  ).split('\0');
} catch {
  console.error('Syntax discovery requires Git and a complete working tree.');
  process.exit(1);
}
const files = [...new Set(candidates)]
  .filter((file) => {
    if (!/^(?:[^/]+|(?:lib|scripts|test)\/.+)$/.test(file)) return false;
    if (!/\.(?:js|cjs|mjs|sh)$/.test(file)) return false;
    const source = path.join(root, file);
    return fs.existsSync(source) && fs.lstatSync(source).isFile();
  })
  .sort();
const javascript = files.filter((file) => /\.(?:js|cjs|mjs)$/.test(file));
const shell = files.filter((file) => /\.sh$/.test(file));
let failures = 0;

for (const [command, flag, files] of [
  [process.execPath, '--check', javascript],
  ['bash', '-n', shell],
]) {
  for (const file of files) {
    const result = spawnSync(command, [flag, path.join(root, file)], {
      cwd: root,
      stdio: 'inherit',
      timeout: 10000,
    });
    if (result.error || result.status !== 0) {
      console.error(`Syntax check failed: ${file} (${result.error?.code || result.status})`);
      failures++;
    }
  }
}

if (failures) process.exitCode = 1;
else console.log(`Syntax checked ${javascript.length} JavaScript and ${shell.length} shell files.`);
