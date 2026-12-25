// Run: sh tests/run.sh   (uses the JavaScript engine built into macOS, or Node)
import * as C from '../core.js';
import { encodeQR, capacity } from '../qr.js';
const say = globalThis.print || console.log;
let pass = 0, fail = 0;
const test = (name, fn) => { try { fn(); pass++; say('  ok   ' + name); } catch (e) { fail++; say('  FAIL ' + name + '\n       ' + e.message); } };
const eq = (a, b, m = '') => { const x = JSON.stringify(a), y = JSON.stringify(b); if (x !== y) throw new Error(`${m} got ${x}, wanted ${y}`); };
const yes = (v, m = 'expected true') => { if (!v) throw new Error(m); };
const NOW = 1.8e9, H = 3600; let n = 0;
const ev = (k, t, x = {}) => ({ i: 'e' + (++n), c: n, t, w: 'a', k, ...x });
const TYL = ev('set', NOW, { key: 'med:tyl', v: { n: 'Tylenol', d: '650 mg', g: 6, x: 3, a: ['acetaminophen'] } });
const COLD = ev('set', NOW, { key: 'med:cold', v: { n: 'Night cold liquid', d: '30 mL', g: 6, x: 0, a: ['acetaminophen', 'doxylamine'] } });
const ZOF = ev('set', NOW, { key: 'med:zof', v: { n: 'Zofran', d: '8 mg', g: 8, x: 0, a: ['ondansetron'] } });
const base = [TYL, COLD, ZOF], st = (...e) => C.fold(C.merge(base, e));
const dose = (m, t, x) => ev('med', t, { m, ...x });

test('merge is commutative, associative, idempotent (300 random splits)', () => {
  const pool = [...base]; for (let i = 0; i < 40; i++) pool.push(ev('temp', NOW + i, { f: 98 + i / 20 }));
  const pick = () => pool.filter(() => Math.random() < .5);
  for (let i = 0; i < 300; i++) {
    const [a, b, c] = [pick(), pick(), pick()];
    eq(C.merge(a, b), C.merge(b, a)); eq(C.merge(C.merge(a, b), c), C.merge(a, C.merge(b, c))); eq(C.merge(C.merge(a, b), b), C.merge(a, b));
  }
});
test('same id with different content still converges', () => {
  const a = ev('temp', NOW, { f: 99 }), b = { ...a, f: 101 }; eq(C.merge([a], [b]), C.merge([b], [a]));
});
test('concurrent setting edits converge on one winner', () => {
  const a = { ...ev('set', NOW, { key: 'phone', v: '1' }), c: 9 }, b = { ...ev('set', NOW, { key: 'phone', v: '2' }), c: 9 };
  eq(C.fold(C.merge([a], [b])).settings.phone, C.fold(C.merge([b], [a])).settings.phone);
});
test('malformed events are rejected', () => {
  for (const bad of [null, {}, { ...TYL, t: 'x' }, ev('temp', NOW, { f: 999 }), ev('temp', NOW, { f: NaN }), ev('zzz', NOW), ev('sym', NOW, { s: 'constructor', l: 1 }),
    ev('set', NOW, { key: 'fever', v: 110 }), ev('set', NOW, { key: '__proto__', v: 'x' }), ev('set', NOW, { key: 'med:x', v: { n: 'x' } })]) yes(!C.validEvent(bad), JSON.stringify(bad));
});
test('dose too soon is caught, and clears exactly at the interval', () => {
  const s = st(dose('tyl', NOW)); yes(!C.checkDose(s, 'tyl', NOW + 6 * H - 1).ok); yes(C.checkDose(s, 'tyl', NOW + 6 * H).ok);
});
test('shared ingredient is caught across different product names', () => {
  const r = C.checkDose(st(dose('cold', NOW)), 'tyl', NOW + H); yes(!r.ok); eq(r.problems[0].common, ['acetaminophen']);
});
test('the stated reason is the dose that sets the wait', () => {
  const late = dose('tyl', NOW + H), r = C.checkDose(st(dose('cold', NOW), late), 'tyl', NOW + 2 * H); eq(r.problems[0].dose.i, late.i); eq(r.nextAt, late.t + 6 * H);
});
test('unrelated medicines do not trigger', () => yes(C.checkDose(st(dose('zof', NOW)), 'tyl', NOW + 60).ok));
test('daily maximum is a rolling 24 hours', () => {
  const s = st(dose('tyl', NOW), dose('tyl', NOW + 6 * H), dose('tyl', NOW + 12 * H));
  const r = C.checkDose(s, 'tyl', NOW + 18 * H); eq(r.problems.map(p => p.type), ['max']); eq(r.nextAt, NOW + 24 * H);
  yes(C.checkDose(s, 'tyl', NOW + 24 * H).ok);
});
test('two offline phones: overlap appears only after merging', () => {
  const ana = C.merge(base, [dose('tyl', NOW + H)]), sam = C.merge(base, [dose('cold', NOW)]);
  eq(C.findConflicts(C.fold(ana), NOW + 2 * H).length, 0); eq(C.findConflicts(C.fold(sam), NOW + 2 * H).length, 0);
  eq(C.findConflicts(C.fold(C.merge(ana, sam)), NOW + 2 * H).length, 1);
});
test('a dose given knowingly is not flagged, but an unseen third one is', () => {
  const a = dose('tyl', NOW), b = dose('tyl', NOW + H, { o: [a.i] }), c = dose('cold', NOW + 2 * H);
  eq(C.findConflicts(st(a, b), NOW + 3 * H).length, 0); eq(C.findConflicts(st(a, b, c), NOW + 3 * H).length, 2);
});
test('merging past the daily maximum is flagged', () => {
  const s = st(...[0, 6, 12, 18].map(h => dose('tyl', NOW + h * H))); eq(C.findConflicts(s, NOW + 19 * H).map(c => c.type), ['max']);
});
test('resolving a conflict silences only that one', () => {
  const s = st(dose('tyl', NOW), dose('cold', NOW + H), dose('tyl', NOW + 2 * H)), all = C.findConflicts(s, NOW + 3 * H);
  eq(all.length, 3); eq(C.findConflicts(C.fold(C.merge([...base, ...s.log], [ev('ack', NOW, { a: all[0].key })])), NOW + 3 * H).length, 2);
});
test('undone doses stop counting; removed medicines keep counting', () => {
  const d = dose('tyl', NOW); yes(C.checkDose(st(d, ev('void', NOW, { r: d.i })), 'tyl', NOW + H).ok);
  yes(!C.checkDose(st(dose('cold', NOW), ev('set', NOW, { key: 'med:cold', v: null })), 'tyl', NOW + H).ok);
});
test('fever threshold: 100.3 no, 100.4 yes, 38.0 C yes', () => {
  const s = st(); yes(!C.isFever(s, 100.3)); yes(C.isFever(s, 100.4)); yes(C.isFever(s, C.toF(38))); yes(!C.isFever(s, C.toF(37.9)));
});
test('fever alert survives a later normal reading, ends with a call, returns with a new fever', () => {
  const f = ev('temp', NOW, { f: 101 }), ok = ev('temp', NOW + H, { f: 98.6 }), call = ev('call', NOW + 2 * H, { x: '' });
  yes(C.activeFever(st(f, ok), NOW + H)); eq(C.activeFever(st(f, ok, call), NOW + 2 * H), null);
  yes(C.activeFever(st(f, call, ev('temp', NOW + 3 * H, { f: 100.8 })), NOW + 3 * H));
});
test('normal reading after a fever-lowering medicine is marked', () => {
  const t = ev('temp', NOW + 2 * H, { f: 98.9 }); yes(C.maskedBy(st(dose('cold', NOW), t), t)); eq(C.maskedBy(st(dose('zof', NOW), t), t), null);
});
test('call script repeats only what was logged', () => {
  const s = C.callScript(st(ev('set', NOW, { key: 'patient', v: 'Maya' }), ev('temp', NOW, { f: 101.2 }), dose('tyl', NOW - H)), NOW).join(' ');
  yes(s.includes('Maya') && s.includes('101.2') && s.includes('Tylenol 650 mg')); yes(!s.includes('Symptoms') && !s.includes('last treatment'));
});
test('ingredient lookup', () => { eq(C.guessIngredients('Percocet 5/325'), ['oxycodone', 'acetaminophen']); eq(C.guessIngredients('Mystery'), []); eq(C.parseIngredients('Paracetamol, Codeine'), ['acetaminophen', 'codeine']); });
const Q = (id, a, q, x = {}) => ev('set', NOW, { key: 'med:' + id, v: { n: id, d: '', g: 4, x: 0, a, q, ...x } });
const capped = [Q('pill', ['acetaminophen'], [650]), Q('syrup', ['acetaminophen', 'doxylamine'], [325, 12.5]), ev('set', NOW, { key: 'cap:acetaminophen', v: 1500 })];
const cs = (...e) => C.fold(C.merge(capped, e));
test('amounts are read from label text', () => {
  eq(C.parseAmounts('Acetaminophen 1,000 mg, Doxylamine 12.5; paracetamol 5, codeine'), { a: ['acetaminophen', 'doxylamine', 'codeine'], q: [1000, 12.5, 0] }); eq(C.parseAmounts('x 1 g, y 500 mcg').q, [1000, .5]);
});
test('milligrams add up across products, with the exact time room opens', () => {
  const s = cs(dose('pill', NOW), dose('syrup', NOW + 5 * H)), at = NOW + 10 * H;
  eq(C.ingredientTotal(s, 'acetaminophen', at).mg, 975); const r = C.checkDose(s, 'pill', at);
  eq(r.problems.map(p => p.type), ['total']); eq(r.nextAt, NOW + 24 * H); yes(C.checkDose(s, 'pill', r.nextAt).ok); yes(C.checkDose(s, 'syrup', at).ok);
});
test('merged phones over the milligram limit are flagged; known ones are not', () => {
  const a = dose('pill', NOW), b = dose('pill', NOW + 5 * H), c = dose('pill', NOW + 10 * H);
  eq(C.findConflicts(cs(a, b, c), NOW + 11 * H).map(x => [x.type, x.mg]), [['total', 1950]]);
  eq(C.findConflicts(cs(a, b, { ...c, o: [a.i, b.i] }), NOW + 11 * H).length, 0);
});
test('one dose above the limit gives no false wait time', () => { const r = C.checkDose(C.fold([...capped, Q('big', ['acetaminophen'], [2000])]), 'big', NOW); yes(!r.ok); eq(r.nextAt, 0); });
test('doses with no amount are counted as unknown', () => eq(C.ingredientTotal(st(dose('tyl', NOW)), 'acetaminophen', NOW).unknown, 1));
test('freshness: never heard first, then oldest, never yourself', () => {
  const w = (id, n) => ev('set', NOW, { key: 'who:' + id, v: n }), s = C.fold([w('a', 'Ana'), w('b', 'Bo'), w('c', 'Cy'), { ...ev('pass', NOW), w: 'b' }, { ...ev('pass', NOW + 9), w: 'b' }]);
  eq(C.freshness(s, 'a', NOW + H).map(p => [p.name, p.t]), [['Cy', 0], ['Bo', NOW + 9]]);
});
test('chart lanes group products by ingredient and mark the clash', () => {
  const l = C.lanes(st(dose('cold', NOW), dose('tyl', NOW + 2 * H), dose('zof', NOW)), NOW - H, NOW + 8 * H), a = l.find(x => x.ings.includes('acetaminophen'));
  eq(a.rows.length, 2); eq(a.clashes, [{ from: NOW + 2 * H, to: NOW + 6 * H }]); eq(l.find(x => x.ings[0] === 'ondansetron').clashes, []);
});
test('visit summary counts only the chosen days', () => {
  const v = C.visitSummary(st(ev('temp', NOW, { f: 101 }), ev('temp', NOW - 9 * 86400, { f: 103 }), dose('zof', NOW), dose('zof', NOW - 9 * H), ev('sym', NOW, { s: 'nausea', l: 3 }), ev('note', NOW, { x: 'Q?', q: 1 })), NOW, 7);
  eq([v.temps, v.high.f, v.fevers.length, v.meds[0].count, v.symptoms[0].worst, v.questions.length, v.notes.length], [1, 101, 1, 2, 3, 1, 0]);
});
const S = (key, v, t = NOW) => ev('set', t, { key, v }), D = 24 * H;
test('storm supply: doses from any phone come off the count, at the exact edge', () => {
  const zof = [S('storm', 3), S('left:zof', 9)], a = st(...zof), b = st(...zof, dose('zof', NOW + H, { w: 'b' }));
  eq([C.supply(a, 'zof', NOW).need, C.supply(a, 'zof', NOW).short], [9, 0]); eq([C.supply(b, 'zof', NOW + H).left, C.supply(b, 'zof', NOW + H).short], [8, 1]);
  eq(C.supply(st(...zof, dose('zof', NOW - H)), 'zof', NOW).left, 9); eq(C.supply(a, 'tyl', NOW), null);
});
test('supply uses the stricter of daily limit and interval, and never goes below zero', () => {
  eq(C.supply(st(S('left:tyl', 5)), 'tyl', NOW).perDay, 3);
  eq(C.supply(st(S('left:tyl', 1), dose('tyl', NOW + 1), dose('tyl', NOW + 2)), 'tyl', NOW + 3).left, 0);
  const d = dose('tyl', NOW + 1); eq(C.supply(st(S('left:tyl', 5), d, ev('void', NOW, { r: d.i })), 'tyl', NOW + 3).left, 5);
});
test('a storm ends on time or when someone says so; ticks expire in a week', () => {
  const s = st(S('storm', 3), S('ready:power', 1)); yes(C.activeStorm(s, NOW + 3 * D - 1)); eq(C.activeStorm(s, NOW + 3 * D), null);
  eq(C.activeStorm(st(S('storm', 3), S('storm', 0)), NOW), null); yes(C.isReady(s, 'power', NOW)); eq(C.isReady(s, 'power', NOW + 7 * D), null); eq(C.isReady(s, 'co', NOW), null);
});
test('cold guard is off unless asked for, runs through day 5, and stays on with no date', () => {
  const day = n => { const d = new Date((NOW - n * D) * 1000); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-'); };
  eq(C.coldGuard(st(), NOW), null); eq([0, 5, 6].map(n => C.coldGuard(st(S('avoidcold', 1), S('last', day(n))), NOW).active), [true, true, false]); yes(C.coldGuard(st(S('avoidcold', 1)), NOW).active);
});
test('call script mentions storm, shortage and flu only when logged', () => {
  const s = C.callScript(st(S('storm', 3), S('left:zof', 2), ev('note', NOW, { x: 'x', v: 1 })), NOW).join(' '); yes(s.includes('winter storm') && s.includes('Zofran (2 left)') && s.includes('antiviral'));
  const p = C.callScript(st(), NOW).join(' '); yes(!/storm|antiviral|cold/.test(p));
});
test('bad winter settings are rejected', () => { for (const [k, v] of [['storm', 99], ['left:zof', -1], ['ready:constructor', 1], ['ready:power', 2], ['avoidcold', 'yes']]) yes(!C.validEvent(S(k, v)), k); });
test('QR sizes match the published capacity table', () => {
  eq([1, 10, 25, 40].map(capacity), [17, 271, 1273, 2953]); eq(encodeQR('x'.repeat(17)).length, 21); eq(encodeQR('x'.repeat(18)).length, 25);
});
say(`\n${pass} passed, ${fail} failed`);
if (fail) throw new Error('tests failed');
