(async () => {
  const tg = window.Telegram?.WebApp;
  if (!tg?.initData) return;
  const api = async (action,withdrawalId) => {
    const r = await fetch('/api/withdrawal-contact',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({action,initData:tg.initData,withdrawalId})});
    if (!r.ok) throw new Error('Unavailable');
    return r.json();
  };
  function make(tag,text) {
    const el = document.createElement(tag);
    el.textContent = text;
    return el;
  }
  const statusLabels={sending:'Итог пока неизвестен, повтор отключён',unknown:'Итог неизвестен, повтор отключён',
      accepted:'Telegram принял сообщение',fallback:'Сообщение появится в игре'};
  if (/^\/admin(?:\.html)?\/?$/.test(location.pathname)) {
    const section=make('section','');
    section.style.margin='20px 0';
    const refresh=make('button','Показать заявки на вывод');
    refresh.type='button';
    const body=make('div','');
    body.setAttribute('aria-live','polite');
    section.append(make('h2','Служебные сообщения по заявкам'),refresh,body);
    document.body.append(section);
    refresh.onclick=async()=>{
      refresh.disabled=true;
      body.textContent='Загрузка…';
      try {
        const {rows}=await api('list');
        body.replaceChildren();
        if (!rows.length) body.textContent='Нет заявок в ожидании.';
        for (const row of rows) {
          const line=make('p','Заявка №'+row.id+' · '+row.amd_amount+' ֏ · ');
          const existing=row.withdrawal_contact?.status ?? row.withdrawal_contact?.[0]?.status;
          const status=make('span',statusLabels[existing] || '');
          const button=make('button','Связаться по заявке');
          button.type='button';
          button.hidden=!!existing;
          button.onclick=async()=>{
            if(!window.confirm('Отправить одно служебное сообщение по заявке №'+row.id+'?'))return;
            button.disabled=true;
            try {
              const result=await api('send',String(row.id));
              status.textContent=statusLabels[result.status] || 'Проверь статус.';
            } catch (_) { status.textContent='Итог недоступен. Обнови список, прежде чем повторять.'; }
          };
          line.append(status,button); body.append(line);
        }
      } catch (_) { body.textContent='Список недоступен. Открой админку заново в Telegram.'; }
      finally { refresh.disabled=false; }
    };
    return;
  }
  try {
    const {notice}=await api('notice');
    if(!notice) return;
    const bar=make('aside','');
    bar.setAttribute('role','status');
    bar.style.cssText='position:fixed;z-index:1000;bottom:88px;left:12px;right:12px;max-width:400px;margin:auto;border-radius:12px;border:1px solid #6da8ff;padding:14px;background:#15253a;color:white;font:14px/1.5 sans-serif';
    const close=make('button','Լավ');
    const message=make('p',notice.text);
    const renderNotice=()=>{
      const lang=window.WCLocale?.language;
      close.textContent=({hy:'Լավ',ru:'Понятно',en:'OK',kk:'Түсінікті'})[lang] || 'OK';
      message.textContent=window.WCLanguages?.contact[lang] || notice.text;
    };
    renderNotice();
    window.addEventListener('wc-language',renderNotice);
    close.type='button';
    close.onclick=async()=>{
      close.disabled=true;
      try { await api('dismiss',notice.id); bar.remove(); window.removeEventListener('wc-language',renderNotice); }
      catch (_) { close.disabled=false; }
    };
    bar.append(message,close);
    document.body.append(bar);
  } catch (_) {}
})();
