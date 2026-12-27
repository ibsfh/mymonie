// Money logic only: no DOM, no network. Tested in tests/core.test.mjs.

export const DEFAULT_RATE = 15.42;
export const PENSION_RATE = 0.07;

// usd: true means the cost leaves your salary before you exchange.
export const METHODS = {
  paypal:  { name: 'PayPal',          usd: true },
  apple:   { name: 'Apple gift card', usd: true },
  usdcard: { name: 'BML USD',         usd: true },
  mvr:     { name: 'BML MVR',         usd: false },
  mibmvr:  { name: 'MIB MVR',         usd: false },
};

export const ACCOUNTS = {
  bmlusd: { name: 'BML USD', cur: 'USD' },
  bmlmvr: { name: 'BML MVR', cur: 'MVR' },
  mibusd: { name: 'MIB USD', cur: 'USD' }, // Linked to PayPal
  mibmvr: { name: 'MIB MVR', cur: 'MVR' },
};
// The account each way of paying is taken from. Apple comes off the gift card.
const PAID_FROM = { paypal: 'mibusd', usdcard: 'bmlusd', mvr: 'bmlmvr', mibmvr: 'mibmvr', apple: null };

export const DEFAULT_LIST = [
  { id: 'gemini',   name: 'Gemini',   amount: 20, icon: '🔮', bg: '#fff8e8' },
  { id: 'spotify',  name: 'Spotify',  amount: 6,  icon: '🎵', bg: '#edfbf2' },
  { id: 'claude',   name: 'Claude',   amount: 20, icon: '🤖', bg: '#f0eeff' },
  { id: 'internet', name: 'Internet', amount: 70, icon: '🌐', bg: '#e8f4ff' },
];
const PAYPAL_BY_DEFAULT = ['gemini', 'spotify', 'claude'];

export const num = v => {
  const n = typeof v === 'string' ? parseFloat(v.replace(/,/g, '')) : Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};
const sum = (list, f) => list.reduce((s, x) => s + f(x), 0);
const cents = n => Math.round(n * 100) / 100;

export function calc(m) {
  const rate = num(m.rate) || DEFAULT_RATE;
  const inc = m.income || {}, ded = m.deduct || {}, float = m.float || {};

  const salary = num(inc.salary);
  const pension = inc.pension == null ? salary * PENSION_RATE : num(inc.pension);
  const otherDed = num(inc.otherDed);
  const net = salary - pension - otherDed;
  const income = net + num(inc.sc) + num(inc.friday);

  const subs = (m.subs || []).filter(s => !s.off);
  const by = k => sum(subs.filter(s => s.method === k), s => num(s.amount));
  const paypal = by('paypal'), usdcard = by('usdcard'), appleSubs = by('apple');
  // Apple subscriptions are paid out of the gift card, so they are never counted twice.
  const apple = Math.max(num(ded.giftCard), appleSubs);
  const mom = num(ded.mom), room = num(ded.room), savings = num(ded.savings);

  const usdCosts = paypal + usdcard + apple + mom + room;
  const usdOut = usdCosts + savings;
  const short = Math.max(cents(usdOut - income), 0);
  const available = Math.max(income - usdOut, 0);
  const exchange = m.exchangeAuto ? Math.floor(available + 1e-6) : Math.min(num(m.exchangeUSD), available);
  const leftover = available - exchange;

  const received = exchange * rate;
  const loan = num(ded.loanMVR);
  const mvrSubs = (by('mvr') + by('mibmvr')) * rate;
  const extras = sum(m.extras || [], e => num(e.amount));
  const mvrOut = loan + mvrSubs + extras;
  const netMVR = received - mvrOut;

  return {
    rate, salary, pension, otherDed, net, income,
    paypal, usdcard, apple, appleSubs, mom, room, savings, usdCosts, usdOut, short,
    available, exchange, leftover, kept: savings + leftover,
    received, loan, mvrSubs, extras, mvrOut, netMVR,
    spendMVR: netMVR + num(float.mvr),
    spendUSD: leftover + num(float.usd),
    expensesUSD: pension + otherDed + usdCosts + mvrOut / rate,
  };
}

// Dollars to exchange so that loan, MVR subscriptions and extras are covered.
export const enoughForMVR = m => { const r = calc(m); return Math.min(Math.ceil(r.mvrOut / r.rate), Math.floor(r.available)); };

// Months saved by the old app: every subscription was paid from MVR, VPN from USD.
// The result must calculate to exactly the same figures as before.
export function migrateMonth(m, list) {
  if (!m || m.v === 2 || m.del) return m;
  const subs = list.map(e => ({ id: e.id, name: e.name, icon: e.icon, amount: m.postFixed?.[e.id] ?? e.amount, method: 'mvr' }));
  if (num(m.deduct?.vpn)) subs.push({ id: 'vpn', name: 'VPN', icon: '🔒', amount: m.deduct.vpn, method: 'usdcard' });
  return { ...m, v: 2, subs, rate: DEFAULT_RATE, exchangeAuto: false, planned: true, done: {}, old: true };
}

// The recurring list gains a payment method, and VPN joins it.
export function upgradeList(list, data = {}) {
  if (list.every(e => e.method)) return list;
  const out = list.map(e => ({ ...e, method: e.method || (PAYPAL_BY_DEFAULT.includes(e.id) ? 'paypal' : 'mvr') }));
  if (!out.some(e => e.id === 'vpn')) {
    const last = Object.keys(data).sort().reverse().map(k => num(data[k]?.deduct?.vpn)).find(Boolean);
    out.push({ id: 'vpn', name: 'VPN', amount: last || 13, icon: '🔒', bg: '#fff0f0', method: 'paypal' });
  }
  return out;
}

export function migrateAll(data, list) {
  const out = {};
  for (const k of Object.keys(data)) if (/^\d{4}-\d{2}$/.test(k)) out[k] = migrateMonth(data[k], list);
  return { data: out, list: upgradeList(list, data) };
}

export function newMonth(prev, list) {
  const d = prev?.deduct || {};
  return {
    v: 2, planned: false, done: {}, extras: [], float: {}, income: {},
    subs: list.map(({ id, name, icon, amount, method }) => ({ id, name, icon, amount, method })),
    deduct: { mom: d.mom ?? 400, room: d.room ?? 40, savings: d.savings ?? 0, giftCard: d.giftCard ?? 0, loanMVR: d.loanMVR ?? 907, loanFrom: d.loanFrom || 'bmlmvr' },
    rate: num(prev?.rate) || DEFAULT_RATE, exchangeAuto: true, exchangeUSD: 0,
  };
}

// Newest edit of each month wins; a tie keeps this phone's copy.
export function mergeMonths(local, cloud) {
  const out = { ...local };
  for (const k of Object.keys(cloud)) if (!out[k] || (cloud[k].u || 0) > (out[k].u || 0)) out[k] = cloud[k];
  return out;
}

// Everything to pay or move this month. `paid` is what has already gone out, `left` what has not.
export function todos(m) {
  const r = calc(m), list = [];
  const add = (id, text, amount, from, to = null, cur = 'USD', sub = false) => {
    const paid = num(m.done?.[id]);
    if (amount < 0.005 && !paid) return;
    const left = Math.max(cents(amount - paid), 0);
    list.push({ id, text, amount: cents(amount), paid, left, done: left === 0, from, to, cur, sub });
  };
  add('exchange', 'Send to sister for exchange', r.exchange, 'bmlusd', 'bmlmvr');
  add('paypal', 'Move to PayPal bank', r.paypal, 'bmlusd', 'mibusd');
  add('apple', 'Buy Apple gift card', r.apple, 'bmlusd');
  add('mom', 'Send to Mom', r.mom, 'bmlusd');
  add('room', 'Pay for room clean', r.room, 'bmlusd');
  add('savings', 'Move to savings', r.savings, 'bmlusd', 'mibusd');
  add('loan', 'Pay loan', r.loan, m.deduct?.loanFrom || 'bmlmvr', null, 'MVR');
  for (const s of m.subs || []) if (!s.off) add('sub:' + s.id, s.name, num(s.amount), PAID_FROM[s.method], null, 'USD', true);
  return list;
}

// A job's amount in the currency of the account it is paid from.
export function asPaid(job, n, rate) {
  const cur = job.from ? ACCOUNTS[job.from].cur : job.cur;
  return { cur, n: cur === 'MVR' && job.cur === 'USD' ? n * rate : n };
}
const none = () => ({ bmlusd: 0, bmlmvr: 0, mibusd: 0, mibmvr: 0 });
function move(sums, job, amount, rate) {
  const inCur = a => amount * (ACCOUNTS[a].cur === 'MVR' && job.cur === 'USD' ? rate : 1);
  if (job.from) sums[job.from] -= inCur(job.from);
  if (job.to) sums[job.to] += inCur(job.to);
}
// What has really happened this month: salary in, ticked items, expenses.
export function moved(m) {
  const r = calc(m), sums = none();
  sums.bmlusd += Math.max(r.income, 0);
  for (const j of todos(m)) move(sums, j, j.paid, r.rate);
  for (const e of m.extras || []) if (e.from !== 'cash') sums[e.from || 'bmlmvr'] -= num(e.amount);
  return sums;
}
// What is still to happen.
export function waiting(m) {
  const r = calc(m), sums = none();
  for (const j of todos(m)) move(sums, j, j.left, r.rate);
  return sums;
}

const live = data => Object.keys(data).filter(k => !data[k].del).sort();
// Balances carry over from month to month. An account is null until its balance is first entered.
export function balances(data, key) {
  const out = {};
  for (const a in ACCOUNTS) {
    let b = null;
    for (const k of live(data)) {
      if (k > key) break;
      const adj = data[k].adj?.[a];
      if (b === null && adj == null) continue;
      b = (b ?? 0) + moved(data[k])[a] + (adj ?? 0);
    }
    out[a] = b === null ? null : cents(b);
  }
  return out;
}
// Makes an account show exactly what the bank shows now. Changes only the correction, never the month's figures.
export function setBalance(data, key, m, account, shown) {
  const now = balances({ ...data, [key]: m }, key)[account];
  const before = now === null ? moved(m)[account] : now - (m.adj?.[account] ?? 0);
  m.adj = { ...m.adj, [account]: shown - before };
}
// Balances now, after everything is paid, and the total left to spend.
export function money(data, key, m) {
  const now = balances({ ...data, [key]: m }, key), w = waiting(m), r = calc(m), after = {};
  for (const a in ACCOUNTS) after[a] = now[a] === null ? null : cents(now[a] + w[a]);
  const cash = num(m.float?.mvr) - sum((m.extras || []).filter(e => e.from === 'cash'), e => num(e.amount));
  return {
    now, after,
    leftMVR: after.bmlmvr === null ? r.spendMVR : after.bmlmvr + (after.mibmvr ?? 0) + cash,
    leftUSD: after.bmlusd === null ? r.spendUSD : after.bmlusd + (after.mibusd ?? 0) + num(m.float?.usd),
  };
}

// A salary lasts until the next one is added, whatever the calendar says.
export function period(data, today) {
  return live(data).filter(k => k <= today && calc(data[k]).income > 0).pop() || today;
}

// Turns what the scanner read into income fields in USD.
export function readPayslip(raw, rate = DEFAULT_RATE) {
  const cur = String(raw?.currency || '').toUpperCase();
  const known = cur === 'USD' || cur === 'MVR';
  const usd = v => cents(num(v) / (cur === 'MVR' ? rate : 1));
  const income = {
    salary: usd(raw?.basic_salary), sc: usd(raw?.service_charge), friday: usd(raw?.other_earnings),
    pension: usd(raw?.pension), otherDed: usd(raw?.other_deductions),
  };
  const slipNet = usd(raw?.net_pay);
  const got = cents(calc({ income }).income);
  const period = /^\d{4}-(0[1-9]|1[0-2])$/.test(raw?.period || '') ? raw.period : null;
  return { income, period, currency: cur, known, slipNet, diff: slipNet ? cents(slipNet - got) : null, empty: !income.salary && !income.sc && !income.friday };
}
