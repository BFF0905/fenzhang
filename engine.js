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
