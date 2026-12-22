// Shared by the Mini App, bot and API. Only an explicit choice is saved.
(function () {
  const list = {
    hy: { name: 'Հայերեն', tag: 'hy-AM', currency: 'AMD', symbol: '֏' },
    ru: { name: 'Русский', tag: 'ru-RU', currency: 'RUB', symbol: '₽' },
    kk: { name: 'Қазақша', tag: 'kk-KZ', currency: 'KZT', symbol: '₸' },
    en: { name: 'English', tag: 'en-US', currency: 'USD', symbol: '$' }
  };
  const valid = value => typeof value === 'string' && Object.prototype.hasOwnProperty.call(list,value);
  function count(users) {
    const result = {hy:0, ru:0, kk:0, en:0, unset:0};
    for (const u of users) result[valid(u.ui_language) ? u.ui_language : 'unset']++;
    return result;
  }
  const contact = {
    hy:'Բարև։ Խնդրում ենք քո դուրսբերման հայտի վերաբերյալ գրել մեզ՝ wrestlingclicker@gmail.com հասցեով։ Քարտի տվյալներ մի՛ ուղարկիր։',
    ru:'Привет! По твоей заявке на вывод напиши нам на wrestlingclicker@gmail.com. Не отправляй данные карты.',
    kk:'Сәлем! Ақша шығару өтінімі бойынша бізге wrestlingclicker@gmail.com мекенжайына жаз. Карта деректерін жіберме.',
    en:'Hi! Please email wrestlingclicker@gmail.com about your withdrawal request. Never send card details.'
  };
  const api = {list, valid, count, contact};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.WCLanguages = api;
})();
