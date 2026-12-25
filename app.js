import * as C from './core.js';
import * as T from './transfer.js';
import { encodeQR } from './qr.js';

/* ---------- storage: this phone only ---------- */
const params = new URLSearchParams(location.search);
const slot = /^demo-[a-z]+$/.test(params.get('p') || '') ? params.get('p') : 'main';
const DEMO = slot !== 'main' && window.parent !== window;
const KEY = 'nightstand:' + slot;
let me = load();
function load() { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } }
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(me)); return true; }
  catch { toast('This phone could not save. Free up storage before relying on this log.'); return false; }
}
const now = () => Math.floor(Date.now() / 1000);
const state = () => C.fold(me.events);
let fresh = new Set();

function record(k, fields = {}, t = now()) {
  // Another tab may have written since we last read.
  const disk = load(); if (disk && disk.key === me.key) me.events = C.merge(me.events, disk.events);
  const e = { i: T.newId(me.dev), c: C.nextClock(me.events), t, w: me.dev, k, ...fields };
  if (!C.validEvent(e)) { toast('That entry could not be saved. Check the details.'); return null; }
  me.events = C.merge(me.events, [e]); save(); return e;
}

/* ---------- tiny DOM helper: text is always text, never HTML ---------- */
const $ = s => document.querySelector(s);
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === false || v === null) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(3).filter(x => x !== null && x !== undefined && x !== false));
  return el;
}
let toastTimer;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 4000); }
function sheet(title, ...kids) {
  const d = $('#sheet');
  d.replaceChildren(h('div', { class: 'head' }, h('h1', { id: 'sheet-title' }, title), h('button', { onclick: close }, 'Close')), h('div', { class: 'stack' }, kids));
  if (!d.open) d.showModal(); d.scrollTop = 0;
}
function close() { $('#sheet').close(); render(); }
$('#sheet').addEventListener('close', () => render());
const field = (label, input, hint) => h('label', null, label, input, hint && h('small', null, hint));
const errorLine = () => h('p', { class: 'err', role: 'alert' });
const unit = () => me.unit || 'F';
const who = (s, id) => (id === me.dev ? 'You' : s.people[id] || 'Someone');
const by = (s, id) => (id === me.dev ? 'you' : who(s, id));
const ago = sec => (sec < 60 ? 'just now' : C.span(sec) + ' ago');
const tel = p => 'tel:' + String(p).replace(/[^\d+*#,]/g, '');
const localInput = t => { const d = new Date(t * 1000); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); };
function timeField(max = now()) {
  const i = h('input', { type: 'datetime-local', value: localInput(max), max: localInput(max + 60) });
  const start = i.value;
  i.read = () => { if (i.value === start) return now(); const t = Math.floor(new Date(i.value) / 1000); return Number.isFinite(t) && t <= now() + 60 ? t : null; };
  return i;
}

/* ---------- light outside the window ---------- */
const SKY = [[0, 28, 36, 78], [5, 45, 52, 104], [7, 226, 140, 116], [10, 247, 208, 120], [14, 250, 222, 140], [18, 232, 138, 100], [20, 104, 72, 126], [22, 36, 44, 90], [24, 28, 36, 78]];
function sky(t) {
  const d = new Date(t * 1000), x = d.getHours() + d.getMinutes() / 60; let i = 0; while (SKY[i + 1][0] < x) i++;
  const a = SKY[i], b = SKY[i + 1], f = (x - a[0]) / (b[0] - a[0]);
  return `rgb(${[1, 2, 3].map(k => Math.round(a[k] + (b[k] - a[k]) * f)).join(' ')})`;
}

/* ---------- main screen ---------- */
function render() {
  if (!me) return welcome();
  const s = state(), t = now(), name = s.settings.patient;
  document.title = name ? `${name}'s Nightstand` : 'Nightstand';
  const fever = C.activeFever(s, t), conflicts = C.findConflicts(s, t), last = [...s.log].reverse().find(e => e.k === 'temp');
  const kids = [h('header', null,
    h('div', null, h('h1', null, name ? `${name}'s Nightstand` : 'Nightstand'),
      h('p', { class: 'soft' }, last ? `Last temperature ${C.fmtTemp(last.f, unit())}, ${ago(t - last.t)}` : 'No temperature logged yet')),
    h('button', { onclick: setup }, 'Set up'))];

  if (fever) kids.push(h('section', { class: 'alert red', role: 'alert' },
    h('h2', null, `Fever: ${C.fmtTemp(fever.f, unit())} at ${C.when(fever.t, t)}`),
    h('p', null, `Call the care team now, even at night. A fever during chemo can be an emergency. This stays here until someone logs the call, even if the next reading is normal.`),
    h('button', { class: 'danger', onclick: () => callSheet() }, 'Call the care team')));
  for (const c of conflicts) kids.push(conflictCard(s, c, t));

  kids.push(coldCard(s, t));
  if (s.log.length) kids.push(chart(s, t));
  kids.push(freshCard(s, t));
  const meds = Object.values(s.meds).filter(m => !m.removed).sort((a, b) => a.n.localeCompare(b.n));
  kids.push(h('section', { class: 'stack' }, h('h2', null, 'Medicines'),
    meds.map(m => {
      const r = C.checkDose(s, m.id, t), prev = s.log.filter(e => e.k === 'med' && e.m === m.id).pop();
      return h('div', { class: 'med' }, h('div', null, h('strong', null, m.n), ' ', h('span', { class: 'soft' }, m.d),
        h('p', { class: r.ok ? 'small soft' : 'small wait' }, r.ok ? (prev ? `Last given ${C.when(prev.t, t)} by ${by(s, prev.w)}` : 'None logged yet') : waitText(s, r, t))),
        h('button', { onclick: () => give(m.id), 'aria-label': `Give ${m.n}` }, 'Give'));
    }),
    !meds.length && h('p', { class: 'soft' }, 'Add the medicines you give at home, and Nightstand will watch the timing across everyone\'s phones.'),
    h('button', { onclick: () => medSheet() }, 'Add a medicine')));

  kids.push(h('div', { class: 'logs' },
    h('button', { onclick: () => tempSheet() }, 'Temperature'), h('button', { onclick: symptomSheet }, 'Symptom'), h('button', { onclick: noteSheet }, 'Note')));

  kids.push(winterCard(s, t));
  if (s.log.length) kids.push(h('section', null, h('div', { class: 'between' }, h('h2', null, 'Everything logged'), h('button', { onclick: () => summarySheet() }, 'Visit summary')), timeline(s, t)));
  kids.push(h('p', { class: 'small soft' }, 'Nightstand keeps a record. It does not give medical advice or decide whether a dose is safe. For an emergency, call 911 or your local number.'),
    h('div', { class: 'dock' }, h('button', { class: 'primary', onclick: () => pass() }, 'Pass the log')));
  $('#app').replaceChildren(...kids.filter(Boolean));
}
function waitText(s, r, t) {
  const p = r.problems[0];
  if (p.type === 'gap') return `${p.med.n} given ${C.when(p.dose.t, t)} by ${by(s, p.dose.w)}. Interval ends ${C.when(r.nextAt, t)}`;
  if (p.type === 'total') return `${p.ing}: ${mgText(p.mg)} of ${mgText(p.cap)} in 24 hours.` + (p.until ? ` Room again ${C.when(p.until, t)}` : '');
  return `${p.count} of ${p.max} given in 24 hours. Next opens ${C.when(r.nextAt, t)}`;
}
function conflictCard(s, c, t) {
  const line = c.type === 'gap'
    ? [`${who(s, c.a.w)} gave ${c.ma.n} at ${C.when(c.a.t, t)}. ${who(s, c.b.w)} gave ${c.mb.n} at ${C.when(c.b.t, t)}, ${C.span(c.b.t - c.a.t)} later.`,
      c.ma.id === c.mb.id ? `The interval you entered is ${Math.max(c.ma.g, c.mb.g)} hours.` : `Both contain ${c.common.join(' and ')}.`]
    : c.type === 'total' ? [`${mgText(c.mg)} of ${c.ing} was given in 24 hours. The limit you entered is ${mgText(c.cap)}.`]
    : [`${c.count} doses of ${c.mb.n} in 24 hours. The limit you entered is ${c.mb.x}.`];
  return h('section', { class: 'alert amber', role: 'alert' }, h('h2', null, c.type === 'gap' ? 'Two doses overlapped' : 'Over the daily limit'),
    h('p', null, line.join(' ')), h('p', null, 'Hold the next dose and call the care team or a pharmacist. In the US, Poison Help is 1-800-222-1222.'),
    h('div', { class: 'row' }, h('button', { onclick: () => callSheet() }, 'See who to call'),
      h('button', { onclick: () => { record('ack', { a: c.key }); render(); toast('Marked as handled for everyone'); } }, 'We handled it')));
}
const mgText = n => (Math.round(n * 10) / 10).toLocaleString() + ' mg';
// Past 16 hours and next 8: the light outside, then how long each dose lasts.
function chart(s, t) {
  const from = t - 16 * C.HOUR, to = t + 8 * C.HOUR, pct = x => Math.min(100, Math.max(0, (x - from) / (to - from) * 100));
  const place = (el, a, b) => { el.style.left = pct(a) + '%'; if (b !== undefined) el.style.width = pct(b) - pct(a) + '%'; return el; };
  const sky24 = h('div', { class: 'strip', 'aria-hidden': 'true' });
  sky24.style.background = `linear-gradient(90deg,${Array.from({ length: 25 }, (_, k) => `${sky(from + k * C.HOUR)} ${(k / 24 * 100).toFixed(1)}%`).join(',')})`;
  for (const e of s.log.filter(x => x.t > from && x.t <= t + 60 && x.k !== 'med')) {
    const hot = e.k === 'temp' && C.isFever(s, e.f), dot = place(h('i', { class: hot ? 'hot' : '', title: `${C.when(e.t, t)}: ${label(e)}` }), e.t);
    dot.style.top = e.k === 'temp' ? '32%' : '68%'; sky24.append(dot);
  }
  sky24.append(place(h('b', { class: 'now' }), t));
  const groups = C.lanes(s, from, to), clash = groups.some(g => g.clashes.length);
  const body = groups.map(g => {
    const main = g.ings.find(x => s.caps.has(x)), tot = main && C.ingredientTotal(s, main, t);
    const words = g.rows.flatMap(r => r.bars.map(b => `${r.med.n} at ${C.when(b.d.t, t)}, wait ends ${C.when(b.to, t)}`)).join('; ');
    return h('div', { class: 'lane' },
      h('p', { class: 'small' }, h('strong', null, g.ings.join(' + ')), tot && h('span', { class: 'soft' }, ` ${tot.unknown ? 'at least ' : ''}${mgText(tot.mg)} of ${mgText(s.caps.get(main))} in 24 h`)),
      h('div', { class: 'rows', role: 'img', 'aria-label': `${words}.${g.clashes.length ? ' Doses overlap.' : ''}` },
        g.rows.map(r => h('div', { class: 'track' }, h('span', null, r.med.n), r.bars.map(b => place(h('div', { class: 'bar', title: `${r.med.n}, ${C.when(b.d.t, t)} by ${by(s, b.d.w)}. Wait ends ${C.when(b.to, t)}` }), b.from, b.to)))),
        g.clashes.map(c => place(h('div', { class: 'clash', title: `Overlap from ${C.when(c.from, t)} to ${C.when(c.to, t)}` }), c.from, c.to)),
        place(h('b', { class: 'now' }), t)));
  });
  const now = place(h('span', null, 'Now'), t);
  return h('section', { class: 'chart' }, h('h2', null, 'At a glance'), sky24,
    h('div', { class: 'ticks small soft' }, h('span', null, C.clock(from)), now, h('span', null, C.clock(to))), body,
    groups.length > 0 && h('p', { class: 'small soft key' }, h('span', null, h('i', { class: 'k1' }), 'Wait after a dose'), clash && h('span', null, h('i', { class: 'k2' }), 'Two doses overlap')));
}
function label(e) { return e.k === 'temp' ? C.fmtTemp(e.f, unit()) : e.k === 'sym' ? C.SYMPTOMS[e.s] : e.k === 'call' ? 'Called the care team' : 'Note'; }
function freshCard(s, t) {
  const list = C.freshness(s, me.dev, t); if (!list.length) return null;
  return h('section', { class: 'fresh' }, h('h2', null, 'How current is this?'), list.map(p => {
    const old = !p.t || t - p.t > 2 * C.HOUR;
    return h('p', null, h('i', { class: old ? 'stale' : 'ok', 'aria-hidden': 'true' }), h('span', null, h('strong', null, p.name), p.t ? `: you have their log up to ${C.when(p.t, t)}` + (old ? `, ${C.span(t - p.t)} ago` : '') : ': no log received yet'));
  }));
}
function describe(s, e) {
  if (e.k === 'temp') { const m = C.maskedBy(s, e), hot = C.isFever(s, e.f);
    return [h('span', { class: hot ? 'hot' : '' }, C.fmtTemp(e.f, unit()) + (hot ? ' fever' : '')), !hot && m && h('p', { class: 'small soft' }, `Taken ${C.span(e.t - m.t)} after ${s.meds[m.m].n}, which can hide a fever`)]; }
  if (e.k === 'med') { const m = s.meds[e.m]; return [`${m ? `${m.n} ${m.d}` : 'A medicine'}`, e.o && e.o.length > 0 && h('p', { class: 'small soft' }, 'Given after a timing warning')]; }
  if (e.k === 'sym') return [`${C.SYMPTOMS[e.s]}, ${C.LEVELS[e.l]}`];
  if (e.k === 'call') return ['Called the care team', e.x && h('p', null, e.x)];
  return [e.q && h('strong', null, 'Ask at the visit: '), e.x];
}
function entry(s, e, t, undo) {
  const bar = h('span', { 'aria-hidden': 'true' }); bar.style.background = sky(e.t);
  return h('li', null, bar, h('time', { datetime: new Date(e.t * 1000).toISOString() }, C.clock(e.t)),
    h('div', null, describe(s, e), h('p', { class: 'small soft' }, who(s, e.w), fresh.has(e.i) && [' · ', h('span', { class: 'new' }, 'new to you')])),
    undo ? h('button', { class: 'undo', 'aria-label': 'Remove this entry', onclick: () => removeSheet(s, e, t) }, 'Remove') : h('span'));
}
let showAll = false;
function timeline(s, t) {
  const list = [...s.log].reverse(), shown = showAll ? list : list.slice(0, 20), out = []; let day = '', ul;
  for (const e of shown) {
    const d = new Date(e.t * 1000).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
    if (d !== day) { day = d; ul = h('ul', { class: 'log' }); out.push(h('h3', { class: 'day' }, d), ul); }
    ul.append(entry(s, e, t, true));
  }
  if (list.length > shown.length) out.push(h('button', { onclick: () => { showAll = true; render(); } }, `Show ${list.length - shown.length} older entries`));
  return out;
}
function removeSheet(s, e, t) {
  sheet('Remove this entry?', h('ul', { class: 'log' }, entry(s, e, t)),
    h('p', null, e.k === 'med' ? 'Only remove a dose that was never given. It will stop counting toward the timing checks on every phone.' : 'It will disappear from every phone the next time you pass the log.'),
    h('button', { class: 'danger', onclick: () => { record('void', { r: e.i }); close(); } }, 'Remove entry'));
}

/* ---------- winter ---------- */
function coldCard(s, t) {
  const g = C.coldGuard(s, t); if (!g) return null;
  const name = s.settings.patient || 'them';
  if (!g.active) return h('section', { class: 'alert frost' }, h('h2', null, 'Cold may still hurt'),
    h('p', null, `The last treatment was ${g.day} days ago. The usual advice is to avoid cold for ${C.COLD_DAYS} days. Keep going if the care team said longer.`));
  return h('section', { class: 'alert frost' }, h('h2', null, `Keep ${name} away from cold`),
    h('p', null, 'Room-temperature food and drink only. Nothing cold to the touch. Outside: hat, gloves, and a scarf over the mouth and nose.'),
    h('details', { class: 'small' }, h('summary', null, g.day === null ? 'How long, and when to call' : `${g.day === 0 ? 'Treatment was today' : `Day ${g.day} of ${C.COLD_DAYS}`}. When to call`),
      h('p', null, `The usual advice is to avoid cold for ${C.COLD_DAYS} days after each dose, unless the care team said longer. ${g.day === null ? 'Add the last treatment date in Set up to count the days. ' : ''}Throat tightness, or trouble breathing or swallowing: call the care team right away. If they are struggling to breathe, call 911.`)));
}
function supplyText(m, x) {
  return x.short ? `${x.left} left. Could need up to ${x.need} by then` : `${x.left} left. Covers the most you could need (${x.need})`;
}
function winterCard(s, t) {
  const storm = C.activeStorm(s, t), flu = h('button', { onclick: fluSheet }, 'Near someone with flu');
  if (!storm) return h('section', { class: 'stack' }, h('h2', null, 'Winter'), h('div', { class: 'row' }, h('button', { onclick: stormSheet }, 'Plan for a storm'), flu));
  const meds = Object.values(s.meds).filter(m => !m.removed).map(m => [m, C.supply(s, m.id, t)]).sort((a, b) => (b[1]?.short || 0) - (a[1]?.short || 0));
  const some = meds.filter(([, x]) => x), low = some.filter(([, x]) => x.short), all = Object.keys(C.STORM_LIST), done = all.filter(k => C.isReady(s, k, t));
  return h('section', { class: 'chart' }, h('div', { class: 'between' }, h('h2', null, 'Storm plan'), h('span', { class: 'small soft' }, `until ${new Date(storm.until * 1000).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}`)),
    low.length > 0 && h('div', { class: 'alert amber' }, h('h2', null, `${low.map(([m]) => m.n).join(' and ')} may run out`), h('p', null, 'Ask the pharmacy or care team about a refill before travel gets harder.')),
    some.map(([m, x]) => h('p', { class: 'supply' }, h('strong', null, m.n), h('span', { class: x.short ? 'hot' : 'soft' }, supplyText(m, x)))),
    some.length < meds.length && h('p', { class: 'small soft' }, `Not counted: ${meds.filter(([, x]) => !x).map(([m]) => m.n).join(', ')}`),
    h('p', null, `${done.length} of ${all.length} things ready`),
    h('div', { class: 'row' }, h('button', { onclick: stormSheet }, 'Open the plan'), flu));
}
function stormSheet() {
  const s = state(), t = now(), storm = C.activeStorm(s, t), meds = Object.values(s.meds).filter(m => !m.removed), err = errorLine(); let days = null;
  const counts = meds.map(m => { const v = C.supply(s, m.id, t)?.left ?? ''; return [m, String(v), h('input', { type: 'number', min: 0, max: 1000, step: 1, inputmode: 'numeric', value: v })]; });
  sheet('Storm plan', h('p', null, 'Count what is in the house now. Every dose logged on any phone is taken off the count.'),
    choose(storm ? 'Change how long you might be stuck, from today' : 'How long might you be stuck at home?', [[1, '1 day'], [3, '3 days'], [5, '5 days'], [7, '7 days']], null, k => { days = k; }),
    counts.length > 0 ? counts.map(([m, , i]) => field(`Doses of ${m.n} left`, i, m.d ? `One dose is ${m.d}.` : undefined)) : h('p', { class: 'soft' }, 'Add your medicines first to count them here.'),
    err, h('button', { class: 'primary', onclick: () => {
      if (!days && !storm) return void (err.textContent = 'Choose how many days.');
      const bad = counts.find(([, , i]) => i.validity.badInput || (i.value !== '' && !(Number.isInteger(+i.value) && +i.value >= 0 && +i.value <= 1000)));
      if (bad) return void (err.textContent = `The count for ${bad[0].n} must be a whole number.`);
      if (days) record('set', { key: 'storm', v: days });
      for (const [m, was, i] of counts) if (i.value !== '' && i.value !== was) record('set', { key: 'left:' + m.id, v: +i.value });
      close();
    } }, 'Save plan'),
    h('hr'), h('h2', null, 'Before the roads close'), h('p', { class: 'hint' }, 'Ticks save right away, and everyone sees them after the next pass.'),
    Object.entries(C.STORM_LIST).map(([k, words]) => {
      const box = h('input', { type: 'checkbox' }), by1 = h('small'), show = () => { const r = C.isReady(state(), k, now()); box.checked = !!r; by1.textContent = r ? `Done by ${by(state(), r.w)}` : ''; };
      box.addEventListener('change', () => { record('set', { key: 'ready:' + k, v: box.checked ? 1 : 0 }); show(); }); show();
      return h('label', { class: 'check' }, box, h('span', null, words, by1));
    }),
    h('p', { class: 'small soft' }, 'Run a generator, grill or camp stove only outdoors, at least 20 feet from windows and doors.'),
    storm && h('button', { class: 'plain', onclick: () => { record('set', { key: 'storm', v: 0 }); close(); } }, 'The storm is over'));
}
function fluSheet() {
  const name = state().settings.patient || 'They';
  sheet('Near someone with flu', h('p', null, 'People in cancer treatment have a higher risk of serious flu. CDC says to ask the doctor about antiviral medicine after contact with someone who has or may have flu, if there was chemo or radiation in the past month.'),
    h('button', { class: 'primary', onclick: () => { if (record('note', { x: `${name} was near someone who has or may have flu.`, v: 1 })) callSheet('Ask about antiviral medicine now, before symptoms start.'); } }, 'Log it and see what to say'),
    h('button', { onclick: close }, 'Cancel'));
}

/* ---------- logging ---------- */
function give(id, skipTemp) {
  const s = state(), m = s.meds[id], t = now();
  if (!skipTemp && C.hidesFever(m) && !C.recentTemp(s, t))
    return sheet('Take a temperature first', h('p', null, `${m.n} can lower a fever and hide it. If there is a fever, the care team needs to know before it is given.`),
      h('button', { class: 'primary', onclick: () => tempSheet(id) }, 'Log a temperature'), h('button', { onclick: () => give(id, true) }, 'Continue without one'));
  const at = timeField(t), box = h('div', { class: 'stack' }), err = errorLine();
  const draw = () => {
    const when = at.read(); err.textContent = '';
    if (when === null) { box.replaceChildren(); err.textContent = 'Choose a time that is not in the future.'; return; }
    const st = state(), r = C.checkDose(st, id, when), fever = C.activeFever(st, t);
    const commit = () => {
      const time = at.read(), check = time !== null && C.checkDose(state(), id, time);
      if (!check) return draw();
      if (!check.ok && r.ok) return draw(); // something changed while this was open
      if (record('med', { m: id, ...(check.ok ? {} : { o: check.seen }) }, time)) { close(); toast(`${m.n} logged at ${C.clock(time)}`); }
    };
    box.replaceChildren(...[
      fever && C.hidesFever(m) && h('div', { class: 'alert red' }, h('h2', null, 'There is a fever and no call logged'), h('p', null, 'Talk to the care team before giving this.'), h('button', { class: 'danger', onclick: () => callSheet() }, 'Call the care team')),
      ...r.problems.map(p => h('div', { class: 'alert amber' }, h('h2', null, { gap: 'Too close to another dose', max: 'Daily limit reached', total: 'Over the daily amount' }[p.type]),
        h('p', null, p.type === 'total' ? `${mgText(p.mg)} of ${p.ing} is already logged in 24 hours, counting every product. This dose adds ${mgText(p.add)}. The limit you entered is ${mgText(p.cap)}.` : p.type === 'gap' ? `${who(st, p.dose.w)} gave ${p.med.n} at ${C.when(p.dose.t, t)}.` + (p.med.id === id ? '' : ` It also contains ${p.common.join(' and ')}.`) : `${p.count} doses in the past 24 hours. The limit you entered is ${p.max}.`))),
      !r.ok && h('p', null, (r.nextAt ? `By the limits you entered, the wait ends at ${C.when(r.nextAt, t)}. ` : '') + `If you are unsure, call before giving it.`),
      r.ok && h('p', { class: 'soft' }, 'No overlap with the doses on this phone.'),
      ...C.freshness(st, me.dev, t).filter(p => !p.t || t - p.t > C.HOUR).map(p => h('div', { class: 'alert amber' }, h('h2', null, `Check with ${p.name} first`),
        h('p', null, p.t ? `You have not received ${p.name}'s log since ${C.when(p.t, t)}. Anything given after that is not counted here.` : `You have never received ${p.name}'s log, so their doses are not counted here.`))),
      r.ok ? h('button', { class: 'primary', onclick: commit }, `Log ${m.n} as given`)
        : [h('button', { class: 'primary', onclick: close }, 'Do not give it'), h('button', { class: 'plain', onclick: commit }, 'It was given anyway. Log it')],
    ].flat().filter(Boolean));
  };
  at.addEventListener('input', draw); draw();
  sheet(`${m.n} ${m.d}`, field('Time given', at), err, box);
}
function tempSheet(thenGive) {
  const v = h('input', { class: 'big', inputmode: 'decimal', autocomplete: 'off', placeholder: unit() === 'C' ? '37.0' : '98.6', 'aria-label': `Temperature in degrees ${unit()}` });
  const at = timeField(), err = errorLine();
  sheet(`Temperature, °${unit()}`, v, field('Time taken', at), err, h('button', { class: 'primary', onclick: () => {
    const n = parseFloat(v.value.replace(',', '.')), f = unit() === 'C' ? C.toF(n) : n, t = at.read();
    if (!(f >= 90 && f <= 110)) return void (err.textContent = `Enter a reading in °${unit()}, like ${unit() === 'C' ? '37.0' : '98.6'}.`);
    if (t === null) return void (err.textContent = 'Choose a time that is not in the future.');
    const e = record('temp', { f }, t); if (!e) return;
    const s = state(); if (C.isFever(s, f) && C.activeFever(s, now())) callSheet(); else if (thenGive) give(thenGive); else close();
  } }, 'Save temperature'));
  v.focus();
}
function choose(legend, options, initial, onpick) {
  const set = h('fieldset', { class: 'chips' }, h('legend', null, legend));
  for (const [k, label] of options) set.append(h('button', { type: 'button', 'aria-pressed': String(k === initial), onclick: ev => { set.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b === ev.currentTarget))); onpick(k); } }, label));
  return set;
}
function symptomSheet() {
  let sym = null, lvl = 1; const err = errorLine(), at = timeField();
  sheet('Symptom', h('p', { class: 'alert red' }, 'Trouble breathing, chest pain, a seizure, or cannot be woken: call 911 now.'),
    choose('What is it?', Object.entries(C.SYMPTOMS), null, k => { sym = k; }), choose('How bad?', [[1, 'Mild'], [2, 'Moderate'], [3, 'Severe']], 1, k => { lvl = k; }),
    field('When', at), err, h('button', { class: 'primary', onclick: () => {
      if (!sym) return void (err.textContent = 'Choose a symptom.');
      const t = at.read(); if (t === null) return void (err.textContent = 'Choose a time that is not in the future.');
      if (!record('sym', { s: sym, l: lvl }, t)) return;
      if (C.CALL_SYMPTOMS.has(sym) || lvl === 3) callSheet(C.CALL_SYMPTOMS.has(sym) ? `${C.SYMPTOMS[sym]} can be a sign of infection during treatment. Take a temperature, and call the care team.` : 'A severe symptom is worth a call to the care team.');
      else close();
    } }, 'Save symptom'));
}
function noteSheet() {
  let q = 0; const x = h('textarea', { rows: 4, maxlength: 600, placeholder: 'Kept down half a bowl of soup. Prefers the blue blanket.' });
  sheet('Note', choose('Who is it for?', [[0, 'The next person'], [1, 'Ask at the visit']], 0, k => { q = k; }), field('What should they know?', x), h('button', { class: 'primary', onclick: () => { if (x.value.trim() && record('note', { x: x.value.trim(), ...(q ? { q: 1 } : {}) })) close(); } }, 'Save note')); x.focus();
}

/* ---------- appointments ---------- */
function summarySheet(days = 7) {
  const s = state(), t = now(), v = C.visitSummary(s, t, days), list = (title, rows) => rows.length > 0 && [h('h2', null, title), h('ul', null, rows.map(r => h('li', null, r)))];
  const report = () => h('div', { class: 'report stack' }, h('p', null, `${s.settings.patient || 'Patient'}, past ${days} days, as of ${new Date(t * 1000).toLocaleDateString([], { dateStyle: 'medium' })}. Recorded by family at home.`),
    list('Questions', v.questions.map(e => e.x)),
    list('Temperature', v.temps ? [`${v.temps} ${v.temps === 1 ? 'reading' : 'readings'}. Highest ${C.fmtTemp(v.high.f, unit())}, ${C.when(v.high.t, t)}`, ...v.fevers.map(e => `Fever: ${C.fmtTemp(e.f, unit())}, ${C.when(e.t, t)}`)] : []),
    list('Symptoms', v.symptoms.map(x => `${C.SYMPTOMS[x.s]}: ${x.count} ${x.count === 1 ? 'time' : 'times'}, worst ${C.LEVELS[x.worst]}, last ${C.when(x.last, t)}`)),
    list('Medicines given', v.meds.map(x => `${x.med.n} ${x.med.d}: ${x.count} ${x.count === 1 ? 'dose' : 'doses'}`)),
    list('Calls to the care team', v.calls.map(e => `${C.when(e.t, t)}${e.x ? ': ' + e.x : ''}`)), list('Notes', v.notes.map(e => `${C.when(e.t, t)}: ${e.x}`)),
    !v.temps && !v.meds.length && !v.symptoms.length && !v.questions.length && h('p', null, 'Nothing was logged in this time.'));
  sheet('Visit summary', choose('Cover the past', [[3, '3 days'], [7, '7 days'], [14, '14 days'], [30, '30 days']], days, k => summarySheet(k)), report(),
    h('button', { class: 'primary', onclick: () => { $('#print').replaceChildren(h('h1', null, 'Nightstand visit summary'), report()); window.print(); } }, 'Print or save as PDF'));
}

/* ---------- calling ---------- */
function callSheet(reason) {
  const s = state(), t = now(), phone = s.settings.phone, said = h('textarea', { rows: 2, maxlength: 600, placeholder: 'Nurse said go to the ER. Spoke with...' });
  const wasFever = C.activeFever(s, t);
  sheet('Call the care team', reason && h('p', null, reason),
    phone && tel(phone).length > 6 ? h('a', { class: 'btn danger', href: tel(phone) }, `Call ${phone}`)
      : h('p', { class: 'alert amber' }, 'No care team number is saved yet. Check the chemo wallet card or discharge papers, then add it in Set up.'),
    h('h2', null, 'Read this aloud'), h('div', { class: 'script' }, C.callScript(s, t, unit()).map(l => h('p', null, l))),
    h('p', { class: 'small soft' }, 'If you go to the emergency room, tell check-in right away that this is a cancer patient on chemotherapy. If you cannot reach anyone, or they get worse, call 911.'),
    h('hr'), field('After the call: what did they say?', said),
    h('button', { class: 'primary', onclick: () => { if (record('call', { x: said.value.trim() })) { close(); toast('Call logged'); } } }, wasFever ? 'We called. Log it' : 'Log the call'));
}

/* ---------- setup ---------- */
function setup() {
  const s = state(), g = s.settings, err = errorLine();
  const f = {
    patient: h('input', { value: g.patient || '', maxlength: 40, autocomplete: 'off' }), phone: h('input', { type: 'tel', value: g.phone || '', maxlength: 40 }),
    treatment: h('input', { value: g.treatment || '', maxlength: 80 }), last: h('input', { type: 'date', value: g.last || '' }),
    you: h('input', { value: s.people[me.dev] || '', maxlength: 30 }), fever: h('input', { inputmode: 'decimal', value: unit() === 'C' ? C.toC(g.fever).toFixed(1) : g.fever.toFixed(1) }),
  };
  let u = unit(), avoid = g.avoidcold || 0; const shownFever = f.fever.value;
  const meds = Object.values(s.meds).filter(m => !m.removed);
  const caps = [...new Set(meds.flatMap(m => m.a.filter(a => C.amountOf(m, a))))].map(a => [a, h('input', { inputmode: 'numeric', value: s.caps.get(a) || '' })]);
  sheet('Set up', field('Who are you caring for?', f.patient, 'A first name or nickname is enough.'), field('Care team number, day and night', f.phone),
    field('Treatment', f.treatment, 'As you would say it to a nurse. Optional.'), field('Last treatment date', f.last),
    choose('Did the care team say to avoid cold after treatment?', [[0, 'No'], [1, 'Yes']], avoid, k => { avoid = k; }), h('p', { class: 'hint' }, 'Common with oxaliplatin. Every caregiver will see a reminder.'),
    field(`Call the team at (°${u})`, f.fever, 'CDC advice during chemo is 100.4 °F (38 °C). Change it only if your care team gave you a different number.'),
    field('Your name', f.you), choose('Show temperatures in', [['F', '°F'], ['C', '°C']], u, k => { u = k; }),
    caps.length > 0 && [h('hr'), h('h2', null, 'Most in 24 hours'), h('p', { class: 'hint' }, 'Only if the care team gave you a number. Nightstand adds up every product that contains it.'), caps.map(([a, i]) => field(`${a}, mg`, i))], err,
    h('button', { class: 'primary', onclick: () => {
      const n = parseFloat(f.fever.value.replace(',', '.')), fv = f.fever.value === shownFever ? g.fever : unit() === 'C' ? C.toF(n) : n;
      if (!(fv >= 99 && fv <= 101)) return void (err.textContent = 'The fever number must be between 99 and 101 °F (37.3 to 38.3 °C).');
      if (!f.patient.value.trim() || !f.you.value.trim()) return void (err.textContent = 'Add both names.');
      const capVals = caps.map(([a, i]) => [a, i.value.trim() === '' ? 0 : Number(i.value.replace(/,/g, ''))]);
      if (capVals.some(([, n]) => !(n >= 0 && n <= 1e5))) return void (err.textContent = 'The most in 24 hours must be a number of milligrams, or blank.');
      for (const [a, n] of capVals) if (n !== (s.caps.get(a) || 0)) record('set', { key: 'cap:' + a, v: n });
      for (const k of ['patient', 'phone', 'treatment', 'last']) if (f[k].value.trim() !== (g[k] || '')) record('set', { key: k, v: f[k].value.trim() });
      if (avoid !== (g.avoidcold || 0)) record('set', { key: 'avoidcold', v: avoid });
      if (fv !== g.fever) record('set', { key: 'fever', v: fv });
      if (f.you.value.trim() !== s.people[me.dev]) record('set', { key: 'who:' + me.dev, v: f.you.value.trim() });
      me.unit = u; save(); close();
    } }, 'Save'),
    meds.length > 0 && [h('hr'), h('h2', null, 'Medicines'), meds.map(m => h('div', { class: 'med' }, h('span', null, `${m.n} ${m.d}`), h('button', { onclick: () => medSheet(m) }, 'Edit')))],
    h('hr'), h('p', { class: 'small soft' }, 'The log is stored on this phone without a password, so keep your screen lock on. Passed logs are encrypted.'),
    h('button', { class: 'plain', onclick: eraseSheet }, 'Erase this phone\'s log'));
}
function eraseSheet() {
  sheet('Erase the log on this phone?', h('p', null, 'This cannot be undone. Other phones keep their copies. If nobody else has this log, it will be gone.'),
    h('button', { class: 'danger', onclick: () => { localStorage.removeItem(KEY); me = null; close(); } }, 'Erase it'));
}
function medSheet(m) {
  const n = h('input', { value: m?.n || '', maxlength: 60, autocomplete: 'off' }), d = h('input', { value: m?.d || '', maxlength: 60, placeholder: '650 mg' });
  const g = h('input', { type: 'number', min: 0, max: 168, step: 'any', inputmode: 'decimal', value: m ? m.g : '' }), x = h('input', { type: 'number', min: 0, max: 48, step: 1, inputmode: 'numeric', value: m?.x || '' });
  const a = h('input', { value: m ? C.listIngredients(m) : '', autocomplete: 'off', placeholder: 'acetaminophen 650 mg' }), err = errorLine(); let typed = !!m;
  a.addEventListener('input', () => { typed = true; }); n.addEventListener('input', () => { if (!typed) a.value = C.guessIngredients(n.value).join(', '); });
  sheet(m ? 'Edit medicine' : 'Add a medicine', h('p', null, 'Copy these from the label or the care team\'s instructions. Nightstand only checks what you enter.'),
    field('Name', n), field('Dose', d), field('Hours between doses', g), field('Most doses in 24 hours', x, 'Leave blank if none is given.'),
    field('Active ingredients', a, 'Copy from the label, with the milligrams in one full dose if listed. This is how Nightstand spots the same drug in two products.'), err,
    h('button', { class: 'primary', onclick: () => {
      const gap = parseFloat(g.value), max = x.value.trim() === '' ? 0 : Number(x.value), { a: ing, q } = C.parseAmounts(a.value);
      if (!n.value.trim()) return void (err.textContent = 'Add the name.');
      if (!(gap > 0 && gap <= 168)) return void (err.textContent = 'Add the hours between doses.');
      if (!Number.isInteger(max) || max < 0 || max > 48) return void (err.textContent = 'The daily limit must be a whole number.');
      if (!ing.length) return void (err.textContent = 'Add the active ingredient from the label.');
      if (record('set', { key: 'med:' + (m ? m.id : T.newId(me.dev)), v: { n: n.value.trim(), d: d.value.trim(), g: gap, x: max, a: ing, q } })) close();
    } }, 'Save medicine'),
    m && h('p', { class: 'small soft' }, 'Changes apply to past doses too. If the prescription changed, stop this one and add a new medicine.'),
    m && h('button', { class: 'plain', onclick: () => { record('set', { key: 'med:' + m.id, v: null }); close(); } }, 'Stop using this medicine'));
}

/* ---------- passing the log ---------- */
const appUrl = () => location.origin + location.pathname;
async function pass(invite = false) {
  const t = now(), s = state();
  if (!s.settings.patient) return setup();
  sheet(invite ? 'Invite a caregiver' : 'Pass the log', h('p', null, 'Sealing the log...'));
  record('pass', {}, t); // tells the receiver how current this copy is
  let link, small, qrLink;
  try {
    const wrap = x => (invite ? T.inviteLink(appUrl(), x, me.key) : T.updateLink(appUrl(), x));
    const full = await T.pack(me.events, me.key, { now: t });
    small = await T.pack(me.events, me.key, { now: t, maxChars: 1150 - wrap('').length });
    link = wrap(full.text); qrLink = small.text && wrap(small.text);
  } catch (e) { console.error(e); return sheet('Pass the log', h('p', { class: 'err' }, 'This browser could not seal the log. Update it, or open Nightstand in a current Safari, Chrome or Firefox.')); }
  const copy = async () => { try { await navigator.clipboard.writeText(link); toast('Link copied'); } catch { const i = h('textarea', { rows: 3, readonly: true }); i.value = link; $('#sheet .stack').append(field('Copy this link', i)); i.select(); } };
  const share = async () => { try { await navigator.share({ title: 'Nightstand', text: invite ? 'Join our care log' : 'Care log update', url: link }); } catch (e) { if (e.name !== 'AbortError') copy(); } };
  let code = null; if (qrLink) { try { code = qrCanvas(qrLink); } catch (e) { console.error(e); } }
  sheet(invite ? 'Invite a caregiver' : 'Pass the log',
    DEMO && h('button', { class: 'primary', onclick: () => { parent.postMessage({ type: 'nightstand-pass', link }, location.origin); close(); toast('Sent to the other phone'); } }, 'Send to the other phone'),
    h('p', null, invite ? 'In person: they point their camera at this code. It carries the key to your log, so only show it to someone you trust.' : 'In person: they point their camera at this code. Then have them pass theirs back, so both phones match.'),
    code || h('p', { class: 'soft' }, 'There is too much setup information for a code. Use the link instead.'),
    code && small.left > 0 && h('p', { class: 'small soft' }, `The code holds the newest entries. The link includes ${small.left} more.`),
    h('div', { class: 'row' }, navigator.share && h('button', { onclick: share }, 'Send link'), h('button', { onclick: copy }, 'Copy link')),
    h('p', { class: 'small soft' }, invite ? 'Anyone who gets this invite can read the log and every later update. A code in person is safer than a message.' : 'Only phones you have invited can open this. It holds the past 14 days.'),
    h('hr'), invite ? h('button', { onclick: () => pass() }, 'They already joined. Pass an update')
      : [h('button', { onclick: () => pass(true) }, 'Invite someone new'), h('button', { onclick: receiveSheet }, 'I was sent a link')]);
}
function qrCanvas(text) {
  const m = encodeQR(text), n = m.length + 8, k = 6, c = h('canvas', { class: 'qr', width: n * k, height: n * k, role: 'img', 'aria-label': 'Code to scan with another phone' }), x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, n * k, n * k); x.fillStyle = '#000';
  m.forEach((r, i) => r.forEach((d, j) => { if (d) x.fillRect((j + 4) * k, (i + 4) * k, k, k); }));
  return c;
}
function receiveSheet() {
  const x = h('textarea', { rows: 4, placeholder: 'Paste the link here' }), err = errorLine();
  sheet('Open a link', field('The link you were sent', x), err, h('button', { class: 'primary', onclick: async () => { if (!await receive(x.value)) err.textContent = 'That does not look like a Nightstand link. Copy the whole message and try again.'; } }, 'Open'));
}
async function receive(text) {
  const p = T.readLink(text); if (!p) return false;
  if (p.kind === 'update' && !me) { sheet('You need an invite first', h('p', null, 'This is an update to a log this phone has not joined. Ask the sender to choose "Invite someone new" and show you that code.')); return true; }
  let incoming;
  try { incoming = await T.open(p.text, p.key || me.key); }
  catch { sheet('This log could not be opened', h('p', null, me ? 'It may be from a different family log, or the link was cut off. Ask them to pass it again.' : 'The invite is incomplete. Ask them to show it again.')); return true; }
  if (p.kind === 'invite' && (!me || me.key !== p.key)) { joinSheet(p.key, incoming); return true; }
  absorb(incoming); return true;
}
function absorb(incoming) {
  const disk = load(); if (disk && disk.key === me.key) me.events = C.merge(me.events, disk.events);
  const had = new Set(me.events.map(e => e.i)); me.events = C.merge(me.events, incoming); if (!save()) return;
  const s = state(), t = now(), added = s.log.filter(e => !had.has(e.i)); fresh = new Set(added.map(e => e.i));
  const conflicts = C.findConflicts(s, t), fever = C.activeFever(s, t);
  sheet(added.length ? `${added.length} new ${added.length === 1 ? 'entry' : 'entries'}` : 'You are up to date',
    fever && h('div', { class: 'alert red' }, h('h2', null, `Fever: ${C.fmtTemp(fever.f, unit())}, no call logged`), h('button', { class: 'danger', onclick: () => callSheet() }, 'Call the care team')),
    conflicts.map(c => conflictCard(s, c, t)),
    added.length ? h('ul', { class: 'log' }, [...added].reverse().slice(0, 40).map(e => entry(s, e, t))) : h('p', null, 'Everything they logged is already on this phone.'),
    h('button', { class: 'primary', onclick: () => pass() }, 'Pass yours back'), h('button', { onclick: close }, 'Done'));
}

/* ---------- first run ---------- */
const device = () => T.newId('').slice(0, 5);
function joinSheet(key, incoming) {
  const s = C.fold(incoming), name = h('input', { maxlength: 30, autocomplete: 'given-name' }), err = errorLine(), label = s.settings.patient || 'this person';
  sheet(`Join the log for ${label}?`, me && h('p', { class: 'alert amber' }, 'This phone already holds a different log. Joining replaces it on this phone.'),
    field('Your name', name, 'Shown next to what you log.'), err, h('button', { class: me ? 'danger' : 'primary', onclick: () => {
      if (!name.value.trim()) return void (err.textContent = 'Add your name.');
      me = { v: 1, key, dev: device(), unit: 'F', events: [] }; record('set', { key: 'who:' + me.dev, v: name.value.trim() }); keep(); absorb(incoming);
    } }, me ? 'Replace and join' : 'Join'));
}
function keep() { navigator.storage?.persist?.().catch(() => {}); }
function welcome() {
  document.title = 'Nightstand';
  $('#app').replaceChildren(h('div', { class: 'lamp' }, h('img', { src: 'icon.svg', alt: '' })),
    h('div', { class: 'stack' }, h('h1', null, 'One care log for everyone taking turns'),
      h('p', null, 'For families caring for someone in cancer treatment at home. Log doses, temperatures and symptoms, then pass the log to whoever is up next. It keeps working when a winter storm takes out the signal.')),
    h('div', { class: 'stack' }, h('button', { class: 'primary', onclick: () => {
      me = { v: 1, key: T.newKey(), dev: device(), unit: 'F', events: [] }; if (save()) { keep(); render(); setup(); }
    } }, 'Start a log'), h('button', { onclick: receiveSheet }, 'I was sent an invite'), h('a', { class: 'btn', href: 'demo.html' }, 'See it on two phones')),
    h('p', { class: 'small soft' }, 'Nightstand keeps a record. It does not give medical advice. For an emergency, call 911 or your local number.'));
}

/* ---------- start ---------- */
async function readHash() {
  const link = location.href; if (!/#[ju]=/.test(link)) return;
  history.replaceState(null, '', location.pathname + location.search); // keep the key out of history
  await receive(link);
}
addEventListener('hashchange', readHash);
addEventListener('storage', e => { if (e.key === KEY) { me = load(); if (!$('#sheet').open) render(); } });
if (DEMO) addEventListener('message', e => { if (e.source === parent && e.origin === location.origin && e.data?.type === 'nightstand-receive') receive(e.data.link); });
render(); readHash();
setInterval(() => { if (!$('#sheet').open && !document.hidden) render(); }, 30000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('#sheet').open) render(); });
if ('serviceWorker' in navigator && location.hostname !== 'localhost') navigator.serviceWorker.register('sw.js').catch(() => {});
