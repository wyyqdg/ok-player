'use strict';

const runtime = require('./task-runtime');

function playbackTarget(value, required = false) {
  if (value === undefined && !required) return undefined;
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => key !== 'artistId') ||
    typeof value.artistId !== 'number' ||
    !Number.isSafeInteger(value.artistId) ||
    value.artistId <= 0
  )
    throw new runtime.TaskError('请明确选择有效的歌手 ID');
  return { artistId: value.artistId };
}

module.exports = { playbackTarget };
