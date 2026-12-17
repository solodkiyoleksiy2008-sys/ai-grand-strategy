export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const round = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

// Детермінований ГПВЧ (mulberry32), стан якого зберігається в грі — збереження відтворюють симуляцію.
export function random(state) {
  state.rng = (state.rng + 0x6d2b79f5) | 0;
  let t = state.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export const pick = (state, arr) => arr[Math.floor(random(state) * arr.length)];

export const MONTHS = ['Січень', 'Лютий', 'Березень', 'Квітень', 'Травень', 'Червень', 'Липень', 'Серпень',
  'Вересень', 'Жовтень', 'Листопад', 'Грудень'];

export const dateLabel = (d) => `${MONTHS[d.month - 1]} ${d.year}`;

export function relKey(a, b) {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

let idCounter = 0;
export function uid(prefix) {
  idCounter = (idCounter + 1) % 1e6;
  return `${prefix}_${Date.now().toString(36)}${idCounter.toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;
}

// Колір держави — стабільний за кодом.
export function colorFor(id) {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) % 360;
  const s = 45 + (h % 25);
  const l = 45 + ((h * 7) % 18);
  return `hsl(${(h * 47) % 360}, ${s}%, ${l}%)`;
}
