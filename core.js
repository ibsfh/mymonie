// Money logic only: no DOM, no network. Tested in tests/core.test.mjs.

export const DEFAULT_RATE = 15.42;
export const PENSION_RATE = 0.07;

// usd: true means the cost leaves your salary before you exchange.
export const METHODS = {
  paypal:  { name: 'PayPal',          usd: true },
  apple:   { name: 'Apple gift card', usd: true },
  usdcard: { name: 'USD card',        usd: true },
  mvr:     { name: 'MVR card',        usd: false },
};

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
  const mvrSubs = by('mvr') * rate;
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
    deduct: { mom: d.mom ?? 400, room: d.room ?? 40, savings: d.savings ?? 0, giftCard: d.giftCard ?? 0, loanMVR: d.loanMVR ?? 907 },
    rate: num(prev?.rate) || DEFAULT_RATE, exchangeAuto: true, exchangeUSD: 0,
  };
}

// Newest edit of each month wins; a tie keeps this phone's copy.
export function mergeMonths(local, cloud) {
  const out = { ...local };
  for (const k of Object.keys(cloud)) if (!out[k] || (cloud[k].u || 0) > (out[k].u || 0)) out[k] = cloud[k];
  return out;
}

export function todos(m) {
  const r = calc(m), list = [];
  const add = (id, text, amount) => { if (amount > 0.004) list.push({ id, text, amount: cents(amount), done: m.done?.[id] === cents(amount) }); };
  add('exchange', 'Send to sister for exchange', r.exchange);
  add('paypal', 'Move to PayPal bank', r.paypal);
  add('apple', 'Buy Apple gift card', r.apple);
  add('mom', 'Send to Mom', r.mom);
  add('room', 'Pay for room clean', r.room);
  add('savings', 'Put into savings', r.savings);
  return list;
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
