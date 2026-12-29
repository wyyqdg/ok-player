const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');

function sources(directory) {
  return fs.readdirSync(path.join(root, directory), { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) return sources(file);
    return entry.isFile() && /\.(?:js|cjs|mjs)$/.test(entry.name) ? [file] : [];
  });
}

const javascript = [
  'daily-ctl.js',
  'listen-loop.js',
  'acct3-listen-0822.js',
  'a3-random-play.js',
  'eslint.config.mjs',
  ...['lib', 'test', 'scripts'].flatMap(sources),
];
const shell = [
  'deploy.sh',
  'start.sh',
  'stop.sh',
  'auto-update-backend-api.sh',
  'auto-update-backend-api-watcher.sh',
  'lib/service-processes.sh',
];
let failures = 0;

for (const [command, flag, files] of [
  [process.execPath, '--check', javascript],
  ['bash', '-n', shell],
]) {
  for (const file of files) {
    const result = spawnSync(command, [flag, file], {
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
