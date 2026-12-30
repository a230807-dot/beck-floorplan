// 排工日曆（編輯頁單一工地、大螢幕所有工地共用）
// 規則都在伺服器算好（server.py 的 stage_dates）：預排永遠不動、不順延；這裡只負責畫
const Cal = (() => {
  const DAY = 864e5;
  const num = s => Math.round(Date.parse(s + 'T00:00:00Z') / DAY);
  const iso = n => new Date(n * DAY).toISOString().slice(0, 10);
  const md = s => { const [, m, d] = s.split('-'); return `${+m}/${+d}`; };
  const ymOf = s => [+s.slice(0, 4), +s.slice(5, 7) - 1];
  const RED = '#dc2626', HATCH = 'repeating-linear-gradient(45deg,#fecaca 0 7px,#fff 7px 14px)';
  const FILL = { 未開始: '#e8ecf2', 進行中: '#2563eb', 完成: '#f1f4f7' };
  const CLS = { 未開始: 'todo', 進行中: 'doing', 完成: 'done' };
  const short = s => s.replace('【範例】', '');
  const word = e => e.wait ? `${e.wait} 天沒進場` : e.delay ? `延誤 ${e.delay} 天` : '';

  // 色條底色：a～b 是這一段的第一天和最後一天（天數編號）
  function paint(e, a, b, today) {
    const pct = d => Math.max(0, Math.min(1, (d - a) / (b - a + 1))) * 100;
    let bg = `linear-gradient(${FILL[e.status]},${FILL[e.status]})`, red = false;
    if (e.delay) {
      const c = pct(num(e.due) + 1);
      if (c < 100) { red = true; bg = `linear-gradient(90deg,transparent ${c}%,${RED} ${c}%),${bg}`; }
    }
    if (e.wait) {
      const c = pct(num(today));
      if (c > 0) { red = true; bg = `${HATCH} 0 0/${c}% 100% no-repeat,${bg}`; }
    }
    return { bg, red };
  }

  const legend = all => `<div class="cal-legend">
    <span><i style="background:${FILL.未開始};border:2px solid #94a3b8"></i>預排，還沒開工</span>
    <span><i style="background:${FILL.進行中}"></i>施工中</span>
    <span><i style="background:${FILL.完成};border:2px solid #cbd5e1"></i>✓ 已完成</span>
    <span class="r"><i style="background:${RED}"></i>做超過預排的天數</span>
    <span class="r"><i style="background:${HATCH};border:2px solid ${RED}"></i>該進場卻沒進場</span>
    ${all ? '<span>⚠️ 同一個師傅同時排兩個工地</span>' : ''}</div>`;

  // 最上面的紅色大字：還沒解決的延誤，嚴重的排前面
  function alerts(events, { all, goal, today, max = 99 }) {
    const bad = events.filter(e => e.status !== '完成' && word(e)).sort((x, y) => y.delay + y.wait - x.delay - x.wait);
    const left = goal ? num(goal) - num(today) : 0;
    return `<div class="cal-alerts">
      ${all ? '' : goal ? `<div class="goal">🏁 完工期限 ${md(goal)}（不能延）<b>${left < 0 ? `已超過 ${-left} 天` : left ? `剩 ${left} 天` : '就是今天'}</b></div>` : '<div>🏁 完工期限<b>還沒填</b></div>'}
      ${bad.slice(0, max).map(e => `<div class="bad">${all ? esc(short(e.site)) + '｜' : ''}${esc(e.name)}・${esc(e.crew || '工班未定')}<b>${word(e)}</b></div>`).join('') || '<div class="good">目前<b>沒有延誤</b></div>'}
      ${bad.length > max ? `<div class="more">還有<b>${bad.length - max} 項</b></div>` : ''}</div>`;
  }

  // o: { events, goals:[{site,date}], today, ym:[年,月0起], all, who, pick, extend }
  function month(o) {
    const [y, m] = o.ym, first = Date.UTC(y, m, 1) / DAY, t = num(o.today);
    const start = first - new Date(first * DAY).getUTCDay();
    let last = Date.UTC(y, m + 1, 0) / DAY;
    if (o.extend) last = Math.max(last, t + 21); // 大螢幕看本月時，月底也看得到接下來三週
    const evs = o.events.filter(e => e.start).sort((p, q) => p.start.localeCompare(q.start) || p.id - q.id);
    let h = `<div class="cal"><div class="cal-wd">${[...WD].map((w, i) => `<div class="${i % 6 ? '' : 'we'}">${w}</div>`).join('')}</div>`;
    for (let w = start; w <= last; w += 7) {
      const end = w + 6, lanes = [], bars = [];
      const put = (a, b, x) => {
        let l = 0;
        while ((lanes[l] || []).some(r => r[0] <= b && r[1] >= a)) l++;
        (lanes[l] ??= []).push([a, b]);
        bars.push({ a, b, l, ...x });
      };
      o.goals.filter(g => g.date && num(g.date) >= w && num(g.date) <= end).forEach(goal => put(num(goal.date), num(goal.date), { goal }));
      evs.forEach(e => {
        const s = num(e.start), f = num(e.end);
        if (s <= end && f >= w) put(Math.max(s, w), Math.min(f, end), { e, cl: s < w, cr: f > end });
      });
      h += `<div class="cal-week${t >= w && t <= end ? ' now' : ''}" style="height:${Math.max(7.6, 2.75 + lanes.length * 2.4 + .5)}rem">`;
      for (let d = w; d <= end; d++) {
        const x = new Date(d * DAY), s = iso(d), tag = o.pick ? 'button' : 'div';
        const out = x.getUTCMonth() !== m && !(o.extend && d > first);
        h += `<${tag} ${o.pick ? 'type="button" ' : ''}class="cal-day${out ? ' out' : ''}${d === t ? ' today' : ''}${x.getUTCDay() % 6 ? '' : ' hol'}" data-d="${d}" aria-label="${md(s)}"><b>${x.getUTCDate() === 1 ? md(s) : x.getUTCDate()}</b></${tag}>`;
      }
      h += bars.map(({ a, b, l, e, cl, cr, goal }) => {
        const pos = `left:calc(${(a - w) / 7 * 100}% + ${cl ? 0 : 3}px);width:calc(${(b - a + 1) / 7 * 100}% - ${(cl ? 0 : 3) + (cr ? 0 : 3)}px);top:${2.6 + l * 2.4}rem`;
        if (goal) return `<div class="cal-ev goal" style="${pos}"><span class="t">🏁 ${o.all ? esc(short(goal.site)) + ' ' : ''}完工期限</span></div>`;
        const { bg, red } = paint(e, a, b, o.today);
        const tagTxt = red && (!cr || e.wait) ? `<span class="d">${e.wait ? `${e.wait}天沒進場` : `+${e.delay}天`}</span>` : '';
        const crew = e.crew || '工班未定';
        const tip = `${e.site}｜${e.name}｜${crew}${e.due_start ? `｜預排 ${md(e.due_start)}–${md(e.due)}` : ''}${word(e) ? '｜' + word(e) : ''}`;
        return `<button type="button" class="cal-ev ${CLS[e.status]}${red ? ' red' : ''}${cl ? ' cl' : ''}${cr ? ' cr' : ''}${o.who && e.crew.trim() !== o.who ? ' dim' : ''}" data-ev="${e.id}" data-ev-site="${e.site_id}" title="${esc(tip)}" style="${pos};background:${bg}">
          ${e.conflict ? '<span class="w">⚠️</span>' : ''}<span class="t">${e.status === '完成' ? '✓ ' : ''}${o.all ? `<b>${esc(short(e.site))}</b> ${esc(e.name)}・${esc(crew)}` : `<b>${esc(e.name)}</b> ${esc(crew)}`}</span>${tagTxt}</button>`;
      }).join('') + '</div>';
    }
    return h + '</div>';
  }

  const nav = ([y, m]) => `<div class="cal-nav"><button type="button" class="btn" data-cal-go="-1" aria-label="上個月">‹</button><b>${y} 年 ${m + 1} 月</b><button type="button" class="btn" data-cal-go="1" aria-label="下個月">›</button><button type="button" class="btn" data-cal-go="0">今天</button></div>`;
  const shift = ([y, m], k) => { const d = new Date(Date.UTC(y, m + k, 1)); return [d.getUTCFullYear(), d.getUTCMonth()]; };

  return { num, iso, md, ymOf, word, paint, legend, alerts, month, nav, shift, CLS };
})();
