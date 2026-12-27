import test from 'node:test';
import assert from 'node:assert/strict';
import { calc, migrateMonth, migrateAll, newMonth, mergeMonths, todos, readPayslip, enoughForMVR, DEFAULT_LIST, balances, setBalance, money, period, moved } from '../core.js';

// The calculation from MyMonie 7.0, copied unchanged.
const RATE = 15.42;
function oldCalc(m, postFixed) {
  const sal = m.income?.salary||0; const pension = sal*0.07; const netSal = sal-pension;
  const totalIncome = netSal+(m.income?.sc||0)+(m.income?.friday||0);
  const usdDed = (m.deduct?.mom||0)+(m.deduct?.room||0)+(m.deduct?.vpn||0);
  const usdAfterDed = Math.max(totalIncome-usdDed, 0);
  const exchangeUSD = Math.min(m.exchangeUSD||0, usdAfterDed);
  const usdKept = usdAfterDed - exchangeUSD; const sisterMVR = exchangeUSD * RATE;
  const loanMVR = m.deduct?.loanMVR||0;
  const postMVR = postFixed.reduce((s,e)=>s+((m.postFixed?.[e.id]??e.amount)*RATE),0);
  const extrasMVR = (m.extras||[]).reduce((s,e)=>s+e.amount,0);
  const totalMVRDed = loanMVR+postMVR+extrasMVR; const netMVR = sisterMVR-totalMVRDed;
  return { income: totalIncome, exchange: exchangeUSD, kept: usdKept, received: sisterMVR, netMVR,
    spendMVR: netMVR+(m.float?.mvr||0), spendUSD: usdKept+(m.float?.usd||0), expensesUSD: pension+usdDed+(totalMVRDed/RATE) };
}
const close = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, `${msg}: ${a} vs ${b}`);

test('old months keep exactly the same figures', () => {
  const months = [
    { income:{salary:2500,sc:640,friday:96}, deduct:{mom:400,room:40,vpn:13,loanMVR:907}, postFixed:{gemini:20,spotify:6,claude:20,internet:70}, extras:[{name:'x',amount:350}], float:{mvr:120,usd:30}, exchangeUSD:1500 },
    { income:{salary:300}, deduct:{mom:400}, exchangeUSD:900 },
    { income:{salary:2500}, postFixed:{gemini:0}, exchangeUSD:100 },
    {},
  ];
  for (const m of months) {
    const now = calc(migrateMonth(m, DEFAULT_LIST));
    for (const [k, v] of Object.entries(oldCalc(m, DEFAULT_LIST))) close(now[k], v, k);
  }
});

test('migration is stable and leaves the plan done', () => {
  const a = migrateAll({ '2026-05': { income:{salary:1}, deduct:{vpn:15} } }, DEFAULT_LIST);
  assert.deepEqual(migrateAll(a.data, a.list), a);
  assert.equal(a.data['2026-05'].planned, true);
  assert.equal(a.list.find(e => e.id === 'vpn').amount, 15);
  assert.equal(a.list.find(e => e.id === 'claude').method, 'paypal');
});

const plan = () => {
  const m = newMonth(null, [{id:'c',name:'C',amount:20,method:'paypal'},{id:'i',name:'iCloud',amount:3,method:'apple'},{id:'n',name:'Net',amount:70,method:'mvr'}]);
  m.income = { salary: 2500, sc: 500 }; m.deduct.savings = 100; m.deduct.giftCard = 25; return m;
};

test('exchange is what is left after USD costs and savings', () => {
  const r = calc(plan()); // 2325+500 = 2825; out 20+25+400+40+100 = 585
  close(r.income, 2825, 'income'); close(r.exchange, 2240, 'exchange'); close(r.kept, 100, 'kept');
  close(r.netMVR, 2240*RATE - 907 - 70*RATE, 'net');
});

test('Apple subscriptions come out of the gift card, not on top of it', () => {
  const m = plan(); assert.equal(calc(m).apple, 25);
  m.deduct.giftCard = 0; assert.equal(calc(m).apple, 3);
});

test('skipped subscriptions cost nothing; a shortfall is reported', () => {
  const m = plan(); m.subs[0].off = true; assert.equal(calc(m).paypal, 0);
  m.income = { salary: 100 }; const r = calc(m); assert.equal(r.exchange, 0); assert.ok(r.short > 0);
});

test('typed exchange amount is respected but capped', () => {
  const m = plan(); m.exchangeAuto = false; m.exchangeUSD = 1000; assert.equal(calc(m).exchange, 1000);
  m.exchangeUSD = 9999; assert.equal(calc(m).exchange, 2240);
  m.exchangeUSD = enoughForMVR(m); assert.ok(calc(m).netMVR >= 0 && calc(m).netMVR < RATE);
});

test('ticks: a raised amount asks only for the difference', () => {
  const m = plan(); m.done = { mom: 400 };
  const mom = () => todos(m).find(t => t.id === 'mom');
  assert.equal(mom().done, true);
  m.deduct.mom = 450; assert.equal(mom().done, false); assert.equal(mom().left, 50);
  m.deduct.mom = 300; assert.equal(mom().done, true);
});

const near = (a, b) => assert.ok(Math.abs(a - b) < 0.011, `${a} vs ${b}`);
test('balances follow the ticks, and unticking restores them', () => {
  const m = plan(), d = { '2026-12': m }, now = () => balances(d, '2026-12');
  assert.equal(now().bmlusd, null);
  for (const [a, v] of [['bmlusd', 2900], ['bmlmvr', 1000], ['mibusd', 5], ['mibmvr', 0]]) setBalance(d, '2026-12', m, a, v);
  assert.deepEqual(now(), { bmlusd: 2900, bmlmvr: 1000, mibusd: 5, mibmvr: 0 });
  m.done.paypal = 20; assert.equal(now().bmlusd, 2880); assert.equal(now().mibusd, 25);
  m.done['sub:c'] = 20; assert.equal(now().mibusd, 5);
  m.done.exchange = 2240; near(now().bmlmvr, 1000 + 2240 * RATE);
  m.done['sub:n'] = 70; near(now().bmlmvr, 1000 + 2170 * RATE);
  m.done['sub:i'] = 3; near(now().bmlusd, 640); // iCloud comes off the gift card, not an account
  m.extras.push({ amount: 100, from: 'mibmvr' }, { amount: 50, from: 'cash' }); assert.equal(now().mibmvr, -100);
  m.done = {}; m.extras = []; assert.deepEqual(now(), { bmlusd: 2900, bmlmvr: 1000, mibusd: 5, mibmvr: 0 });
});

test('left after everything does not change as items are ticked', () => {
  const m = plan(), d = { '2026-12': m };
  for (const a of ['bmlusd', 'bmlmvr', 'mibusd', 'mibmvr']) setBalance(d, '2026-12', m, a, 3000);
  const before = money(d, '2026-12', m);
  for (const t of todos(m)) m.done[t.id] = t.amount;
  const after = money(d, '2026-12', m);
  near(before.leftMVR, after.leftMVR); near(before.leftUSD, after.leftUSD);
  near(after.after.bmlusd, 3000 - 585 - 2240 + 0); near(after.after.mibusd, 3100);
  assert.deepEqual(after.now, after.after);
});

test('a correction sets the balance exactly, and it carries into next month', () => {
  const m = plan(), d = { '2026-12': m };
  setBalance(d, '2026-12', m, 'bmlusd', 500); m.done.mom = 400; setBalance(d, '2026-12', m, 'bmlusd', 90);
  assert.equal(balances(d, '2026-12').bmlusd, 90);
  const n = newMonth(m, []); n.income = { salary: 1000, pension: 0 }; d['2027-01'] = n;
  assert.equal(balances(d, '2027-01').bmlusd, 1090); assert.equal(balances(d, '2026-12').bmlusd, 90);
  setBalance(d, '2027-01', n, 'bmlusd', 1000); assert.equal(balances(d, '2027-01').bmlusd, 1000);
  assert.equal(balances(d, '2026-11').bmlusd, null);
});

test('the month stays until the next salary is added', () => {
  const m = plan(), d = { '2026-12': m };
  assert.equal(period(d, '2026-12'), '2026-12'); assert.equal(period(d, '2027-01'), '2026-12');
  d['2027-01'] = newMonth(m, []); assert.equal(period(d, '2027-01'), '2026-12');
  d['2027-01'].income = { salary: 1 }; assert.equal(period(d, '2027-01'), '2027-01'); assert.equal(period(d, '2026-12'), '2026-12');
  assert.equal(period({}, '2026-12'), '2026-12');
});

test('merge keeps the newest copy of each month', () => {
  const r = mergeMonths({ a:{u:5}, b:{u:1}, c:{} }, { a:{u:3}, b:{u:9,x:1}, c:{x:1}, d:{u:1} });
  assert.equal(r.a.u, 5); assert.equal(r.b.x, 1); assert.equal(r.c.x, undefined); assert.ok(r.d);
});

test('payslip: USD, MVR, mismatch and unreadable', () => {
  const s = readPayslip({ period:'2026-12', currency:'USD', basic_salary:'2,500.00', service_charge:640, pension:175, other_deductions:15, net_pay:2950 });
  assert.equal(s.diff, 0); assert.equal(s.income.salary, 2500); assert.equal(s.period, '2026-12');
  assert.equal(readPayslip({ currency:'MVR', basic_salary:15420 }).income.salary, 1000);
  assert.equal(readPayslip({ currency:'USD', basic_salary:1000, net_pay:900 }).diff, -100);
  assert.equal(readPayslip({}).empty, true);
  assert.equal(readPayslip({ currency:'EUR' }).known, false);
});
