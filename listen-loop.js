'use strict';

const runtime = require('./lib/task-runtime');
const { checkPlayback } = require('./lib/playback-checks');
const { parseTogetherArgs, runTogetherSelected } = require('./lib/cli-selection');

if (require.main === module) {
  let selection;
  try {
    selection = parseTogetherArgs(
      process.argv.slice(2).filter((argument) => argument !== '--lock-held'),
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
  if (selection) {
    const stateDir = runtime.cliStateDir();
    runtime.runCli(({ signal }) => runTogetherSelected(selection, { signal, stateDir }), {
      lockName: selection.readOnly ? undefined : 'listen-loop-' + selection.pair.join('-'),
      stateDir,
    });
  }
}

module.exports = { checkPlayback, parseArgs: parseTogetherArgs, runSelected: runTogetherSelected };
