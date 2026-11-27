module.exports = function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ ok: false });
  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).json({
    ok: true, enabled: process.env.MONETAG_REWARDS_ENABLED === 'true' &&
      Boolean(process.env.MONETAG_POSTBACK_SECRET)
  });
};
