// 戰略總覽：每 15 秒自動抓最新資料
const REFRESH_MS = 15000;
const SITE_COLORS = ['#3b82f6', '#8b5cf6', '#14b8a6', '#ec4899', '#f59e0b', '#06b6d4', '#84cc16', '#a855f7', '#0ea5e9', '#f43f5e'];
let lastOk = null;

function tickClock() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  document.getElementById('clock-time').textContent = `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  document.getElementById('clock-date').textContent = `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}（${WD[d.getDay()]}）`;
}

function listBox(cls, title, items, renderItem, emptyText, hot) {
  const max = 6;
  const shown = items.slice(0, max).map(renderItem).join('');
  const more = items.length > max ? `<div class="more">…還有 ${items.length - max} 項</div>` : '';
  return `<div class="al ${cls}${hot && items.length ? ' hot' : ''}">
    <h3><span>${title}</span><span class="cnt">${items.length}</span></h3>
    ${items.length ? `<ul>${shown}</ul>${more}` : `<div class="none">${emptyText}</div>`}
  </div>`;
}

function renderAlerts(a) {
  const html = [
    listBox('al-upcoming', '🚚 3 天內進場', a.upcoming, x => `<li>
        <span class="tag ${x.missed ? 't-red' : 't-blue'}">${x.missed ? `應進場 ${-x.days} 天未開始` : relDays(x.days)}</span>
        <b>${esc(x.stage)}</b> ${x.crew ? `· ${esc(x.crew)}` : ''}<br><span class="site">${esc(x.site)} · ${fmtD(x.date)}</span></li>`,
      '近 3 天沒有工班進場'),
    listBox('al-materials', '🎨 7 天內選材到期', a.materials, x => `<li>
        <span class="tag ${x.days < 0 ? 't-red' : x.days <= 3 ? 't-yellow' : ''}">${x.days < 0 ? `逾期 ${-x.days} 天` : relDays(x.days)}</span>
        <b>${esc(x.item)}</b><br><span class="site">${esc(x.site)} · ${fmtD(x.date)} 截止</span></li>`,
      '沒有快到期的選材'),
    listBox('al-delayed', '⛔ 已延誤工序', a.delayed, x => `<li>
        <span class="tag t-red">延誤 ${x.days} 天</span>
        <b>${esc(x.stage)}</b> ${x.crew ? `· ${esc(x.crew)}` : ''}<br><span class="site">${esc(x.site)} · 原訂 ${fmtD(x.date)} 完成</span></li>`,
      '目前沒有延誤 👍', true),
    listBox('al-payments', '💰 可請款未收', a.payments, x => `<li>
        <span class="tag t-green">${money(x.amount)}</span>
        <b>第 ${x.seq} 期 ${x.pct}%</b><br><span class="site">${esc(x.site)} · ${esc(x.trigger)}</span></li>`,
      '沒有待收款項'),
    listBox('al-conflicts', '⚠ 工班撞期', a.conflicts, x => `<li>
        <span class="tag t-red">${fmtD(x.from)}${x.to !== x.from ? '–' + fmtD(x.to) : ''}</span>
        <b>${esc(x.crew)}</b><br><span class="site">${esc(x.a)}<br>${esc(x.b)}</span></li>`,
      '沒有工班撞期', true),
  ];
  document.getElementById('alerts').innerHTML = html.join('');
}

function renderSummary(cards) {
  const c = { green: 0, yellow: 0, red: 0 };
  cards.forEach(x => c[x.light]++);
  document.getElementById('summary').innerHTML = `
    <span>進行中工地 <b>${cards.length}</b> 個</span>
    <span><i class="dot red"></i>延誤 <b>${c.red}</b></span>
    <span><i class="dot yellow"></i>注意 <b>${c.yellow}</b></span>
    <span><i class="dot green"></i>正常 <b>${c.green}</b></span>`;
}

function renderCards(cards) {
  const el = document.getElementById('cards');
  if (!cards.length) {
    el.innerHTML = '<div class="empty">目前沒有進行中的工地。到「編輯資料」新增一個吧！</div>';
    return;
  }
  el.innerHTML = cards.map(c => {
    const cur = c.current.length
      ? c.current.map(s => `${esc(s.name)}${s.crew ? `<small style="color:var(--muted)">（${esc(s.crew)}）</small>` : ''}`).join('、')
      : (c.done === c.total && c.total ? '全部完成' : '尚未開工');
    const nx = c.next
      ? `<b>${esc(c.next.name)}</b> · ${fmtD(c.next.plan_start)} 進場${c.next.days !== null ? `（${relDays(c.next.days)}）` : ''}`
      : '<span style="color:var(--muted)">無</span>';
    let mat = '<span style="color:var(--muted)">無待決定選材</span>';
    if (c.nearest_mat) {
      const m = c.nearest_mat;
      const cls = m.days === null ? '' : m.days < 0 ? 't-red' : m.days <= 3 ? 't-yellow' : '';
      mat = `${esc(m.item)} · <span class="${cls}">${m.due_date ? fmtD(m.due_date) + ' 截止' : '未定截止日'}${m.days !== null ? `（${m.days < 0 ? '逾期 ' + (-m.days) + ' 天' : relDays(m.days)}）` : ''}</span>`;
    }
    const reasons = c.reasons.length ? `<div class="reasons">${c.reasons.slice(0, 4).map(r => `<div>${esc(r)}</div>`).join('')}${c.reasons.length > 4 ? `<div>…等 ${c.reasons.length} 項</div>` : ''}</div>` : '';
    const issue = c.last_issue ? `<div class="issue">📝 ${esc(c.last_issue.content)} <small>— ${esc(c.last_issue.author)} ${esc(c.last_issue.ts.slice(5))}</small></div>` : '';
    return `<article class="card ${c.light}">
      <div class="card-head">
        <span class="light ${c.light}" title="${LIGHT_TEXT[c.light]}"></span>
        <div>
          <h2>${esc(c.name)}</h2>
          <div class="sub">${esc(c.client)} · 工務 ${esc(c.engineer || '—')} · 業務 ${esc(c.sales || '—')} · 完工 ${fmtD(c.end_date)}</div>
        </div>
        <span class="badge ${c.light}">${LIGHT_TEXT[c.light]}${c.manual_light ? '<span class="manual">手動</span>' : ''}</span>
      </div>
      <div class="prog">
        <div class="prog-top"><span>整體進度 ${c.done}/${c.total} 項工序</span><b>${c.progress}%</b></div>
        <div class="bar"><i style="width:${c.progress}%"></i></div>
      </div>
      <dl class="rows">
        <dt>目前工種</dt><dd class="big">${cur}</dd>
        <dt>下一個</dt><dd>${nx}</dd>
        <dt>選材截止</dt><dd>${mat}</dd>
      </dl>
      ${reasons}${issue}
    </article>`;
  }).join('');
}

function renderGantt(g, siteOrder) {
  const el = document.getElementById('gantt');
  const start = new Date(g.start + 'T00:00:00');
  const days = g.days;
  const dayInfo = [];
  for (let i = 0; i < days; i++) {
    const d = new Date(start); d.setDate(d.getDate() + i);
    dayInfo.push({ d, we: d.getDay() === 0 || d.getDay() === 6, wk: d.getDay() === 1 && i > 0 });
  }
  const colorOf = id => SITE_COLORS[Math.max(0, siteOrder.indexOf(id)) % SITE_COLORS.length];
  const head = dayInfo.map((x, i) => `<div class="g-day${x.we ? ' we' : ''}${i === 0 ? ' today' : ''}${x.wk ? ' wk' : ''}">
      ${x.d.getDate() === 1 || i === 0 ? (x.d.getMonth() + 1) + '/' : ''}${x.d.getDate()}<br>${WD[x.d.getDay()]}</div>`).join('');
  const bg = `<div class="g-bg">${dayInfo.map((x, i) => `<i class="${x.we ? 'we' : ''}${i === 0 ? ' today' : ''}${x.wk ? ' wk' : ''}"></i>`).join('')}</div>`;
  const dayIdx = s => Math.round((new Date(s + 'T00:00:00') - start) / 86400000);

  if (!g.rows.length) {
    el.innerHTML = '<div class="g-empty">未來 4 週還沒有排工班。到編輯頁幫工序填上「工班」和「預計進場/完成日」就會出現在這裡。</div>';
    return;
  }
  const rows = g.rows.map(r => {
    // 分道：重疊的工作往下排
    const lanes = [];
    const placed = r.bars.map(b => {
      const s = dayIdx(b.start), e = dayIdx(b.end);
      const cs = Math.max(0, s), ce = Math.min(days - 1, e);
      let lane = lanes.findIndex(endAt => endAt < cs);
      if (lane === -1) { lane = lanes.length; lanes.push(ce); } else lanes[lane] = ce;
      return { b, s, e, cs, ce, lane };
    });
    const h = Math.max(1, lanes.length) * 2.2 + 0.5;
    const bars = placed.map(p => {
      const left = p.cs / days * 100, width = (p.ce - p.cs + 1) / days * 100;
      const cls = `g-bar${p.b.conflict ? ' bad' : ''}${p.s < 0 ? ' cut-l' : ''}${p.e > days - 1 ? ' cut-r' : ''}`;
      const tip = `${p.b.site}｜${p.b.stage}｜${fmtD(p.b.start)} ~ ${fmtD(p.b.end)}${p.b.conflict ? '｜撞期！' : ''}`;
      const short = p.b.site.replace('【範例】', '');
      return `<div class="${cls}" title="${esc(tip)}" style="left:calc(${left}% + 2px);width:calc(${width}% - 4px);top:${p.lane * 2.2 + 0.25}rem;background:${colorOf(p.b.site_id)}">${p.b.conflict ? '⚠ ' : ''}${esc(short)}・${esc(p.b.stage)}</div>`;
    }).join('');
    return `<div class="g-row">
      <div class="g-label${r.conflict ? ' bad' : ''}">${r.conflict ? '⚠ ' : ''}${esc(r.crew)}${r.conflict ? '<small>同時排兩個工地</small>' : ''}</div>
      <div class="g-track" style="height:${h}rem">${bg}${bars}</div>
    </div>`;
  }).join('');
  el.innerHTML = `<div class="g-inner">
    <div class="g-head"><div class="g-label" style="color:var(--muted);font-weight:400">工班</div><div class="g-days">${head}</div></div>
    ${rows}</div>`;
}

function renderUrl(urls) {
  const lan = urls.lan && urls.lan.length ? urls.lan : [urls.local];
  // 同時接網路線和 Wi-Fi 時會有兩個網址，全部列出來，連得上哪個就用哪個
  document.getElementById('url').innerHTML = `手機/其他電腦打開：${lan.map(u => `<b>${esc(u)}</b>`).join(' 或 ')}`;
}

async function refresh() {
  const sync = document.getElementById('sync');
  try {
    const data = await api('GET', '/api/dashboard');
    renderAlerts(data.alerts);
    renderSummary(data.cards);
    renderCards(data.cards);
    renderGantt(data.gantt, data.site_order);
    renderUrl(data.urls);
    lastOk = new Date();
    sync.classList.remove('bad');
    document.getElementById('sync-text').textContent = `已更新 ${lastOk.toTimeString().slice(0, 8)}`;
    document.getElementById('gen').textContent = `資料時間 ${data.generated}`;
  } catch (e) {
    sync.classList.add('bad');
    document.getElementById('sync-text').textContent = `連線中斷，自動重試中…${lastOk ? '（最後更新 ' + lastOk.toTimeString().slice(0, 5) + '）' : ''}`;
  }
}

document.getElementById('btn-fs').addEventListener('click', () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else (document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen).call(document.documentElement);
});
document.addEventListener('fullscreenchange', () => {
  document.getElementById('btn-fs').textContent = document.fullscreenElement ? '✕ 離開全螢幕' : '⛶ 全螢幕';
});

tickClock();
setInterval(tickClock, 1000);
refresh();
setInterval(refresh, REFRESH_MS);
// 從編輯頁切回來時立刻更新
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
