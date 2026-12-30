// 大螢幕：每 60 秒抓最新資料；三頁（工地總覽／排工日曆／待選材料）每 20 秒輪流
// ※ 大螢幕不顯示任何金額、客戶電話與地址（伺服器端也不會送這些資料過來）
const REFRESH_MS = 60000;
const ROTATE_MS = 20000;
let lastOk = null;

function tickClock() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  document.getElementById('clock-time').textContent = `${p(d.getHours())}:${p(d.getMinutes())}`;
  document.getElementById('clock-date').textContent = `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}（${WD[d.getDay()]}）`;
}

// ── 最上面摘要條 ──
function renderSummary(s) {
  const el = document.getElementById('summary');
  el.querySelectorAll('.sum').forEach(x => x.remove());
  const item = (label, n, unit, cls) =>
    `<div class="sum ${cls || ''}"><span>${label}</span><b>${n}</b><small>${unit}</small></div>`;
  el.insertAdjacentHTML('beforeend',
    item('施工中', s.active, '案') +
    item('未來 7 天進場', s.upcoming_7d, '次', 'blue') +
    `<button type="button" id="sum-mat" class="sum sum-btn ${s.mat_overdue ? 'bad' : ''}" aria-expanded="false" aria-controls="mat-pop"><span>選材逾期</span><b>${s.mat_overdue}</b><small>項 ▾</small></button>` +
    `<div class="sum sum-mini">${s.delayed ? `<span class="t-red">⛔ 延誤工序 ${s.delayed}</span>` : ''}${s.conflicts ? `<span class="t-orange">⚠ 工班撞期 ${s.conflicts}</span>` : ''}</div>`);
}

// ── 工地卡片 ──
// 太久沒更新的卡片：一間掉眼淚的小房子
const SAD_HOUSE = `<svg viewBox="0 0 64 60" aria-hidden="true">
  <rect x="44" y="8" width="7" height="14" rx="1.5" fill="#c2703d"/>
  <path d="M12 28h40v24a5 5 0 0 1-5 5H17a5 5 0 0 1-5-5z" fill="#ffe3b3"/>
  <path d="M32 4 5 27a3 3 0 0 0 2 5.300h50a3 3 0 0 0 2-5.300z" fill="#f5894b"/>
  <circle cx="24" cy="41" r="3.2" fill="#3b2a1e"/><circle cx="40" cy="41" r="3.2" fill="#3b2a1e"/>
  <circle cx="25" cy="40" r="1" fill="#fff"/><circle cx="41" cy="40" r="1" fill="#fff"/>
  <path d="m19 36 6-2M45 36l-6-2" stroke="#3b2a1e" stroke-width="1.6" stroke-linecap="round"/>
  <path d="M28 50q4-4 8 0" fill="none" stroke="#3b2a1e" stroke-width="2" stroke-linecap="round"/>
  <circle cx="18.5" cy="46" r="2.6" fill="#ff9f9f"/><circle cx="45.5" cy="46" r="2.6" fill="#ff9f9f"/>
  <path class="tear" d="M42 45q3 4.5 0 6-3-1.5 0-6z" fill="#4cc3ff"/></svg>`;

function renderCards(cards) {
  const el = document.getElementById('cards');
  if (!cards.length) {
    el.innerHTML = '<div class="empty">目前沒有進行中的工地。到「編輯」新增一個吧！</div>';
    return;
  }
  el.innerHTML = cards.map(c => {
    const cur = c.current.length
      ? c.current.map(s => `${esc(s.name)}${s.crew ? `<small>（${esc(s.crew)}）</small>` : ''}`).join('、')
      : (c.done === c.total && c.total ? '全部完成' : c.done ? '等下一個工種進場' : '尚未開工');
    const nx = c.next
      ? `<b>${esc(c.next.name)}</b><span class="nx-date">${fmtD(c.next.plan_start)} 進場${c.next.days !== null ? `（${relDays(c.next.days)}）` : ''}</span>`
      : '<span class="muted">無</span>';
    const reasons = c.reasons.length
      ? `<div class="reasons">${c.reasons.slice(0, 1).map(r => `<div><span>${esc(r)}</span>${c.reasons.length > 1 ? `<small>等 ${c.reasons.length} 項</small>` : ''}</div>`).join('')}</div>` : '';
    const stale = c.stale_days ? ' stale' : '';
    return `<article class="card ${c.light}${stale}" data-site="${c.id}" tabindex="0" role="button" aria-label="看 ${esc(c.name)} 詳情">
      ${c.stale_days ? `<span class="stale-tag">${c.stale_days} 天沒更新</span>` : ''}
      <div class="card-head">
        <span class="light ${c.light}" title="${LIGHT_TEXT[c.light]}"></span>
        <div class="card-title">
          <h2>${esc(c.name)}</h2>
          <div class="sub">工務 ${esc(c.engineer || '—')}</div>
        </div>
        <span class="badge ${c.light}">${LIGHT_TEXT[c.light]}${c.manual_light ? '<span class="manual">手動</span>' : ''}</span>
      </div>
      <dl class="rows">
        <dt>目前工種</dt><dd class="big">${cur}</dd>
        <dt>下一工種</dt><dd>${nx}</dd>
      </dl>
      <div class="prog">
        <div class="prog-top"><span>已完成 ${c.done}/${c.total} 個工種</span><b>${c.progress}%</b></div>
        <div class="bar"><i style="width:${c.progress}%"></i></div>
      </div>
      ${reasons}
      ${c.stale_days ? `<div class="lonely">${SAD_HOUSE}<span>誰快來關心我啊～</span></div>` : ''}
    </article>`;
  }).join('');
}

// ── 右邊：未來 7 天進場 ──
function colBox(id, cls, title, items, renderItem, emptyText) {
  document.getElementById(id).innerHTML = `<div class="al ${cls}">
    <h3><span>${title}</span><span class="cnt">${items.length}</span></h3>
    ${items.length ? `<ul>${items.map(renderItem).join('')}</ul>` : `<div class="none">${emptyText}</div>`}
  </div>`;
}

function renderCols(a) {
  colBox('col-upcoming', 'al-upcoming', '🚚 未來 7 天進場', a.upcoming, x => `<li class="${x.missed ? 'missed' : ''}">
      <div class="li-top"><span class="date">${fmtD(x.date)}</span><span class="tag ${x.missed ? 't-red' : 't-blue'}">${x.missed ? `應進場 ${-x.days} 天未開始` : relDays(x.days)}</span></div>
      <b>${esc(x.site)}</b><div class="site">${esc(x.stage)} · ${esc(x.crew || '工班未定')}</div></li>`,
    '未來 7 天沒有工班進場');
}

// ── 摘要條「選材逾期」點開的小卡片 ──
const matPop = { items: [], timer: null };

function renderMatPop() {
  const li = x => `<li class="${x.days < 0 ? 'overdue' : ''}">
      <div class="li-top"><b>${esc(x.site)}</b><span class="tag ${x.days < 0 ? 't-red' : x.days <= 3 ? 't-yellow' : ''}">${x.days < 0 ? `逾期 ${-x.days} 天` : relDays(x.days)}</span></div>
      <div class="li-top"><span>${esc(x.item)}</span><span class="site">${fmtD(x.date)} 截止</span></div></li>`;
  const late = matPop.items.filter(x => x.days < 0), soon = matPop.items.filter(x => x.days >= 0);
  document.getElementById('mat-pop').innerHTML = `<div class="al al-pop">
    <h3><span class="t-red">已逾期 ${late.length} 項</span><button type="button" class="btn" data-pop-close aria-label="關閉">✕</button></h3>
    ${late.length ? `<ul>${late.map(li).join('')}</ul>` : '<div class="none">沒有逾期的選材</div>'}
    <h3 class="mt"><span class="t-yellow">7 天內到期 ${soon.length} 項</span></h3>
    ${soon.length ? `<ul>${soon.map(li).join('')}</ul>` : '<div class="none">7 天內沒有要決定的選材</div>'}
    <button type="button" class="btn pop-all" data-pop-all>看全部待選材料 ›</button></div>`;
}

function placeMatPop() {
  const btn = document.getElementById('sum-mat'), pop = document.getElementById('mat-pop');
  if (!btn || pop.hidden) return;
  btn.setAttribute('aria-expanded', 'true');
  pop.style.left = Math.max(0, Math.min(btn.offsetLeft, pop.parentElement.clientWidth - pop.offsetWidth)) + 'px';
  pop.style.top = btn.offsetTop + btn.offsetHeight + 8 + 'px';
}

function toggleMatPop(open) {
  const pop = document.getElementById('mat-pop');
  if (pop.hidden === !open) return;
  pop.hidden = !open;
  document.getElementById('sum-mat')?.setAttribute('aria-expanded', String(open));
  if (open) { renderMatPop(); placeMatPop(); }
  clearTimeout(matPop.timer);
  if (open) matPop.timer = setTimeout(() => toggleMatPop(false), 60000); // 忘了關：1 分鐘後自動關，繼續輪播
  restartRotate();
}

document.addEventListener('click', e => {
  if (e.target.closest('#sum-mat')) return toggleMatPop(document.getElementById('mat-pop').hidden);
  if (e.target.closest('[data-pop-all]')) { toggleMatPop(false); return showPage(2); }
  if (e.target.closest('[data-pop-close]') || !e.target.closest('#mat-pop')) toggleMatPop(false);
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') toggleMatPop(false); });
window.addEventListener('resize', placeMatPop);

// ── 第三頁：待選材料 ──
function renderMatBoard(cards) {
  const isWait = m => m.status === '待客戶決定';
  const sites = cards.map(c => {
    const mats = c.materials || [];
    const wait = mats.filter(isWait);
    const dates = wait.map(m => m.date).filter(Boolean).sort();
    return { c, mats: [...wait, ...mats.filter(m => !isWait(m))], wait: wait.length, first: dates[0] || '9999' };
  });
  // 還有待選的排前面、期限最急的最前面；都選好的在後面；沒填的最後
  const rank = x => (x.wait ? 0 : x.mats.length ? 1 : 2);
  sites.sort((a, b) => rank(a) - rank(b) || a.first.localeCompare(b.first) || a.c.id - b.c.id);
  const total = sites.reduce((n, x) => n + x.wait, 0);
  document.getElementById('mb-count').textContent = `${sites.filter(x => x.wait).length} 個工地、共 ${total} 項待選`;
  const chip = m => {
    if (!isWait(m)) return `<span class="mb-chip ok">✓ ${esc(m.item)}<small>${esc(m.status)}</small></span>`;
    const when = m.days === null ? '未定期限' : m.days < 0 ? `逾期 ${-m.days} 天` : `${fmtD(m.date)} 前`;
    return `<span class="mb-chip wait${m.days !== null && m.days < 0 ? ' late' : ''}">${esc(m.item)}<small>${when}</small></span>`;
  };
  document.getElementById('mat-board').innerHTML = sites.map(x => `<div class="mb-row">
      <button type="button" class="mb-site" data-open-site="${x.c.id}">${esc(x.c.name)}<small class="${x.wait ? 't-red' : x.mats.length ? 't-green' : ''}">${x.wait ? `待選 ${x.wait} 項` : x.mats.length ? '全部選好' : '還沒填選材'}</small></button>
      <div class="mb-chips">${x.mats.map(chip).join('') || '<span class="muted">到編輯頁「客戶選材待辦」新增</span>'}</div>
    </div>`).join('') || '<div class="empty">目前沒有進行中的工地</div>';
}

// ── 第二頁：所有工地的排工日曆 ──
const cal = { data: null, today: '', ym: null, who: '' }; // ym 空的＝跟著今天走

function renderCalendar() {
  if (!cal.data) return;
  const { events, goals } = cal.data;
  const now = Cal.ymOf(cal.today), ym = cal.ym || now;
  const crews = [...new Set(events.map(e => e.crew.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-Hant'));
  if (!crews.includes(cal.who)) cal.who = '';
  document.getElementById('cal-head').innerHTML = `<div class="cal-bar"><h2>排工日曆 <small>所有工地</small></h2>
      <select id="cal-who" aria-label="只看某位師傅"><option value="">全部師傅</option>${crews.map(c => `<option ${c === cal.who ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
      ${Cal.nav(ym)}</div>
    ${Cal.alerts(events, { all: true, today: cal.today, max: 5 })}${Cal.legend(true)}`;
  const box = document.getElementById('cal-body'), y = box.scrollTop;
  box.innerHTML = Cal.month({ events, goals, today: cal.today, ym, all: true, who: cal.who, extend: ym.join() === now.join() });
  box.scrollTop = y;
}

// 工地多、一個畫面放不下時，直接停在這一週
function calToNow() {
  const box = document.getElementById('cal-body'), wk = box.querySelector('.cal-week.now');
  if (wk) box.scrollTop = wk.offsetTop - box.querySelector('.cal-wd').offsetHeight;
}

document.getElementById('page-1').addEventListener('click', e => {
  const go = e.target.closest('[data-cal-go]'), ev = e.target.closest('[data-ev]');
  if (ev) return openSiteDetail(ev.dataset.evSite);
  if (!go) return;
  const k = +go.dataset.calGo;
  cal.ym = k ? Cal.shift(cal.ym || Cal.ymOf(cal.today), k) : null;
  renderCalendar();
  if (!cal.ym || cal.ym.join() === Cal.ymOf(cal.today).join()) calToNow();
  else document.getElementById('cal-body').scrollTop = 0;
  restartRotate();
});
document.getElementById('page-1').addEventListener('change', e => {
  if (e.target.id !== 'cal-who') return;
  cal.who = e.target.value;
  renderCalendar();
  restartRotate();
});
document.getElementById('page-1').addEventListener('wheel', () => restartRotate(), { passive: true });

function renderUrl(urls) {
  const el = document.getElementById('url');
  // 同時接網路線和 Wi-Fi 時會有兩個網址，全部列出來，連得上哪個就用哪個
  const lan = urls.lan && urls.lan.length ? urls.lan : (urls.local ? [urls.local] : []);
  el.hidden = !lan.length;
  if (lan.length) el.innerHTML = `手機/其他電腦：${lan.map(u => `<b>${esc(u)}</b>`).join(' 或 ')}`;
}

async function refresh() {
  const sync = document.getElementById('sync');
  try {
    const data = await api('GET', '/api/dashboard');
    renderSummary(data.summary);
    renderCards(data.cards);
    renderCols(data.alerts);
    renderMatBoard(data.cards);
    matPop.items = data.alerts.materials;
    if (!document.getElementById('mat-pop').hidden) { renderMatPop(); placeMatPop(); }
    const firstCal = !cal.data;
    cal.data = data.calendar;
    cal.today = data.today;
    if (document.activeElement?.id !== 'cal-who') renderCalendar(); // 正在選師傅時先不重畫
    if (firstCal) calToNow();
    renderUrl(data.urls);
    lastOk = new Date();
    sync.classList.remove('bad');
    document.getElementById('sync-text').textContent = `已更新 ${lastOk.toTimeString().slice(0, 5)}`;
    document.getElementById('gen').textContent = `資料時間 ${data.generated}`;
  } catch (e) {
    sync.classList.add('bad');
    document.getElementById('sync-text').textContent = `連線中斷，自動重試中…${lastOk ? '（最後更新 ' + lastOk.toTimeString().slice(0, 5) + '）' : ''}`;
  }
}

// ── 工地詳情（點卡片打開；網址會變成 /#site-3，可以直接傳給同事）──
const IDLE_CLOSE_MS = 180000; // 大螢幕全螢幕時，3 分鐘沒人動就自動回總覽
const detail = { id: null, idle: null, opened: false };

function siteGantt(stages, today) {
  const DAY = 86400000, num = Cal.num;
  const rows = stages.map(s => ({ s, a: s.start, b: s.end }));
  const dated = rows.filter(r => r.a);
  const cls = s => s.status !== '完成' && Cal.word(s) ? 'late' : Cal.CLS[s.status];
  const label = r => `<div class="sg-label"><b>${esc(r.s.name)}</b><span class="sg-st ${cls(r.s)}">${cls(r.s) === 'late' ? Cal.word(r.s) : esc(r.s.status)}</span>
      <small>${esc(r.s.crew || '工班未定')}${r.s.due ? `・預排 ${Cal.md(r.s.due_start)}–${Cal.md(r.s.due)}` : ''}${r.s.status === '完成' && r.s.delay ? `・晚 ${r.s.delay} 天` : ''}</small>${r.s.conflict ? '<small class="t-orange">⚠ 工班撞期</small>' : ''}</div>`;
  if (!dated.length) {
    return `<div class="sg">${rows.map(r => `<div class="sg-row nodate">${label(r)}<div class="sg-track"><span class="sg-none">日期還沒排</span></div></div>`).join('') || '<div class="muted">還沒有工序</div>'}</div>`;
  }
  const start = Math.min(...dated.map(r => num(r.a))), end = Math.max(...dated.map(r => num(r.b)));
  const n = end - start + 1, t = num(today);
  const step = n <= 31 ? 1 : Math.ceil(n / 14 / 7) * 7; // 一個月內看每天，更長就看每週
  const pos = d => (d - start) / n * 100;
  const ticks = [];
  for (let d = start; d <= end; d += step) {
    const x = new Date(d * DAY), wd = x.getUTCDay();
    const first = d === start || step > 1 || x.getUTCDate() === 1;
    ticks.push({ left: pos(d), w: Math.min(step, end - d + 1) / n * 100, we: step === 1 && (wd === 0 || wd === 6), text: (first ? `${x.getUTCMonth() + 1}/` : '') + x.getUTCDate() });
  }
  const inRange = t >= start && t <= end;
  const bg = ticks.map(k => `<i class="${k.we ? 'we' : ''}" style="left:${k.left}%;width:${k.w}%"></i>`).join('') +
    (inRange ? `<i class="now" style="left:${pos(t)}%;width:${100 / n}%"></i>` : '');
  return `<div class="sg"><div class="sg-row sg-head"><div class="sg-label"></div><div class="sg-track">${ticks.map(k => `<span class="${k.we ? 'we' : ''}" style="left:${k.left}%;width:${k.w}%">${k.text}</span>`).join('')}</div></div>
    ${rows.map(r => `<div class="sg-row${r.a ? '' : ' nodate'}">${label(r)}<div class="sg-track">${bg}${r.a
      ? `<div class="sg-bar ${Cal.CLS[r.s.status]}" title="${esc(r.s.name)} ${fmtD(r.a)} ~ ${fmtD(r.b)}" style="left:${pos(num(r.a))}%;width:${(num(r.b) - num(r.a) + 1) / n * 100}%;background:${Cal.paint(r.s, num(r.a), num(r.b), today).bg}"></div>`
      : '<span class="sg-none">日期還沒排</span>'}</div></div>`).join('')}</div>`;
}

function renderDetail(d) {
  const { site: s, analysis: a } = d;
  const text = (v, empty) => v ? `<div class="dt-text">${esc(v)}</div>` : `<div class="muted">${empty}</div>`;
  const today = new Date(d.today + 'T00:00:00');
  const mats = d.materials.map(m => {
    const days = m.due_date ? Math.round((new Date(m.due_date + 'T00:00:00') - today) / 86400000) : null;
    const wait = m.status === '待客戶決定';
    return `<li><b>${esc(m.item)}</b><span class="${!wait ? 't-green' : days !== null && days < 0 ? 't-red' : 't-yellow'}">${esc(m.status)}</span>
      <small>${m.due_date ? `${fmtD(m.due_date)} 截止${wait ? `（${relDays(days)}）` : ''}` : '沒有截止日'}</small></li>`;
  }).join('');
  const box = document.getElementById('dt-box'), y = box.scrollTop;
  box.innerHTML = `
    <div class="dt-head">
      <span class="light ${a.light}"></span>
      <div class="dt-title"><h2>${esc(s.name)}</h2>
        <div class="sub">工務 ${esc(s.engineer || '—')}　業務 ${esc(s.sales || '—')}　開工 ${fmtD(s.start_date)}　預計完工 ${fmtD(s.end_date)}</div></div>
      <span class="badge ${a.light}">${LIGHT_TEXT[a.light]}</span>
      <a class="btn" href="/edit#${s.id}">✏️ 編輯</a>
      <button class="btn dt-close" type="button" data-close>✕ 關閉</button>
    </div>
    <div class="prog"><div class="prog-top"><span>已完成 ${a.done}/${a.total} 個工種</span><b>${a.progress}%</b></div><div class="bar"><i style="width:${a.progress}%"></i></div></div>
    <section class="dt-sec dt-caution"><h3>⚠️ 注意事項</h3>${text(s.caution, '還沒填。到編輯頁「注意事項與施工內容」填寫。')}</section>
    ${a.reasons.length ? `<section class="dt-sec"><h3>🔔 目前要處理</h3><ul class="dt-reasons">${a.reasons.map(r => `<li>${esc(r)}</li>`).join('')}</ul></section>` : ''}
    <section class="dt-sec"><h3>🛠 施工內容</h3>${text(s.scope, '還沒填。到編輯頁「注意事項與施工內容」填寫。')}</section>
    <section class="dt-sec"><h3>📅 工序甘特圖</h3>
      ${Cal.legend(false)}
      ${siteGantt(d.stages, d.today)}</section>
    <section class="dt-sec"><h3>🎨 客戶選材</h3>${mats ? `<ul class="dt-mats">${mats}</ul>` : '<div class="muted">沒有選材項目</div>'}</section>
    <div class="muted dt-foot">最後更新 ${esc(s.updated_at)}</div>`;
  box.scrollTop = y;
}

async function loadDetail() {
  const id = detail.id;
  if (!id) return;
  const box = document.getElementById('dt-box');
  try {
    const d = await api('GET', `/api/dashboard/site/${id}`);
    if (detail.id === id) renderDetail(d);
  } catch (e) {
    if (detail.id !== id || (!e.status && box.querySelector('.dt-head'))) return; // 斷線時保留原本的畫面
    box.innerHTML = `<div class="empty">${esc(e.status ? e.message : '連線中斷，自動重試中…')}<br><br><button class="btn" type="button" data-close>✕ 關閉</button></div>`;
  }
}

function closeDetail() {
  if (detail.opened) history.back(); // 從卡片點進來的：等於按「上一頁」
  else { history.replaceState(null, '', location.pathname + location.search); syncDetail(); }
}

// 開或關都看網址，手機按「上一頁」也能關
function syncDetail() {
  const m = /^#site-(\d+)$/.exec(location.hash);
  const was = detail.id;
  detail.id = m ? +m[1] : null;
  if (!detail.id) detail.opened = false;
  document.getElementById('dt').hidden = !detail.id;
  document.body.classList.toggle('dt-open', !!detail.id);
  if (detail.id && detail.id !== was) {
    const box = document.getElementById('dt-box');
    box.innerHTML = '<div class="empty">載入中…</div>';
    box.scrollTop = 0;
    box.focus({ preventScroll: true });
    loadDetail();
  }
  if (!detail.id && was) {
    const card = document.querySelector(`.card[data-site="${was}"]`);
    if (card) card.focus({ preventScroll: true });
  }
  bumpIdle();
  restartRotate();
}

function bumpIdle() {
  clearTimeout(detail.idle);
  if (detail.id) detail.idle = setTimeout(() => (document.fullscreenElement ? closeDetail() : bumpIdle()), IDLE_CLOSE_MS);
}

function openSiteDetail(id) {
  detail.opened = true;
  location.hash = `site-${id}`;
}

function openCard(e) {
  const card = e.target.closest('.card[data-site]');
  if (!card) return;
  e.preventDefault();
  openSiteDetail(card.dataset.site);
}
document.getElementById('mat-board').addEventListener('click', e => { const b = e.target.closest('[data-open-site]'); if (b) openSiteDetail(b.dataset.openSite); });
document.getElementById('cards').addEventListener('click', openCard);
document.getElementById('cards').addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') openCard(e); });
document.getElementById('dt').addEventListener('click', e => { if (e.target.id === 'dt' || e.target.closest('[data-close]')) closeDetail(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && detail.id) closeDetail(); });
['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchmove'].forEach(t => document.addEventListener(t, bumpIdle, { passive: true }));
window.addEventListener('hashchange', syncDetail);

// ── 三頁輪播 ──
const rot = { page: 0, hold: false, timer: null };
try { rot.hold = localStorage.getItem('hold') === '1'; } catch (e) { /* 無痕模式 */ }

function showPage(n) {
  rot.page = n;
  if (n === 1) { cal.ym = null; cal.who = ''; renderCalendar(); }
  document.querySelectorAll('.page').forEach((el, i) => el.classList.toggle('on', i === n));
  document.querySelectorAll('.pg').forEach((el, i) => el.classList.toggle('on', i === n));
  if (n === 1) calToNow();
  restartRotate();
}

function restartRotate() {
  clearTimeout(rot.timer);
  const bar = document.getElementById('rotate-bar');
  bar.classList.remove('run');
  document.getElementById('btn-hold').classList.toggle('on', rot.hold);
  document.getElementById('btn-hold').textContent = rot.hold ? '▶ 恢復輪播' : '⏸ 停在這頁';
  if (rot.hold || detail.id || !document.getElementById('mat-pop').hidden) return; // 正在看詳情或明細時也不換頁
  void bar.offsetWidth; // 讓進度條動畫重新開始
  bar.style.setProperty('--dur', ROTATE_MS + 'ms');
  bar.classList.add('run');
  rot.timer = setTimeout(() => showPage((rot.page + 1) % 3), ROTATE_MS);
}

document.querySelectorAll('.pg').forEach(b => b.addEventListener('click', () => showPage(+b.dataset.page)));
document.getElementById('btn-hold').addEventListener('click', () => {
  rot.hold = !rot.hold;
  try { localStorage.setItem('hold', rot.hold ? '1' : '0'); } catch (e) { /* 無痕模式 */ }
  restartRotate();
});
try { const p = new URLSearchParams(location.search).get('page'); if (p === '2' || p === '3') rot.page = +p - 1; } catch (e) { /* 舊瀏覽器 */ }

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
setInterval(() => { refresh(); loadDetail(); }, REFRESH_MS);
showPage(rot.page);
syncDetail();
// 從編輯頁切回來時立刻更新
document.addEventListener('visibilitychange', () => { if (!document.hidden) { refresh(); loadDetail(); } });
