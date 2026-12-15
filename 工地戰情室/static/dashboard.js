// 大螢幕：每 60 秒抓最新資料；第一頁（工地總覽）和第二頁（工班排程）每 20 秒輪流
// ※ 大螢幕不顯示任何金額、客戶電話與地址（伺服器端也不會送這些資料過來）
const REFRESH_MS = 60000;
const ROTATE_MS = 20000;
const SITE_COLORS = ['#3b82f6', '#8b5cf6', '#14b8a6', '#ec4899', '#f59e0b', '#06b6d4', '#84cc16', '#a855f7', '#0ea5e9', '#f43f5e'];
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
    item('選材逾期', s.mat_overdue, '項', s.mat_overdue ? 'bad' : '') +
    `<div class="sum sum-mini">${s.delayed ? `<span class="t-red">⛔ 延誤工序 ${s.delayed}</span>` : ''}${s.conflicts ? `<span class="t-orange">⚠ 工班撞期 ${s.conflicts}</span>` : ''}</div>`);
}

// ── 工地卡片 ──
function renderCards(cards) {
  const el = document.getElementById('cards');
  if (!cards.length) {
    el.innerHTML = '<div class="empty">目前沒有進行中的工地。到「編輯」新增一個吧！</div>';
    return;
  }
  el.innerHTML = cards.map(c => {
    const cur = c.current.length
      ? c.current.map(s => `${esc(s.name)}${s.crew ? `<small>（${esc(s.crew)}）</small>` : ''}`).join('、')
      : (c.done === c.total && c.total ? '全部完成' : '尚未開工');
    const nx = c.next
      ? `<b>${esc(c.next.name)}</b><span class="nx-date">${fmtD(c.next.plan_start)} 進場${c.next.days !== null ? `（${relDays(c.next.days)}）` : ''}</span>`
      : '<span class="muted">無</span>';
    const reasons = c.reasons.length
      ? `<div class="reasons">${c.reasons.slice(0, 2).map(r => `<div>${esc(r)}</div>`).join('')}${c.reasons.length > 2 ? `<div class="more">…等 ${c.reasons.length} 項</div>` : ''}</div>` : '';
    const stale = c.stale_days ? ' stale' : '';
    return `<article class="card ${c.light}${stale}">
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
    </article>`;
  }).join('');
}

// ── 右邊兩欄 ──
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
  colBox('col-mats', 'al-materials', '🎨 選材期限', a.materials, x => `<li class="${x.days < 0 ? 'overdue' : ''}">
      <div class="li-top"><span class="date">${fmtD(x.date)} 截止</span><span class="tag ${x.days < 0 ? 't-red' : x.days <= 3 ? 't-yellow' : ''}">${x.days < 0 ? `逾期 ${-x.days} 天` : relDays(x.days)}</span></div>
      <b>${esc(x.item)}</b><div class="site">${esc(x.site)}</div></li>`,
    '7 天內沒有要決定的選材');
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
    renderGantt(data.gantt, data.site_order);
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

// ── 兩頁輪播 ──
const rot = { page: 0, hold: false, timer: null };
try { rot.hold = localStorage.getItem('hold') === '1'; } catch (e) { /* 無痕模式 */ }

function showPage(n) {
  rot.page = n;
  document.querySelectorAll('.page').forEach((el, i) => el.classList.toggle('on', i === n));
  document.querySelectorAll('.pg').forEach((el, i) => el.classList.toggle('on', i === n));
  restartRotate();
}

function restartRotate() {
  clearTimeout(rot.timer);
  const bar = document.getElementById('rotate-bar');
  bar.classList.remove('run');
  document.getElementById('btn-hold').classList.toggle('on', rot.hold);
  document.getElementById('btn-hold').textContent = rot.hold ? '▶ 恢復輪播' : '⏸ 停在這頁';
  if (rot.hold) return;
  void bar.offsetWidth; // 讓進度條動畫重新開始
  bar.style.setProperty('--dur', ROTATE_MS + 'ms');
  bar.classList.add('run');
  rot.timer = setTimeout(() => showPage((rot.page + 1) % 2), ROTATE_MS);
}

document.querySelectorAll('.pg').forEach(b => b.addEventListener('click', () => showPage(+b.dataset.page)));
document.getElementById('btn-hold').addEventListener('click', () => {
  rot.hold = !rot.hold;
  try { localStorage.setItem('hold', rot.hold ? '1' : '0'); } catch (e) { /* 無痕模式 */ }
  restartRotate();
});
try { const p = new URLSearchParams(location.search).get('page'); if (p === '2') rot.page = 1; } catch (e) { /* 舊瀏覽器 */ }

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
showPage(rot.page);
// 從編輯頁切回來時立刻更新
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
