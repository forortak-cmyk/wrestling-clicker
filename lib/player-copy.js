const {valid,contact} = require('../arena/languages');

const messages = {
  hy: {
    start:'Բարև՛։ Մարզի՛ր քո ըմբիշին ու փորձի՛ր հաղթել առաջին մենամարտում։',
    play:'🎮 Սկսել խաղը', news:'🏆 Մրցույթներ և նորություններ',
    support:'Վճարման հարցերով գրեք wrestlingclicker@gmail.com հասցեին։ Նշեք գործարքի համարը և օրը։ Մի ուղարկեք քարտի տվյալներ։',
    auto:'Ավտոսեղմում · 24 ժամ', diamond:'ադամանդ',
    autoInfo:'4 հարված/վրկ՝ բաց խաղում։ Ժամկետը սկսվում է վճարումից։ Առանց ավտոմատ երկարացման։',
    diamondInfo:'Միայն խաղի խանութի համար։ Չի փոխանակվում դրամի կամ մետաղադրամների հետ։',
    unavailable:'Այս գնումը հասանելի չէ։',refund:'Վերադարձ · −',buy:'Գնում · +',
    premium:'🎖 Պրեմիում անցագիրը ակտիվացված է։',coins:'մետաղադրամ։ Շնորհակալությու՛ն գնման համար։',
  },
  ru: {
    start:'Успеешь нажать 50 раз за 20 секунд? Тренируй борца и попробуй выиграть первый поединок!',
    play:'🎮 Начать игру', news:'🏆 Конкурсы и новости',
    support:'По вопросам оплаты пиши на wrestlingclicker@gmail.com. Укажи номер и дату операции. Не отправляй данные карты.',
    auto:'Автокликер · 24 часа', diamond:'алм.',
    autoInfo:'4 нажатия в секунду в открытой игре вне поединков. Срок действия с момента оплаты. Без автопродления.',
    diamondInfo:'Только для магазина игры. Обмен на деньги или монеты недоступен.',
    unavailable:'Эта покупка недоступна.',refund:'Возврат · −',buy:'Покупка · +',
    premium:'🎖 Премиальный пропуск активирован.',coins:'монет. Спасибо за покупку!',
  },
  kk: {
    start:'20 секундта 50 рет басып үлгересің бе? Балуаныңды жаттықтыр да, алғашқы белдесуде жеңіске жетуге тырыс!',
    play:'🎮 Ойынды бастау', news:'🏆 Байқаулар мен жаңалықтар',
    support:'Төлем туралы сұрақтарыңды wrestlingclicker@gmail.com мекенжайына жаз. Операция нөмірі мен күнін көрсет. Карта деректерін жіберме.',
    auto:'Автобасу · 24 сағат', diamond:'алмаз',
    autoInfo:'Ойын ашық кезде белдесуден тыс секундына 4 рет басады. Мерзімі төлем жасалған сәттен басталады. Автоматты түрде ұзартылмайды.',
    diamondInfo:'Тек ойын дүкеніне арналған. Ақшаға немесе монеталарға айырбасталмайды.',
    unavailable:'Бұл сатып алу қолжетімсіз.',refund:'Қайтару · −',buy:'Сатып алу · +',
    premium:'🎖 Premium рұқсаты қосылды.',coins:'монета. Сатып алғаныңа рақмет!',
  },
  en: {
    start:'Can you tap 50 times in 20 seconds? Train your wrestler and try to win your first fight!',
    play:'🎮 Play now', news:'🏆 Contests and news',
    support:'For payment help, email wrestlingclicker@gmail.com with your transaction ID and date. Never share card details.',
    auto:'Auto clicker · 24 hours', diamond:'diamonds',
    autoInfo:'4 taps per second while the game is open, outside fights. Starts at payment. No auto-renewal.',
    diamondInfo:'For the game shop only. Cannot be exchanged for cash or coins.',
    unavailable:'This purchase is unavailable.',refund:'Refund · −',buy:'Purchase · +',
    premium:'🎖 Premium pass activated.',coins:'coins. Thank you for your purchase!',
  }
};

function copy(language, hint) {
  const fallback = typeof hint === 'string' && hint.toLowerCase().split('-')[0];
  const code = valid(language) ? language : valid(fallback) ? fallback : 'hy';
  return {...messages[code],contact:contact[code]};
}

// The bot can greet a newcomer in their Telegram language without saving a preference.
async function forUser(db, id, hint) {
  if (id && db) {
    try {
      const {data} = await db.from('users').select('ui_language').eq('telegram_id',id).maybeSingle();
      return copy(data?.ui_language,hint);
    } catch { /* Localized receipts must not affect crediting or refunds. */ }
  }
  return copy(null,hint);
}
module.exports = {copy,forUser};
