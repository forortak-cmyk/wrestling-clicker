// Translate only authored interface copy. Never rewrite names, form values or player content.
window.WCLocale = (() => {
  const {list, valid} = window.WCLanguages;
  const words = window.WCTranslations;
  const positions = {ru:0,en:1,kk:2};
  const ui = {
    hy: {
      title:'Ընտրիր լեզուն', settings:'Լեզու և արժույթ', loading:'Բեռնվում է…',
      hint:'Արժույթը ցուցադրվում է տեղեկության համար։ Լեզուն կարող ես փոխել պրոֆիլում։',
      save:'Պահպանվում է…', fail:'Չհաջողվեց պահպանել։ Ընտրիր կրկին։',
      login:'Բացիր խաղը Telegram-ում և նորից փորձիր։', retry:'Կրկին փորձել', close:'Փակել',
      amd:'Հայտերը հաշվարկվում են ՀՀ դրամով (AMD)։',
      check:'Գովազդի առկայությունը ստուգվում է…', blocked:'SDK-ն չի բեռնվել կամ արգելափակվել է։',
      preload:'Նախաբեռնումը հաջողվեց։ Ավտոմատ ցուցադրումը երաշխավորված չէ։'
    },
    ru: {
      title:'Выбери язык', settings:'Язык и валюта', loading:'Загрузка…',
      hint:'Валюта указана для справки. Язык можно изменить в профиле.',
      save:'Сохраняем…', fail:'Не удалось сохранить. Нажми на язык ещё раз.',
      login:'Открой игру в Telegram и повтори вход.', retry:'Повторить', close:'Закрыть',
      amd:'Заявки рассчитываются в армянских драмах (AMD).',
      info:'Суммы, включая историю, показаны примерно по курсу на',
      unavailable:'Курс недоступен. Показываем суммы в AMD.',
      check:'Проверяем наличие рекламы…', blocked:'SDK не загрузился или заблокирован.',
      preload:'Предзагрузка прошла. Автопоказ не гарантирован.'
    },
    kk: {
      title:'Тілді таңда', settings:'Тіл және валюта', loading:'Жүктелуде…',
      hint:'Валюта анықтама үшін көрсетіледі. Тілді профильде өзгерте аласың.',
      save:'Сақталуда…', fail:'Сақтау мүмкін болмады. Тілді қайта таңда.',
      login:'Ойынды Telegram арқылы ашып, қайта кір.', retry:'Қайталау', close:'Жабу',
      amd:'Өтінім сомасы армян драмымен (AMD) есептеледі.',
      info:'Барлық сома, соның ішінде бұрынғы өтінімдер де, мына күнгі бағам бойынша шамамен көрсетілген',
      unavailable:'Бағам қолжетімсіз. Сома AMD түрінде көрсетіледі.',
      check:'Жарнама тексерілуде…', blocked:'SDK жүктелмеді немесе бұғатталған.',
      preload:'Алдын ала жүктелді. Автоматты түрде көрсетілуіне кепілдік жоқ.'
    },
    en: {
      title:'Choose your language', settings:'Language and currency', loading:'Loading…',
      hint:'Currency estimates are for reference. You can change your language in Profile.',
      save:'Saving…', fail:'Could not save. Tap a language to retry.',
      login:'Open the game in Telegram and try again.', retry:'Try again', close:'Close',
      amd:'Requests are calculated in Armenian drams (AMD).',
      info:'All estimates, including past requests, use the rate for',
      unavailable:'Rates are unavailable. Amounts are shown in AMD.',
      check:'Checking for an ad…', blocked:'SDK failed to load or is blocked.',
      preload:'Preload succeeded. Automatic display is not guaranteed.'
    }
  };
  const el = id => document.getElementById(id);
  let language = 'hy', saved = null, busy = false, game, dialog;
  let rates, lastFetch = 0, pending;
  const bindings = [];
  const label = key => ui[language][key];
  const t = text => words[text]?.[positions[language]] ?? text;
  // Some Telegram WebViews have no Kazakh number/date data. Keep local separators.
  const localeTag = () => language === 'kk' && !Intl.NumberFormat.supportedLocalesOf('kk-KZ').length
    ? 'ru-RU' : list[language].tag;

  function capture() {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      if (node.parentElement?.closest('script,style,template,#languageDialog')) continue;
      const original = node.nodeValue;
      const key = original.trim();
      const target = node;
      if (Object.prototype.hasOwnProperty.call(words,key)) {
        bindings.push(() => { target.nodeValue = original.replace(key, () => t(key)); });
      }
    }
    for (const element of document.querySelectorAll('[placeholder],[aria-label],[title]')) {
      for (const attr of ['placeholder','aria-label','title']) {
        const key = element.getAttribute(attr);
        if (key && words[key]) bindings.push(() => element.setAttribute(attr,t(key)));
      }
    }
  }

  function apply(code) {
    language = code;
    document.documentElement.lang = language;
    for (const bind of bindings) bind();
    const item = list[language];
    el('profileLanguageTitle').textContent = label('settings');
    el('profileLanguage').textContent = item.name + ' · ' + item.currency;
    el('currencyLanguage').textContent = item.name + ' · ' + item.currency + ' ›';
    el('rateRetry').textContent = label('retry');
    if (saved) {
      try { localStorage.setItem('wc_lang', saved); } catch {}
      window.dispatchEvent(new Event('wc-language'));
    }
  }

  function panel(mode) {
    busy = mode === 'loading' || mode === 'saving';
    const options = mode === 'pick' || mode === 'saving' || mode === 'error';
    dialog.dataset.mode = mode;
    el('languageTitle').textContent = options ? label('title') : mode === 'login' ? label('login') : label('loading');
    el('languageHint').textContent = label('hint');
    el('languageHint').hidden = !options;
    el('languages').hidden = !options;
    el('languageRetry').hidden = mode !== 'login' || !game.tg.initData;
    el('languageRetry').textContent = label('retry');
    el('telegramOpen').hidden = mode !== 'login' || !!game.tg.initData;
    el('languageClose').hidden = !saved || busy;
    el('languageClose').setAttribute('aria-label',label('close'));
    el('languageMessage').textContent = mode === 'saving' ? label('save') : mode === 'error' ? label('fail') : '';
    for (const btn of el('languages').children) {
      btn.disabled = busy;
      btn.setAttribute('aria-pressed',String(btn.dataset.lang === saved));
    }
    if (!dialog.open) {
      if (dialog.showModal) dialog.showModal();
      else dialog.setAttribute('open','');
    }
  }

  function close() {
    if (dialog.close) dialog.close();
    else dialog.removeAttribute('open');
  }

  function startAds() {
    const template = el('adTemplate');
    if (template) {
      document.head.append(document.importNode(template.content,true));
      template.remove();
    }
  }

  async function choose(code) {
    if (busy || !valid(code) || !game.dataLoaded) return;
    if (code === saved) return close();
    panel('saving');
    let result;
    try { result = await game.callApi('setLanguage',{language:code}); } catch {}
    busy = false;
    if (!result?.ok || result.language !== code) {
      panel('error');
      el('languageMessage').textContent = ui[code].fail;
      return;
    }
    saved = code;
    apply(code);
    game.refreshLanguage();
    close();
    startAds();
  }

  function mount(app) {
    game = app;
    dialog = el('languageDialog');
    capture();
    // Telegram suggests the language of the prompt only. No choice is inferred or counted.
    const suggestion = game.tg.initDataUnsafe?.user?.language_code?.split('-')[0];
    apply(valid(suggestion) ? suggestion : 'en');
    for (const [code, item] of Object.entries(list)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.lang = btn.dataset.lang = code;
      const name = document.createElement('strong');
      name.textContent = item.name;
      const money = document.createElement('span');
      money.textContent = item.symbol+'  '+item.currency;
      btn.append(name,money);
      btn.onclick = () => choose(code);
      el('languages').append(btn);
    }
    dialog.addEventListener('cancel', e => {if (!saved || busy) e.preventDefault();});
    el('languageClose').onclick = () => { if (saved && !busy) close(); };
    el('languageRetry').onclick = () => {panel('loading'); void game.loadUserData();};
    el('rateRetry').onclick = () => updateRates(true);
    panel('loading');
  }

  function loaded(value) {
    if (!valid(value)) return panel('pick');
    saved = value;
    busy = false;
    apply(value);
    close();
    startAds();
  }

  function rate() {
    const row = rates?.[list[language].currency];
    const age = Math.floor(Date.now()/86400000)-Math.floor(Date.parse(row?.date)/86400000);
    return row && Number.isFinite(row.rate) && row.rate > 0 && age >= 0 && age <= 7 ? row : null;
  }

  function money(amd) {
    const amount = Number(amd);
    if (!Number.isFinite(amount)) return '—';
    const quote = rate();
    const tag = localeTag(), {symbol} = list[language];
    if (!quote) return amount.toLocaleString(tag) + ' ֏';
    const value = (amount * quote.rate).toLocaleString(tag,{minimumFractionDigits:2,maximumFractionDigits:2});
    return '≈ ' + (language === 'en' ? symbol + value : value + ' ' + symbol);
  }

  function paintRates() {
    const quote = rate();
    const amd = language === 'hy';
    const price = money(game.WITHDRAW_RATE_AMD);
    el('cashRate').textContent = game.WITHDRAW_RATE_COINS.toLocaleString(localeTag())+' 💰 '+(quote ? '' : '= ')+price;
    el('minimumCoins').textContent = '('+game.MIN_WITHDRAW_COINS.toLocaleString(localeTag())+' 💰)';
    el('cashMinimum').textContent = price;
    el('rateRetry').hidden = !!quote || amd || !!pending;
    el('rateNote').textContent = amd ? label('amd') : quote ?
      label('info')+' '+new Date(quote.date+'T00:00:00Z').toLocaleDateString(localeTag(),{timeZone:'UTC'})+
      ' · Frankfurter. '+label('amd') : (pending ? label('loading') : label('unavailable'))+' '+label('amd');
    game.updateWithdrawPreview();
    game.renderWithdrawalHistory();
  }

  async function updateRates(force = false) {
    if (language === 'hy' || (!force && rate() && Date.now() - lastFetch < 3600000)) return paintRates();
    if (!pending) {
      pending = (async () => {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(),6000);
        try {
          const res = await fetch('/api/game?public=rates',{signal:controller.signal,cache:force ? 'reload' : 'default'});
          if (!res.ok) return;
          const data = await res.json();
          if (data.ok && data.base === 'AMD') {
            rates = data.rates;
            lastFetch = Date.now();
          }
        } catch { /* Keep the AMD amount visible. */ }
        finally { clearTimeout(timeout); }
      })().finally(() => { pending = null; paintRates(); });
    }
    paintRates();
    return pending;
  }
  return {mount, loaded, failed:() => panel('login'), open:() => panel('pick'), t, label, money, updateRates,
    get language(){return language;},get tag(){return localeTag();}};
})();
