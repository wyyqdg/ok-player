'use strict';

const { cleanText } = require('./errors');

function textOf(...values) {
  const text = values.find((value) => typeof value === 'string' && value.trim());
  return cleanText(text?.trim(), 120);
}

function amount(...values) {
  for (const value of values) {
    if (typeof value !== 'number' && !(typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value)))
      continue;
    const number = Number(value);
    if (number >= 0 && number <= Number.MAX_SAFE_INTEGER) return number;
  }
  return null;
}

function ratio(current, target) {
  return current !== null && target > 0 ? current + ' / ' + target : '';
}

function progressText(task) {
  const label = textOf(task.taskProgressText, task.progressText);
  if (label) return label;
  if (Array.isArray(task.taskPointDetail)) {
    const points = task.taskPointDetail.map((point) =>
      ratio(amount(point?.progressRate), amount(point?.sumTarget)),
    );
    if (points.length && points.every(Boolean)) return points.join(' · ');
  }
  return ratio(
    amount(task.currentProgress, task.progress),
    amount(task.targetProgress, task.targetWorth, task.target),
  );
}

function taskFacts(task, parent) {
  return {
    progress: progressText(task),
    requirement: textOf(
      task.taskDesc,
      task.stageDescription,
      task.description,
      task.desc,
      parent?.taskDesc,
      parent?.description,
      parent?.desc,
    ),
    reward: textOf(task.rewardName, task.rewardDesc, task.rewardDescription),
  };
}

module.exports = { textOf, amount, taskFacts };
