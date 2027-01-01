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

function queueTarget(value) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => key !== 'songIds') ||
    !Array.isArray(value.songIds) ||
    !value.songIds.length ||
    value.songIds.length > 500 ||
    value.songIds.some((id) => typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) ||
    new Set(value.songIds).size !== value.songIds.length
  )
    throw new runtime.TaskError('请选择非空且不重复的听众作品清单，最多 500 首');
  return { songIds: [...value.songIds] };
}

function executionTarget(value, profile, required = false) {
  if (profile === 'queue') return value === undefined && !required ? undefined : queueTarget(value);
  if (value !== undefined && !['full', 'together'].includes(profile))
    throw new runtime.TaskError('当前任务不使用歌手或作品配置');
  return playbackTarget(value, required && ['full', 'together'].includes(profile));
}

module.exports = { playbackTarget, queueTarget, executionTarget };
