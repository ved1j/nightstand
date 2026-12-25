// Turns the log into a sealed string that can travel by QR code or any messaging app.
// deflate -> AES-256-GCM -> base64url. The payload sits after "#" in the link, and
// browsers do not send that part to the web server.
import { fold, validEvent, DAY } from './core.js';

const b64 = bytes => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const unb64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const MAX_BYTES = 2_000_000, AAD = new TextEncoder().encode('nightstand-v1');

async function pump(bytes, stream, limit = Infinity) {
  const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader(), parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read(); if (done) break;
    size += value.length; if (size > limit) { reader.cancel(); throw new Error('Log is too large'); }
    parts.push(value);
  }
  const out = new Uint8Array(size); let k = 0; for (const p of parts) { out.set(p, k); k += p.length; }
  return out;
}
const importKey = k => crypto.subtle.importKey('raw', unb64(k), 'AES-GCM', false, ['encrypt', 'decrypt']);
export const newKey = () => b64(crypto.getRandomValues(new Uint8Array(32)));
export const newId = dev => dev + b64(crypto.getRandomValues(new Uint8Array(6)));

export async function seal(events, key) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = await pump(new TextEncoder().encode(JSON.stringify(events)), new CompressionStream('deflate-raw'));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: AAD }, await importKey(key), plain));
  const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
  return b64(out);
}
export async function open(text, key) {
  const raw = unb64(text);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12), additionalData: AAD }, await importKey(key), raw.slice(12)));
  const list = JSON.parse(new TextDecoder().decode(await pump(plain, new DecompressionStream('deflate-raw'), MAX_BYTES)));
  if (!Array.isArray(list)) throw new Error('Not a log');
  return list.filter(validEvent);
}

// Settings always travel. Log entries are added newest first until the limit is hit;
// because merging is a set union, a partial log is still safe to merge.
export async function pack(events, key, { now, maxChars = Infinity, days = 14 } = {}) {
  const newest = new Map(); // only the latest "passed at" per person needs to travel
  for (const e of events) if (e.k === 'pass' && (!newest.has(e.w) || e.t > newest.get(e.w).t)) newest.set(e.w, e);
  const base = [...fold(events).winners, ...newest.values()], baseIds = new Set(base.map(e => e.i));
  const rest = events.filter(e => !baseIds.has(e.i) && e.k !== 'set' && e.k !== 'pass' && e.t > now - days * DAY).sort((a, b) => b.t - a.t || (a.i < b.i ? -1 : 1));
  let text = await seal([...base, ...rest], key);
  if (text.length <= maxChars) return { text, left: 0 };
  let lo = 0, hi = rest.length; text = null;
  while (lo < hi) {
    const mid = (lo + hi) >> 1, t = await seal([...base, ...rest.slice(0, mid)], key);
    if (t.length <= maxChars) { text = t; lo = mid + 1; } else hi = mid;
  }
  return { text, left: rest.length - Math.max(0, lo - 1) };
}

export const updateLink = (base, text) => `${base}#u=${text}`;
export const inviteLink = (base, text, key) => `${base}#j=${key}.${text}`;
export function readLink(input) {
  const s = String(input).trim();
  let m = /#j=([\w-]{43})\.([\w-]+)$/.exec(s); if (m) return { kind: 'invite', key: m[1], text: m[2] };
  m = /#u=([\w-]+)$/.exec(s); if (m) return { kind: 'update', text: m[1] };
  return null;
}
