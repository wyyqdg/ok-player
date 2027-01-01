'use strict';

const runtime = require('./lib/task-runtime');
const { runDaily } = require('./lib/daily');
const { parseDailyArgs, runDailySelected } = require('./lib/cli-selection');

if (require.main === module) {
  let selection;
  try {
    selection = parseDailyArgs(
      process.argv.slice(2).filter((argument) => argument !== '--lock-held'),
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
  if (selection) {
    const stateDir = runtime.cliStateDir();
    runtime.runCli(({ signal }) => runDailySelected(selection, { signal, stateDir }), {
      lockName: selection.readOnly ? undefined : 'daily-ctl',
      stateDir,
    });
  }
}

module.exports = { runDaily, parseArgs: parseDailyArgs, runSelected: runDailySelected };
