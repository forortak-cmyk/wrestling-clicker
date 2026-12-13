'use strict';

function getNewsChannel(env = process.env) {
  const url = String(env.WRESTLER_NEWS_CHANNEL_INVITE || '').trim();
  const chatId = String(env.WRESTLER_NEWS_CHANNEL_ID || '').trim();
  if (!/^https:\/\/t\.me\/\+[A-Za-z0-9_-]{8,64}$/.test(url) ||
      !/^-100\d{7,16}$/.test(chatId)) return null;
  return { url, chatId };
}

module.exports = { getNewsChannel };
