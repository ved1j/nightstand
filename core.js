// Nightstand core: the care log and every safety rule. Pure functions, no DOM, no network.
//
// The log is a grow-only set of events. Two phones merge by taking the union, so
// merging is commutative, associative and idempotent: order never matters and
// nothing a caregiver recorded offline can be lost. Edits are events too
// ("void" hides an entry, "set" is last-writer-wins by Lamport clock).

export const HOUR = 3600;
export const DAY = 24 * HOUR;
export const DEFAULT_FEVER_F = 100.4; // CDC: call right away at 100.4 F (38 C) or higher during chemo

export const SYMPTOMS = {
  chills: 'Chills', nausea: 'Nausea', vomit: 'Vomiting', diarrhea: 'Diarrhea', pain: 'Pain',
  mouth: 'Mouth sores', cough: 'Cough or sore throat', rash: 'Rash', urine: 'Painful or bloody urine',
  line: 'Redness at port or line', tired: 'Fatigue', numb: 'Tingling or pain from cold',
};
// Signs of infection NCI lists as reasons to call the care team during treatment.
export const CALL_SYMPTOMS = new Set(['chills', 'diarrhea', 'mouth', 'cough', 'rash', 'urine', 'line']);
// What to have done before the roads close. Shared, so two people do not both assume.
export const STORM_LIST = {
  team: 'Asked the care team what to do if we cannot travel', power: 'Phones and a power bank are charged',
  fridge: 'Asked how to store refrigerated medicines without power', warm: 'Blankets, warm layers and room-temperature drinks are out',
  co: 'Carbon monoxide alarm works on batteries', log: 'Everyone has the latest log',
};
export const LEVELS = ['', 'mild', 'moderate', 'severe'];

const KNOWN = [
  [/tylenol|acetaminophen|paracetamol|panadol/i, ['acetaminophen']],
  [/percocet|endocet/i, ['oxycodone', 'acetaminophen']],
  [/norco|vicodin/i, ['hydrocodone', 'acetaminophen']],
  [/nyquil/i, ['acetaminophen', 'dextromethorphan', 'doxylamine']],
  [/dayquil/i, ['acetaminophen', 'dextromethorphan', 'phenylephrine']],
  [/excedrin/i, ['acetaminophen', 'aspirin', 'caffeine']],
  [/advil|motrin|ibuprofen/i, ['ibuprofen']],
  [/aleve|naproxen/i, ['naproxen']],
  [/aspirin/i, ['aspirin']],
  [/zofran|ondansetron/i, ['ondansetron']],
  [/compazine|prochlorperazine/i, ['prochlorperazine']],
  [/imodium|loperamide/i, ['loperamide']],
  [/benadryl|diphenhydramine/i, ['diphenhydramine']],
  [/oxycodone/i, ['oxycodone']],
];
const ALIASES = { paracetamol: 'acetaminophen', apap: 'acetaminophen' };
export const FEVER_HIDERS = new Set(['acetaminophen', 'ibuprofen', 'aspirin', 'naproxen']);

export function guessIngredients(name) {
  const out = new Set();
  for (const [re, list] of KNOWN) if (re.test(name)) list.forEach(x => out.add(x));
  return [...out];
}
// "Acetaminophen 1,000 mg, doxylamine 12.5" -> names in a, milligrams per dose in q (0 = not given).
export function parseAmounts(text) {
  const a = [], q = [];
  for (const part of String(text).toLowerCase().replace(/(\d),(\d{3})\b/g, '$1$2').split(/[,;+]/)) {
    const m = /^(.*?)\s+(\d+(?:\.\d+)?)\s*(mg|mcg|g)?$/.exec(part.trim());
    const raw = (m ? m[1] : part).trim(), name = ALIASES[raw] || raw;
    if (!name || a.includes(name) || a.length === 8) continue;
    a.push(name); q.push(m ? Number(m[2]) * (m[3] === 'g' ? 1000 : m[3] === 'mcg' ? 0.001 : 1) : 0);
  }
  return { a, q };
}
export const parseIngredients = text => parseAmounts(text).a;
export const amountOf = (med, ing) => { const i = med.a.indexOf(ing); return i < 0 || !med.q ? 0 : med.q[i] || 0; };
export const listIngredients = med => med.a.map(n => (amountOf(med, n) ? `${n} ${amountOf(med, n)} mg` : n)).join(', ');

/* ---------- events ---------- */
const str = (v, max) => typeof v === 'string' && v.length <= max;
const num = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
const ids = v => Array.isArray(v) && v.length <= 60 && v.every(x => str(x, 24));
const validMed = m => m === null || (!!m && typeof m === 'object' && str(m.n, 60) && m.n.length > 0 &&
  str(m.d, 60) && num(m.g, 0, 168) && num(m.x, 0, 48) && Array.isArray(m.a) && m.a.length <= 8 && m.a.every(a => str(a, 40)) &&
  (m.q === undefined || (Array.isArray(m.q) && m.q.length === m.a.length && m.q.every(x => num(x, 0, 1e5)))));

export function validEvent(e) {
  if (!e || typeof e !== 'object') return false;
  if (!str(e.i, 24) || !e.i || !Number.isSafeInteger(e.c) || !num(e.c, 0, 1e9) || !num(e.t, 1.5e9, 5e9) || !str(e.w, 12)) return false;
  switch (e.k) {
    case 'temp': return num(e.f, 80, 115);
    case 'med': return str(e.m, 24) && (e.o === undefined || ids(e.o));
    case 'sym': return Object.hasOwn(SYMPTOMS, e.s) && Number.isInteger(e.l) && num(e.l, 1, 3);
    case 'note': return str(e.x, 600) && (e.q === undefined || e.q === 1) && (e.v === undefined || e.v === 1);
    case 'pass': return true;
    case 'call': return str(e.x, 600);
    case 'void': return str(e.r, 24);
    case 'ack': return str(e.a, 2000);
    case 'set':
      if (!str(e.key, 48)) return false;
      if (e.key.startsWith('cap:')) return num(e.v, 0, 1e5);
      if (e.key.startsWith('left:')) return num(e.v, 0, 1000);
      if (e.key.startsWith('ready:')) return Object.hasOwn(STORM_LIST, e.key.slice(6)) && (e.v === 0 || e.v === 1);
      if (e.key === 'storm') return num(e.v, 0, 14);
      if (e.key === 'avoidcold') return e.v === 0 || e.v === 1;
      if (e.key.startsWith('med:')) return validMed(e.v);
      if (e.key.startsWith('who:')) return str(e.v, 40);
      if (e.key === 'fever') return num(e.v, 99, 101);
      return ['patient', 'phone', 'treatment', 'last'].includes(e.key) && str(e.v, 80);
    default: return false;
  }
}

export function merge(a, b) {
  const map = new Map();
  for (const e of [...a, ...b]) {
    if (!validEvent(e)) continue;
    const old = map.get(e.i);
    if (!old || JSON.stringify(e) < JSON.stringify(old)) map.set(e.i, e);
  }
  return [...map.values()].sort((x, y) => (x.i < y.i ? -1 : 1));
}
export const nextClock = events => events.reduce((m, e) => Math.max(m, e.c), 0) + 1;

export function fold(events) {
  const winners = new Map(), voided = new Set(), acked = new Set();
  for (const e of events) {
    if (e.k === 'void') voided.add(e.r);
    if (e.k === 'ack') acked.add(e.a);
    if (e.k === 'set') {
      const w = winners.get(e.key);
      if (!w || e.c > w.c || (e.c === w.c && e.i > w.i)) winners.set(e.key, e);
    }
  }
  const settings = { fever: DEFAULT_FEVER_F }, meds = {}, people = {}, caps = new Map(), heard = new Map(), counted = new Map(), ready = new Map();
  let storm = null;
  for (const e of events) if (e.k === 'pass' && e.t > (heard.get(e.w) || 0)) heard.set(e.w, e.t);
  for (const [key, e] of winners) {
    // Removed medicines stay resolvable so old doses still have a name and still count.
    if (key.startsWith('med:')) {
      if (e.v) meds[key.slice(4)] = { id: key.slice(4), ...e.v };
      else {
        const last = events.filter(x => x.k === 'set' && x.key === key && x.v).sort((p, q) => q.c - p.c || (q.i < p.i ? -1 : 1))[0];
        if (last) meds[key.slice(4)] = { id: key.slice(4), ...last.v, removed: true };
      }
    } else if (key.startsWith('who:')) people[key.slice(4)] = e.v;
    else if (key.startsWith('cap:')) { if (e.v > 0) caps.set(key.slice(4), e.v); }
    else if (key.startsWith('left:')) counted.set(key.slice(5), { n: e.v, t: e.t, w: e.w });
    else if (key.startsWith('ready:')) { if (e.v) ready.set(key.slice(6), { t: e.t, w: e.w }); }
    else if (key === 'storm') { if (e.v > 0) storm = { days: e.v, until: e.t + e.v * DAY }; }
    else settings[key] = e.v;
  }
  const log = events.filter(e => ['temp', 'med', 'sym', 'note', 'call'].includes(e.k) && !voided.has(e.i))
    .sort((a, b) => a.t - b.t || (a.i < b.i ? -1 : 1));
  return { settings, meds, people, caps, heard, counted, ready, storm, log, acked, winners: [...winners.values()] };
}

/* ---------- winter ---------- */
export const COLD_DAYS = 5; // MedlinePlus, oxaliplatin: avoid cold for five days after each dose
// null: nobody was told to avoid cold. day is null when no treatment date is set.
export function coldGuard(state, now) {
  if (!state.settings.avoidcold) return null;
  const day = daysSince(state.settings.last, now);
  return { day, active: day === null || day <= COLD_DAYS };
}
export const activeStorm = (state, now) => (state.storm && now < state.storm.until ? state.storm : null);
// Preparations go stale, so a tick only counts for a week.
export const isReady = (state, key, now) => { const r = state.ready.get(key); return r && now - r.t < 7 * DAY ? r : null; };

// Doses left: the last count, minus every dose any phone logged since. The need
// assumes the most the label allows, so it errs toward asking for a refill early.
export function supply(state, medId, now) {
  const med = state.meds[medId], c = state.counted.get(medId), storm = activeStorm(state, now);
  if (!med || !c) return null;
  const used = state.log.filter(e => e.k === 'med' && e.m === medId && e.t > c.t && e.t <= now + 60).length;
  const left = Math.max(0, c.n - used), byGap = med.g > 0 ? 24 / med.g : Infinity, perDay = Math.min(med.x || Infinity, byGap);
  if (!Number.isFinite(perDay)) return { left, need: 0, short: 0, perDay: 0 };
  const need = storm ? Math.ceil(perDay * (storm.until - now) / DAY) : 0;
  return { left, need, short: Math.max(0, need - left), perDay };
}
export const recentFlu = (state, now) => [...state.log].reverse().find(e => e.k === 'note' && e.v && e.t <= now + 60 && now - e.t < 7 * DAY) || null;

/* ---------- medicine rules ---------- */
const shares = (a, b) => !!a && !!b && (a.id === b.id ? [a.n] : a.a.filter(x => b.a.includes(x)));
const overlap = (a, b) => { const s = shares(a, b); return s && s.length ? s : null; };
const doses = s => s.log.filter(e => e.k === 'med' && s.meds[e.m]);

// Milligrams of one ingredient logged in the 24 hours up to and including t.
export function ingredientTotal(state, ing, t) {
  const list = doses(state).filter(d => d.t > t - DAY && d.t <= t && state.meds[d.m].a.includes(ing));
  return { mg: list.reduce((n, d) => n + amountOf(state.meds[d.m], ing), 0), unknown: list.filter(d => !amountOf(state.meds[d.m], ing)).length, list };
}

// Who else is helping, and how recent our copy of their log is. An old copy is the
// one danger the dose checks cannot see, so the interface says it out loud.
export function freshness(state, me, now) {
  return Object.keys(state.people).filter(w => w !== me).map(w => ({ w, name: state.people[w], t: state.heard.get(w) || 0 }))
    .filter(p => !p.t || now - p.t < 7 * DAY).sort((a, b) => a.t - b.t);
}

// Returns facts about the limits the family entered. It never says a dose is "safe".
export function checkDose(state, medId, now) {
  const med = state.meds[medId], problems = [], seen = [];
  let nextAt = 0;
  if (!med) return { ok: false, problems: [{ type: 'unknown' }], seen, nextAt };
  for (const d of doses(state)) {
    const other = state.meds[d.m], common = overlap(med, other);
    if (!common) continue;
    if (Math.abs(now - d.t) < DAY) seen.push(d.i);
    const gap = Math.max(med.g, other.g) * HOUR;
    if (Math.abs(now - d.t) < gap) {
      problems.push({ type: 'gap', dose: d, med: other, common, until: d.t + gap });
      nextAt = Math.max(nextAt, d.t + gap);
    }
  }
  if (med.x > 0) {
    const same = doses(state).filter(d => d.m === medId && d.t > now - DAY && d.t <= now);
    if (same.length >= med.x) {
      const until = same[same.length - med.x].t + DAY;
      problems.push({ type: 'max', count: same.length, max: med.x, until });
      nextAt = Math.max(nextAt, until);
    }
  }
  for (const ing of med.a) {
    const cap = state.caps.get(ing), add = amountOf(med, ing);
    if (!cap || !add) continue;
    const { mg, list } = ingredientTotal(state, ing, now);
    if (mg + add <= cap) continue;
    let left = mg, until = 0;
    for (const d of list) { left -= amountOf(state.meds[d.m], ing); if (left + add <= cap) { until = d.t + DAY; break; } }
    problems.push({ type: 'total', ing, mg, add, cap, until });
    nextAt = Math.max(nextAt, until);
  }
  problems.sort((a, b) => b.until - a.until); // the one that decides the wait comes first
  return { ok: problems.length === 0, problems, seen, nextAt };
}

// Finds overlaps nobody was warned about, typically because two phones were apart.
export function findConflicts(state, now, window = 2 * DAY) {
  const list = doses(state), out = [];
  const knew = (e, id) => Array.isArray(e.o) && e.o.includes(id);
  for (let j = 0; j < list.length; j++) {
    const b = list[j], mb = state.meds[b.m];
    if (b.t < now - window) continue;
    for (let i = 0; i < j; i++) {
      const a = list[i], ma = state.meds[a.m], common = overlap(ma, mb);
      if (!common || b.t - a.t >= Math.max(ma.g, mb.g) * HOUR || knew(b, a.i) || knew(a, b.i)) continue;
      out.push({ type: 'gap', key: 'g:' + [a.i, b.i].sort().join('+'), a, b, ma, mb, common });
    }
    if (mb.x > 0) {
      const win = list.filter(d => d.m === b.m && d.t > b.t - DAY && (d.t < b.t || (d.t === b.t && list.indexOf(d) <= j)));
      const rest = win.filter(d => d.i !== b.i);
      if (win.length > mb.x && !rest.every(d => knew(b, d.i)))
        out.push({ type: 'max', key: 'm:' + win.map(d => d.i).sort().join('+'), b, mb, count: win.length });
    }
    for (const ing of mb.a) {
      const cap = state.caps.get(ing); if (!cap || !amountOf(mb, ing)) continue;
      const win = list.filter((d, i) => i <= j && d.t > b.t - DAY && amountOf(state.meds[d.m], ing));
      const mg = win.reduce((n, d) => n + amountOf(state.meds[d.m], ing), 0);
      if (win.length > 1 && mg > cap && !win.every(d => d.i === b.i || knew(b, d.i)))
        out.push({ type: 'total', key: 't:' + ing + ':' + win.map(d => d.i).sort().join('+'), b, mb, ing, mg, cap });
    }
  }
  return out.filter(c => !state.acked.has(c.key));
}

// Waiting periods grouped by ingredient for the chart. Ingredients that always
// appear together share a lane, and each product gets its own row.
export function lanes(state, from, to) {
  const groups = new Map();
  for (const ing of new Set(doses(state).flatMap(d => state.meds[d.m].a))) {
    const list = doses(state).filter(d => state.meds[d.m].a.includes(ing) && d.t < to && d.t + state.meds[d.m].g * HOUR > from);
    if (!list.length) continue;
    const key = list.map(d => d.i).join('+'), g = groups.get(key);
    if (g) { g.ings.push(ing); continue; }
    const rows = new Map(), clashes = [];
    list.forEach((d, j) => {
      const med = state.meds[d.m]; if (!rows.has(med.id)) rows.set(med.id, { med, bars: [] });
      rows.get(med.id).bars.push({ d, from: d.t, to: d.t + med.g * HOUR });
      for (let i = 0; i < j; i++) {
        const end = list[i].t + Math.max(med.g, state.meds[list[i].m].g) * HOUR;
        if (d.t < end) clashes.push({ from: d.t, to: end });
      }
    });
    groups.set(key, { ings: [ing], rows: [...rows.values()], clashes });
  }
  const ends = g => Math.max(...g.rows.flatMap(r => r.bars.map(b => b.to)));
  return [...groups.values()].sort((a, b) => (b.clashes.length > 0) - (a.clashes.length > 0) || ends(b) - ends(a));
}

// A plain record of the past days to take to an appointment.
export function visitSummary(state, now, days) {
  const list = state.log.filter(e => e.t > now - days * DAY && e.t <= now + 60), of = k => list.filter(e => e.k === k);
  const temps = of('temp'), count = new Map(), sym = new Map();
  for (const e of of('med')) if (state.meds[e.m]) count.set(e.m, (count.get(e.m) || 0) + 1);
  for (const e of of('sym')) { const s = sym.get(e.s) || { s: e.s, count: 0, worst: 0 }; s.count++; s.worst = Math.max(s.worst, e.l); s.last = e.t; sym.set(e.s, s); }
  return {
    temps: temps.length, high: temps.reduce((a, b) => (!a || b.f > a.f ? b : a), null), fevers: temps.filter(e => isFever(state, e.f)),
    meds: [...count].map(([id, n]) => ({ med: state.meds[id], count: n })).sort((a, b) => b.count - a.count),
    symptoms: [...sym.values()].sort((a, b) => b.worst - a.worst || b.count - a.count),
    calls: of('call'), questions: of('note').filter(e => e.q), notes: of('note').filter(e => !e.q),
  };
}

export const hidesFever = med => !!med && med.a.some(x => FEVER_HIDERS.has(x));
export function recentTemp(state, now, within = HOUR) {
  return [...state.log].reverse().find(e => e.k === 'temp' && e.t <= now + 60 && now - e.t <= within) || null;
}
// A fever-lowering medicine in the 6 hours before a reading (a cautious, fixed window).
export function maskedBy(state, temp) {
  return doses(state).filter(d => hidesFever(state.meds[d.m]) && d.t < temp.t && temp.t - d.t < 6 * HOUR).pop() || null;
}

/* ---------- fever ---------- */
const round1 = x => Math.round(x * 10) / 10;
export const isFever = (state, f) => round1(f) >= round1(state.settings.fever);
// Stays active until someone records a call. A later normal reading does NOT clear it.
export function activeFever(state, now) {
  const lastCall = state.log.filter(e => e.k === 'call').pop();
  return state.log.filter(e => e.k === 'temp' && isFever(state, e.f) && now - e.t < DAY && (!lastCall || lastCall.t < e.t)).pop() || null;
}
export const toC = f => (f - 32) * 5 / 9;
export const toF = c => Math.round((c * 9 / 5 + 32) * 100) / 100;
export const fmtTemp = (f, unit = 'F') => (unit === 'C' ? toC(f).toFixed(1) : round1(f).toFixed(1)) + ' °' + unit;

/* ---------- words ---------- */
export function clock(t) {
  return new Date(t * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}
export function when(t, now) {
  const d = new Date(t * 1000), n = new Date(now * 1000);
  if (d.toDateString() === n.toDateString()) return clock(t);
  const y = new Date(n); y.setDate(n.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return clock(t) + ' yesterday';
  return clock(t) + ' ' + d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}
export function span(sec) {
  const m = Math.max(0, Math.round(sec / 60));
  if (m < 60) return `${m}\u00a0min`;
  return m % 60 ? `${Math.floor(m / 60)}\u00a0h ${m % 60}\u00a0min` : `${Math.floor(m / 60)}\u00a0h`;
}
export function daysSince(iso, now) {
  const p = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  if (!p) return null;
  const n = new Date(now * 1000);
  const days = Math.round((Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()) - Date.UTC(+p[1], p[2] - 1, +p[3])) / 864e5);
  return days >= 0 ? days : null;
}

// What to read aloud to the nurse. Only repeats what was logged.
export function callScript(state, now, unit = 'F') {
  const s = state.settings, out = [], name = s.patient || 'the patient';
  out.push(`I'm calling about ${name}, who is being treated for cancer${s.treatment ? ` with ${s.treatment}` : ''}.`);
  const d = daysSince(s.last, now);
  if (d !== null) out.push(`The last treatment was ${d === 0 ? 'today' : d === 1 ? 'yesterday' : d + ' days ago'}.`);
  const recent = state.log.filter(e => e.t > now - DAY && e.t <= now + 60);
  const temps = recent.filter(e => e.k === 'temp');
  if (temps.length) {
    const last = temps[temps.length - 1], high = temps.reduce((a, b) => (b.f > a.f ? b : a));
    out.push(`The latest temperature is ${fmtTemp(last.f, unit)}, taken at ${when(last.t, now)}.` +
      (high.i !== last.i && high.f > last.f ? ` The highest in the past day was ${fmtTemp(high.f, unit)} at ${when(high.t, now)}.` : ''));
  } else out.push('No temperature has been logged in the past day.');
  const given = recent.filter(e => e.k === 'med' && state.meds[e.m]);
  out.push(given.length ? 'Medicines given in the past day: ' + given.map(e => {
    const m = state.meds[e.m]; return `${m.n}${m.d ? ' ' + m.d : ''} at ${when(e.t, now)}`;
  }).join('; ') + '.' : 'No medicines have been logged in the past day.');
  const sy = new Map();
  recent.filter(e => e.k === 'sym').forEach(e => sy.set(e.s, e));
  const flu = recentFlu(state, now);
  if (flu) out.push(`${s.patient || 'The patient'} was near someone who has or may have flu, logged at ${when(flu.t, now)}. Should we ask about antiviral medicine?`);
  if (sy.size) out.push('Symptoms: ' + [...sy.values()].map(e => `${LEVELS[e.l]} ${SYMPTOMS[e.s].toLowerCase()} at ${when(e.t, now)}`).join('; ') + '.');
  if (coldGuard(state, now)?.active) out.push('We were told to avoid cold after treatment.');
  if (activeStorm(state, now)) {
    out.push('We are dealing with a winter storm and may not be able to travel. If we need to be seen, where should we go, and how do we get there?');
    const low = Object.values(state.meds).filter(m => !m.removed && supply(state, m.id, now)?.short > 0);
    if (low.length) out.push(`We may run out of ${low.map(m => `${m.n} (${supply(state, m.id, now).left} left)`).join(' and ')} before the roads clear.`);
  }
  return out;
}
