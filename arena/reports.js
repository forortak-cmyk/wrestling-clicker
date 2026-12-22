// Aggregates only. Paste six numeric columns into C9:H20 of KZ-tracker.xlsx.
const WCReports = (() => {
  const tracker = ['tt_kz_bio','ig_kz_bio','club_kz_ala01','club_kz_ast01',
    'tg_kz_sport01','tg_kz_game01','blog_kz_ru01','blog_kz_kk01',
    'tt_kz_bio2','ig_kz_bio2','tg_kz_sport02','tg_kz_game02'];
  const fields = ['players','starts','mature1','returns1','mature7','returns7'];
  const pct = (n, total) => total ? (100*n/total).toLocaleString('ru-RU',{maximumFractionDigits:1})+'%' : '—';
  const get = id => document.getElementById(id);

  function languages(stats) {
    const rows = [...Object.entries(window.WCLanguages.list), ['unset',{name:'Ещё не выбрали', currency:'—'}]];
    if (!stats.languages) return '<p>Языки временно недоступны</p>';
    return '<table><thead><tr><th>Язык игры</th><th>Валюта</th><th>Игроков</th><th>Доля</th></tr></thead><tbody>' +
      rows.map(([key, item]) => {
        const n = Number(stats.languages[key] || 0);
        return '<tr><td>'+item.name+'</td><td>'+item.currency+'</td><td><b>'+n+'</b></td><td>'+pct(n,stats.totalUsers)+'</td></tr>';
      }).join('') + '</tbody></table>';
  }

  function paint(report) {
    const root = get('kzResults');
    const rows = report.sources;
    get('kzStart').value = report.since;
    const sample = rows.filter(row => tracker.includes(row.campaign));
    const totals = Object.fromEntries(fields.map(key => [key,sample.reduce((n,r) => n+Number(r[key]),0)]));
    const text = (tag, value) => {
      const node = document.createElement(tag);
      node.textContent = value;
      return node;
    };
    root.replaceChildren(text('p','Регистрации с '+report.since+' по '+report.until+' включительно. Сегодня в Алматы '+report.today+'.'));
    if (!rows.length) {
      root.append(text('p','По ссылкам первого запуска пока нет новых игроков.'));
      return;
    }
    const table = document.createElement('table');
    function line(values, header) {
      const tr = table.insertRow();
      for (const value of values) tr.append(text(header ? 'th' : 'td', value));
    }
    line(['Метка','Новые','Начали','D1','D7'],true);
    const cells = r => [r.campaign,r.players,r.starts,r.returns1+'/'+r.mature1,r.returns7+'/'+r.mature7];
    line(cells({...totals,campaign:'12 меток плана'}));
    for (const r of rows) line(cells({...r,campaign:(tracker.includes(r.campaign)?'':'* ')+r.campaign}));
    const scroll = document.createElement('div');
    scroll.style.overflowX = 'auto';
    scroll.append(table);
    root.append(scroll,text('p','Старт '+pct(totals.starts,totals.players)+' · D1 '+pct(totals.returns1,totals.mature1)+' · D7 '+pct(totals.returns7,totals.mature7)));
    root.append(text('p','* Тесты club_qa01 и прочие метки вне плана не входят в итог и копию. D1 и D7 показывают возвраты среди тех, у кого день уже закончился.'));
    if (!sample.length) return;
    const lines = tracker.map(key => {
      const row = sample.find(r => r.campaign===key);
      return fields.map(field => row ? String(Number(row[field])) : '').join('\t');
    }).join('\n');
    const button = text('button','Скопировать 12 строк в Excel');
    button.type = 'button';
    const note = text('p','Вставь в C9 листа «Игроки». Замени предыдущий снимок за тот же период. Расходы заполняются отдельно.');
    const manual = text('textarea','');
    manual.readOnly = true;
    manual.hidden = true;
    manual.value = lines;
    button.onclick = async () => {
      try {
        await navigator.clipboard.writeText(lines);
        button.textContent = 'Скопировано · вставь в C9';
      } catch {
        manual.hidden = false;
        manual.focus();
        manual.select();
        note.textContent = 'Скопируй выделенные строки вручную и вставь в C9 листа «Игроки».';
      }
    };
    root.append(button,note,manual);
  }

  function wire(initData) {
    const start = get('kzStart');
    const refresh = get('kzRefresh');
    async function run() {
      const root = get('kzResults');
      refresh.disabled = start.disabled = true;
      root.textContent = 'Считаем возвраты…';
      try {
        const res = await fetch('/api/admin-data',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({action:'kzReport',initData,from:start.value || null})});
        const data = await res.json();
        if (!data.ok) throw new Error('No report');
        paint(data.report);
      } catch {
        root.textContent = 'Отчёт недоступен. Проверь дату и повтори.';
      } finally { refresh.disabled = start.disabled = false; }
    }
    refresh.onclick = run;
    start.onchange = () => {get('kzResults').textContent='Нажми «Обновить», чтобы применить дату.';};
    void run();
  }
  return {languages,wire};
})();
