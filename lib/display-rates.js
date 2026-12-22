// Indicative prices only. No player information leaves this handler.
const source = 'https://api.frankfurter.dev/v2/rates?base=AMD&quotes=KZT,RUB,USD';
const day = 86400000;
let cache;
let pending;
function parseRates(rows, now) {
  const result = {};
  if (!Array.isArray(rows)) return result;
  const today = Math.floor(now / day) * day;
  for (const row of rows) {
    if (row?.base !== 'AMD' || !['KZT','RUB','USD'].includes(row.quote)) continue;
    if (!Number.isFinite(row.rate) || row.rate <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)) continue;
    const stamp = Date.parse(row.date + 'T00:00:00Z');
    if (!Number.isFinite(stamp) || stamp > today || today - stamp > 7*day ||
        new Date(stamp).toISOString().slice(0,10) !== row.date) continue;
    result[row.quote] = {date:row.date, rate:row.rate};
  }
  return result;
}
async function refresh() {
  const response = await fetch(source, {signal:AbortSignal.timeout(3500)});
  if (!response.ok) throw new Error('Rates unavailable');
  const rows = await response.json();
  const now = Date.now();
  const rates = parseRates(rows, now);
  if (!Object.keys(rates).length) throw new Error('Invalid rates');
  cache = {rows, expires:now + (Object.keys(rates).length === 3 ? 6*3600000 : 60000)};
}
async function getRates(res) {
  if (!cache || Date.now() >= cache.expires) {
    if (!pending) pending = refresh().finally(() => { pending = null; });
    try { await pending; } catch { /* A previously verified quote may still be fresh. */ }
  }
  const rates = parseRates(cache?.rows, Date.now());
  const complete = Object.keys(rates).length === 3;
  const ok = Object.keys(rates).length > 0;
  res.setHeader('Cache-Control', complete ? 'public, max-age=600, s-maxage=3600' : 'no-store');
  return res.status(ok ? 200 : 503).json({ok, base:'AMD', source:'Frankfurter', rates});
}
module.exports = {getRates, parseRates};
