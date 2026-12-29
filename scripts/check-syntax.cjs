const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const directories = ['lib', 'scripts', 'test'];
const legacyPrivateScripts = new Set([
  'accounts.example.js',
  'get-cookie.js',
  'monitor.js',
  'musician-server.js',
  'tasks-account2.js',
  'tasks-account2-room.js',
  'yunbei-push-all.js',
]);

function sources(directory) {
  const base = path.join(root, directory);
  if (!fs.statSync(base).isDirectory()) return [];
  return fs.readdirSync(base, { withFileTypes: true }).flatMap((entry) => {
    const file = path.posix.join(directory, entry.name);
    if (entry.isDirectory()) return sources(file);
    return entry.isFile() ? [file] : [];
  });
}

const files = [
  ...fs.readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    if (
      !entry.isFile() ||
      legacyPrivateScripts.has(entry.name) ||
      /^accounts.*\.js$/.test(entry.name)
    )
      return [];
    return [entry.name];
  }),
  ...directories.flatMap(sources),
].sort();
const javascript = files.filter((file) => /\.(?:js|cjs|mjs)$/.test(file));
const shell = files.filter((file) => /\.sh$/.test(file));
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
