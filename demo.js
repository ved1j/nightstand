import { newKey } from './transfer.js';
import { merge } from './core.js';
const frames = { ana: document.getElementById('ana'), sam: document.getElementById('sam') };
function seed() {
  const now = Math.floor(Date.now() / 1000), key = newKey(), H = 3600; let n = 0;
  const ev = (w, k, ago, x) => ({ i: w + 'demo' + (++n), c: n, t: Math.floor(now - ago * H), w, k, ...x });
  const set = (k, v) => ev('ana00', 'set', 30, { key: k, v });
  const d = new Date(Date.now() - 3 * 864e5), last = [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
  const shared = [set('patient', 'Maya'), set('phone', '555-0142'), set('treatment', 'oxaliplatin chemotherapy'), set('last', last), set('who:ana00', 'Ana'), set('who:sam00', 'Sam'),
    set('med:tyl', { n: 'Tylenol', d: '650 mg', g: 6, x: 4, a: ['acetaminophen'], q: [650] }), set('med:cold', { n: 'Nighttime cold liquid', d: '30 mL', g: 6, x: 4, a: ['acetaminophen', 'dextromethorphan', 'doxylamine'], q: [650, 20, 12.5] }),
    set('med:zof', { n: 'Zofran', d: '8 mg', g: 8, x: 3, a: ['ondansetron'], q: [8] }), set('cap:acetaminophen', 3000), set('avoidcold', 1),
    ...[['storm', 3], ['left:zof', 8], ['left:tyl', 16], ['ready:team', 1], ['ready:power', 1], ['ready:warm', 1]].map(([key, v], i) => ev(i % 2 ? 'sam00' : 'ana00', 'set', 10, { key, v })),
    ev('ana00', 'temp', 21, { f: 98.4 }), ev('ana00', 'med', 20.5, { m: 'zof' }), ev('sam00', 'sym', 15, { s: 'nausea', l: 2 }), ev('sam00', 'med', 11, { m: 'zof' }),
    ev('ana00', 'note', 9, { x: 'Kept down half a bowl of soup. Ginger tea helped.' }), ev('ana00', 'temp', 8, { f: 98.9 }), ev('ana00', 'pass', 7.9), ev('sam00', 'pass', 7.8)];
  const samOnly = [ev('sam00', 'med', 2.6, { m: 'zof' }), ev('sam00', 'temp', 2.2, { f: 98.8 }), ev('sam00', 'med', 1.8, { m: 'cold' }), ev('sam00', 'note', 1.7, { x: 'Stuffy and could not sleep, so I gave the cold medicine.' })];
  const put = (who, dev, events) => localStorage.setItem('nightstand:demo-' + who, JSON.stringify({ v: 1, key, dev, unit: 'F', events: merge(events, []) }));
  put('ana', 'ana00', shared); put('sam', 'sam00', [...shared, ...samOnly]);
  for (const k in frames) frames[k].src = `index.html?p=demo-${k}&r=${now}`;
}
addEventListener('message', e => {
  if (e.origin !== location.origin || e.data?.type !== 'nightstand-pass') return;
  const to = e.source === frames.ana.contentWindow ? frames.sam : e.source === frames.sam.contentWindow ? frames.ana : null;
  to?.contentWindow.postMessage({ type: 'nightstand-receive', link: e.data.link }, location.origin);
});
document.getElementById('reset').addEventListener('click', seed);

// The guide watches both phones' logs and ticks off each step as it happens.
const steps = [...document.querySelectorAll('.guide li')], done = document.getElementById('done');
const read = who => { try { return JSON.parse(localStorage.getItem('nightstand:demo-' + who)).events; } catch { return []; } };
function watch() {
  const ana = read('ana'), sam = read('sam'), both = [...ana, ...sam];
  const state = [ana.some(e => e.k === 'med' && e.m === 'tyl'), ana.some(e => e.k === 'med' && e.m === 'cold' && e.w === 'sam00'),
    both.some(e => e.k === 'temp' && e.f >= 100.4), both.some(e => e.k === 'call')];
  const next = state.indexOf(false);
  steps.forEach((li, i) => { li.classList.toggle('done', state[i]); if (i === next) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current'); });
  done.hidden = next !== -1;
}
seed(); watch(); setInterval(watch, 500);
