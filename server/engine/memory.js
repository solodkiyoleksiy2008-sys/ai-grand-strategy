// Довготривала пам'ять держав: факти, які пам'ятає уряд, та довгострокові ставлення
// (образи/симпатії), що впливають на базовий рівень відносин і на поведінку AI-лідерів.
import { clamp, round, dateLabel } from './util.js';

export const MEMORY_LIMIT = 40;

/**
 * Записати спогад нації `nationId` про подію, пов'язану з державою `about`.
 * weight: від -30 (глибока образа) до +30 (вдячність). Впливає на довгострокове ставлення.
 */
export function remember(state, nationId, about, text, weight = 0) {
  const mem = state.memory[nationId];
  if (!mem) return;
  mem.entries.push({ turn: state.turn, date: dateLabel(state.date), about: about ?? null, text, weight });
  if (about && weight) {
    mem.attitudes[about] = round(clamp((mem.attitudes[about] ?? 0) + weight * 0.5, -60, 60), 1);
  }
  if (mem.entries.length > MEMORY_LIMIT * 2) compressMemoryDeterministic(state, nationId);
}

/** Пам'ять, що потребує стиснення (Claude-підсумок), якщо вона розрослася. */
export function needsSummary(state, nationId) {
  return (state.memory[nationId]?.entries.length ?? 0) > MEMORY_LIMIT;
}

/**
 * Детерміноване стиснення без AI: зберігає найвагоміші та найсвіжіші спогади.
 * Використовується як запобіжник, коли Claude API недоступний.
 */
export function compressMemoryDeterministic(state, nationId) {
  const mem = state.memory[nationId];
  const recent = mem.entries.slice(-20);
  const older = mem.entries.slice(0, -20).sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight)).slice(0, MEMORY_LIMIT - 20);
  older.sort((a, b) => a.turn - b.turn);
  mem.entries = [...older, ...recent];
}

/** Повільне згасання старих образ/симпатій — раз на рік. */
export function decayAttitudes(state) {
  for (const mem of Object.values(state.memory)) {
    for (const [k, v] of Object.entries(mem.attitudes)) {
      const nv = round(v * 0.93, 1);
      if (Math.abs(nv) < 1) delete mem.attitudes[k];
      else mem.attitudes[k] = nv;
    }
  }
}

export function memoryDigest(state, nationId, max = 15) {
  const mem = state.memory[nationId];
  if (!mem) return '';
  const lines = [];
  if (mem.summary) lines.push(`Довготривалий підсумок: ${mem.summary}`);
  const att = Object.entries(mem.attitudes)
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
    .slice(0, 8)
    .map(([k, v]) => `${state.nations[k]?.name ?? k}: ${v > 0 ? '+' : ''}${v}`);
  if (att.length) lines.push(`Довгострокові ставлення: ${att.join('; ')}`);
  for (const e of mem.entries.slice(-max)) lines.push(`- [${e.date}] ${e.text}`);
  return lines.join('\n');
}
