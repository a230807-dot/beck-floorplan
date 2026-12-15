// 共用小工具
const WD = '日一二三四五六';

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// 2026-12-05 → 12/5(六)
function fmtD(s) {
  if (!s) return '未定';
  const d = new Date(s + 'T00:00:00');
  if (isNaN(d)) return s;
  return `${d.getMonth() + 1}/${d.getDate()}(${WD[d.getDay()]})`;
}

function relDays(n) {
  if (n === null || n === undefined) return '';
  if (n === 0) return '今天';
  if (n === 1) return '明天';
  if (n === 2) return '後天';
  if (n > 0) return `${n} 天後`;
  return `已過 ${-n} 天`;
}

function money(n) {
  return 'NT$' + Number(n || 0).toLocaleString('zh-TW');
}

const LIGHT_TEXT = { green: '正常', yellow: '注意', red: '延誤' };

async function api(method, url, body) {
  const opt = { method, headers: { 'Content-Type': 'application/json' } };
  if (body !== undefined) opt.body = JSON.stringify(body);
  const res = await fetch(url, opt);
  let data = {};
  try { data = await res.json(); } catch (e) { /* ignore */ }
  if (!res.ok) {
    const err = new Error(data.error || `連線錯誤（${res.status}）`);
    err.status = res.status; // 401 = 還沒輸入編輯頁密碼或已過期
    if (res.status === 401 && typeof onAuthNeeded === 'function') onAuthNeeded();
    throw err;
  }
  return data;
}
