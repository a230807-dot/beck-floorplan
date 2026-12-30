// 編輯頁
const state = { info: null, sites: [], crews: [], current: null, detail: null, creating: false, ym: null };
const $ = s => document.querySelector(s);
const LIGHT_OPTS = [['', '自動判斷'], ['green', '🟢 綠'], ['yellow', '🟡 黃'], ['red', '🔴 紅']];

// ── 小工具 ──
function toast(msg, err) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast show' + (err ? ' err' : '');
  clearTimeout(t._h);
  t._h = setTimeout(() => (t.className = 'toast' + (err ? ' err' : '')), err ? 3500 : 1600);
}

function editor() {
  const v = $('#editor').value;
  if (!v) {
    const lab = $('.editor');
    lab.classList.remove('need'); void lab.offsetWidth; lab.classList.add('need');
    $('#editor').focus();
    throw new Error('請先在右上角選擇「修改人」');
  }
  return v;
}

async function write(method, url, body = {}, okMsg = '已儲存') {
  try {
    const data = await api(method, url, { ...body, editor: editor() });
    toast(okMsg);
    return data;
  } catch (e) {
    toast(e.message, true);
    throw e;
  }
}

// ── 密碼 ──
let loginWaiters = [];

// common.js 的 api() 遇到 401 會呼叫這裡：把密碼畫面蓋上來
function onAuthNeeded() {
  if (!$('#login').hidden) return;
  $('#dlg').close(); // 視窗會蓋住密碼畫面
  $('#login').hidden = false;
  $('#login-msg').textContent = state.info ? '登入已過期，請重新輸入密碼' : '';
  setTimeout(() => $('#pin').focus(), 50);
}

function waitLogin() {
  return new Promise(res => loginWaiters.push(res));
}

async function doLogin(e) {
  e.preventDefault();
  const pin = $('#pin').value.trim();
  if (!/^\d{4}$/.test(pin)) { $('#login-msg').textContent = '請輸入 4 位數字'; return; }
  $('#btn-login').disabled = true;
  try {
    const r = await api('POST', '/api/login', { pin });
    $('#pin').value = '';
    $('#login-msg').textContent = '';
    $('#login').hidden = true;
    $('#pin-warn').hidden = !r.pin_default;
    loginWaiters.forEach(f => f(r)); loginWaiters = [];
    if (!$('#editor').value) { // 輸入密碼後接著選「修改人」
      const lab = $('.editor');
      lab.classList.remove('need'); void lab.offsetWidth; lab.classList.add('need');
      $('#editor').focus();
    }
  } catch (err) {
    $('#pin').value = '';
    $('#login-msg').textContent = err.message;
    $('#pin').focus();
  } finally {
    $('#btn-login').disabled = false;
  }
}

function renderSettings() {
  state.current = null;
  state.creating = false;
  renderSiteList();
  $('#detail').innerHTML = `
  <section class="sec">
    <div class="sec-title"><h2>⚙ 設定｜編輯頁密碼</h2></div>
    <p class="hint">全公司共用一組 4 位數密碼。大螢幕不用密碼，只能看；編輯頁要先輸入密碼。<br>
      連續輸入錯 5 次會鎖 10 分鐘。改密碼後，其他已登入的手機/電腦要用新密碼重新登入。</p>
    <form class="pin-form" id="pin-form" autocomplete="off">
      <label>目前密碼<input id="pin-old" type="password" inputmode="numeric" maxlength="4" autocomplete="off"></label>
      <label>新密碼（4 位數字）<input id="pin-new" type="password" inputmode="numeric" maxlength="4" autocomplete="off"></label>
      <label>再輸入一次新密碼<input id="pin-new2" type="password" inputmode="numeric" maxlength="4" autocomplete="off"></label>
    </form>
    <div class="actions"><button class="btn primary" type="button" id="btn-save-pin">💾 儲存新密碼</button></div>
    <p class="hint" style="margin-top:16px">程式版本：${esc(state.info && state.info.version || '舊版（沒有版本號）')}</p>
  </section>`;
  history.replaceState(null, '', '/edit#settings');
}

// ── 工班名單 ──
const TRADES = ['水電', '泥作', '木工', '油漆', '系統櫃', '拆除', '清潔', '保護工程', '鋁窗', '空調', '玻璃', '地板', '壁紙', '其他'];

async function renderCrews() {
  state.current = null;
  state.creating = false;
  renderSiteList();
  const d = await api('GET', '/api/crews');
  const tradeOpts = v => `<option value="">（未填）</option>` +
    [...new Set([...TRADES, v].filter(Boolean))].map(t => `<option ${t === v ? 'selected' : ''}>${esc(t)}</option>`).join('');
  $('#detail').innerHTML = `
  <section class="sec">
    <div class="sec-title"><h2>👷 工班名單</h2><span class="hint">共 ${d.crews.length} 個。改完點旁邊空白處就會自動儲存。</span></div>
    <p class="hint">這裡的工班，會出現在每個工地「工序 → 工班」的選單裡。<b>改名稱的話，所有工地裡用到這個工班的地方會一起改</b>。從名單刪除不會影響已經排好的工序。</p>
    <div class="crew-head"><span>工班名稱</span><span>工種</span><span>聯絡人</span><span>電話</span><span>備註</span><span>排了</span><span></span></div>
    <div class="tbl" id="crews">${d.crews.map(c => `
      <div class="crew-row" data-crew="${c.id}">
        <input data-cf="name" data-fk="c-${c.id}-name" value="${esc(c.name)}" aria-label="工班名稱">
        <select data-cf="trade" data-fk="c-${c.id}-trade" aria-label="工種">${tradeOpts(c.trade)}</select>
        <input data-cf="contact" data-fk="c-${c.id}-contact" value="${esc(c.contact)}" placeholder="聯絡人">
        <input data-cf="phone" data-fk="c-${c.id}-phone" value="${esc(c.phone)}" placeholder="電話" type="tel">
        <input data-cf="note" data-fk="c-${c.id}-note" value="${esc(c.note)}" placeholder="備註">
        <span class="hint" title="未結案工地裡還沒完成的工序數">${c.active ? c.active + ' 個工序' : '—'}</span>
        <button type="button" class="btn icon danger" data-del-crew aria-label="從名單刪除">🗑</button>
      </div>`).join('') || '<div class="hint">名單是空的，從下面新增第一個工班。</div>'}</div>
    <h3 style="margin-top:18px">＋ 新增工班</h3>
    <div class="crew-row crew-new">
      <input id="nc-name" placeholder="工班名稱，例如：阿明水電">
      <select id="nc-trade">${tradeOpts('')}</select>
      <input id="nc-contact" placeholder="聯絡人">
      <input id="nc-phone" placeholder="電話" type="tel">
      <input id="nc-note" placeholder="備註">
      <span></span>
      <button class="btn primary" type="button" id="btn-add-crew">新增</button>
    </div>
    ${d.unlisted.length ? `<div class="unlisted"><b>工序裡有用到、但不在名單上的工班：</b>
      ${d.unlisted.map(n => `<button type="button" class="btn small" data-adopt="${esc(n)}">＋ ${esc(n)}</button>`).join(' ')}
      <div class="hint">可能是打錯字或寫法不同（例如「阿明」和「阿明水電」）。按一下加入名單；如果是同一個工班，建議到工序裡改成名單上的寫法，撞期才抓得到。</div></div>` : ''}
  </section>`;
  history.replaceState(null, '', '/edit#crews');
}

// ── 載入 ──
async function loadSites() {
  const d = await api('GET', '/api/sites');
  state.sites = d.sites;
  state.crews = d.crews;
  $('#crew-list').innerHTML = d.crews.map(c => `<option value="${esc(c)}">`).join('');
  renderSiteList();
}

function renderSiteList() {
  const showClosed = $('#show-closed').checked;
  const list = state.sites.filter(s => showClosed || !s.closed);
  $('#site-list').innerHTML = list.map(s => `
    <li data-id="${s.id}" class="${s.id === state.current ? 'on' : ''}${s.closed ? ' closed' : ''}">
      <span class="dot ${s.light}"></span>
      <div><div class="nm">${esc(s.name)}</div>
      <div class="meta">${esc(s.client)} · ${s.closed ? '已結案' : '進度 ' + s.progress + '%'}</div></div>
    </li>`).join('') || '<li style="cursor:default;color:var(--muted)">沒有工地</li>';
  $('#site-select').innerHTML = `<option value="">— 選擇工地（共 ${list.length} 個）—</option>` +
    list.map(s => `<option value="${s.id}" ${s.id === state.current ? 'selected' : ''}>${s.light === 'red' ? '🔴' : s.light === 'yellow' ? '🟡' : s.light === 'green' ? '🟢' : '⚪'} ${esc(s.name)}${s.closed ? '（已結案）' : ''}</option>`).join('');
}

async function openSite(id, keepScroll) {
  if (id !== state.current) state.ym = null; // 換工地：日曆回到這個月
  state.current = id;
  state.creating = false;
  const y = window.scrollY;
  const focusKey = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.fk : null;
  state.detail = await api('GET', `/api/sites/${id}`);
  while (state.drag) { // 正在拖拉工序時先不要重畫畫面，放開後再拿最新資料
    await state.drag.done;
    if (state.current !== id) return;
    state.detail = await api('GET', `/api/sites/${id}`);
  }
  renderDetail();
  renderSiteList();
  if (keepScroll) window.scrollTo(0, y);
  if (focusKey) {
    const el = document.querySelector(`[data-fk="${focusKey}"]`);
    if (el) el.focus({ preventScroll: true });
  }
  history.replaceState(null, '', `/edit#${id}`);
}

async function reload() {
  await loadSites();
  if (state.current) await openSite(state.current, true);
}

// ── 畫面 ──
function siteForm(s, isNew) {
  const f = (k, label, type = 'text', extra = '') =>
    `<label${extra}>${label}<input data-f="${k}" data-fk="site-${k}" type="${type}" value="${esc(s[k] ?? '')}"${type === 'number' ? ' inputmode="numeric" min="0" step="1000"' : ''}></label>`;
  const editors = state.info.editors;
  const pick = (k, label) => `<label>${label}<input data-f="${k}" data-fk="site-${k}" list="people" value="${esc(s[k] ?? '')}"></label>`;
  return `
    <div class="grid" id="site-form">
      ${f('name', '案名 *', 'text', ' class="wide"')}
      ${f('client', '客戶姓名')}
      ${f('phone', '電話', 'tel')}
      ${f('address', '地址', 'text', ' class="wide"')}
      ${pick('sales', '負責業務')}
      ${pick('engineer', '負責工務')}
      ${f('start_date', '開工日', 'date')}
      ${f('end_date', '預計完工日', 'date')}
      ${f('contract_amount', '合約總價（NT$）', 'number')}
      <label class="wide">工地狀態燈（手動）
        <div class="lights">${LIGHT_OPTS.map(([v, t]) => `<button type="button" data-light="${v}" class="${(s.manual_light || '') === v ? 'on' : ''}">${t}</button>`).join('')}</div>
        <span class="hint">選「自動判斷」時由系統判斷；手動設成黃/紅會蓋過自動結果，但自動判斷出紅燈時一定會顯示紅燈。</span>
      </label>
    </div>
    <datalist id="people">${editors.map(e => `<option value="${esc(e)}">`).join('')}</datalist>
    <div class="actions">
      <button class="btn primary" type="button" id="btn-save-site">${isNew ? '建立工地' : '💾 儲存基本資料'}</button>
      ${isNew ? '<button class="btn" type="button" id="btn-cancel">取消</button>' : ''}
    </div>`;
}

function readSiteForm() {
  const o = {};
  document.querySelectorAll('#site-form [data-f]').forEach(i => (o[i.dataset.f] = i.value));
  const on = document.querySelector('#site-form .lights button.on');
  o.manual_light = on ? on.dataset.light : '';
  return o;
}

function renderNew() {
  state.creating = true;
  state.current = null;
  renderSiteList();
  $('#detail').innerHTML = `<section class="sec"><h2>＋ 新增工地</h2>
    <p class="hint">建立後會自動帶入預設工序（${state.info.default_stages.join('→')}）和五期收款（10/20/30/30/10%），之後可以再調整。</p>
    ${siteForm({}, true)}</section>`;
  $('#detail').scrollIntoView({ behavior: 'smooth' });
}

function renderDetail() {
  const { site: s, stages, materials, payments, notes, logs, analysis: a } = state.detail;
  const lightName = { green: '正常（綠）', yellow: '注意（黃）', red: '延誤（紅）' }[a.light];
  const stageNames = [...new Set(stages.map(x => x.name))];
  const received = payments.filter(p => p.received).reduce((t, p) => t + p.amount, 0);
  const total = payments.reduce((t, p) => t + p.amount, 0);

  $('#detail').innerHTML = `
  <section class="sec">
    <div class="sec-title"><h2>${esc(s.name)}</h2>${s.closed ? '<span class="chip wait">已結案</span>' : ''}</div>
    <div class="status-box">
      <span class="dot ${a.light}"></span>
      <div><b>目前狀態：${lightName}</b>　整體進度 ${a.progress}%（${a.done}/${a.total} 項完成）
        ${a.manual_light ? `<span class="hint">｜手動設定：${LIGHT_OPTS.find(x => x[0] === a.manual_light)[1]}，自動判斷：${{ green: '綠', yellow: '黃', red: '紅' }[a.auto_light]}</span>` : ''}
        ${a.reasons.length ? `<ul>${a.reasons.map(r => `<li>${esc(r)}</li>`).join('')}</ul>` : ''}
      </div>
    </div>
    ${siteForm(s, false)}
  </section>

  <section class="sec" id="site-texts">
    <div class="sec-title"><h2>📋 注意事項與施工內容</h2><span class="hint">在首頁點這個工地就看得到，<b>不用密碼</b>。請不要寫金額、客戶電話、地址或門鎖密碼。</span></div>
    <div class="texts">
      <label>⚠️ 注意事項<textarea data-tf="caution" data-fk="site-caution" rows="6" placeholder="例如：
・施工時間 09:00–17:00，假日不能施工
・搬運走貨梯，電梯要先鋪保護板">${esc(s.caution)}</textarea></label>
      <label>🛠 施工內容<textarea data-tf="scope" data-fk="site-scope" rows="6" placeholder="例如：
・全室地磚拆除重貼
・廚房移位，水電重拉">${esc(s.scope)}</textarea></label>
    </div>
    <div class="actions"><button class="btn primary" type="button" id="btn-save-texts">💾 儲存注意事項與施工內容</button></div>
  </section>

  <section class="sec" id="cal-sec">${calendarHtml()}</section>

  <section class="sec">
    <div class="sec-title"><h2>🔧 工序清單</h2><span class="hint">改名稱、工班、狀態或順序。按「進行中」會記今天開工，按「✓ 完成」會記今天完工；下一項要真的進場再按「進行中」。按住左邊的 ⠿ 可以拖拉排序。</span></div>
    <div class="stage-head"><span>順序</span><span>工序</span><span>狀態</span><span>工班</span><span>預排日期</span><span></span></div>
    <div id="stages">${stages.map((st, i) => `
      <div class="stage s-${st.status === '完成' ? 'done' : st.status === '進行中' ? 'doing' : 'todo'}${st.status !== '完成' && Cal.word(st) ? ' late' : ''}${st.conflict ? ' clash' : ''}" data-stage="${st.id}">
        <div class="seq"><span class="grip" data-grip title="按住拖拉，調整順序">⠿</span><button type="button" data-move="-1" ${i === 0 ? 'disabled' : ''} aria-label="上移">▲</button><button type="button" data-move="1" ${i === stages.length - 1 ? 'disabled' : ''} aria-label="下移">▼</button></div>
        <div class="c-name"><input data-sf="name" data-fk="st-${st.id}-name" value="${esc(st.name)}" aria-label="工序名稱">${st.status !== '完成' && Cal.word(st) ? `<span class="flag">⛔ ${Cal.word(st)}</span>` : ''}</div>
        <div class="c-st seg">${state.info.stage_status.map(v => `<button type="button" data-v="${v}" class="${st.status === v ? 'on' : ''}">${v}</button>`).join('')}</div>
        <div class="c-crew"><input class="crew-in" data-sf="crew" data-fk="st-${st.id}-crew" list="crew-list" placeholder="工班名稱" value="${esc(st.crew)}" aria-label="工班">${st.conflict ? '<span class="flag">⚠ 這個工班同時段排了別的工地</span>' : ''}</div>
        <div class="c-plan"><button type="button" class="btn" data-open-ev="${st.id}">${st.due ? `📅 ${Cal.md(st.due_start)}–${Cal.md(st.due)}` : '＋ 排日期'}</button></div>
        <div class="c-act" style="display:flex;gap:6px">
          ${st.status !== '完成' ? '<button type="button" class="btn go" data-done style="flex:1">✓ 完成</button>' : '<span style="flex:1"></span>'}
          <button type="button" class="btn icon danger" data-del-stage aria-label="刪除工序">🗑</button>
        </div>
      </div>`).join('')}</div>
    <div class="addrow"><input id="new-stage" placeholder="新增工序名稱，例如：鋁窗、空調" list="stage-names"><button class="btn" type="button" id="btn-add-stage">＋ 新增工序</button></div>
    <datalist id="stage-names">${['鋁窗', '空調', '冷氣', '地板', '壁紙', '玻璃', '廚具', '衛浴安裝', '窗簾'].map(x => `<option value="${x}">`).join('')}</datalist>
  </section>

  <section class="sec">
    <div class="sec-title"><h2>🎨 客戶選材待辦</h2></div>
    <div class="tbl" id="mats">${materials.map(m => `
      <div class="mat" data-mat="${m.id}">
        <div class="c-item"><input data-mf="item" data-fk="m-${m.id}-item" value="${esc(m.item)}" aria-label="項目"></div>
        <div><input type="date" data-mf="due_date" data-fk="m-${m.id}-due" value="${esc(m.due_date)}" aria-label="截止日"></div>
        <div><select data-mf="status" data-fk="m-${m.id}-st" aria-label="狀態">${state.info.mat_status.map(v => `<option ${m.status === v ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
        <div><input data-mf="note" data-fk="m-${m.id}-note" placeholder="備註" value="${esc(m.note)}"></div>
        <div><button type="button" class="btn icon danger" data-del-mat aria-label="刪除">🗑</button></div>
      </div>`).join('') || '<div class="hint">還沒有選材待辦</div>'}</div>
    <div class="addrow"><input id="new-mat" placeholder="項目，例如：浴室磁磚花色"><input id="new-mat-due" type="date" style="flex:0 0 170px"><button class="btn" type="button" id="btn-add-mat">＋ 新增</button></div>
  </section>

  <section class="sec">
    <div class="sec-title"><h2>💰 收款節點</h2>
      <div class="right"><button class="btn small" type="button" id="btn-recalc">依合約總價重算金額</button></div></div>
    <div class="tbl" id="pays">${payments.map(p => `
      <div class="pay" data-pay="${p.id}">
        <div class="num">第 ${p.seq} 期</div>
        <div><input type="number" data-pf="pct" data-fk="p-${p.id}-pct" value="${p.pct}" inputmode="numeric" aria-label="比例%" title="比例 %"></div>
        <div class="c-trig"><input data-pf="trigger_text" data-fk="p-${p.id}-tt" value="${esc(p.trigger_text)}" placeholder="觸發條件"></div>
        <div class="c-stage"><select data-pf="trigger_stage" data-fk="p-${p.id}-ts" title="哪個工序完成就可以請款">
          <option value="" ${!p.trigger_stage ? 'selected' : ''}>手動判斷</option>
          <option value="__start__" ${p.trigger_stage === '__start__' ? 'selected' : ''}>到開工日</option>
          ${stageNames.map(n => `<option value="${esc(n)}" ${p.trigger_stage === n ? 'selected' : ''}>${esc(n)} 完成</option>`).join('')}
          ${p.trigger_stage && p.trigger_stage !== '__start__' && !stageNames.includes(p.trigger_stage) ? `<option value="${esc(p.trigger_stage)}" selected>${esc(p.trigger_stage)}（工序已不存在）</option>` : ''}
        </select></div>
        <div class="c-amt"><input type="number" data-pf="amount" data-fk="p-${p.id}-amt" value="${p.amount}" inputmode="numeric" aria-label="金額"></div>
        <label class="ck"><input type="checkbox" data-pf="claim_ready" ${p.claim_ready ? 'checked' : ''}> 可請款</label>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          <label class="ck"><input type="checkbox" data-pf="received" ${p.received ? 'checked' : ''}> 已收</label>
          ${p.received ? `<input type="date" data-pf="received_date" value="${esc(p.received_date)}" style="width:auto">` : ''}
          <span class="chip ${p.received ? 'got' : p.claimable ? 'can' : 'wait'}">${p.received ? '已收款' : p.claimable ? '可請款！' : '未到'}</span>
        </div>
      </div>`).join('')}</div>
    <div class="pay-foot">合約總價 ${money(s.contract_amount)} ｜ 各期合計 ${money(total)} ｜ 已收 ${money(received)} ｜ 未收 ${money(total - received)}</div>
  </section>

  <section class="sec">
    <div class="sec-title"><h2>📝 異常／備註紀錄</h2></div>
    <div class="note-form">
      <select id="note-kind">${state.info.note_kinds.map(k => `<option>${k}</option>`).join('')}</select>
      <textarea id="note-text" placeholder="例如：客戶要求追加間接照明，木工多 2 天"></textarea>
      <button class="btn primary" type="button" id="btn-add-note">送出</button>
    </div>
    ${notes.map(n => `<div class="note" data-note="${n.id}"><span class="k ${n.kind === '異常' ? 'bad' : ''}">${esc(n.kind)}</span>
      <div class="body">${esc(n.content)}<div class="ts">${esc(n.ts)} · ${esc(n.author)}</div></div>
      <button type="button" class="btn icon small danger" data-del-note aria-label="刪除">🗑</button></div>`).join('') || '<div class="hint">還沒有紀錄</div>'}
  </section>

  <section class="sec">
    <div class="sec-title"><h2>🕘 修改紀錄</h2><span class="hint">最近 80 筆</span></div>
    <div class="logs">${logs.map(l => `<div class="log"><span class="ts">${esc(l.ts)}</span><b>${esc(l.editor)}</b>${esc(l.action)}${l.detail ? `<div class="hint">${esc(l.detail)}</div>` : ''}</div>`).join('') || '<div class="hint">沒有紀錄</div>'}</div>
  </section>

  <section class="sec danger-zone">
    <div class="sec-title"><h2>結案／刪除</h2></div>
    <div class="actions" style="margin-top:0">
      ${s.closed ? '<button class="btn" type="button" id="btn-reopen">↺ 重新開啟這個工地</button>'
                 : '<button class="btn" type="button" id="btn-close">✔ 結案（從首頁移除，資料保留）</button>'}
      <button class="btn danger" type="button" id="btn-delete">刪除工地（無法復原）</button>
    </div>
  </section>`;
}

// ── 事件 ──
function bind() {
  $('#site-list').addEventListener('click', e => {
    const li = e.target.closest('li[data-id]');
    if (li) openSite(+li.dataset.id).then(() => window.innerWidth < 760 || window.scrollTo(0, 0));
  });
  $('#site-select').addEventListener('change', e => e.target.value && openSite(+e.target.value));
  $('#show-closed').addEventListener('change', renderSiteList);
  $('#btn-new').addEventListener('click', renderNew);
  $('#login-form').addEventListener('submit', doLogin);
  $('#pin').addEventListener('input', e => { e.target.value = e.target.value.replace(/\D/g, ''); });
  $('#btn-settings').addEventListener('click', renderSettings);
  $('#btn-crews').addEventListener('click', () => renderCrews().catch(e => toast(e.message, true)));
  $('#btn-warn-go').addEventListener('click', renderSettings);
  $('#btn-logout').addEventListener('click', async () => {
    try { await api('POST', '/api/logout', {}); } catch (e) { /* 反正要登出 */ }
    location.href = '/';
  });
  $('#editor').addEventListener('change', e => {
    try { localStorage.setItem('editor', e.target.value); } catch (err) { /* 無痕模式 */ }
    $('.editor').classList.remove('need');
  });

  const D = $('#detail');

  D.addEventListener('click', async e => {
    const t = e.target;
    try {
      // 排工日曆
      const calGo = t.closest('[data-cal-go]'), evEl = t.closest('[data-ev]') || t.closest('[data-open-ev]');
      if (calGo) {
        const k = +calGo.dataset.calGo;
        state.ym = k ? Cal.shift(state.ym || Cal.ymOf(state.detail.today), k) : null;
        $('#cal-sec').innerHTML = calendarHtml();
        return $(`#cal-sec [data-cal-go="${k}"]`).focus({ preventScroll: true });
      }
      if (evEl) return openStage(+(evEl.dataset.ev || evEl.dataset.openEv));
      if (t.closest('[data-plan-stage]')) return openAdd(Cal.num(state.detail.today), null, +t.closest('[data-plan-stage]').dataset.planStage);
      if (t.closest('.cal-day') && !$('#dlg').open && !state.dragged) return openAdd(+t.closest('.cal-day').dataset.d);
      // 狀態燈
      if (t.closest('.lights button')) {
        t.closest('.lights').querySelectorAll('button').forEach(b => b.classList.toggle('on', b === t.closest('button')));
        if (!state.creating) {
          await write('PUT', `/api/sites/${state.current}`, { manual_light: t.closest('button').dataset.light });
          await reload();
        }
        return;
      }
      if (t.id === 'btn-save-texts') {
        const o = {};
        document.querySelectorAll('#site-texts [data-tf]').forEach(i => (o[i.dataset.tf] = i.value));
        await write('PUT', `/api/sites/${state.current}`, o);
        return;
      }
      if (t.id === 'btn-save-site') {
        const body = readSiteForm();
        if (!body.name.trim()) return toast('案名一定要填', true);
        if (state.creating) {
          const r = await write('POST', '/api/sites', body, '已建立工地');
          await loadSites();
          await openSite(r.id);
        } else {
          await write('PUT', `/api/sites/${state.current}`, body);
          await reload();
        }
        return;
      }
      if (t.id === 'btn-add-crew') {
        const body = { name: $('#nc-name').value.trim(), trade: $('#nc-trade').value, contact: $('#nc-contact').value,
                       phone: $('#nc-phone').value, note: $('#nc-note').value };
        if (!body.name) return toast('請輸入工班名稱', true);
        await write('POST', '/api/crews', body, '已加入工班名單');
        await loadSites();
        return renderCrews();
      }
      if (t.closest('[data-adopt]')) {
        await write('POST', '/api/crews', { name: t.closest('[data-adopt]').dataset.adopt }, '已加入工班名單');
        await loadSites();
        return renderCrews();
      }
      if (t.closest('[data-del-crew]')) {
        const row = t.closest('[data-crew]');
        const nm = row.querySelector('[data-cf=name]').value;
        if (!confirm(`要把「${nm}」從工班名單刪除嗎？\n已經排好的工序不會受影響。`)) return;
        await write('DELETE', `/api/crews/${row.dataset.crew}`, {}, '已從名單刪除');
        await loadSites();
        return renderCrews();
      }
      if (t.id === 'btn-save-pin') {
        const o = $('#pin-old').value, n = $('#pin-new').value, n2 = $('#pin-new2').value;
        if (!/^\d{4}$/.test(n)) return toast('新密碼要是 4 位數字', true);
        if (n !== n2) return toast('兩次輸入的新密碼不一樣', true);
        await write('POST', '/api/settings/pin', { old_pin: o, new_pin: n }, '密碼已更新');
        $('#pin-warn').hidden = true;
        $('#pin-form').reset();
        return;
      }
      if (t.id === 'btn-cancel') {
        state.creating = false;
        $('#detail').innerHTML = '<div class="placeholder">← 從左邊選一個工地，或按「新增工地」</div>';
        return;
      }
      const stageEl = t.closest('[data-stage]');
      if (stageEl) {
        const sid = stageEl.dataset.stage;
        if (t.closest('[data-done]')) {
          await write('POST', `/api/stages/${sid}/done`, {}, '已完成，記下今天完工');
          return reload();
        }
        if (t.closest('.seg button')) {
          await write('PUT', `/api/stages/${sid}`, { status: t.closest('button').dataset.v });
          return reload();
        }
        if (t.closest('[data-move]')) {
          await write('POST', `/api/stages/${sid}/move`, { dir: +t.closest('[data-move]').dataset.move }, '順序已調整');
          return reload();
        }
        if (t.closest('[data-del-stage]')) {
          const nm = stageEl.querySelector('[data-sf=name]').value;
          if (!confirm(`確定要刪除工序「${nm}」嗎？`)) return;
          await write('DELETE', `/api/stages/${sid}`, {}, '已刪除');
          return reload();
        }
      }
      if (t.id === 'btn-add-stage') {
        const name = $('#new-stage').value.trim();
        if (!name) return toast('請輸入工序名稱', true);
        await write('POST', `/api/sites/${state.current}/stages`, { name }, '已新增，按住左邊 ⠿ 可拖拉調整順序');
        return reload();
      }
      if (t.id === 'btn-add-mat') {
        const item = $('#new-mat').value.trim();
        if (!item) return toast('請輸入選材項目', true);
        await write('POST', `/api/sites/${state.current}/materials`, { item, due_date: $('#new-mat-due').value }, '已新增');
        return reload();
      }
      if (t.closest('[data-del-mat]')) {
        if (!confirm('確定刪除這個選材待辦？')) return;
        await write('DELETE', `/api/materials/${t.closest('[data-mat]').dataset.mat}`, {}, '已刪除');
        return reload();
      }
      if (t.id === 'btn-recalc') {
        if (!confirm('要用合約總價 × 各期比例，重新計算每期金額嗎？')) return;
        await write('POST', `/api/sites/${state.current}/payments/recalc`, {}, '金額已重算');
        return reload();
      }
      if (t.id === 'btn-add-note') {
        const content = $('#note-text').value.trim();
        if (!content) return toast('請輸入內容', true);
        await write('POST', `/api/sites/${state.current}/notes`, { kind: $('#note-kind').value, content }, '已記錄');
        return reload();
      }
      if (t.closest('[data-del-note]')) {
        if (!confirm('確定刪除這筆紀錄？')) return;
        await write('DELETE', `/api/notes/${t.closest('[data-note]').dataset.note}`, {}, '已刪除');
        return reload();
      }
      if (t.id === 'btn-close' || t.id === 'btn-reopen') {
        const closing = t.id === 'btn-close';
        if (closing && !confirm('確定結案？結案後首頁不再顯示，資料會保留，可隨時重新開啟。')) return;
        await write('POST', `/api/sites/${state.current}/close`, { closed: closing ? 1 : 0 }, closing ? '已結案' : '已重新開啟');
        return reload();
      }
      if (t.id === 'btn-delete') {
        const name = state.detail.site.name;
        const typed = prompt(`刪除後無法復原（修改紀錄會保留）。\n如果確定要刪除，請輸入完整案名：\n${name}`);
        if (typed === null) return;
        await write('POST', `/api/sites/${state.current}/delete`, { confirm_name: typed.trim() }, '已刪除');
        state.current = null;
        $('#detail').innerHTML = '<div class="placeholder">工地已刪除</div>';
        return loadSites();
      }
    } catch (err) { /* 錯誤訊息已經用 toast 顯示 */ }
  });

  D.addEventListener('pointerdown', startStageDrag);
  D.addEventListener('pointerdown', startDayDrag);
  $('#dlg').addEventListener('submit', submitDlg);
  $('#dlg').addEventListener('click', clickDlg);

  // 欄位改完就自動存
  D.addEventListener('change', async e => {
    const t = e.target;
    const val = t.type === 'checkbox' ? (t.checked ? 1 : 0) : t.value;
    if (t.dataset.tf) { // 長文字：離開欄位就存，存失敗也不重畫，免得打好的字不見
      return write('PUT', `/api/sites/${state.current}`, { [t.dataset.tf]: val }).catch(() => {});
    }
    try {
      if (t.dataset.sf) {
        const id = t.closest('[data-stage]').dataset.stage;
        if (t.dataset.sf === 'name' && !val.trim()) return toast('工序名稱不能空白', true);
        await write('PUT', `/api/stages/${id}`, { [t.dataset.sf]: val });
        return reload();
      }
      if (t.dataset.mf) {
        await write('PUT', `/api/materials/${t.closest('[data-mat]').dataset.mat}`, { [t.dataset.mf]: val });
        return reload();
      }
      if (t.dataset.pf) {
        await write('PUT', `/api/payments/${t.closest('[data-pay]').dataset.pay}`, { [t.dataset.pf]: val });
        return reload();
      }
      if (t.dataset.cf) {
        const row = t.closest('[data-crew]');
        if (t.dataset.cf === 'name') {
          if (!val.trim()) { toast('工班名稱不能空白', true); return renderCrews(); }
          if (!confirm(`改成「${val.trim()}」？\n所有工地裡用到這個工班的工序會一起改名。`)) return renderCrews();
        }
        await write('PUT', `/api/crews/${row.dataset.crew}`, { [t.dataset.cf]: val });
        await loadSites();
        return renderCrews();
      }
    } catch (err) {
      if (e.target.dataset.cf) return renderCrews().catch(() => {});
      reload(); // 失敗就把畫面還原成資料庫裡的值
    }
  });
}

// ── 排工日曆 ──
function calendarHtml() {
  const { site: s, stages, today } = state.detail;
  const ym = state.ym || Cal.ymOf(today);
  const left = stages.filter(x => !x.start && x.status !== '完成');
  return `<div class="cal-bar"><h2 style="margin:0">📅 排工日曆</h2>${Cal.nav(ym)}</div>
    ${Cal.alerts(stages, { goal: s.end_date, today })}${Cal.legend(false)}
    ${Cal.month({ events: stages, goals: [{ site: s.name, date: s.end_date }], today, ym, pick: true })}
    ${left.length ? `<div class="unplanned"><b>還沒排日期：</b>${left.map(x => `<button type="button" class="btn small" data-plan-stage="${x.id}">＋ ${esc(x.name)}</button>`).join('')}</div>` : ''}
    <p class="hint">點日期可以排工，按住滑鼠拖過幾天可以一次選好日期；點色條可以記開工、完工。前面的工種延誤，後面的預排日期不會自動改。</p>`;
}

function dlg(html) {
  const d = $('#dlg');
  d.innerHTML = html;
  if (!d.open) d.showModal();
}

function needEditor() { // 視窗打開後就點不到「修改人」，所以先確認
  try { return editor(); } catch (e) { toast(e.message, true); return null; }
}

function openAdd(from, to, stageId) {
  if (!needEditor()) return;
  const { site, stages } = state.detail;
  const left = stages.filter(x => !x.plan_start && !x.plan_end && x.status !== '完成');
  const leftNames = left.map(x => x.name);
  const others = [...new Set([...stages.map(x => x.name), ...state.info.default_stages, ...TRADES])].filter(n => n !== '其他' && !leftNames.includes(n));
  const sel = left.find(x => x.id === stageId) || left[0];
  const opt = n => `<option ${sel && n === sel.name ? 'selected' : ''}>${esc(n)}</option>`;
  dlg(`<form id="f-add"><h2>＋ 排工｜${esc(site.name)}</h2>
    <label>工種<select name="name">${left.length ? `<optgroup label="還沒排日期的">${[...new Set(leftNames)].map(opt).join('')}</optgroup>` : ''}
      <optgroup label="其他（或再進場一次）">${others.map(opt).join('')}<option value="__new__">自己輸入…</option></optgroup></select></label>
    <label id="add-new" hidden>工種名稱<input name="custom" placeholder="例如：防水"></label>
    <label>師傅／工班<input name="crew" list="crew-list" placeholder="點一下從名單選，或直接打字" autocomplete="off" value="${esc(sel ? sel.crew : '')}"></label>
    <div class="two"><label>幾號開始<input type="date" name="plan_start" value="${Cal.iso(from)}" required></label>
      <label>幾號結束<input type="date" name="plan_end" value="${Cal.iso(to ?? from)}" required></label></div>
    <div class="err" role="alert"></div>
    <div class="acts"><button class="btn primary" value="next">存檔，排下一個工種</button><button class="btn" value="close">存檔並關閉</button><button class="btn" type="button" data-x>取消</button></div></form>`);
  $('#dlg select').addEventListener('change', e => {
    $('#add-new').hidden = e.target.value !== '__new__';
    const st = left.find(x => x.name === e.target.value);
    $('#dlg [name=crew]').value = st ? st.crew : '';
  });
}

function openStage(id) {
  const e = state.detail.stages.find(x => x.id === id), today = state.detail.today;
  if (!e || !needEditor()) return;
  const planned = !!(e.plan_start || e.plan_end);
  const real = e.status === '未開始' ? '還沒開工'
    : `${e.actual_start ? Cal.md(e.actual_start) : '沒記錄'}–${e.status === '進行中' ? '施工中' : e.actual_end ? Cal.md(e.actual_end) : '沒記錄'}`;
  const diff = !planned || (e.status === '完成' && !e.actual_end) ? '—' : Cal.word(e) || '沒有延誤';
  dlg(`<h2>${esc(e.name)}・${esc(e.crew || '工班未定')}</h2>
    <div class="box cmp"><div><span>預排</span><b>${planned ? `${Cal.md(e.due_start)}–${Cal.md(e.due)}` : '還沒排'}</b></div><div><span>實際</span><b>${real}</b></div>
      <div><span>差異</span><b style="color:${Cal.word(e) ? '#fca5a5' : '#86efac'}">${diff}</b></div></div>
    ${e.status === '完成' ? '' : `<form class="box" id="${e.status === '未開始' ? 'f-start' : 'f-done'}"><label>${e.status === '未開始' ? '哪天開工' : '哪天完工'}<input type="date" name="d" value="${today}" max="${today}" required></label><button class="btn go">${e.status === '未開始' ? '▶ 開工' : '✓ 完工'}</button></form>`}
    ${e.status === '未開始' ? '' : `<form class="box" id="f-real"><h3>記錯了？修改實際日期</h3><div class="two"><label>開工<input type="date" name="actual_start" value="${esc(e.actual_start)}" max="${today}"></label>${e.status === '完成' ? `<label>完工<input type="date" name="actual_end" value="${esc(e.actual_end)}" max="${today}"></label>` : ''}</div><button class="btn">儲存</button></form>`}
    <form class="box" id="f-plan"><h3>${planned ? '🔒 預排（要改請寫原因）' : '📅 排日期'}</h3>
      <div class="two"><label>開始<input type="date" name="plan_start" value="${esc(e.due_start)}" required></label><label>結束<input type="date" name="plan_end" value="${esc(e.due)}" required></label></div>
      ${planned ? '<label>原因<input name="reason" placeholder="例如：客戶變更設計"></label>' : ''}<button class="btn">${planned ? '修改預排' : '存檔'}</button>
      ${e.changes.map(c => `<div class="hint" style="margin-top:6px">${esc(c.ts)} ${esc(c.editor)}：${esc(c.detail)}（${esc(c.reason)}）</div>`).join('')}</form>
    <form class="box" id="f-crew"><label>師傅／工班<input name="crew" list="crew-list" value="${esc(e.crew)}" autocomplete="off"></label><button class="btn">儲存工班</button></form>
    <div class="err" role="alert"></div><button class="btn" type="button" data-x>關閉</button>`);
  $('#dlg').dataset.id = id;
}

function clickDlg(e) {
  if (e.target.closest('[data-x]')) $('#dlg').close();
}

async function submitDlg(e) {
  e.preventDefault();
  const kind = e.target.id, f = Object.fromEntries(new FormData(e.target));
  const next = e.submitter && e.submitter.value === 'next';
  const btns = $('#dlg').querySelectorAll('button');
  const siteId = state.current, url = `/api/stages/${$('#dlg').dataset.id}`;
  btns.forEach(b => (b.disabled = true)); // 避免連按兩下存兩次
  try {
    if (kind === 'f-add') {
      const name = f.name === '__new__' ? f.custom.trim() : f.name;
      await write('POST', `/api/sites/${siteId}/schedule`, { name, crew: f.crew, plan_start: f.plan_start, plan_end: f.plan_end }, `已排「${name}」`);
      state.ym = Cal.ymOf(f.plan_start);
    } else {
      const [body, msg] = {
        'f-start': [{ status: '進行中', actual_start: f.d }, '已記錄開工'],
        'f-done': [{ status: '完成', actual_end: f.d }, '已記錄完工'],
      }[kind] || [f, '已儲存'];
      await write('PUT', url, body, msg);
    }
  } catch (err) {
    btns.forEach(b => (b.disabled = false));
    const box = $('#dlg .err');
    if (box) { box.textContent = err.message; box.scrollIntoView({ block: 'nearest' }); }
    return;
  }
  $('#dlg').close();
  await reload();
  if (next) {
    const d = Cal.num(f.plan_end) + 1;
    openAdd(d);
  }
}

// 滑鼠按住拖過幾天，一次選好日期範圍（手機用點的）
function startDayDrag(e) {
  const day = e.target.closest('.cal-day');
  if (!day || e.pointerType !== 'mouse' || e.button !== 0) return;
  const from = +day.dataset.d;
  let to = from;
  const show = on => document.querySelectorAll('#cal-sec .cal-day').forEach(x =>
    x.classList.toggle('sel', on && +x.dataset.d >= Math.min(from, to) && +x.dataset.d <= Math.max(from, to)));
  const move = ev => {
    const el = document.elementsFromPoint(ev.clientX, ev.clientY).find(x => x.classList.contains('cal-day'));
    if (el && +el.dataset.d !== to) { to = +el.dataset.d; show(true); }
  };
  const end = ev => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    show(false);
    if (ev.type !== 'pointerup' || to === from) return; // 只點一天：交給 click
    state.dragged = true;
    setTimeout(() => (state.dragged = false), 0);
    openAdd(Math.min(from, to), Math.max(from, to));
  };
  show(true);
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
}

// ── 拖拉調整工序順序（滑鼠、觸控都可以）──
function startStageDrag(e) {
  const grip = e.target.closest('[data-grip]');
  if (!grip || e.button !== 0 || !e.isPrimary || state.drag) return;
  e.preventDefault();
  if (document.activeElement) document.activeElement.blur(); // 正在改的欄位先存
  try { editor(); } catch (err) { return toast(err.message, true); }

  const row = grip.closest('[data-stage]'), box = row.parentElement, siteId = state.current;
  const ids = () => [...box.children].map(x => +x.dataset.stage);
  const before = ids();
  const offset = e.clientY - row.getBoundingClientRect().top;
  let y = e.clientY, raf = 0, finish;
  state.drag = { done: new Promise(r => (finish = r)) };
  row.classList.add('dragging');
  document.body.classList.add('is-dragging');

  // 只搬旁邊的列、不搬被拖的那一列，手機觸控才不會中斷
  const place = () => {
    const mid = el => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; };
    let n;
    while ((n = row.nextElementSibling) && y > mid(n)) box.insertBefore(n, row);
    while ((n = row.previousElementSibling) && y < mid(n)) row.after(n);
    row.style.transform = '';
    row.style.transform = `translateY(${y - offset - row.getBoundingClientRect().top}px)`;
  };
  const tick = () => { // 拖到畫面上下邊緣時自動捲動
    const top = $('.top').getBoundingClientRect().bottom + 50, bottom = window.innerHeight - 60;
    const b = box.getBoundingClientRect();
    if (y < top && b.top < top) window.scrollBy(0, -Math.min(18, (top - y) / 4 + 2));
    else if (y > bottom && b.bottom > bottom) window.scrollBy(0, Math.min(18, (y - bottom) / 4 + 2));
    place();
    raf = requestAnimationFrame(tick);
  };
  const move = ev => { if (ev.pointerId === e.pointerId) y = ev.clientY; };
  const key = ev => { if (ev.key === 'Escape') end(false); };
  const up = ev => { if (ev.pointerId === e.pointerId) { y = ev.clientY; end(true); } };
  const cancel = ev => { if (ev.pointerId === e.pointerId) end(false); };
  const end = async save => {
    cancelAnimationFrame(raf);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('keydown', key);
    if (save) place();
    row.style.transform = '';
    row.classList.remove('dragging');
    document.body.classList.remove('is-dragging');
    const after = ids(), changed = after.join() !== before.join();
    if (!save && changed) before.forEach(id => box.append(box.querySelector(`[data-stage="${id}"]`)));
    try {
      if (save && changed) await write('POST', `/api/sites/${siteId}/stages/order`, { ids: after }, '順序已調整');
    } catch (err) { /* 錯誤訊息已經用 toast 顯示，下面會還原成資料庫裡的順序 */ }
    state.drag = null;
    finish();
    if (save && changed && state.current === siteId) reload().catch(() => {});
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
  window.addEventListener('keydown', key);
  raf = requestAnimationFrame(tick);
}

async function init() {
  bind();
  let auth = await api('GET', '/api/auth');
  if (!auth.ok) {
    onAuthNeeded();
    if (auth.locked) $('#login-msg').textContent = `密碼錯太多次，已鎖定，請 ${Math.floor(auth.locked / 60) + 1} 分鐘後再試`;
    auth = await waitLogin();
  }
  $('#pin-warn').hidden = !auth.pin_default;
  state.info = await api('GET', '/api/info');
  const sel = $('#editor');
  sel.innerHTML += state.info.editors.map(e => `<option>${esc(e)}</option>`).join('');
  try { const saved = localStorage.getItem('editor'); if (saved && state.info.editors.includes(saved)) sel.value = saved; } catch (e) { /* 無痕模式 */ }
  await loadSites();
  if (auth.pin_default || location.hash === '#settings') return renderSettings(); // 第一次打開：提醒先改密碼
  if (location.hash === '#crews') return renderCrews();
  const hashId = +location.hash.slice(1);
  const first = state.sites.find(s => s.id === hashId) || (window.innerWidth >= 760 && state.sites.find(s => !s.closed));
  if (first) await openSite(first.id);
}

init().catch(e => toast('載入失敗：' + e.message, true));
