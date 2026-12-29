'use strict';

class PanelError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function cleanText(value, max = 160) {
  if (typeof value !== 'string') return '';
  if (/cookie|MUSIC_[UA]|__csrf|authorization|https?:\/\/|bearer\s|[a-z0-9_=-]{45,}/i.test(value))
    return '敏感内容已隐藏';
  return value
    .replace(/[\r\n\t]/g, ' ')
    .replace(/\d{7,}/g, '***')
    .slice(0, max);
}

module.exports = { PanelError, cleanText };
