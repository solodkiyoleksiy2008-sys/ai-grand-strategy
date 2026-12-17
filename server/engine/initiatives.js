// Тривалі державні програми й переговори («ініціативи»).
// Реформи, інвестиційні програми, переговори тощо не діють миттєво: вони тривають кілька місяців,
// щомісяця коштують грошей, дають проміжні ефекти й завершуються підсумковим результатом.
// Один і той самий механізм використовують гравець (через плани AI-радника) і AI-держави.
import { z } from 'zod';
import { clamp, round, uid } from './util.js';
import {
  addEvent, changeRelation, getRelation, areAllied, haveTrade, warBetween, alliesOf, neighborsOf, atWar, hasSanctions,
} from './state.js';
import { canPay, pay, sustainableArmy, resolveProposal, evaluateProposal } from './commands.js';
import { remember } from './memory.js';

export const INTENSITY = { low: 0.5, medium: 1, high: 1.6 };
export const MAX_ACTIVE = 8;

/**
 * Опис видів ініціатив. cost — частка ВВП на рік за середньої інтенсивності.
 * monthly — ефекти за місяць (масштабуються інтенсивністю), final — ефекти після завершення.
 * lasting — довготривалий модифікатор після завершення: { growth, stability, months }.
 */
export const KINDS = {
  economic_reform: {
    name: 'Економічна реформа', icon: '📈', min: 6, max: 36, cost: 0.002,
    monthly: { growth: 0.35, stability: -0.12, approval: -0.1 },
    lasting: { growth: 0.8, months: 72 },
    desc: 'Дерегуляція, приватизація, реформа ринків. Короткочасне невдоволення, довгострокове зростання.',
  },
  investment_attraction: {
    name: 'Залучення іноземних інвестицій', icon: '💶', min: 6, max: 24, cost: 0.001,
    monthly: { growth: 0.4 }, lasting: { growth: 0.6, months: 60 }, requires: { stability: 30 },
    desc: 'Гарантії інвесторам, індустріальні парки, податкові стимули.',
  },
  infrastructure_program: {
    name: 'Інфраструктурна програма', icon: '🏗️', min: 12, max: 48, cost: 0.01,
    monthly: { growth: 0.3, approval: 0.05 }, lasting: { growth: 0.7, months: 96 },
    desc: 'Дороги, порти, енергомережі, логістика.',
  },
  education_science: {
    name: 'Освіта та наука', icon: '🎓', min: 12, max: 60, cost: 0.005,
    monthly: { tech: 0.012, approval: 0.05 }, final: { tech: 0.15 }, lasting: { growth: 0.3, months: 120 },
    desc: 'Фінансування університетів, досліджень, технологічних центрів.',
  },
  export_development: {
    name: 'Розвиток експорту', icon: '🚢', min: 6, max: 36, cost: 0.003,
    monthly: { growth: 0.25 }, lasting: { growth: 0.5, months: 72 },
    desc: 'Експортна інфраструктура, страхування експорту, вихід на нові ринки.',
  },
  energy_independence: {
    name: 'Енергетична незалежність', icon: '⚡', min: 12, max: 48, cost: 0.006,
    monthly: { growth: 0.1 }, lasting: { growth: 0.3, sanctionsResist: 0.4, months: 120 },
    desc: 'Диверсифікація постачань, власна генерація, сховища.',
  },
  anti_corruption: {
    name: 'Боротьба з корупцією', icon: '⚖️', min: 6, max: 36, cost: 0.001,
    monthly: { approval: 0.25, stability: -0.05 }, final: { stability: 5 }, lasting: { growth: 0.4, months: 96 },
    desc: 'Незалежні антикорупційні органи, прозорі закупівлі.',
  },
  social_program: {
    name: 'Соціальна програма', icon: '🏥', min: 3, max: 36, cost: 0.01,
    monthly: { approval: 0.45, stability: 0.25, inflation: 0.03 },
    desc: 'Пенсії, медицина, підтримка вразливих груп.',
  },
  crisis_response: {
    name: 'Антикризовий пакет', icon: '🧯', min: 3, max: 18, cost: 0.008,
    monthly: { inflation: -0.35, stability: 0.2, growth: 0.2 },
    desc: 'Стабілізація цін, підтримка банків і бізнесу.',
  },
  propaganda_campaign: {
    name: 'Інформаційна кампанія', icon: '📣', min: 2, max: 18, cost: 0.0008,
    monthly: { approval: 0.5, stability: 0.15 },
    desc: 'Національна мобілізація суспільства, державні медіа.',
  },
  defense_industry: {
    name: 'Розвиток оборонної промисловості', icon: '🏭', min: 12, max: 48, cost: 0.006,
    monthly: { armyQuality: 0.006, growth: 0.1 }, final: { armyQuality: 0.08 },
    desc: 'Власне виробництво озброєння, боєприпасів, техніки.',
  },
  military_buildup: {
    name: 'Нарощування армії', icon: '🪖', min: 6, max: 36, cost: 0.008,
    monthly: { armyQuality: 0.01, recruit: 0.02 }, threatening: true,
    desc: 'Набір контрактників, навчання, закупівля техніки.',
  },
  mobilization: {
    name: 'Мобілізація резервістів', icon: '📯', min: 1, max: 6, cost: 0.004,
    monthly: { recruit: 0.12, stability: -0.4, growth: -0.5 }, threatening: true, mobilization: true,
    desc: 'Швидкий призов резерву через пряму загрозу.',
  },
  diplomatic_campaign: {
    name: 'Дипломатичне зближення', icon: '🕊️', min: 3, max: 24, cost: 0.0005, target: true,
    monthly: { relation: 1.3 }, final: { relation: 5 },
    desc: 'Візити, культурні обміни, спільні заяви з обраною державою.',
  },
  trade_negotiation: {
    name: 'Переговори про торговельну угоду', icon: '📦', min: 2, max: 12, cost: 0.0003, target: true,
    monthly: { relation: 0.6 }, negotiation: 'trade',
    desc: 'Переговори про зону вільної торгівлі або довгостроковий контракт.',
  },
  alliance_negotiation: {
    name: 'Переговори про оборонний союз', icon: '🛡️', min: 3, max: 18, cost: 0.0003, target: true,
    monthly: { relation: 0.9 }, negotiation: 'alliance',
    desc: 'Переговори про військово-політичний союз.',
  },
};
export const INITIATIVE_KINDS = Object.keys(KINDS);

export const InitiativeSchema = z.object({
  kind: z.enum(INITIATIVE_KINDS),
  target: z.string().nullable().describe('Код держави-партнера (ISO3) — лише для diplomatic_campaign, trade_negotiation, alliance_negotiation'),
  duration: z.number().int().describe('Тривалість у місяцях'),
  intensity: z.enum(['low', 'medium', 'high']),
  title: z.string().max(120).nullable().describe('Назва програми для гравця, напр. «Програма «Інвестуй в Україну»»'),
});

export function monthlyCost(n, kind, intensity) {
  return round((n.gdp * KINDS[kind].cost * INTENSITY[intensity]) / 12, 3);
}

export function activeInitiatives(state, id) {
  return (state.initiatives ?? []).filter((i) => i.nation === id && i.status === 'active');
}

/** Семантична перевірка ініціативи перед запуском. */
export function validateInitiative(state, actor, raw) {
  const parsed = InitiativeSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: `Некоректна ініціатива: ${parsed.error.issues[0]?.message}` };
  const x = parsed.data;
  const k = KINDS[x.kind];
  const n = state.nations[actor];
  if (!n?.alive) return { ok: false, error: 'Держава не існує.' };
  if (x.duration < k.min || x.duration > k.max) return { ok: false, error: `${k.name}: тривалість має бути від ${k.min} до ${k.max} міс.` };
  if (k.target) {
    const T = state.nations[x.target];
    if (!T?.alive || x.target === actor) return { ok: false, error: `${k.name}: потрібна існуюча держава-партнер.` };
    if (warBetween(state, actor, x.target)) return { ok: false, error: `${k.name}: неможливо під час війни з ${T.name}.` };
    if (k.negotiation === 'alliance' && areAllied(state, actor, x.target)) return { ok: false, error: `Союз з ${T.name} уже існує.` };
    if (k.negotiation === 'trade' && haveTrade(state, actor, x.target)) return { ok: false, error: `Торговельна угода з ${T.name} уже діє.` };
  } else if (x.target) {
    x.target = null;
  }
  if (k.requires?.stability && n.stability < k.requires.stability) return { ok: false, error: `${k.name}: потрібна стабільність не нижче ${k.requires.stability}.` };
  if (k.mobilization && n.army >= sustainableArmy(n) * 2.5) return { ok: false, error: 'Мобілізаційний резерв вичерпано.' };
  const active = activeInitiatives(state, actor);
  if (active.length >= MAX_ACTIVE) return { ok: false, error: `Одночасно можна вести не більше ${MAX_ACTIVE} програм.` };
  if (active.some((i) => i.kind === x.kind && (i.target ?? null) === (x.target ?? null))) return { ok: false, error: `${k.name} вже триває.` };
  const cost = monthlyCost(n, x.kind, x.intensity);
  if (!canPay(n, cost * 3)) return { ok: false, error: `${k.name}: бракує коштів навіть на перші місяці (${round(cost, 2)} млрд $/міс.).` };
  return { ok: true, value: x, monthlyCost: cost };
}

export function startInitiative(state, actor, raw, { source = 'player', planId = null } = {}) {
  const v = validateInitiative(state, actor, raw);
  if (!v.ok) return v;
  const x = v.value;
  const k = KINDS[x.kind];
  const n = state.nations[actor];
  state.initiatives ??= [];
  const ini = {
    id: uid('ini'), nation: actor, kind: x.kind, target: x.target ?? null, intensity: x.intensity,
    title: x.title || k.name, duration: x.duration, elapsed: 0, progress: 0, status: 'active',
    monthlyCost: v.monthlyCost, spent: 0, stalled: 0, startTurn: state.turn, startDate: { ...state.date }, planId, source, log: [],
  };
  state.initiatives.push(ini);
  const T = x.target ? state.nations[x.target] : null;
  const important = actor === state.playerId || n.gdp > 800 || k.threatening;
  addEvent(state, 'initiative', `${k.icon} ${n.name} розпочинає: ${ini.title}${T ? ` (${T.name})` : ''} — ${x.duration} міс.`, [actor, ...(T ? [T.id] : [])], important ? 1 : 0);
  if (k.threatening) reactToThreat(state, actor, k.mobilization ? 6 : 3);
  if (T) remember(state, T.id, actor, `${n.name} розпочала: ${ini.title}.`, 2);
  return { ok: true, message: `Розпочато: ${ini.title} (${x.duration} міс., ${round(v.monthlyCost, 2)} млрд $/міс.).`, initiative: ini };
}

export function cancelInitiative(state, actor, id) {
  const ini = (state.initiatives ?? []).find((i) => i.id === id && i.nation === actor && i.status === 'active');
  if (!ini) return { ok: false, error: 'Програму не знайдено.' };
  ini.status = 'cancelled';
  ini.endTurn = state.turn;
  addEvent(state, 'initiative', `✖ ${state.nations[actor].name} згортає програму «${ini.title}».`, [actor], actor === state.playerId ? 1 : 0);
  return { ok: true, message: `Програму «${ini.title}» згорнуто.` };
}

/** Сусіди та суперники реагують на мілітаризацію. */
function reactToThreat(state, actor, strength) {
  for (const id of neighborsOf(state, actor)) {
    if (areAllied(state, id, actor)) continue;
    const rel = getRelation(state, id, actor);
    if (rel < 20) {
      changeRelation(state, id, actor, -strength);
      remember(state, id, actor, `${state.nations[actor].name} нарощує військову силу біля наших кордонів.`, -strength);
    }
  }
}

/** Сума модифікаторів зростання від активних програм і довготривалих наслідків. */
export function initiativeGrowth(state, n) {
  // Ефект спадає зі зростанням кількості програм (обмежені ресурси держапарату), тож бонуси не накопичуються безмежно.
  let active = 0;
  for (const i of activeInitiatives(state, n.id)) {
    if (i.stalledNow) continue;
    active += (KINDS[i.kind].monthly.growth ?? 0) * INTENSITY[i.intensity];
  }
  const lasting = (n.modifiers ?? []).reduce((s, m) => s + (m.growth ?? 0), 0);
  const soft = (x, cap) => (x > 0 ? cap * (1 - Math.exp(-x / cap)) : x);
  // Розвинені економіки отримують менший приріст від реформ, ніж ті, що наздоганяють.
  const gdpPc = n.gdp / Math.max(n.population, 0.01);
  const catchUp = gdpPc > 35 ? 0.5 : gdpPc > 15 ? 0.75 : 1;
  return round((soft(active, 1.2) + soft(lasting, 1.2)) * (active < 0 ? 1 : catchUp), 2);
}
export function sanctionsResistance(n) {
  return clamp((n.modifiers ?? []).reduce((s, m) => s + (m.sanctionsResist ?? 0), 0), 0, 0.8);
}

/** Щомісячна обробка всіх ініціатив. */
export function processInitiatives(state) {
  // Довготривалі модифікатори з часом згасають.
  for (const n of Object.values(state.nations)) {
    if (!n.modifiers?.length) continue;
    n.modifiers = n.modifiers.filter((m) => m.until > state.turn);
  }
  for (const ini of state.initiatives ?? []) {
    if (ini.status !== 'active') continue;
    const n = state.nations[ini.nation];
    if (!n?.alive) { ini.status = 'cancelled'; continue; }
    const k = KINDS[ini.kind];
    const T = ini.target ? state.nations[ini.target] : null;
    if (k.target && (!T?.alive || warBetween(state, ini.nation, ini.target))) {
      finish(state, ini, 'failed', `${k.icon} Переговори «${ini.title}» зірвано${T?.alive ? ` через війну з ${T.name}` : ''}.`);
      continue;
    }
    // Оплата: якщо грошей немає — програма простоює.
    const cost = round(n.gdp * k.cost * INTENSITY[ini.intensity] / 12, 3);
    ini.stalledNow = !canPay(n, cost);
    if (ini.stalledNow) {
      ini.stalled++;
      if (ini.stalled === 1 || ini.stalled % 6 === 0) {
        addEvent(state, 'initiative', `⏸ ${n.name}: програма «${ini.title}» призупинена — бракує коштів.`, [n.id], n.id === state.playerId ? 2 : 0);
      }
      if (ini.stalled >= 12) finish(state, ini, 'failed', `✖ ${n.name}: програма «${ini.title}» провалилася через брак фінансування.`);
      continue;
    }
    pay(n, cost);
    ini.spent = round(ini.spent + cost, 2);
    ini.elapsed++;
    ini.progress = round(ini.elapsed / ini.duration, 3);
    applyMonthly(state, n, ini, k, T);
    // Проміжні звіти на половині шляху.
    if (ini.elapsed === Math.ceil(ini.duration / 2) && ini.duration >= 6) {
      const text = `${k.icon} ${n.name}: «${ini.title}» — виконано наполовину${T ? ` (відносини з ${T.name}: ${Math.round(getRelation(state, n.id, T.id))})` : ''}.`;
      ini.log.push({ turn: state.turn, text });
      if (n.id === state.playerId) addEvent(state, 'initiative', text, [n.id], 1);
    }
    if (ini.elapsed >= ini.duration) complete(state, ini, n, k, T);
  }
  // Історію зберігаємо обмежено.
  if (state.initiatives?.length > 300) {
    const done = state.initiatives.filter((i) => i.status !== 'active');
    const drop = new Set(done.slice(0, done.length - 200).map((i) => i.id));
    state.initiatives = state.initiatives.filter((i) => !drop.has(i.id));
  }
}

function applyMonthly(state, n, ini, k, T) {
  const f = INTENSITY[ini.intensity];
  const m = k.monthly;
  if (m.stability) n.stability = round(clamp(n.stability + m.stability * f, 0, 100), 2);
  if (m.approval) n.approval = round(clamp(n.approval + m.approval * f, 0, 100), 2);
  if (m.inflation) n.inflation = round(Math.max(-2, n.inflation + m.inflation * f), 2);
  if (m.tech) n.techLevel = round(clamp(n.techLevel + m.tech * f, 0, 10), 3);
  if (m.armyQuality) n.armyQuality = round(clamp(n.armyQuality + m.armyQuality * f, 0.3, 2.2), 3);
  if (m.recruit) {
    const cap = sustainableArmy(n) * (k.mobilization ? 2.5 : 1.2);
    if (n.army < cap) n.army = round(Math.min(cap, n.army + Math.max(1, n.army * m.recruit * f)), 1);
  }
  if (m.relation && T) changeRelation(state, n.id, T.id, m.relation * f);
}

function complete(state, ini, n, k, T) {
  const fin = k.final ?? {};
  const f = INTENSITY[ini.intensity];
  if (fin.stability) n.stability = round(clamp(n.stability + fin.stability * f, 0, 100), 2);
  if (fin.tech) n.techLevel = round(clamp(n.techLevel + fin.tech * f, 0, 10), 3);
  if (fin.armyQuality) n.armyQuality = round(clamp(n.armyQuality + fin.armyQuality * f, 0.3, 2.2), 3);
  if (fin.relation && T) changeRelation(state, n.id, T.id, fin.relation * f);
  if (k.lasting) {
    n.modifiers ??= [];
    n.modifiers.push({
      id: ini.id, label: ini.title, until: state.turn + k.lasting.months,
      growth: round((k.lasting.growth ?? 0) * Math.min(f, 1.3), 2), sanctionsResist: k.lasting.sanctionsResist ?? 0,
    });
  }
  if (k.negotiation) {
    const p = { id: uid('prop'), from: n.id, to: T.id, type: k.negotiation, terms: null, warId: null, turn: state.turn, text: ini.title };
    // Перед рішенням партнер оцінює пропозицію з урахуванням відносин, покращених за час переговорів.
    let accept = evaluateProposal(state, p);
    if (!accept && k.negotiation === 'trade' && getRelation(state, T.id, n.id) > -25 && !hasSanctions(state, T.id, n.id)) accept = true;
    if (!accept && k.negotiation === 'alliance' && getRelation(state, T.id, n.id) > 35 && !atWar(state, T.id)) accept = true;
    if (accept) {
      state.proposals.push(p);
      resolveProposal(state, p, true);
      if (k.negotiation === 'alliance') reactToAlliance(state, n.id, T.id);
      finish(state, ini, 'success', `✅ Переговори успішні: «${ini.title}» — ${n.name} і ${T.name} уклали ${k.negotiation === 'trade' ? 'торговельну угоду' : 'оборонний союз'}.`);
    } else {
      changeRelation(state, n.id, T.id, -2);
      finish(state, ini, 'failed', `❌ ${T.name} відхиляє результати переговорів «${ini.title}» (відносини: ${Math.round(getRelation(state, T.id, n.id))}).`);
    }
    return;
  }
  finish(state, ini, 'success', `✅ ${n.name}: завершено «${ini.title}».${k.lasting ? ' Ефект відчуватиметься ще роками.' : ''}`);
}

/** Реакція світу на новий союз: суперники насторожені, союзники схвалюють. */
export function reactToAlliance(state, a, b) {
  for (const other of Object.values(state.nations)) {
    if (!other.alive || other.id === a || other.id === b) continue;
    const relA = getRelation(state, other.id, a);
    const relB = getRelation(state, other.id, b);
    if (relA < -25 || relB < -25) {
      changeRelation(state, other.id, a, -6);
      changeRelation(state, other.id, b, -6);
      if (other.gdp > 300) {
        remember(state, other.id, a, `${state.nations[a].name} уклала союз із ${state.nations[b].name} — це загроза нашим інтересам.`, -6);
        addEvent(state, 'diplomacy', `⚠️ ${other.name} засуджує союз ${state.nations[a].name} і ${state.nations[b].name} як загрозу.`, [other.id, a, b], 1);
      }
    } else if (alliesOf(state, other.id).some((x) => x === a || x === b)) {
      changeRelation(state, other.id, a, 3);
      changeRelation(state, other.id, b, 3);
    }
  }
}

function finish(state, ini, status, text) {
  ini.status = status;
  ini.endTurn = state.turn;
  ini.stalledNow = false;
  ini.log.push({ turn: state.turn, text });
  const n = state.nations[ini.nation];
  const important = ini.nation === state.playerId || ini.target === state.playerId || (n?.gdp ?? 0) > 800;
  addEvent(state, 'initiative', text, [ini.nation, ...(ini.target ? [ini.target] : [])], important ? 2 : 0);
}

/** Публічний опис ініціативи для клієнта та AI-контексту. */
export function describeInitiative(state, i) {
  const k = KINDS[i.kind];
  return {
    id: i.id, kind: i.kind, icon: k.icon, kindName: k.name, title: i.title, target: i.target,
    targetName: i.target ? state.nations[i.target]?.name : null, intensity: i.intensity, duration: i.duration,
    elapsed: i.elapsed, progress: i.progress, status: i.status, monthlyCost: i.monthlyCost, spent: i.spent,
    stalled: Boolean(i.stalledNow), startDate: i.startDate, log: i.log.slice(-4),
  };
}
