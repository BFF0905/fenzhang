/* ===== 分帳核心引擎：全部以「最小貨幣單位整數」運算，不使用浮點數記帳 ===== */
const CUR = {
  TWD: { d: 0, s: 'NT$', n: '新台幣', ref: 1 },
  JPY: { d: 0, s: '¥', n: '日圓', ref: 0.21 },
  KRW: { d: 0, s: '₩', n: '韓元', ref: 0.023 },
  VND: { d: 0, s: '₫', n: '越南盾', ref: 0.0013 },
  USD: { d: 2, s: 'US$', n: '美元', ref: 32 },
  EUR: { d: 2, s: '€', n: '歐元', ref: 35 },
  GBP: { d: 2, s: '£', n: '英鎊', ref: 41 },
  HKD: { d: 2, s: 'HK$', n: '港幣', ref: 4.1 },
  CNY: { d: 2, s: 'CN¥', n: '人民幣', ref: 4.5 },
  THB: { d: 2, s: '฿', n: '泰銖', ref: 0.9 },
  SGD: { d: 2, s: 'S$', n: '新加坡幣', ref: 24 },
  MYR: { d: 2, s: 'RM', n: '馬幣', ref: 7 },
  AUD: { d: 2, s: 'A$', n: '澳幣', ref: 21 },
};

const P10 = (n) => 10 ** n;

/** 字串 -> 最小單位整數；格式錯誤回傳 null。多餘小數位四捨五入。 */
function parseMoney(str, cur) {
  const d = CUR[cur].d;
  const s = String(str ?? '').trim().replace(/,/g, '');
  if (!/^\d*\.?\d*$/.test(s) || s === '' || s === '.') return null;
  const [i, f = ''] = s.split('.');
  const frac = d ? (f + '0'.repeat(d)).slice(0, d) : '';
  let v = Number(i || 0) * P10(d) + (d ? Number(frac) : 0);
  if ((f[d] || '0') >= '5') v += 1;
  return v;
}

/** 最小單位整數 -> 純數字字串（輸入框用，不含千分位） */
function toPlain(minor, cur) {
  const d = CUR[cur].d;
  const neg = minor < 0;
  const a = Math.abs(minor);
  const i = Math.floor(a / P10(d));
  const f = d ? String(a % P10(d)).padStart(d, '0') : '';
  return (neg ? '-' : '') + i + (d ? '.' + f : '');
}

function fmt(minor, cur, opts = {}) {
  const d = CUR[cur].d;
  const neg = minor < 0;
  const a = Math.abs(minor);
  const i = String(Math.floor(a / P10(d))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const f = d ? '.' + String(a % P10(d)).padStart(d, '0') : '';
  const sign = neg ? '-' : opts.plus && minor > 0 ? '+' : '';
  return sign + (opts.noSymbol ? '' : CUR[cur].s) + i + f;
}

/** 最大餘數法：total 依權重分配，加總永遠嚴格等於 total。平手時排在前面者先得 1 單位。 */
function allocate(total, weights) {
  const W = weights.reduce((a, b) => a + b, 0);
  if (!(W > 0)) throw new Error('分配權重必須大於 0');
  const T = BigInt(total);
  const BW = BigInt(W);
  const res = [];
  const rem = [];
  let used = 0n;
  weights.forEach((w, i) => {
    const num = T * BigInt(w);
    const q = num / BW;
    res.push(q);
    rem.push({ i, r: num % BW });
    used += q;
  });
  const left = Number(T - used);
  rem.sort((a, b) => (a.r > b.r ? -1 : a.r < b.r ? 1 : a.i - b.i));
  for (let k = 0; k < left; k++) res[rem[k].i] += 1n;
  return res.map(Number);
}

/** 餘數規則：多出的零頭優先給付款人，其次依名單順序 */
function orderIds(ids, payers) {
  return ids.filter((i) => payers.includes(i)).concat(ids.filter((i) => !payers.includes(i)));
}

function splitEqual(total, ids, payers) {
  const o = orderIds(ids, payers);
  const a = allocate(total, o.map(() => 1));
  const out = {};
  o.forEach((id, k) => (out[id] = a[k]));
  return out;
}

function splitWeighted(total, ids, weights, payers) {
  const o = orderIds(ids.filter((i) => weights[i] > 0), payers);
  if (!o.length) throw new Error('請至少指定一位參與者');
  const a = allocate(total, o.map((i) => weights[i]));
  const out = {};
  o.forEach((id, k) => (out[id] = a[k]));
  return out;
}

function pctOf(amount, pct) {
  const P = Math.round(Number(pct || 0) * 100);
  return Math.floor((amount * P + 5000) / 10000);
}

const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);

/** 計算每人應分攤金額（以該筆帳目幣別）。回傳 {owed,total}；規則不符時 throw Error(訊息)。 */
function computeOwed(e) {
  const payers = Object.keys(e.payers || {});
  const sp = e.split;
  const cur = e.cur;
  let total = e.total;
  let owed;
  if (sp.mode === 'later') throw new Error('尚未分帳');
  if (sp.mode === 'equal') {
    if (!sp.ids.length) throw new Error('請至少勾選一位參與者');
    owed = splitEqual(total, sp.ids, payers);
  } else if (sp.mode === 'exact') {
    owed = {};
    for (const [id, v] of Object.entries(sp.amounts)) if (v > 0) owed[id] = v;
    const diff = total - sum(owed);
    if (diff !== 0)
      throw new Error(diff > 0 ? `還有 ${fmt(diff, cur)} 未分配` : `超出帳單總額 ${fmt(-diff, cur)}`);
  } else if (sp.mode === 'shares') {
    owed = splitWeighted(total, Object.keys(sp.weights), sp.weights, payers);
  } else if (sp.mode === 'percent') {
    const t = Object.values(sp.weights).reduce((a, b) => a + b, 0);
    if (t !== 10000) throw new Error(`百分比加總為 ${(t / 100).toFixed(2).replace(/\.?0+$/, '')}%，必須等於 100%`);
    owed = splitWeighted(total, Object.keys(sp.weights), sp.weights, payers);
  } else if (sp.mode === 'itemized') {
    const per = {};
    let sub = 0;
    for (const it of sp.items) {
      if (!it.ids.length) throw new Error(`品項「${it.name || '未命名'}」尚未選擇分攤人`);
      const s = splitEqual(it.amt, it.ids, payers);
      for (const [id, v] of Object.entries(s)) per[id] = (per[id] || 0) + v;
      sub += it.amt;
    }
    if (sub <= 0) throw new Error('請至少輸入一個品項金額');
    const svc = pctOf(sub, sp.svc);
    const tax = pctOf(sub, sp.tax);
    const ids = Object.keys(per).filter((i) => per[i] > 0);
    const w = ids.map((i) => per[i]);
    const sa = svc ? allocate(svc, w) : ids.map(() => 0);
    const ta = tax ? allocate(tax, w) : ids.map(() => 0);
    owed = {};
    ids.forEach((id, k) => (owed[id] = per[id] + sa[k] + ta[k]));
    total = sub + svc + tax;
  } else throw new Error('未知的分攤方式');
  if (sum(owed) !== total) throw new Error('分攤總額與帳單總額不符');
  return { owed, total };
}

/* ---------- 匯率 ---------- */
function rateScaled(str) {
  const s = String(str ?? '').trim();
  if (!/^(\d+\.?\d*|\.\d+)$/.test(s)) return null;
  const [i, f = ''] = s.split('.');
  const R = BigInt(i || '0') * 10n ** 8n + BigInt((f + '00000000').slice(0, 8));
  return R > 0n ? R : null;
}

function convertMinor(minor, fcur, gcur, rateStr) {
  if (fcur === gcur) return minor;
  const R = rateScaled(rateStr);
  if (!R) throw new Error('匯率格式錯誤');
  const num = BigInt(minor) * R * 10n ** BigInt(CUR[gcur].d);
  const den = 10n ** BigInt(CUR[fcur].d) * 10n ** 8n;
  return Number((num * 2n + den) / (2n * den));
}

/** 參考匯率（內建估計值，非即時）：1 單位 from = ? 單位 to */
function refRate(from, to) {
  const r = CUR[from].ref / CUR[to].ref;
  return String(Number(r.toPrecision(6)));
}

/** 將一筆帳目換算成群組幣別，付款與分攤各自加總都嚴格等於換算後總額 */
function groupAmounts(e, gcur) {
  const { owed, total } = computeOwed(e);
  if (e.cur === gcur) return { paid: { ...e.payers }, owed, total };
  const T = convertMinor(total, e.cur, gcur, e.rate);
  const pids = Object.keys(e.payers);
  const pa = allocate(T, pids.map((i) => e.payers[i]));
  const oids = Object.keys(owed).filter((i) => owed[i] > 0);
  const oa = allocate(T, oids.map((i) => owed[i]));
  const paid = {};
  const ow = {};
  pids.forEach((id, k) => (paid[id] = pa[k]));
  oids.forEach((id, k) => (ow[id] = oa[k]));
  return { paid, owed: ow, total: T };
}

/** 全群組淨額：正數＝別人欠他，負數＝他欠別人。還款紀錄會抵銷。 */
function computeNet(g) {
  const net = {};
  g.members.forEach((m) => (net[m.id] = 0));
  let spent = 0;
  for (const e of g.ledger) {
    if (e.deleted) continue;
    if (e.type === 'settle') {
      net[e.from] = (net[e.from] || 0) + e.amt;
      net[e.to] = (net[e.to] || 0) - e.amt;
      continue;
    }
    if (e.split && e.split.mode === 'later') {
      try { spent += convertMinor(e.total, e.cur, g.cur, e.rate); } catch (x) { /* 略過 */ }
      continue;
    }
    try {
      const a = groupAmounts(e, g.cur);
      spent += a.total;
      for (const [id, v] of Object.entries(a.paid)) net[id] = (net[id] || 0) + v;
      for (const [id, v] of Object.entries(a.owed)) net[id] = (net[id] || 0) - v;
    } catch (err) {
      /* 壞帳目略過 */
    }
  }
  return { net, spent };
}

/* ---------- 最小現金流 ---------- */
function greedyTransfers(items) {
  const cr = items.filter((x) => x.v > 0).map((x) => ({ ...x }));
  const de = items.filter((x) => x.v < 0).map((x) => ({ id: x.id, v: -x.v }));
  const out = [];
  while (cr.length && de.length) {
    cr.sort((a, b) => b.v - a.v);
    de.sort((a, b) => b.v - a.v);
    const c = cr[0];
    const d = de[0];
    const amt = Math.min(c.v, d.v);
    out.push({ from: d.id, to: c.id, amt });
    c.v -= amt;
    d.v -= amt;
    if (c.v === 0) cr.shift();
    if (d.v === 0) de.shift();
  }
  return out;
}

/** 先把成員拆成最多個「內部加總為 0」的小團體（子集合 DP，m<=15 為最佳解），再於各團體內貪婪配對。 */
function minTransfers(net) {
  const arr = Object.entries(net)
    .filter(([, v]) => v !== 0)
    .map(([id, v]) => ({ id, v }));
  const m = arr.length;
  if (!m) return [];
  let groups = [arr];
  if (m <= 15) {
    const N = 1 << m;
    const sm = new Float64Array(N);
    const dp = new Int16Array(N);
    const from = new Int8Array(N);
    for (let mask = 1; mask < N; mask++) {
      const low = mask & -mask;
      sm[mask] = sm[mask ^ low] + arr[31 - Math.clz32(low)].v;
      let best = -1;
      let bi = 0;
      for (let i = 0; i < m; i++) {
        if (mask & (1 << i)) {
          const c = dp[mask ^ (1 << i)];
          if (c > best) {
            best = c;
            bi = i;
          }
        }
      }
      dp[mask] = best + (sm[mask] === 0 ? 1 : 0);
      from[mask] = bi;
    }
    const order = [];
    let mask = N - 1;
    while (mask) {
      const i = from[mask];
      order.push(i);
      mask ^= 1 << i;
    }
    order.reverse();
    groups = [];
    let cur = [];
    let run = 0;
    for (const i of order) {
      cur.push(arr[i]);
      run += arr[i].v;
      if (run === 0) {
        groups.push(cur);
        cur = [];
      }
    }
    if (cur.length) groups.push(cur);
  }
  return groups.flatMap(greedyTransfers);
}

if (typeof module !== 'undefined') {
  module.exports = { CUR, parseMoney, toPlain, fmt, allocate, splitEqual, computeOwed, convertMinor, refRate, groupAmounts, computeNet, minTransfers, rateScaled, pctOf };
}

/* ===== 介面與狀態 ===== */
let KEY = 'fenzhang:v2:local';
const CATS = [['餐飲', '餐'], ['交通', '交'], ['住宿', '宿'], ['門票', '票'], ['購物', '購'], ['其他', '其']];
const catGlyph = (c) => (CATS.find((x) => x[0] === c) || [c, String(c || '其').slice(0, 1)])[1];
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-3);
const pad = (n) => String(n).padStart(2, '0');
function localISO(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; }
const nowLocal = () => localISO(new Date());

/* ---------- 資料 ---------- */
function seed() {
  const g = {
    id: uid(), name: '京都五日', example: true, cur: 'TWD', rates: { JPY: refRate('JPY', 'TWD') }, archived: false, me: 'm_me',
    members: [
      { id: 'm_me', name: '我', role: 'admin' }, { id: 'm_a', name: '小明', role: 'ghost' },
      { id: 'm_b', name: '阿華', role: 'ghost' }, { id: 'm_c', name: '小美', role: 'ghost' },
    ],
    ledger: [], log: [],
  };
  const day = (n, h) => { const d = new Date(); d.setDate(d.getDate() - n); d.setHours(h, 0, 0, 0); return localISO(d); };
  const add = (e) => {
    e.id = uid(); e.type = 'expense'; e.createdBy = 'm_me'; e.updatedAt = Date.now(); e.note = e.note || '';
    e.rate = e.cur === g.cur ? '' : g.rates[e.cur];
    if (e.split.mode === 'itemized') { const p = Object.keys(e.payers)[0]; e.total = computeOwed(e).total; e.payers = { [p]: e.total }; }
    g.ledger.push(e);
  };
  const all = ['m_me', 'm_a', 'm_b', 'm_c'];
  add({ title: '居酒屋晚餐', cat: '餐飲', date: day(3, 19), cur: 'JPY', total: 12000, payers: { m_me: 12000 }, split: { mode: 'equal', ids: all } });
  add({ title: '民宿三晚', cat: '住宿', date: day(3, 15), cur: 'TWD', total: 16000, payers: { m_a: 16000 }, split: { mode: 'equal', ids: all } });
  add({ title: '新幹線（阿華沒搭）', cat: '交通', date: day(2, 9), cur: 'JPY', total: 9600, payers: { m_me: 5000, m_c: 4600 }, split: { mode: 'equal', ids: ['m_me', 'm_a', 'm_c'] } });
  add({ title: '伴手禮', cat: '購物', date: day(1, 17), cur: 'TWD', total: 2300, payers: { m_b: 2300 }, split: { mode: 'shares', weights: { m_me: 100, m_a: 200 } } });
  add({ title: '拉麵與炸雞（明細）', cat: '餐飲', date: day(1, 12), cur: 'JPY', total: 0, payers: { m_b: 0 }, split: { mode: 'itemized', svc: 10, tax: 0, items: [{ name: '拉麵', amt: 1800, ids: ['m_me', 'm_a'] }, { name: '啤酒', amt: 1500, ids: ['m_a', 'm_b'] }, { name: '炸雞', amt: 2400, ids: all }] } });
  g.log.unshift({ t: Date.now(), by: '我', text: '建立群組「京都五日」（示範資料）' });
  return { groups: [g] };
}
function load(_fresh) {
  try { const r = localStorage.getItem(KEY); if (r) { const s = JSON.parse(r); if (s && Array.isArray(s.groups)) return s; } } catch (e) { /* 忽略 */ }
  return seed();
}
let storageOK = true;
function saveLocal() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { if (storageOK) { storageOK = false; toast('此瀏覽器無法保存資料，關閉頁面後會遺失'); } } }
function save() { saveLocal(); scheduleSync(); }
let S = { groups: [] };
let view = { screen: 'home', gid: null, tab: 'ledger' };
let sheet = null;
let form = null;

/* ---------- 照片（IndexedDB） ---------- */
function idb() { return new Promise((res, rej) => { const r = indexedDB.open('fenzhang-photos', 1); r.onupgradeneeded = () => r.result.createObjectStore('p'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
async function putPhoto(id, blob) { const db = await idb(); return new Promise((res, rej) => { const t = db.transaction('p', 'readwrite'); t.objectStore('p').put(blob, id); t.oncomplete = res; t.onerror = () => rej(t.error); }); }
async function getPhoto(id) { const db = await idb(); return new Promise((res, rej) => { const q = db.transaction('p').objectStore('p').get(id); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); }
async function compress(file) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 900 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise((res) => c.toBlob(res, 'image/jpeg', 0.65));
}

/* ---------- 工具 ---------- */
const cg = () => S.groups.find((g) => g.id === view.gid);
const mem = (g, id) => g.members.find((m) => m.id === id);
const nm = (g, id) => (mem(g, id) ? mem(g, id).name : '（已移除）');
const meOf = (g) => mem(g, g.me);
const money = (v, cur, o) => fmt(v, cur, o);
function can(g, act, entry) {
  if (g.archived) return false;
  const m = meOf(g);
  if (!m || m.role === 'ghost') return false;
  if (m.role === 'admin') return true;
  if (act === 'create') return true;
  return !!entry && entry.createdBy === m.id;
}
const isAdmin = (g) => !g.archived && meOf(g) && meOf(g).role === 'admin';
function addLog(g, text) { g.log.unshift({ t: Date.now(), by: meOf(g) ? meOf(g).name : '系統', text }); if (g.log.length > 500) g.log.length = 500; }
function stamp(t) { const d = new Date(t); return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; }
function dayLabel(s) { const d = new Date(s); return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} 週${'日一二三四五六'[d.getDay()]}`; }
let toastT;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 2600); }
async function copyText(text, msg) { try { await navigator.clipboard.writeText(text); toast(msg || '已複製'); } catch (e) { sheet = { kind: 'text', text }; renderSheet(); } }
const curOptions = (sel) => Object.keys(CUR).map((c) => `<option value="${c}" ${c === sel ? 'selected' : ''}>${c} ${CUR[c].n}</option>`).join('');
/* 金額輸入：自動加千分位並保留游標位置 */
const OPS = /[+\-*/×÷()]/;
/** 金額欄位算式：支援 + − × ÷ 與括號；無運算符時原樣回傳，算式錯誤回傳 null */
function evalExpr(s, cur) {
  const raw = String(s ?? '');
  const t = raw.replace(/,/g, '').replace(/[×xX＊]/g, '*').replace(/[÷／]/g, '/').replace(/＋/g, '+').replace(/[－−]/g, '-').replace(/\s+/g, '');
  if (!OPS.test(t.replace(/^-/, ''))) return raw;
  if (!/^[\d.+\-*/()]+$/.test(t)) return null;
  let p = 0;
  const fac = () => {
    if (t[p] === '-') { p++; return -fac(); }
    if (t[p] === '(') { p++; const v = expr(); if (t[p] !== ')') throw new Error('x'); p++; return v; }
    const m = /^(\d+\.?\d*|\.\d+)/.exec(t.slice(p));
    if (!m) throw new Error('x');
    p += m[0].length; return parseFloat(m[0]);
  };
  const term = () => { let v = fac(); while (t[p] === '*' || t[p] === '/') { const o = t[p++]; const r = fac(); v = o === '*' ? v * r : v / r; } return v; };
  const expr = () => { let v = term(); while (t[p] === '+' || t[p] === '-') { const o = t[p++]; const r = term(); v = o === '+' ? v + r : v - r; } return v; };
  try {
    const v = expr();
    if (p !== t.length || !isFinite(v) || v < 0) return null;
    return toPlain(Math.round(v * P10(CUR[cur].d) + 1e-7), cur);
  } catch (e) { return null; }
}
function pm(s, cur) { const e = evalExpr(s, cur); return e === null ? null : parseMoney(e, cur); }
function commitCalc(el) {
  const r = evalExpr(el.value, form.cur);
  if (r === null) { toast('算式不完整或格式錯誤'); return; }
  const nv = fmtInput(r);
  if (nv !== el.value) { el.value = nv; el.dispatchEvent(new Event('input', { bubbles: true })); }
}
function fmtInput(s) {
  const t = String(s ?? '');
  if (OPS.test(t.replace(/^-/, ''))) return t;
  const hasDot = t.includes('.');
  const parts = t.replace(/[^\d.]/g, '').split('.');
  const int = parts[0].replace(/^0+(?=\d)/, '').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return int + (hasDot ? '.' + parts.slice(1).join('') : '');
}
function fixMoneyInput(el) {
  const caret = el.selectionStart ?? el.value.length;
  const digits = el.value.slice(0, caret).replace(/[^\d.]/g, '').length;
  const nv = fmtInput(el.value);
  if (nv === el.value) return;
  el.value = nv;
  let pos = 0, c = 0;
  while (pos < nv.length && c < digits) { if (/[\d.]/.test(nv[pos])) c++; pos++; }
  try { el.setSelectionRange(pos, pos); } catch (e) { /* 忽略 */ }
}
const roleName ={ admin: '管理員', member: '成員', ghost: '未加入' };

/* ---------- 首頁 ---------- */
function gSwipeOpen(g, net) {
  const ok = g.example || g.archived || (Object.values(net).every((v) => v === 0) && !laterCount(g));
  const btn = ok
    ? `<button class="act-del" data-act="deleteGroup" data-id="${g.id}" data-confirm="確定刪除？">刪除</button>`
    : '<button class="act-del" data-act="deleteBlocked" style="opacity:0.6">刪除</button>';
  return `<div class="swipe gswipe"><div class="acts">${btn}</div><button class="card group-card" data-act="openGroup" data-id="${g.id}" data-w="72">`;
}
function renderHome() {
  const cards = S.groups.map((g) => {
    const { net, spent } = computeNet(g);
    const mine = net[g.me] || 0;
    const pill = !meOf(g) ? '' : mine > 0 ? `<span class="pill get">應收 ${money(mine, g.cur)}</span>` : mine < 0 ? `<span class="pill owe">應付 ${money(-mine, g.cur)}</span>` : '<span class="pill gray">已結清</span>';
    return `${gSwipeOpen(g, net)}
      <div class="nm">${esc(g.name)}${g.example ? '<span class="example-tag">示範資料</span>' : ''}</div>
      <div class="row small mute"><span>${g.members.length} 人</span><span>·</span><span>共花 <b class="num">${money(spent, g.cur)}</b></span>${g.archived ? '<span class="pill gray">已封存</span>' : ''}${g.sync ? '<span class="pill">雲端同步</span>' : ''}${laterCount(g) ? `<span class="pill warn">${laterCount(g)} 筆未分帳</span>` : ''}</div>
      <div>${pill}</div></button></div>`;
  }).join('');
  return `<header class="top"><h1>分帳<small>出遊、聚餐的共同帳本，資料先存在這台裝置</small></h1></header>
    ${accountBar()}<div class="stack">${cards || '<div class="empty">還沒有群組。建立一個，30 秒內就能記下第一筆。</div>'}</div>
    <div class="row" style="margin-top:16px"><button class="btn primary grow" data-act="newGroup">＋ 建立群組</button><button class="btn" data-act="joinOpen">加入群組</button><button class="btn" data-act="importOpen">匯入分享碼</button></div>`;
}

/* ---------- 群組頁 ---------- */
function renderGroup() {
  const g = cg();
  const { net, spent } = computeNet(g);
  const tabs = [['ledger', '帳目', '≡'], ['settle', '結算', '⇄'], ['members', '成員', '◉'], ['log', '紀錄', '≣']];
  let body = '';
  if (view.tab === 'ledger') body = tabLedger(g, net);
  if (view.tab === 'settle') body = tabSettle(g, net);
  if (view.tab === 'members') body = tabMembers(g);
  if (view.tab === 'log') body = tabLog(g);
  const noMe = !meOf(g) ? '<div class="hint bad" style="margin-bottom:12px">請到「成員」分頁選擇這台裝置是誰，才能記帳。</div>' : '';
  return `<header class="top"><button class="icon-btn" data-act="back" aria-label="返回">‹</button>
      <h1>${esc(g.name)}<small>${g.members.length} 人 · 共花 ${money(spent, g.cur)} · ${g.cur}${g.archived ? ' · 已封存（唯讀）' : ''}${g.sync || DB ? ` · <span id="sync-badge">${syncText(g)}</span>` : ''}</small></h1></header>
    ${noMe}${body}
    ${view.tab === 'ledger' && can(g, 'create') ? '<button class="fab" data-act="newExpense">＋ 記一筆</button>' : ''}
    <nav class="tabs"><div class="tabs-in">${tabs.map((t) => `<button class="tab" data-act="tab" data-tab="${t[0]}" ${view.tab === t[0] ? 'aria-current="page"' : ''}><b>${t[2]}</b>${t[1]}</button>`).join('')}</div></nav>`;
}

const isLater = (e) => e.type !== 'settle' && !!e.split && e.split.mode === 'later';
const laterCount = (g) => g.ledger.filter((e) => !e.deleted && isLater(e)).length;
function laterBanner(g, forSettle) {
  const n = laterCount(g);
  if (!n) return '';
  return `<div class="hint warn" style="margin:0 0 12px">${forSettle ? `還有 ${n} 筆帳目未分帳，下方結算結果尚未包含這些帳目。` : `未分帳提醒：有 ${n} 筆帳目還沒分帳，結算前請補上。左滑該筆點「編輯」即可設定怎麼分。`}</div>`;
}
function swipeOpen(g, e) {
  const ok = can(g, 'edit', e);
  const edit = ok && e.type !== 'settle' ? `<button class="act-edit" data-act="editEntry" data-id="${e.id}">編輯</button>` : '';
  const del = ok ? `<button class="act-del" data-act="deleteEntry" data-id="${e.id}" data-confirm="確定刪除？">刪除</button>` : '';
  const w = (edit ? 72 : 0) + (del ? 72 : 0);
  return `<div class="swipe"><div class="acts">${edit}${del}</div><button class="entry" data-act="openEntry" data-id="${e.id}"${w ? ` data-w="${w}"` : ''}>`;
}
function entryRow(g, e) {
  if (e.type === 'settle') {
    return `${swipeOpen(g, e)}<span class="cat settle">還</span><span class="grow"><span class="t">${esc(nm(g, e.from))} 還款給 ${esc(nm(g, e.to))}</span><br><span class="small mute">還款紀錄</span></span><span class="amt num get">${money(e.amt, g.cur)}</span></button></div>`;
  }
  const later = isLater(e);
  let a; try { a = later ? { total: convertMinor(e.total, e.cur, g.cur, e.rate), owed: {} } : groupAmounts(e, g.cur); } catch (x) { a = { total: 0, owed: {} }; }
  const payers = Object.keys(e.payers).map((i) => nm(g, i)).join('、');
  const foreign = e.cur !== g.cur ? `<small>${money(e.total, e.cur)} @${esc(e.rate)}</small>` : '';
  return `${swipeOpen(g, e)}<span class="cat">${catGlyph(e.cat)}</span>
    <span class="grow"><span class="t">${esc(e.title)}</span><br><span class="small mute">${esc(payers)} 付 · ${later ? '<span class="pill warn">未分帳</span>' : Object.keys(a.owed).length + ' 人分'}</span></span>
    <span class="amt num">${money(a.total, g.cur)}${foreign}</span></button></div>`;
}

function tabLedger(g, net) {
  const mine = net[g.me] || 0;
  const list = g.ledger.filter((e) => !e.deleted).sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.updatedAt - a.updatedAt);
  const who = meOf(g);
  const head = who ? `<div class="card me-sum"><div><div class="small mute">${esc(who.name)} 目前</div><div class="big num ${mine > 0 ? 'get' : mine < 0 ? 'owe' : ''}">${mine === 0 ? '已結清' : (mine > 0 ? '應收 ' : '應付 ') + money(Math.abs(mine), g.cur)}</div></div><button class="btn sm" data-act="tab" data-tab="settle">看轉帳</button></div>` : '';
  if (!list.length) return head + '<div class="empty">還沒有帳目。按右下角「記一筆」開始。</div>';
  let html = head + laterBanner(g), lastDay = '', open = false;
  for (const e of list) {
    const d = (e.date || '').slice(0, 10);
    if (d !== lastDay) { if (open) html += '</div>'; html += `<div class="day">${dayLabel(e.date)}</div><div>`; open = true; lastDay = d; }
    html += entryRow(g, e);
  }
  return html + '</div>';
}

function tabSettle(g, net) {
  const max = Math.max(1, ...Object.values(net).map(Math.abs));
  const bars = g.members.map((m) => { const v = net[m.id] || 0; const w = Math.round((Math.abs(v) / max) * 50); return `<div class="bal"><span class="nmx">${esc(m.name)}</span><div class="track"><div class="fill ${v >= 0 ? 'pos' : 'neg'}" style="width:${w}%"></div></div><span class="v num ${v > 0 ? 'get' : v < 0 ? 'owe' : 'mute'}">${v === 0 ? '0' : money(v, g.cur, { plus: true, noSymbol: true })}</span></div>`; }).join('');
  const tr = minTransfers(net);
  const tickets = tr.map((t) => `<div class="ticket"><div class="main"><div class="small mute">應轉帳</div><div><span class="who">${esc(nm(g, t.from))}</span><span class="arrow">轉帳給</span><span class="who">${esc(nm(g, t.to))}</span></div><div style="margin-top:8px"><button class="btn sm" data-act="ticketDetail" data-from="${t.from}" data-to="${t.to}" data-amt="${t.amt}">查看明細</button></div></div>
    <div class="stub"><div class="amount num">${money(t.amt, g.cur)}</div>${can(g, 'create') ? `<button class="btn sm primary" data-act="markPaid" data-from="${t.from}" data-to="${t.to}" data-amt="${t.amt}">標記已還款</button>` : ''}</div></div>`).join('');
  const admin = meOf(g) && meOf(g).role === 'admin';
  return `${laterBanner(g, true)}<div class="card"><div class="lbl" style="margin-bottom:6px">每人淨額（${g.cur}，正數＝別人欠他）</div>${bars}</div>
    <div class="sec-title">最少轉帳方案${tr.length ? ` · ${tr.length} 筆` : ''}</div>
    <div class="stack">${tickets || '<div class="card empty" style="padding:24px">目前全部結清。</div>'}</div>
    <div class="row" style="margin-top:16px"><button class="btn grow" data-act="copySettle">複製結算明細（貼到 LINE）</button></div>
    ${admin ? `<div class="row" style="margin-top:10px">${g.archived ? '' : `<button class="btn danger grow" data-act="archive" data-confirm="再按一次確認封存">結算完成，封存群組</button>`}</div>` : ''}
    ${g.archived && meOf(g) && meOf(g).role === 'admin' ? '<div class="row" style="margin-top:10px"><button class="btn grow" data-act="unarchive">解除封存</button></div>' : ''}`;
}

function referenced(g, id) {
  return g.ledger.some((e) => !e.deleted && JSON.stringify(e).includes(`"${id}"`));
}

function syncCard(g) {
  if (g.sync) return `<div class="sec-title">雲端同步</div><div class="card"><div class="small mute">邀請碼（傳給家人，他們在首頁按「加入群組」貼上）</div><div class="row" style="flex-wrap:nowrap;margin-top:6px"><code class="num grow" style="font-size:20px;font-weight:700;overflow-wrap:anywhere">${esc(g.id)}</code><button class="btn sm" data-act="copyCode">複製</button></div><p class="small mute" style="margin:10px 0 0">已開啟：加入的人可直接新增與修改帳目，會自動同步。收據照片只存在拍照的那支手機。</p></div>`;
  if (!DB) return '<div class="sec-title">雲端同步</div><div class="card"><p class="small mute" style="margin:0 0 10px">登入後才能與家人自動同步。</p><button class="btn primary" style="width:100%" data-act="authOpen">登入／註冊</button></div>';
  return `<div class="sec-title">雲端同步</div><div class="card"><p class="small mute" style="margin:0 0 10px">開啟後，家人可用邀請碼加入，直接新增帳目並自動同步。</p>${isAdmin(g) ? '<button class="btn primary" style="width:100%" data-act="enableSync">開啟雲端同步</button>' : '<div class="small mute">只有管理員能開啟。</div>'}</div>`;
}
function tabMembers(g) {
  const admin = isAdmin(g);
  const rows = g.members.map((m) => `<div class="prow"><span class="nmx"><b>${esc(m.name)}</b> ${g.me === m.id ? '<span class="pill">這台裝置</span>' : ''}</span><span class="pill ${m.role === 'ghost' ? 'gray' : ''}">${roleName[m.role]}</span>
    ${m.role === 'ghost' && !g.archived ? `<button class="btn sm" data-act="claim" data-id="${m.id}">認領</button>` : ''}
    ${admin && m.id !== g.me ? `<button class="btn sm danger" data-act="removeMember" data-id="${m.id}" ${referenced(g, m.id) ? 'disabled title="已有帳目，無法移除"' : ''}>移除</button>` : ''}</div>`).join('');
  const rateRows = Object.entries(g.rates).map(([c, r]) => `<div class="prow"><span class="nmx">1 ${c} =</span><input type="text" inputmode="decimal" data-rate="${c}" value="${esc(r)}" ${admin ? '' : 'disabled'} aria-label="${c} 匯率"><span class="small mute" style="width:36px">${g.cur}</span>${admin ? `<button class="btn sm ghost" data-act="delRate" data-c="${c}" aria-label="刪除">✕</button>` : ''}</div>`).join('');
  return `<div class="card"><div class="field"><label for="me-select">這台裝置的身份（模擬權限用）</label><select id="me-select">${g.members.map((m) => `<option value="${m.id}" ${m.id === g.me ? 'selected' : ''}>${esc(m.name)}（${roleName[m.role]}）</option>`).join('')}</select></div>
      <p class="small mute" style="margin:8px 0 0">管理員可編輯所有帳目與設定；成員只能改自己建立的帳目；未加入者只作為分攤名單。</p></div>
    <div class="sec-title">成員</div><div class="card">${rows}
      ${admin ? `<div class="row" style="margin-top:10px;flex-wrap:nowrap"><input id="new-member" type="text" placeholder="同行者暱稱（先不用註冊）" maxlength="20"><button class="btn primary" data-act="addMember">加入</button></div>` : ''}</div>
    <div class="sec-title">匯率（1 外幣 = ? ${g.cur}）</div><div class="card">${rateRows || '<div class="small mute">尚未設定外幣。</div>'}
      ${admin ? `<div class="row" style="margin-top:10px;flex-wrap:nowrap"><select id="add-rate-cur">${curOptions('').replace(`<option value="${g.cur}"`, `<option hidden value="${g.cur}"`)}</select><button class="btn" data-act="addRate">加入</button></div>` : ''}
      <p class="small mute" style="margin:10px 0 0">內建為參考估計值，不是即時匯率。請依實際牌告或刷卡請款匯率修改；每筆帳目會鎖定記帳當下的匯率，之後調整不影響舊帳。</p></div>
    ${admin && !g.ledger.length ? `<div class="sec-title">群組幣別</div><div class="card"><select id="grp-cur">${curOptions(g.cur)}</select></div>` : ''}
    ${syncCard(g)}<div class="sec-title">分享碼（離線備援）</div><div class="card"><p class="small mute" style="margin:0 0 10px">把分享碼貼給同行者，對方在首頁「匯入分享碼」即可載入；再次匯入同一群組時會合併，同一筆帳以較新的修改為準。</p>
      <button class="btn grow" style="width:100%" data-act="share">產生分享碼</button></div>`;
}

function tabLog(g) {
  if (!g.log.length) return '<div class="empty">尚無紀錄。</div>';
  return `<div class="card">${g.log.map((l) => `<div class="logline"><time>${stamp(l.t)} · ${esc(l.by)}</time>${esc(l.text)}</div>`).join('')}</div>`;
}

/* ---------- 表單：建構與驗證 ---------- */
function newItem() { return { name: '', amtStr: '', ids: {} }; }
function newForm(g) {
  const all = {}; g.members.forEach((m) => (all[m.id] = true));
  return { id: null, title: '', cat: '餐飲', cur: g.cur, amountStr: '', rateStr: '', date: nowLocal(), note: '', payMode: 'single', payer: meOf(g) ? g.me : g.members[0].id, payAmts: {}, mode: 'equal', parts: all, exact: {}, shares: {}, pct: {}, items: [newItem()], svc: '', tax: '', photoBlob: null, hadPhoto: false, createdBy: null };
}
function formFromEntry(g, e) {
  const f = newForm(g);
  f.id = e.id; f.title = e.title; f.cat = e.cat; f.cur = e.cur; f.date = e.date; f.note = e.note || ''; f.createdBy = e.createdBy; f.hadPhoto = !!e.photo; f.photoId = e.photo;
  f.amountStr = toPlain(e.total, e.cur); f.rateStr = e.rate || '';
  const pk = Object.keys(e.payers);
  if (pk.length > 1) { f.payMode = 'multi'; pk.forEach((i) => (f.payAmts[i] = toPlain(e.payers[i], e.cur))); } else f.payer = pk[0];
  const sp = e.split; f.mode = sp.mode;
  const ids = g.members.map((m) => m.id);
  if (sp.mode === 'equal') { f.parts = {}; sp.ids.forEach((i) => (f.parts[i] = true)); }
  if (sp.mode === 'exact') Object.entries(sp.amounts).forEach(([i, v]) => (f.exact[i] = toPlain(v, e.cur)));
  if (sp.mode === 'shares') { f.parts = {}; Object.entries(sp.weights).forEach(([i, w]) => { f.parts[i] = true; f.shares[i] = String(w / 100); }); }
  if (sp.mode === 'percent') Object.entries(sp.weights).forEach(([i, w]) => (f.pct[i] = String(w / 100)));
  if (sp.mode === 'itemized') { f.items = sp.items.map((it) => ({ name: it.name, amtStr: toPlain(it.amt, e.cur), ids: Object.fromEntries(ids.filter((i) => it.ids.includes(i)).map((i) => [i, true])) })); f.svc = sp.svc ? String(sp.svc) : ''; f.tax = sp.tax ? String(sp.tax) : ''; }
  return f;
}

function buildEntry(f, g) {
  const cur = f.cur;
  const ids = g.members.map((m) => m.id);
  const entry = { id: f.id || uid(), type: 'expense', title: (f.title || '').trim(), cat: f.cat, date: f.date || nowLocal(), note: (f.note || '').trim(), cur, rate: '', createdBy: f.createdBy || g.me, updatedAt: Date.now() };
  if (!entry.title) entry.title = f.cat;
  // 付款人
  let payerAmts = null; let payerIds;
  if (f.payMode === 'single') payerIds = [f.payer];
  else {
    payerAmts = {};
    for (const id of ids) { const s = (f.payAmts[id] || '').trim(); if (!s) continue; const v = pm(s, cur); if (v === null) return { error: `${nm(g, id)} 的代墊金額格式錯誤` }; if (v > 0) payerAmts[id] = v; }
    payerIds = Object.keys(payerAmts);
    if (!payerIds.length) return { error: '請輸入至少一位付款人的金額' };
  }
  // 分攤
  const sp = { mode: f.mode };
  if (f.mode === 'equal') sp.ids = ids.filter((i) => f.parts[i]);
  else if (f.mode === 'exact') { sp.amounts = {}; for (const id of ids) { const s = (f.exact[id] || '').trim(); if (!s) continue; const v = pm(s, cur); if (v === null) return { error: `${nm(g, id)} 的金額格式錯誤` }; if (v > 0) sp.amounts[id] = v; } }
  else if (f.mode === 'shares' || f.mode === 'percent') {
    sp.weights = {};
    for (const id of ids) {
      if (f.mode === 'shares') { if (!f.parts[id]) continue; const n = Number(f.shares[id] === undefined || f.shares[id] === '' ? 1 : f.shares[id]); if (!(n > 0)) return { error: `${nm(g, id)} 的份數必須大於 0` }; sp.weights[id] = Math.round(n * 100); }
      else { const s = (f.pct[id] || '').trim(); if (!s) continue; const n = Number(s); if (!(n >= 0)) return { error: `${nm(g, id)} 的百分比格式錯誤` }; if (n > 0) sp.weights[id] = Math.round(n * 100); }
    }
  } else if (f.mode === 'itemized') {
    sp.items = [];
    for (const it of f.items) {
      if (!it.name.trim() && !(it.amtStr || '').trim()) continue;
      const a = pm(it.amtStr, cur);
      if (a === null || a <= 0) return { error: `品項「${it.name || '未命名'}」金額格式錯誤` };
      sp.items.push({ name: it.name.trim(), amt: a, ids: ids.filter((i) => it.ids[i]) });
    }
    if (!sp.items.length) return { error: '請新增至少一個品項' };
    sp.svc = Number(f.svc) || 0; sp.tax = Number(f.tax) || 0;
  }
  // 總額
  let total;
  try {
    if (f.mode === 'itemized') total = computeOwed({ cur, payers: Object.fromEntries(payerIds.map((i) => [i, 0])), split: sp, total: 0 }).total;
    else { total = pm(f.amountStr, cur); if (total === null || total <= 0) return { error: '請輸入金額' }; }
  } catch (e) { return { error: e.message }; }
  // 付款金額
  if (payerAmts) { const s = sum(payerAmts); if (s !== total) return { error: s < total ? `代墊金額還差 ${money(total - s, cur)}` : `代墊金額超出 ${money(s - total, cur)}` }; entry.payers = payerAmts; }
  else entry.payers = { [f.payer]: total };
  entry.total = total; entry.split = sp;
  // 匯率
  if (cur !== g.cur) { if (!rateScaled(f.rateStr)) return { error: `請輸入 ${cur} 對 ${g.cur} 的匯率` }; entry.rate = String(f.rateStr).trim(); }
  if (f.mode !== 'later') { try { computeOwed(entry); } catch (e) { return { error: e.message }; } }
  entry.photo = f.photoBlob ? entry.id : f.hadPhoto && !f.removePhoto ? f.photoId : undefined;
  return { entry };
}

/* ---------- 表單：畫面 ---------- */
function itemizedTotalText(f, g) {
  const r = buildEntry({ ...f, payMode: 'single', payer: g.members[0].id }, g);
  return r.entry ? money(r.entry.total, f.cur) : r.error && /品項|金額|分攤人/.test(r.error) ? '—' : money(0, f.cur);
}
function secAmount(g) {
  const f = form;
  const first = f.mode === 'itemized'
    ? `<div class="field"><span class="lbl">總額（由品項與服務費自動計算）</span><div class="row" style="flex-wrap:nowrap"><div class="num grow" id="item-total" style="font-size:34px;font-weight:700">${itemizedTotalText(f, g)}</div><select id="f-cur" data-f="cur" style="width:150px" aria-label="幣別">${curOptions(f.cur)}</select></div></div>`
    : `<div class="field"><label for="f-amount">金額</label><div class="row" style="flex-wrap:nowrap"><input id="f-amount" class="amount-in" data-f="amountStr" data-money="1" inputmode="decimal" autocomplete="off" placeholder="0" value="${esc(fmtInput(f.amountStr))}"><select id="f-cur" data-f="cur" style="width:150px" aria-label="幣別">${curOptions(f.cur)}</select></div></div>`;
  const rate = f.cur !== g.cur ? `<div class="field" style="margin-top:12px"><label for="f-rate">匯率（1 ${f.cur} = ? ${g.cur}）· 只鎖定在這一筆</label><div class="row" style="flex-wrap:nowrap"><input id="f-rate" data-f="rateStr" inputmode="decimal" placeholder="例如 ${refRate(f.cur, g.cur)}" value="${esc(f.rateStr)}"><button class="btn sm" data-act="refRate">帶入群組匯率</button></div><div class="small mute" id="rate-note"></div></div>` : '';
  return first + rate;
}
const allCats = (g) => { const base = CATS.map((c) => c[0]).concat(g.cats || []); const ord = g.catOrder || []; return ord.filter((c) => base.includes(c)).concat(base.filter((c) => !ord.includes(c))); };
function secCat() {
  const g = cg();
  if (form.sortingCat) {
    const list = allCats(g);
    return `<div class="lbl" style="margin-bottom:6px">拖曳 ≡ 或按 ↑↓ 調整順序</div><div id="cat-sort">${list.map((c, i) => `<div class="prow sortrow" data-cat="${esc(c)}"><span class="drag" aria-label="拖曳排序">≡</span><span class="nmx">${esc(c)}</span><button class="btn sm ghost" data-act="catMove" data-c="${esc(c)}" data-dir="-1" ${i === 0 ? 'disabled' : ''} aria-label="上移">↑</button><button class="btn sm ghost" data-act="catMove" data-c="${esc(c)}" data-dir="1" ${i === list.length - 1 ? 'disabled' : ''} aria-label="下移">↓</button>${(g.cats || []).includes(c) ? `<button class="btn sm ghost danger" data-act="catDel" data-c="${esc(c)}" aria-label="刪除分類">✕</button>` : ''}</div>`).join('')}</div><button class="btn primary sm" style="margin-top:8px" data-act="catSortDone">完成</button>`;
  }
  const chips =allCats(g).map((c) => `<button class="chip" data-act="setCat" data-c="${esc(c)}" aria-pressed="${form.cat === c}">${esc(c)}</button>`).join('');
  if (form.addingCat) return `<div class="chips">${chips}</div><div class="row" style="flex-wrap:nowrap;margin-top:8px"><input id="f-newcat" type="text" maxlength="8" placeholder="新分類名稱" aria-label="新分類名稱"><button class="btn primary sm" data-act="addCatSave">加入</button></div>`;
  return `<div class="chips">${chips}<button class="chip" data-act="addCatOpen">＋ 新增分類</button><button class="chip" data-act="catSort">⇅ 排序</button></div>`;
}
function secPay(g) {
  const f = form;
  const seg = `<div class="seg" style="margin-bottom:8px"><button data-act="payMode" data-m="single" aria-pressed="${f.payMode === 'single'}">一人付款</button><button data-act="payMode" data-m="multi" aria-pressed="${f.payMode === 'multi'}">多人代墊</button></div>`;
  if (f.payMode === 'single') return seg + `<select id="f-payer" data-f="payer" aria-label="付款人">${g.members.map((m) => `<option value="${m.id}" ${m.id === f.payer ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select>`;
  return seg + g.members.map((m) => `<div class="prow"><span class="nmx">${esc(m.name)}</span><input type="text" inputmode="decimal" data-f="payAmts" data-k="${m.id}" data-money="1" placeholder="0" value="${esc(fmtInput(f.payAmts[m.id] || ''))}" aria-label="${esc(m.name)} 代墊金額"></div>`).join('');
}
function secSplit(g) {
  const f = form;
  const modes = [['later', '之後分'], ['equal', '均分'], ['exact', '金額'], ['shares', '份數'], ['percent', '比例']];
  if (f.mode === 'itemized') modes.push(['itemized', '明細']); // 只保留給既有的明細帳目編輯用
  const seg = `<div class="seg" style="margin-bottom:8px">${modes.map((m) => `<button data-act="setMode" data-m="${m[0]}" aria-pressed="${f.mode === m[0]}">${m[1]}</button>`).join('')}</div>`;
  let body = '';
  const chk = (id, on) => `<button class="check" data-act="togglePart" data-k="${id}" aria-pressed="${!!on}" aria-label="參與">✓</button>`;
  if (f.mode === 'equal') body = `<div class="row" style="margin-bottom:4px"><button class="btn sm ghost" data-act="allParts" data-v="1">全選</button><button class="btn sm ghost" data-act="allParts" data-v="0">全不選</button></div>` + g.members.map((m) => `<div class="prow">${chk(m.id, f.parts[m.id])}<span class="nmx">${esc(m.name)}</span></div>`).join('');
  if (f.mode === 'exact') body = g.members.map((m) => `<div class="prow"><span class="nmx">${esc(m.name)}</span><input type="text" inputmode="decimal" data-f="exact" data-k="${m.id}" data-money="1" placeholder="0" value="${esc(fmtInput(f.exact[m.id] || ''))}" aria-label="${esc(m.name)} 金額"></div>`).join('');
  if (f.mode === 'shares') body = '<div class="small mute">例：點兩份主餐填 2；小孩半價填 0.5</div>' + g.members.map((m) => `<div class="prow">${chk(m.id, f.parts[m.id])}<span class="nmx">${esc(m.name)}</span><input type="text" inputmode="decimal" data-f="shares" data-k="${m.id}" placeholder="1" value="${esc(f.shares[m.id] ?? '')}" aria-label="${esc(m.name)} 份數"><span class="small mute">份</span></div>`).join('');
  if (f.mode === 'percent') body = g.members.map((m) => `<div class="prow"><span class="nmx">${esc(m.name)}</span><input type="text" inputmode="decimal" data-f="pct" data-k="${m.id}" placeholder="0" value="${esc(f.pct[m.id] || '')}" aria-label="${esc(m.name)} 百分比"><span class="small mute">%</span></div>`).join('');
  if (f.mode === 'itemized') {
    body = f.items.map((it, i) => `<div class="item"><div class="row" style="flex-wrap:nowrap"><input type="text" data-f="itemName" data-i="${i}" placeholder="品項名稱" value="${esc(it.name)}" aria-label="品項名稱"><input type="text" inputmode="decimal" data-f="itemAmt" data-i="${i}" data-money="1" placeholder="金額" value="${esc(fmtInput(it.amtStr))}" style="width:110px" aria-label="品項金額"><button class="btn sm ghost" data-act="itemDel" data-i="${i}" aria-label="刪除品項">✕</button></div>
      <div class="chips">${g.members.map((m) => `<button class="chip" data-act="itemToggle" data-i="${i}" data-k="${m.id}" aria-pressed="${!!it.ids[m.id]}">${esc(m.name)}</button>`).join('')}</div></div>`).join('')
      + `<button class="btn sm" data-act="itemAdd" style="margin-top:8px">＋ 品項</button>
      <div class="row" style="margin-top:10px;flex-wrap:nowrap"><div class="field grow"><label for="f-svc">服務費 %</label><input id="f-svc" data-f="svc" inputmode="decimal" placeholder="10" value="${esc(f.svc)}"></div><div class="field grow"><label for="f-tax">稅金 %</label><input id="f-tax" data-f="tax" inputmode="decimal" placeholder="0" value="${esc(f.tax)}"></div></div>
      <div class="small mute" style="margin-top:6px">服務費與稅金依每人品項小計比例分攤。</div>`;
  }
  if (f.mode === 'later') body = '<div class="small mute">先記下是誰付的、付多少，怎麼分之後再補。補上之前，這筆不會計入結算，帳目頁會提醒你。</div>';
  return seg + body;
}
function secHint(g) {
  const r = buildEntry(form, g);
  if (r.error) return `<div class="hint bad">${esc(r.error)}</div>`;
  if (r.entry.split.mode === 'later') return '<div class="hint warn">先記下這筆付款，之後再分。補上之前不會計入結算。</div>';
  const a = groupAmounts(r.entry, g.cur);
  const note = r.entry.cur !== g.cur ? `（約 ${money(a.total, g.cur)}）` : '';
  return `<div class="hint good">✓ 總額 ${money(r.entry.total, r.entry.cur)}${note}。${Object.entries(a.owed).map(([id, v]) => `${esc(nm(g, id))} ${money(v, g.cur)}`).join(' · ')}</div>`;
}
function renderForm(g) {
  const f = form;
  return `<div class="sheet-in"><div class="sheet-head"><button class="icon-btn" data-act="closeSheet" aria-label="關閉">✕</button><h2>${f.id ? '編輯帳目' : '記一筆'}</h2></div>
    <div class="stack">
      <div id="sec-amount">${secAmount(g)}</div>
      <div class="field"><label for="f-title">項目</label><input id="f-title" type="text" data-f="title" placeholder="例如：居酒屋晚餐" value="${esc(f.title)}" maxlength="40"></div>
      <div id="sec-cat">${secCat()}</div>
      <div class="card"><div class="lbl" style="margin-bottom:8px">誰付的</div><div id="sec-pay">${secPay(g)}</div></div>
      <div class="card"><div class="lbl" style="margin-bottom:8px">怎麼分</div><div id="sec-split">${secSplit(g)}</div></div>
      <div id="sec-hint">${secHint(g)}</div>
      <div class="field"><label for="f-date">日期時間</label><input id="f-date" type="datetime-local" data-f="date" value="${esc(f.date)}"></div>
      <div class="field"><label for="f-note">備註</label><input id="f-note" type="text" data-f="note" placeholder="選填" value="${esc(f.note)}"></div>
      <div class="field"><label for="f-photo">收據照片</label><input id="f-photo" type="file" accept="image/*"><div id="photo-prev" class="small mute">${f.photoBlob ? '已選擇新照片' : f.hadPhoto && !f.removePhoto ? '已有照片（重新選擇可更換）' : ''}</div></div>
    </div><div class="sheet-foot"><div class="calc-bar" id="calc-bar" hidden><button class="btn" data-act="calcKey" data-k="+" aria-label="加">＋</button><button class="btn" data-act="calcKey" data-k="-" aria-label="減">－</button><button class="btn" data-act="calcKey" data-k="×" aria-label="乘">×</button><button class="btn" data-act="calcKey" data-k="÷" aria-label="除">÷</button><button class="btn primary" data-act="calcKey" data-k="=" aria-label="計算">＝</button></div><button class="btn primary" data-act="saveExpense">儲存</button></div></div>`;
}
function refreshForm(parts) {
  const g = cg();
  const map = { amount: ['#sec-amount', secAmount], cat: ['#sec-cat', secCat], pay: ['#sec-pay', secPay], split: ['#sec-split', secSplit], hint: ['#sec-hint', secHint] };
  for (const p of parts) { const el = $(map[p][0]); if (el) el.innerHTML = map[p][1](g); }
}
function liveUpdate() {
  const g = cg();
  $('#sec-hint').innerHTML = secHint(g);
  const t = $('#item-total'); if (t) t.textContent = itemizedTotalText(form, g);
  const rn = $('#rate-note');
  if (rn) { try { const v = pm(form.amountStr, form.cur); rn.textContent = v && rateScaled(form.rateStr) ? `約 ${money(convertMinor(v, form.cur, g.cur, form.rateStr), g.cur)}` : ''; } catch (e) { rn.textContent = ''; } }
}

/* ---------- 其他彈窗 ---------- */
function renderSheet() {
  const el = $('#sheet');
  if (!sheet) { el.hidden = true; el.innerHTML = ''; return; }
  const g = view.gid ? cg() : null;
  let html = '';
  const head = (t) => `<div class="sheet-head"><button class="icon-btn" data-act="closeSheet" aria-label="關閉">✕</button><h2>${t}</h2></div>`;
  if (sheet.kind === 'expense') html = renderForm(g);
  else if (sheet.kind === 'newGroup') html = `<div class="sheet-in">${head('建立群組')}<div class="stack">
      <div class="field"><label for="g-name">群組名稱</label><input id="g-name" type="text" placeholder="例如：沖繩四日遊" maxlength="30"></div>
      <div class="field"><label for="g-cur">預設結算幣別</label><select id="g-cur">${curOptions('TWD')}</select></div>
      <div class="field"><label for="g-me">你的暱稱</label><input id="g-me" type="text" placeholder="例如：我" maxlength="20"></div>
      ${DB ? '<label class="row" style="gap:8px"><input type="checkbox" id="g-sync" checked style="width:20px;height:20px"> 與家人雲端同步（用邀請碼加入）</label>' : ''}
      <button class="btn primary" data-act="createGroup">建立</button></div></div>`;
  else if (sheet.kind === 'importOpen') html = `<div class="sheet-in">${head('匯入分享碼')}<div class="stack"><div class="field"><label for="imp">貼上分享碼</label><textarea id="imp" placeholder="貼上同行者給你的分享碼"></textarea></div><button class="btn primary" data-act="doImport">匯入</button></div></div>`;
  else if (sheet.kind === 'auth') html = renderAuth(head);
  else if (sheet.kind === 'join') html = renderJoin(head);
  else if (sheet.kind === 'tdetail') html = renderTDetail(g, head);
  else if (sheet.kind === 'text') html = `<div class="sheet-in">${head('複製內容')}<div class="stack"><p class="small mute" style="margin:0">這個環境無法自動複製，請全選後手動複製。</p><textarea id="txt" readonly style="min-height:240px">${esc(sheet.text)}</textarea></div></div>`;
  else if (sheet.kind === 'detail') html = renderDetail(g, g.ledger.find((e) => e.id === sheet.id));
  el.innerHTML = html; el.hidden = false;
  if (sheet.kind === 'text') { const t = $('#txt'); t.focus(); t.select(); }
  if (sheet.kind === 'detail') { const e = g.ledger.find((x) => x.id === sheet.id); if (e && e.photo) getPhoto(e.photo).then((b) => { const h = $('#photo-holder'); if (b && h) h.innerHTML = `<img class="photo" alt="收據" src="${URL.createObjectURL(b)}">`; }).catch(() => {}); }
}
function renderJoin(head) {
  if (sheet.step === 2) {
    const ghosts = sheet.members.filter((m) => m.role === 'ghost');
    return `<div class="sheet-in">${head('加入「' + esc(sheet.name) + '」')}<div class="stack"><div class="lbl">你是哪一位？（還沒有人認領的成員）</div><div class="card">${ghosts.map((m) => `<div class="prow"><span class="nmx">${esc(m.name)}</span><button class="btn sm" data-act="joinAs" data-id="${esc(m.id)}">我是他</button></div>`).join('') || '<div class="small mute">沒有可認領的成員，請用新暱稱加入。</div>'}</div><div class="field"><label for="join-name">或用新的暱稱加入</label><div class="row" style="flex-wrap:nowrap"><input id="join-name" type="text" maxlength="20" placeholder="你的暱稱"><button class="btn primary" data-act="joinNew">加入</button></div></div></div></div>`;
  }
  return `<div class="sheet-in">${head('加入群組')}<div class="stack"><div class="field"><label for="join-code">邀請碼</label><input id="join-code" type="text" placeholder="貼上家人給你的邀請碼" autocomplete="off"></div><button class="btn primary" data-act="joinLookup">下一步</button></div></div>`;
}
function renderTDetail(g, head) {
  const { from, to, amt } = sheet;
  const line = (id, p, o) => { const n = p - o; return `<div class="small"><b>${esc(nm(g, id))}</b>：付 ${money(p, g.cur)} · 分攤 ${money(o, g.cur)} → <span class="${n > 0 ? 'get' : n < 0 ? 'owe' : ''}">淨 ${money(n, g.cur, { plus: true })}</span></div>`; };
  const items = [];
  const list = g.ledger.filter((e) => !e.deleted).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  for (const e of list) {
    if (e.type === 'settle') {
      if (![e.from, e.to].some((x) => x === from || x === to)) continue;
      items.push(`<button class="rel" data-act="openEntry" data-id="${e.id}"><b>還款紀錄</b><div class="small mute">${esc(nm(g, e.from))} 轉帳給 ${esc(nm(g, e.to))} ${money(e.amt, g.cur)}</div></button>`);
      continue;
    }
    if (isLater(e)) continue;
    let a; try { a = groupAmounts(e, g.cur); } catch (x) { continue; }
    const fp = a.paid[from] || 0; const fo = a.owed[from] || 0; const tp = a.paid[to] || 0; const tw = a.owed[to] || 0;
    if (!fp && !fo && !tp && !tw) continue;
    items.push(`<button class="rel" data-act="openEntry" data-id="${e.id}"><div class="row" style="justify-content:space-between;flex-wrap:nowrap"><b>${esc(e.title)}</b><span class="small mute">${dayLabel(e.date)} · 共 ${money(a.total, g.cur)}</span></div>${line(from, fp, fo)}${line(to, tp, tw)}</button>`);
  }
  return `<div class="sheet-in">${head('帳目明細')}<div class="card"><div class="small mute">應轉帳</div><div><b>${esc(nm(g, from))}</b> 轉帳給 <b>${esc(nm(g, to))}</b></div><div class="num" style="font-size:26px;font-weight:700">${money(amt, g.cur)}</div><p class="small mute" style="margin:8px 0 0">這筆金額是所有帳目淨額相抵後的結果。下面列出兩人有參與的帳目與已記錄的還款；「淨」是付款減分攤，正數代表別人欠他。</p></div><div class="sec-title">相關帳目 · ${items.length} 筆</div>${items.join('') || '<div class="empty">沒有相關帳目。</div>'}</div>`;
}
function renderDetail(g, e) {
  const head = `<div class="sheet-head"><button class="icon-btn" data-act="closeSheet" aria-label="關閉">✕</button><h2>${e.type === 'settle' ? '還款紀錄' : esc(e.title)}</h2></div>`;
  if (e.type === 'settle') return `<div class="sheet-in">${head}<div class="card"><div class="kv"><span class="mute">付款人</span><span>${esc(nm(g, e.from))}</span></div><div class="kv"><span class="mute">收款人</span><span>${esc(nm(g, e.to))}</span></div><div class="kv"><span class="mute">金額</span><span class="num">${money(e.amt, g.cur)}</span></div><div class="kv"><span class="mute">時間</span><span>${stamp(e.updatedAt)}</span></div></div>
    ${can(g, 'edit', e) ? `<div class="row" style="margin-top:14px"><button class="btn danger grow" data-act="deleteEntry" data-id="${e.id}" data-confirm="再按一次確認刪除">刪除還款紀錄</button></div>` : ''}</div>`;
  if (isLater(e)) {
    const T = convertMinor(e.total, e.cur, g.cur, e.rate);
    return `<div class="sheet-in">${head}<div class="hint warn">這筆還沒分帳，結算時不會計入。</div><div class="card" style="margin-top:12px">
      <div class="kv"><span class="mute">金額</span><span class="num"><b>${money(e.total, e.cur)}</b>${e.cur !== g.cur ? ` <span class="small mute">約 ${money(T, g.cur)}</span>` : ''}</span></div>
      <div class="kv"><span class="mute">分類</span><span>${esc(e.cat)}</span></div>
      <div class="kv"><span class="mute">時間</span><span>${esc((e.date || '').replace('T', ' '))}</span></div>
      <div class="kv"><span class="mute">付款</span><span>${Object.entries(e.payers).map(([i, v]) => `${esc(nm(g, i))} ${money(v, e.cur)}`).join('、')}</span></div>
      ${e.note ? `<div class="kv"><span class="mute">備註</span><span>${esc(e.note)}</span></div>` : ''}</div>
      ${can(g, 'edit', e) ? `<div class="row" style="margin-top:14px"><button class="btn primary grow" data-act="editEntry" data-id="${e.id}">現在分帳</button><button class="btn danger" data-act="deleteEntry" data-id="${e.id}" data-confirm="再按一次確認刪除">刪除</button></div>` : '<p class="small mute">你沒有編輯這筆帳目的權限。</p>'}</div>`;
  }
  const a = groupAmounts(e, g.cur);
  const modeName = { equal: '均分', exact: '指定金額', shares: '份數', percent: '比例', itemized: '明細拆帳' }[e.split.mode];
  const per = Object.entries(computeOwed(e).owed).map(([id, v]) => `<div class="kv"><span>${esc(nm(g, id))}</span><span class="num">${money(a.owed[id] ?? v, g.cur)}${e.cur !== g.cur ? ` <span class="small mute">(${money(v, e.cur)})</span>` : ''}</span></div>`).join('');
  const items = e.split.mode === 'itemized' ? `<div class="sec-title">品項</div><div class="card">${e.split.items.map((it) => `<div class="kv"><span>${esc(it.name || '品項')} <span class="small mute">${it.ids.map((i) => esc(nm(g, i))).join('、')}</span></span><span class="num">${money(it.amt, e.cur)}</span></div>`).join('')}<div class="kv"><span class="mute">服務費 ${e.split.svc || 0}% · 稅金 ${e.split.tax || 0}%</span></div></div>` : '';
  return `<div class="sheet-in">${head}<div class="card">
    <div class="kv"><span class="mute">金額</span><span class="num"><b>${money(e.total, e.cur)}</b></span></div>
    ${e.cur !== g.cur ? `<div class="kv"><span class="mute">鎖定匯率</span><span>1 ${e.cur} = ${esc(e.rate)} ${g.cur}（約 ${money(a.total, g.cur)}）</span></div>` : ''}
    <div class="kv"><span class="mute">分類</span><span>${esc(e.cat)}</span></div>
    <div class="kv"><span class="mute">時間</span><span>${esc((e.date || '').replace('T', ' '))}</span></div>
    <div class="kv"><span class="mute">付款</span><span>${Object.entries(e.payers).map(([i, v]) => `${esc(nm(g, i))} ${money(v, e.cur)}`).join('、')}</span></div>
    <div class="kv"><span class="mute">分攤方式</span><span>${modeName}</span></div>
    ${e.note ? `<div class="kv"><span class="mute">備註</span><span>${esc(e.note)}</span></div>` : ''}
    <div class="kv"><span class="mute">建立者</span><span>${esc(nm(g, e.createdBy))}</span></div></div>
    ${items}<div class="sec-title">每人分攤</div><div class="card">${per}</div>
    <div id="photo-holder" style="margin-top:12px"></div>
    ${can(g, 'edit', e) ? `<div class="row" style="margin-top:14px"><button class="btn grow" data-act="editEntry" data-id="${e.id}">編輯</button><button class="btn danger" data-act="deleteEntry" data-id="${e.id}" data-confirm="再按一次確認刪除">刪除</button></div>` : '<p class="small mute">你沒有編輯這筆帳目的權限。</p>'}</div>`;
}

/* ---------- 動作 ---------- */
function renderApp() { openRow = null; $('#app').innerHTML = view.screen === 'home' ? renderHome() : renderGroup(); }
function render() { renderApp(); renderSheet(); }
function closeSheet() { sheet = null; form = null; renderSheet(); renderApp(); }

function diffLog(g, o, n) {
  const L = [];
  if (o.total !== n.total || o.cur !== n.cur) L.push(`將「${o.title}」金額從 ${fmt(o.total, o.cur, { noSymbol: o.cur === n.cur })} 修改為 ${fmt(n.total, n.cur, { noSymbol: o.cur === n.cur })}`);
  if (o.title !== n.title) L.push(`將項目名稱「${o.title}」改為「${n.title}」`);
  if (JSON.stringify(o.payers) !== JSON.stringify(n.payers) || JSON.stringify(o.split) !== JSON.stringify(n.split)) L.push(`修改「${n.title}」的付款人或分攤設定`);
  if (o.date !== n.date || o.cat !== n.cat || o.note !== n.note || o.rate !== n.rate) L.push(`修改「${n.title}」的日期、分類、備註或匯率`);
  return L;
}

async function saveExpense() {
  const g = cg();
  const r = buildEntry(form, g);
  if (r.error) { toast(r.error); return; }
  const e = r.entry;
  if (form.id) {
    const i = g.ledger.findIndex((x) => x.id === form.id);
    if (i < 0 || !can(g, 'edit', g.ledger[i])) { toast('沒有編輯權限'); return; }
    const old = g.ledger[i];
    g.ledger[i] = e;
    const L = diffLog(g, old, e);
    (L.length ? L : [`儲存「${e.title}」（無內容變更）`]).forEach((t) => addLog(g, t));
  } else {
    if (!can(g, 'create')) { toast('沒有記帳權限'); return; }
    g.ledger.push(e);
    addLog(g, `新增「${e.title}」${money(e.total, e.cur)}`);
  }
  if (form.photoBlob) { try { await putPhoto(e.id, form.photoBlob); } catch (x) { e.photo = undefined; toast('照片無法儲存，帳目已保存'); } }
  save(); closeSheet(); render(); toast('已儲存');
}

function mergeGroup(local, remote) {
  let added = 0, updated = 0;
  const byId = new Map(local.ledger.map((e) => [e.id, e]));
  for (const e of remote.ledger || []) {
    const l = byId.get(e.id);
    if (!l) { local.ledger.push(e); added++; } else if ((e.updatedAt || 0) > (l.updatedAt || 0)) { Object.assign(l, e); for (const k of Object.keys(l)) if (!(k in e)) delete l[k]; updated++; }
  }
  for (const m of remote.members || []) if (!mem(local, m.id)) local.members.push(m);
  for (const [c, r] of Object.entries(remote.rates || {})) if (!(c in local.rates)) local.rates[c] = r;
  for (const c of remote.cats || []) if (!(local.cats || []).includes(c)) local.cats = (local.cats || []).concat(c);
  const seen = new Set(local.log.map((l) => l.t + '|' + l.text));
  for (const l of remote.log || []) if (!seen.has(l.t + '|' + l.text)) local.log.push(l);
  local.log.sort((a, b) => b.t - a.t);
  local.archived = local.archived || !!remote.archived;
  return { added, updated };
}
function doImport() {
  let obj;
  try { obj = JSON.parse(decodeURIComponent(escape(atob($('#imp').value.trim())))); } catch (e) { toast('分享碼格式不正確'); return; }
  const r = obj && obj.fz === 1 && obj.g;
  if (!r || !r.id || !r.name || !CUR[r.cur] || !Array.isArray(r.members) || !Array.isArray(r.ledger)) { toast('分享碼內容不完整'); return; }
  const local = S.groups.find((g) => g.id === r.id);
  if (local) { const { added, updated } = mergeGroup(local, r); addLog(local, `匯入合併：新增 ${added} 筆、更新 ${updated} 筆`); toast(`已合併：新增 ${added} 筆、更新 ${updated} 筆`); view = { screen: 'group', gid: local.id, tab: 'ledger' }; }
  else { r.me = ''; r.example = false; S.groups.push(r); view = { screen: 'group', gid: r.id, tab: 'members' }; toast('已匯入，請先選擇你是誰'); }
  save(); closeSheet(); render();
}

let armed = null;
/* ---------- 雲端同步（Supabase）：本機優先，變更以差異方式推送，遠端變更合併回本機 ---------- */
const SB_URL = 'https://frvaamsshvnwuvhrvcap.supabase.co';
const SB_KEY = 'sb_publishable_XkhVyDa0dLMMAEv8GWlEqA_YaJOI38r';
let sb = null; let DB = null; let UID = null; let EMAIL = ''; let AUTHED = false;
let syncT = null; let syncBusy = false; let syncErr = false; let rrT = null;
const chans = {};
const hsh = (v) => { const s = typeof v === 'string' ? v : JSON.stringify(v); let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36) + s.length; };
const clean = (o) => JSON.parse(JSON.stringify(o));
const metaBody = (g) => ({ name: g.name, cur: g.cur, rates: g.rates || {}, cats: g.cats || [], catOrder: g.catOrder || [], archived: !!g.archived });
const syncedGroups = () => S.groups.filter((g) => g.sync);
const chunk = (a, n = 100) => { const o = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o; };
const must = (r) => { if (r && r.error) throw r.error; return r; };
function syncText(g) {
  if (!g || !g.sync) return '僅存本機';
  if (!DB) return '離線，稍後同步';
  if (syncErr) return '同步失敗，稍後重試';
  if (syncBusy || syncT) return '同步中…';
  return '已同步';
}
function updateBadge() { const el = $('#sync-badge'); if (el && view.gid) { const g = cg(); if (g) el.textContent = syncText(g); } }
function renderRemote() {
  clearTimeout(rrT);
  rrT = setTimeout(() => {
    const a = document.activeElement;
    if (sheet || (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && $('#app').contains(a))) { updateBadge(); return; }
    renderApp();
  }, 120);
}
function scheduleSync() { if (!DB) return; clearTimeout(syncT); syncT = setTimeout(runSync, 400); updateBadge(); }
async function runSync() {
  syncT = null;
  if (!DB) return;
  if (syncBusy) { scheduleSync(); return; }
  syncBusy = true; updateBadge();
  try { for (const g of syncedGroups()) await pushGroup(g); syncErr = false; }
  catch (e) { syncErr = true; setTimeout(scheduleSync, 15000); }
  syncBusy = false; saveLocal(); updateBadge();
}

/* 推送：只寫入和上次送出內容不同的資料 */
async function pushGroup(g) {
  if (g.loading) return; // 還沒從雲端載入完成的群組不能推送，避免用空資料覆蓋
  g.sent = g.sent || {};
  const gid = g.id;
  const mb = metaBody(g); const mh = hsh(mb);
  if (g.sent.meta !== mh) {
    const mv = Date.now();
    must(await sb.from('groups').upsert({ id: gid, name: mb.name, cur: mb.cur, rates: mb.rates, cats: mb.cats, cat_order: mb.catOrder, archived: mb.archived, mv }, { onConflict: 'id' }));
    g.mv = mv; g.sent.meta = mh;
  }
  if (g.me && g.sent.gu !== g.me) {
    const r = must(await sb.from('group_users').update({ member_id: g.me }).eq('group_id', gid).eq('user_id', UID).select('group_id'));
    if (!r.data || !r.data.length) must(await sb.from('group_users').insert({ group_id: gid, user_id: UID, member_id: g.me }));
    g.sent.gu = g.me;
  }
  const mrows = [];
  for (const m of g.members) { const body = { id: m.id, name: m.name, role: m.role }; const h = hsh(body); if (g.sent['m/' + m.id] !== h) mrows.push({ row: { group_id: gid, ...body }, key: 'm/' + m.id, h }); }
  for (const c of chunk(mrows)) { must(await sb.from('members').upsert(c.map((x) => x.row), { onConflict: 'group_id,id' })); c.forEach((x) => { g.sent[x.key] = x.h; }); }
  for (const k of Object.keys(g.sent)) {
    if (k.startsWith('m/') && !g.members.some((m) => 'm/' + m.id === k)) { must(await sb.from('members').delete().eq('group_id', gid).eq('id', k.slice(2))); delete g.sent[k]; }
  }
  const erows = [];
  for (const e of g.ledger) { const body = clean(e); const h = hsh(body); if (g.sent['e/' + e.id] !== h) erows.push({ row: { group_id: gid, id: e.id, body, updated_at: e.updatedAt || 0 }, key: 'e/' + e.id, h }); }
  for (const c of chunk(erows)) { must(await sb.from('entries').upsert(c.map((x) => x.row), { onConflict: 'group_id,id' })); c.forEach((x) => { g.sent[x.key] = x.h; }); }
  const lrows = [];
  for (const l of g.log.slice(0, 100)) { l.id = l.id || uid(); const body = { id: l.id, t: l.t, by: l.by, text: l.text }; const h = hsh(body); if (g.sent['l/' + l.id] !== h) lrows.push({ row: { group_id: gid, id: l.id, t: l.t, actor: l.by || '', message: l.text || '' }, key: 'l/' + l.id, h }); }
  for (const c of chunk(lrows)) { must(await sb.from('logs').upsert(c.map((x) => x.row), { onConflict: 'group_id,id' })); c.forEach((x) => { g.sent[x.key] = x.h; }); }
}

/* 拉取與合併 */
function applyMeta(g, m) {
  if (!m || (m.mv || 0) <= (g.mv || 0)) return;
  g.name = m.name; g.cur = m.cur; g.rates = m.rates || {}; g.cats = m.cats || []; g.catOrder = m.catOrder || []; g.archived = !!m.archived; g.mv = m.mv;
  g.sent = g.sent || {}; g.sent.meta = hsh(metaBody(g));
}
function applyMetaRow(g, r) { if (!r) return; applyMeta(g, { name: r.name, cur: r.cur, rates: r.rates, cats: r.cats, catOrder: r.cat_order, archived: r.archived, mv: Number(r.mv) }); g.loading = false; }
function applyMemberRow(g, r) {
  g.sent = g.sent || {};
  const n = { id: r.id, name: r.name, role: r.role };
  const i = g.members.findIndex((m) => m.id === r.id);
  if (i < 0) g.members.push(n); else g.members[i] = n;
  g.sent['m/' + r.id] = hsh(n);
}
function removeMemberLocal(g, id) { g.members = g.members.filter((m) => m.id !== id); if (g.sent) delete g.sent['m/' + id]; }
function applyEntryRow(g, r) {
  g.sent = g.sent || {};
  const d = r.body; if (!d) return;
  const i = g.ledger.findIndex((e) => e.id === r.id);
  if (i < 0) { const c = clean(d); g.ledger.push(c); g.sent['e/' + r.id] = hsh(c); }
  else if ((d.updatedAt || 0) > (g.ledger[i].updatedAt || 0)) { const c = clean(d); g.ledger[i] = c; g.sent['e/' + r.id] = hsh(c); }
}
function applyLogRow(g, r) {
  g.sent = g.sent || {};
  const d = { id: r.id, t: Number(r.t), by: r.actor, text: r.message };
  if (!g.log.some((l) => l.id === d.id || (!l.id && l.t === d.t && l.text === d.text))) g.log.push(d);
  g.sent['l/' + d.id] = hsh(d);
}
function sortLog(g) { g.log.sort((a, b) => b.t - a.t); if (g.log.length > 500) g.log.length = 500; }
async function pullGroup(g) {
  const gid = g.id;
  const [a, b, c, d] = await Promise.all([
    sb.from('groups').select('*').eq('id', gid).maybeSingle(),
    sb.from('members').select('*').eq('group_id', gid),
    sb.from('entries').select('*').eq('group_id', gid),
    sb.from('logs').select('*').eq('group_id', gid).order('t', { ascending: false }).limit(200),
  ]);
  [a, b, c, d].forEach(must);
  g.sent = g.sent || {};
  if (a.data) applyMetaRow(g, a.data);
  const ids = new Set(b.data.map((r) => r.id));
  for (const m of g.members.slice()) if (g.sent['m/' + m.id] && !ids.has(m.id)) removeMemberLocal(g, m.id);
  b.data.forEach((r) => applyMemberRow(g, r));
  c.data.forEach((r) => applyEntryRow(g, r));
  d.data.forEach((r) => applyLogRow(g, r));
  sortLog(g); saveLocal(); renderRemote();
}
function subscribe(g) {
  if (!sb || !DB || chans[g.id]) return;
  const gid = g.id; g.sent = g.sent || {};
  const f = `group_id=eq.${gid}`;
  const done = () => { saveLocal(); renderRemote(); };
  const ok = () => { syncErr = false; updateBadge(); };
  const bad = () => { syncErr = true; updateBadge(); };
  chans[gid] = sb.channel('grp-' + gid)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'groups', filter: `id=eq.${gid}` }, (p) => { if (p.new && p.new.id) { applyMetaRow(g, p.new); done(); } })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'members', filter: f }, (p) => { if (p.eventType === 'DELETE') removeMemberLocal(g, p.old.id); else applyMemberRow(g, p.new); done(); })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'entries', filter: f }, (p) => { if (p.new && p.new.id) { applyEntryRow(g, p.new); done(); } })
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'logs', filter: f }, (p) => { applyLogRow(g, p.new); sortLog(g); done(); })
    .subscribe((status) => { if (status === 'SUBSCRIBED') pullGroup(g).then(ok).catch(bad); else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') bad(); });
  pullGroup(g).then(ok).catch(bad);
}
function stubGroup(gid, me) { return { id: gid, name: '載入中…', cur: 'TWD', rates: {}, archived: false, me: me || '', members: [], ledger: [], log: [], sync: true, sent: {}, mv: 0, cats: [], loading: true }; }
async function setJoined(g) { g.sent = g.sent || {}; g.sent.gu = null; scheduleSync(); }
function leaveGroup(g) {
  if (chans[g.id] && sb) { try { sb.removeChannel(chans[g.id]); } catch (e) { /* 忽略 */ } delete chans[g.id]; }
  if (DB && g.sync) sb.from('group_users').delete().eq('group_id', g.id).eq('user_id', UID).then(() => {}, () => {});
}
async function joinGroup(memberId, newName) {
  const code = sheet.code;
  try {
    const r = must(await sb.rpc('join_group', { gid: code, mid: memberId || '', new_name: newName || '' }));
    const me = r.data;
    const name = newName || (sheet.members.find((x) => x.id === memberId) || {}).name || '';
    let g = S.groups.find((x) => x.id === code);
    if (!g) { g = stubGroup(code, me); S.groups.push(g); }
    g.me = me; g.sent = g.sent || {}; g.sent.gu = me; saveLocal();
    const lid = uid();
    sb.from('logs').insert({ group_id: code, id: lid, t: Date.now(), actor: name, message: `「${name}」加入群組` }).then(() => {}, () => {});
    subscribe(g);
    view = { screen: 'group', gid: code, tab: 'ledger' }; closeSheet(); render(); toast('已加入，可以開始記帳');
  } catch (e) { toast('加入失敗：這個身份可能已被認領，請換一位或用新暱稱加入'); }
}
async function loadJoined() {
  const r = must(await sb.from('group_users').select('group_id,member_id').eq('user_id', UID));
  let changed = false;
  const inRemote = new Set();
  for (const row of r.data) {
    inRemote.add(row.group_id);
    let g = S.groups.find((x) => x.id === row.group_id);
    if (!g) { g = stubGroup(row.group_id, row.member_id); S.groups.push(g); changed = true; }
    else if (!g.sync) { g.sync = true; g.sent = g.sent || {}; changed = true; }
    if (row.member_id && !g.me) { g.me = row.member_id; changed = true; }
    g.sent = g.sent || {};
    if (g.me === row.member_id) g.sent.gu = g.me;
    subscribe(g);
  }
  // 曾經同步過、現在雲端已沒有自己的成員資格（已離開或被移除）：轉為本機副本
  for (const g of syncedGroups()) {
    if (!inRemote.has(g.id) && g.sent && g.sent.gu && !g.loading) {
      g.sync = false; g.sent = {};
      if (chans[g.id]) { try { sb.removeChannel(chans[g.id]); } catch (e) { /* 忽略 */ } delete chans[g.id]; }
      changed = true;
    }
  }
  if (changed) { saveLocal(); renderRemote(); }
}
async function initSync() {
  try { await loadJoined(); syncErr = false; } catch (e) { syncErr = true; }
  for (const g of syncedGroups()) subscribe(g);
  scheduleSync(); updateBadge(); renderRemote();
}
function refreshAll() { if (!DB) return; syncedGroups().forEach((g) => pullGroup(g).catch(() => {})); scheduleSync(); }
async function goOnline() {
  if (!sb) return;
  if (!DB) {
    try { const { data } = await sb.auth.getSession(); if (data.session) { UID = data.session.user.id; DB = sb; await initSync(); } } catch (e) { /* 仍離線 */ }
  } else refreshAll();
}

/* ---------- 登入 ---------- */
function authMsg(e) {
  const m = String((e && e.message) || e);
  if (/invalid login/i.test(m)) return 'Email 或密碼不正確';
  if (/already registered/i.test(m)) return '這個 Email 已註冊，請直接登入';
  if (/not confirmed/i.test(m)) return '請先到信箱按確認連結';
  if (/rate limit/i.test(m)) return '嘗試次數過多，請稍後再試';
  if (/password/i.test(m)) return '密碼至少需要 6 個字元';
  return '失敗：' + m;
}
async function authSubmit(mode) {
  const email = $('#au-email').value.trim(); const pw = $('#au-pw').value;
  if (!email || pw.length < 6) { toast('請輸入 Email 與至少 6 碼的密碼'); return; }
  try {
    if (mode === 'up') {
      const r = must(await sb.auth.signUp({ email, password: pw }));
      if (!r.data.session) { toast('已寄出確認信，請先到信箱確認後再登入'); return; }
    } else must(await sb.auth.signInWithPassword({ email, password: pw }));
    location.reload();
  } catch (e) { toast(authMsg(e)); }
}
async function signOutNow() { try { await sb.auth.signOut(); } catch (e) { /* 忽略 */ } try { localStorage.removeItem('fenzhang:last'); } catch (e) { /* 忽略 */ } location.reload(); }
function accountBar() {
  if (!sb) return '';
  if (AUTHED) return `<div class="row small mute" style="margin:0 0 12px;flex-wrap:nowrap"><span class="grow" style="overflow-wrap:anywhere">已登入：${esc(EMAIL)}${DB ? '' : '（離線）'}</span><button class="btn sm ghost" data-act="signOut">登出</button></div>`;
  return '<div class="card" style="margin-bottom:12px"><div class="small mute">登入後可與家人即時同步帳目；不登入也能在這台裝置單獨使用。</div><button class="btn primary" style="margin-top:10px;width:100%" data-act="authOpen">登入／註冊</button></div>';
}
function renderAuth(head) {
  return `<div class="sheet-in">${head('登入／註冊')}<div class="stack">
    <div class="field"><label for="au-email">Email</label><input id="au-email" type="email" autocomplete="email" inputmode="email" placeholder="you@example.com" style="background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:10px 12px;width:100%;min-height:44px"></div>
    <div class="field"><label for="au-pw">密碼（至少 6 碼）</label><input id="au-pw" type="password" autocomplete="current-password" style="background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:10px 12px;width:100%;min-height:44px"></div>
    <div class="row" style="flex-wrap:nowrap"><button class="btn primary grow" data-act="authIn">登入</button><button class="btn grow" data-act="authUp">註冊新帳號</button></div>
    <p class="small mute" style="margin:0">登入後，你的群組會存在自己的帳號下，換手機登入同一個帳號就能看到。未登入時建立的群組仍保留在登入前的畫面。</p></div></div>`;
}
document.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && ev.target.id === 'au-pw') { ev.preventDefault(); const b = $('[data-act=authIn]'); if (b) b.click(); } });
window.addEventListener('online', goOnline);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') goOnline(); });

/* ---------- 啟動：先確認登入身份，再載入該身份的本機資料 ---------- */
async function boot() {
  try { if (window.supabase) sb = window.supabase.createClient(SB_URL, SB_KEY); } catch (e) { sb = null; }
  if (sb) {
    try {
      const { data } = await sb.auth.getSession();
      if (data && data.session) { UID = data.session.user.id; EMAIL = data.session.user.email || ''; DB = sb; AUTHED = true; try { localStorage.setItem('fenzhang:last', JSON.stringify({ uid: UID, email: EMAIL })); } catch (e) { /* 忽略 */ } }
    } catch (e) { /* 離線 */ }
    if (!AUTHED) {
      try { const last = JSON.parse(localStorage.getItem('fenzhang:last') || 'null'); if (last && last.uid && !navigator.onLine) { UID = last.uid; EMAIL = last.email || ''; AUTHED = true; } } catch (e) { /* 忽略 */ }
    }
  }
  KEY = 'fenzhang:v2:' + (UID || 'local');
  S = load(!UID);
  render();
  if (DB) initSync();
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) navigator.serviceWorker.register('sw.js').catch(() => {});
}


/* 左滑顯示「編輯｜刪除」 */
let openRow = null; let sw = null; let justSwiped = false;
function closeRow() { if (openRow) { openRow.style.transform = ''; openRow = null; } }
document.addEventListener('pointerdown', (ev) => {
  const row = ev.target.closest('[data-w]');
  if (openRow && row !== openRow && !ev.target.closest('.acts')) closeRow();
  if (!row || !row.dataset.w) return;
  sw = { row, x: ev.clientX, y: ev.clientY, base: row === openRow ? -Number(row.dataset.w) : 0, moved: false, id: ev.pointerId, cur: 0 };
});
document.addEventListener('pointermove', (ev) => {
  if (!sw) return;
  const dx = ev.clientX - sw.x; const dy = ev.clientY - sw.y;
  if (!sw.moved) {
    if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) { sw.moved = true; sw.row.style.transition = 'none'; try { sw.row.setPointerCapture(sw.id); } catch (e) { /* 忽略 */ } }
    else if (Math.abs(dy) > 8) { sw = null; return; }
  }
  if (sw && sw.moved) { const w = Number(sw.row.dataset.w); sw.cur = Math.max(-w, Math.min(0, sw.base + dx)); sw.row.style.transform = `translateX(${sw.cur}px)`; }
});
function swipeEnd() {
  if (!sw) return;
  const s = sw; sw = null;
  if (!s.moved) return;
  justSwiped = true; setTimeout(() => (justSwiped = false), 120);
  const w = Number(s.row.dataset.w);
  s.row.style.transition = '';
  if (s.cur < -w / 2) { if (openRow && openRow !== s.row) closeRow(); s.row.style.transform = `translateX(${-w}px)`; openRow = s.row; }
  else { s.row.style.transform = ''; if (openRow === s.row) openRow = null; }
}
document.addEventListener('pointerup', swipeEnd);
document.addEventListener('pointercancel', swipeEnd);
/* 分類拖曳排序 */
let dragRow = null;
document.addEventListener('pointerdown', (ev) => {
  const h = ev.target.closest('.drag'); if (!h) return;
  dragRow = h.closest('.sortrow'); dragRow.style.opacity = '0.6';
  try { h.setPointerCapture(ev.pointerId); } catch (e) { /* 忽略 */ }
  ev.preventDefault();
});
document.addEventListener('pointermove', (ev) => {
  if (!dragRow) return;
  const rows = [...dragRow.parentNode.children];
  for (const r of rows) {
    if (r === dragRow) continue;
    const b = r.getBoundingClientRect();
    if (ev.clientY > b.top && ev.clientY < b.bottom) { r.parentNode.insertBefore(dragRow, rows.indexOf(dragRow) < rows.indexOf(r) ? r.nextSibling : r); break; }
  }
});
function dragEnd() {
  if (!dragRow) return;
  const g = cg(); dragRow.style.opacity = '';
  g.catOrder = [...dragRow.parentNode.children].map((r) => r.dataset.cat);
  dragRow = null; save(); refreshForm(['cat']);
}
document.addEventListener('pointerup', dragEnd);
document.addEventListener('pointercancel', dragEnd);
document.addEventListener('click', async (ev) => {
  if (justSwiped) { ev.preventDefault(); return; }
  const rowHit = ev.target.closest('[data-w]');
  if (rowHit && rowHit === openRow) { closeRow(); return; }
  const el = ev.target.closest('[data-act]');
  if (!el) return;
  if (el.dataset.confirm && armed !== el) {
    const old = el.textContent; armed = el; el.textContent = el.dataset.confirm;
    setTimeout(() => { if (armed === el) { armed = null; el.textContent = old; } }, 3000); return;
  }
  armed = null;
  const a = el.dataset.act; const d = el.dataset;
  const g = view.gid ? cg() : null;
  switch (a) {
    case 'openGroup': view = { screen: 'group', gid: d.id, tab: 'ledger' }; render(); window.scrollTo(0, 0); break;
    case 'back': view = { screen: 'home', gid: null, tab: 'ledger' }; render(); break;
    case 'tab': view.tab = d.tab; render(); window.scrollTo(0, 0); break;
    case 'deleteBlocked': closeRow(); toast('尚未結清：請先完成結算並封存群組，才能刪除'); break;
    case 'deleteGroup': {
      const gg = S.groups.find((x) => x.id === d.id); if (!gg) return;
      leaveGroup(gg);
      S.groups = S.groups.filter((x) => x.id !== gg.id); saveLocal(); render(); toast('已從這台裝置刪除群組'); break;
    }
    case 'joinOpen': sheet = { kind: 'join', step: 1 }; renderSheet(); break;
    case 'joinLookup': {
      const code = $('#join-code').value.trim();
      if (!code) { toast('請貼上邀請碼'); return; }
      if (!DB) { toast('請先登入再加入群組'); sheet = { kind: 'auth' }; renderSheet(); return; }
      const ex = S.groups.find((x) => x.id === code);
      if (ex) { view = { screen: 'group', gid: ex.id, tab: 'ledger' }; closeSheet(); render(); return; }
      try {
        const r = must(await sb.rpc('peek_group', { gid: code }));
        if (!r.data) { toast('找不到這個群組，請確認邀請碼'); return; }
        sheet = { kind: 'join', step: 2, code, name: r.data.name, members: r.data.members || [] }; renderSheet();
      } catch (e) { toast('無法連線，請稍後再試'); }
      break;
    }
    case 'authOpen': sheet = { kind: 'auth' }; renderSheet(); break;
    case 'authIn': authSubmit('in'); break;
    case 'authUp': authSubmit('up'); break;
    case 'signOut': signOutNow(); break;
    case 'joinAs': joinGroup(d.id, ''); break;
    case 'joinNew': { const v = $('#join-name').value.trim(); if (!v) { toast('請輸入暱稱'); return; } joinGroup('', v); break; }
    case 'enableSync': { if (!isAdmin(g)) return; g.sync = true; g.sent = {}; g.mv = 0; await setJoined(g); subscribe(g); save(); render(); toast('已開啟雲端同步'); break; }
    case 'copyCode': copyText(g.id, '已複製邀請碼'); break;
    case 'newGroup': sheet = { kind: 'newGroup' }; renderSheet(); setTimeout(() => $('#g-name') && $('#g-name').focus(), 50); break;
    case 'importOpen': sheet = { kind: 'importOpen' }; renderSheet(); break;
    case 'doImport': doImport(); break;
    case 'closeSheet': if (sheet && sheet.back) { sheet = sheet.back; renderSheet(); } else closeSheet(); break;
    case 'createGroup': {
      const name = $('#g-name').value.trim(); const mine = $('#g-me').value.trim() || '我';
      if (!name) { toast('請輸入群組名稱'); return; }
      const cur = $('#g-cur').value; const mid = uid();
      const ng = { id: uid(), name, cur, rates: {}, archived: false, me: mid, members: [{ id: mid, name: mine, role: 'admin' }], ledger: [], log: [] };
      addLog(ng, `建立群組「${name}」（${cur}）`);
      if (DB && $('#g-sync') && $('#g-sync').checked) { ng.sync = true; ng.sent = {}; ng.mv = 0; setJoined(ng); subscribe(ng); }
      S.groups.unshift(ng); save(); view = { screen: 'group', gid: ng.id, tab: 'members' }; closeSheet(); render(); toast('已建立，先加入同行者吧'); break;
    }
    case 'newExpense': if (!can(g, 'create')) { toast('目前沒有記帳權限'); return; } form = newForm(g); sheet = { kind: 'expense' }; renderSheet(); setTimeout(() => $('#f-amount') && $('#f-amount').focus(), 60); break;
    case 'openEntry': sheet = { kind: 'detail', id: d.id, back: sheet && sheet.kind === 'tdetail' ? sheet : null }; renderSheet(); break;
    case 'ticketDetail': sheet = { kind: 'tdetail', from: d.from, to: d.to, amt: Number(d.amt) }; renderSheet(); break;
    case 'editEntry': { closeRow(); const e = g.ledger.find((x) => x.id === d.id); form = formFromEntry(g, e); sheet = { kind: 'expense' }; renderSheet(); break; }
    case 'deleteEntry': {
      const e = g.ledger.find((x) => x.id === d.id); if (!can(g, 'edit', e)) return;
      e.deleted = true; e.updatedAt = Date.now();
      addLog(g, e.type === 'settle' ? `刪除還款紀錄（${nm(g, e.from)} 轉帳給 ${nm(g, e.to)} ${money(e.amt, g.cur)}）` : `刪除「${e.title}」${money(e.total, e.cur)}`);
      save(); closeSheet(); render(); toast('已刪除'); break;
    }
    case 'saveExpense': saveExpense(); break;
    case 'setCat': form.cat = d.c; refreshForm(['cat']); break;
    case 'calcKey': {
      const el = calcTarget && document.body.contains(calcTarget) ? calcTarget : $('#f-amount');
      if (!el) return;
      if (d.k === '=') commitCalc(el);
      else {
        const s = el.selectionStart ?? el.value.length; const e2 = el.selectionEnd ?? s;
        el.value = el.value.slice(0, s) + d.k + el.value.slice(e2);
        el.focus(); el.setSelectionRange(s + 1, s + 1); el.dispatchEvent(new Event('input', { bubbles: true }));
      }
      calcKeep = false; el.focus(); break;
    }
    case 'catSort': form.sortingCat = true; form.addingCat = false; refreshForm(['cat']); break;
    case 'catSortDone': form.sortingCat = false; refreshForm(['cat']); break;
    case 'catMove': { const l = allCats(g); const i = l.indexOf(d.c); const j = i + Number(d.dir); if (i < 0 || j < 0 || j >= l.length) return; [l[i], l[j]] = [l[j], l[i]]; g.catOrder = l; save(); refreshForm(['cat']); break; }
    case 'catDel': g.cats = (g.cats || []).filter((c) => c !== d.c); g.catOrder = (g.catOrder || []).filter((c) => c !== d.c); if (form.cat === d.c) form.cat = '其他'; save(); refreshForm(['cat']); break;
    case 'addCatOpen': form.addingCat = true; refreshForm(['cat']); $('#f-newcat').focus(); break;
    case 'addCatSave': {
      const v = $('#f-newcat').value.trim();
      if (!v) { toast('請輸入分類名稱'); return; }
      if (!allCats(g).includes(v)) { g.cats = (g.cats || []).concat(v); save(); }
      form.cat = v; form.addingCat = false; refreshForm(['cat']); break;
    }
    case 'payMode': form.payMode = d.m; refreshForm(['pay', 'hint']); break;
    case 'setMode': { const was = form.mode; form.mode = d.m; refreshForm(was === 'itemized' || d.m === 'itemized' ? ['amount', 'split', 'hint'] : ['split', 'hint']); liveUpdate(); break; }
    case 'togglePart': form.parts[d.k] = !form.parts[d.k]; refreshForm(['split', 'hint']); break;
    case 'allParts': g.members.forEach((m) => (form.parts[m.id] = d.v === '1')); refreshForm(['split', 'hint']); break;
    case 'itemToggle': { const it = form.items[+d.i]; it.ids[d.k] = !it.ids[d.k]; refreshForm(['split', 'hint']); liveUpdate(); break; }
    case 'itemAdd': form.items.push(newItem()); refreshForm(['split']); break;
    case 'itemDel': form.items.splice(+d.i, 1); if (!form.items.length) form.items.push(newItem()); refreshForm(['split', 'hint']); liveUpdate(); break;
    case 'refRate': form.rateStr = g.rates[form.cur] || refRate(form.cur, g.cur); refreshForm(['amount']); liveUpdate(); break;
    case 'markPaid': {
      if (!can(g, 'create')) return;
      g.ledger.push({ id: uid(), type: 'settle', from: d.from, to: d.to, amt: +d.amt, date: nowLocal(), createdBy: g.me, updatedAt: Date.now() });
      addLog(g, `標記已還款：${nm(g, d.from)} 轉帳給 ${nm(g, d.to)} ${money(+d.amt, g.cur)}`); save(); render(); toast('已記錄還款'); break;
    }
    case 'copySettle': {
      const { net, spent } = computeNet(g); const tr = minTransfers(net);
      const txt = `【${g.name}】結算（${g.cur}）\n總花費 ${money(spent, g.cur)}\n` + (tr.length ? tr.map((t) => `${nm(g, t.from)} 轉帳給 ${nm(g, t.to)}　${money(t.amt, g.cur)}`).join('\n') : '已全部結清');
      copyText(txt, '已複製結算明細'); break;
    }
    case 'archive': if (!isAdmin(g)) return; addLog(g, '封存群組（結算完成）'); g.archived = true; save(); render(); toast('群組已封存'); break;
    case 'unarchive': g.archived = false; addLog(g, '解除封存'); save(); render(); break;
    case 'addMember': {
      const v = $('#new-member').value.trim(); if (!v) { toast('請輸入暱稱'); return; }
      if (g.members.some((m) => m.name === v)) { toast('已有同名成員'); return; }
      g.members.push({ id: uid(), name: v, role: 'ghost' }); addLog(g, `加入虛擬成員「${v}」`); save(); render(); break;
    }
    case 'removeMember': { const m = mem(g, d.id); g.members = g.members.filter((x) => x.id !== d.id); addLog(g, `移除成員「${m.name}」`); save(); render(); break; }
    case 'claim': { const m = mem(g, d.id); m.role = 'member'; g.me = m.id; addLog(g, `「${m.name}」認領了虛擬身份`); save(); render(); toast(`你現在是「${m.name}」`); break; }
    case 'addRate': { const c = $('#add-rate-cur').value; if (c === g.cur) return; g.rates[c] = refRate(c, g.cur); addLog(g, `新增 ${c} 匯率 ${g.rates[c]}`); save(); render(); break; }
    case 'delRate': delete g.rates[d.c]; save(); render(); break;
    case 'share': { const code = btoa(unescape(encodeURIComponent(JSON.stringify({ fz: 1, g: { ...g, me: '', sync: false, sent: {}, mv: 0 } })))); copyText(code, '已複製分享碼'); break; }
  }
});
document.addEventListener('input', (ev) => {
  const el = ev.target; if (!form || !el.dataset || !el.dataset.f) return;
  const f = el.dataset.f; const k = el.dataset.k; if (el.dataset.money) fixMoneyInput(el); const v = el.value;
  if (f === 'itemName') form.items[+el.dataset.i].name = v;
  else if (f === 'itemAmt') form.items[+el.dataset.i].amtStr = v;
  else if (k) form[f][k] = v;
  else form[f] = v;
  if (f === 'cur') {
    const g = cg(); form.rateStr = form.cur !== g.cur ? g.rates[form.cur] || refRate(form.cur, g.cur) : ''; refreshForm(['amount']);
  }
  if (f !== 'title' && f !== 'note' && f !== 'date') liveUpdate();
});
/* 金額欄位的計算鍵：聚焦時顯示，離開欄位時自動算出結果 */
let calcTarget = null; let calcKeep = false; let calcT = null;
document.addEventListener('focusin', (ev) => {
  const el = ev.target;
  if (!form || !el.dataset) return;
  if (el.dataset.money) { calcTarget = el; clearTimeout(calcT); const b = $('#calc-bar'); if (b) b.hidden = false; }
});
document.addEventListener('focusout', (ev) => {
  const el = ev.target;
  if (!form || !el.dataset || !el.dataset.money) return;
  clearTimeout(calcT);
  calcT = setTimeout(() => {
    if (calcKeep) return;
    const a = document.activeElement;
    if (!(a && a.dataset && a.dataset.money)) { const b = $('#calc-bar'); if (b) b.hidden = true; }
    if (OPS.test(el.value.replace(/^-/, '')) && document.body.contains(el)) commitCalc(el);
  }, 220);
});
document.addEventListener('pointerdown', (ev) => { if (ev.target.closest && ev.target.closest('#calc-bar')) { calcKeep = true; setTimeout(() => { calcKeep = false; }, 1500); } });
/* 指定金額：點到空白欄位時，自動帶入剩餘金額 */
document.addEventListener('focusin', (ev) => {
  const el = ev.target;
  if (!form || !el.dataset || el.dataset.f !== 'exact' || el.value.trim()) return;
  const total = pm(form.amountStr, form.cur);
  if (!total) return;
  let others = 0;
  for (const [id, s] of Object.entries(form.exact)) { if (id === el.dataset.k) continue; const v = pm(s, form.cur); if (v) others += v; }
  const rest = total - others;
  if (rest <= 0) return;
  el.value = fmtInput(toPlain(rest, form.cur)); form.exact[el.dataset.k] = el.value;
  const pick = () => { try { el.select(); el.setSelectionRange(0, el.value.length); } catch (e) { /* 忽略 */ } };
  pick(); setTimeout(pick, 0); requestAnimationFrame(pick); liveUpdate();
});
document.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && ev.target.id === 'f-newcat') { ev.preventDefault(); $('[data-act=addCatSave]').click(); } });
document.addEventListener('change', async (ev) => {
  const el = ev.target; const g = view.gid ? cg() : null;
  if (el.id === 'me-select') { g.me = el.value; save(); if (g.sync) setJoined(g); render(); toast(`目前身份：${nm(g, g.me)}`); }
  else if (el.id === 'grp-cur') { g.cur = el.value; g.rates = {}; addLog(g, `將群組幣別設為 ${g.cur}`); save(); render(); }
  else if (el.dataset && el.dataset.rate) {
    if (!rateScaled(el.value)) { toast('匯率格式錯誤'); render(); return; }
    g.rates[el.dataset.rate] = el.value.trim(); addLog(g, `調整 ${el.dataset.rate} 匯率為 ${el.value.trim()}`); save(); toast('已更新，舊帳不受影響');
  } else if (el.id === 'f-photo' && el.files[0]) {
    try { form.photoBlob = await compress(el.files[0]); form.removePhoto = false; $('#photo-prev').textContent = '已選擇新照片'; } catch (e) { toast('無法讀取這張照片'); }
  }
});
boot();
