// Спільні допоміжні функції інтерфейсу.
export const GOV = {
  D: 'Парламентська демократія', P: 'Президентська республіка', A: 'Авторитарний режим', M: 'Абсолютна монархія',
  C: 'Комуністична держава', T: 'Теократія', J: 'Військова хунта', F: 'Фашистська диктатура', K: 'Конституційна монархія',
};
export const MONTHS = ['січень', 'лютий', 'березень', 'квітень', 'травень', 'червень', 'липень', 'серпень', 'вересень', 'жовтень', 'листопад', 'грудень'];
export const PROPOSAL = { alliance: 'Військовий союз', trade: 'Торговельна угода', peace: 'Мирна угода', join_war: 'Заклик вступити у війну' };
export const TERMS = { white_peace: 'білий мир (статус-кво)', annex_occupied: 'анексія окупованого', capitulation: 'капітуляція' };

export const $ = (s, root = document) => root.querySelector(s);
export const $$ = (s, root = document) => [...root.querySelectorAll(s)];
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Гроші/кількості: млрд → «1,2 трлн», «245», «12,5». */
export function fmt(v) {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  const a = Math.abs(v);
  if (a >= 1000) return `${(v / 1000).toFixed(a >= 10000 ? 1 : 2)} трлн`.replace('.', ',');
  if (a >= 100) return String(Math.round(v));
  if (a >= 10) return v.toFixed(1).replace('.', ',');
  return v.toFixed(2).replace('.', ',');
}
export const money = (v) => `${fmt(v)}${Math.abs(v) >= 1000 ? '' : ' млрд'} $`;
export const pop = (m) => (m >= 1000 ? `${(m / 1000).toFixed(2).replace('.', ',')} млрд` : `${fmt(m)} млн`);
export const signed = (v, digits = 1) => `${v > 0 ? '+' : ''}${Number(v).toFixed(digits).replace('.', ',')}`;
export const dateText = (d) => `${MONTHS[d.month - 1]} ${d.year}`;
export const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);

let FLAGS = {};
export function setFlags(f) { FLAGS = f ?? {}; }
/** Прапор держави (SVG із пакета flag-icons) або кольорова плашка, якщо прапора немає. */
export function flag(n, cls = '') {
  const code = FLAGS[n?.id];
  if (code) return `<img class="flag ${cls}" src="/flags/${code}.svg" alt="" loading="lazy">`;
  return `<span class="flag ${cls}" style="background:${n?.color ?? '#555'}"></span>`;
}

/** Мінімальна розмітка для відповідей AI: абзаци, списки, **жирний**. */
export function richText(text) {
  const lines = esc(text).split('\n');
  let html = '';
  let list = null;
  for (const raw of lines) {
    const line = raw.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
    const m = /^\s*(?:[-•*]|(\d+)[.)])\s+(.*)$/.exec(line);
    if (m) {
      const tag = m[1] ? 'ol' : 'ul';
      if (list !== tag) { if (list) html += `</${list}>`; html += `<${tag}>`; list = tag; }
      html += `<li>${m[2]}</li>`;
      continue;
    }
    if (list) { html += `</${list}>`; list = null; }
    if (line.trim()) html += `<p>${line}</p>`;
  }
  if (list) html += `</${list}>`;
  return html;
}

export function toast(text, kind = '') {
  const t = document.createElement('div');
  t.className = `toast ${kind}`;
  t.textContent = text;
  $('#toasts').prepend(t);
  setTimeout(() => t.classList.add('out'), kind === 'err' ? 7000 : 4500);
  setTimeout(() => t.remove(), kind === 'err' ? 7600 : 5100);
}

export function openModal(html, cls = '') {
  $('#modal-body').innerHTML = html;
  $('#modal .modal-box').className = `modal-box ${cls}`;
  $('#modal').classList.remove('hidden');
}
export function closeModal() { $('#modal').classList.add('hidden'); }

export function spark(history, key, color, w = 280, h = 44) {
  if (!history?.length || history.length < 2) return '<div class="muted small">Недостатньо даних</div>';
  const vals = history.map((x) => x[key]);
  const lo = Math.min(...vals), hi = Math.max(...vals);
  const pts = vals.map((v, i) => `${((i / (vals.length - 1)) * w).toFixed(1)},${(h - 3 - ((v - lo) / (hi - lo || 1)) * (h - 6)).toFixed(1)}`).join(' ');
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><polyline fill="none" stroke="${color}" stroke-width="1.6" points="${pts}"/></svg>`;
}
