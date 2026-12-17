// Єдиний конвеєр команд: кожна дія (гравця, правилового AI або Claude) проходить
// 1) перевірку JSON-схеми (zod), 2) семантичну перевірку стану гри, 3) застосування.
import { z } from 'zod';
import { NATIONS, GOV_TYPES } from '../data/nations.js';
import {
  addEvent, alliesOf, areAllied, atWar, changeRelation, getRelation, haveTrade, hasSanctions, makeNation,
  recomputeAggregates, warBetween, isDemocracy, territoriesOf,
} from './state.js';
import { declareWar, endWar, hasTruce, joinWar, warScoreFor } from './military.js';
import { remember } from './memory.js';
import { clamp, round, uid } from './util.js';

export const COMMAND_TYPES = [
  'set_tax', 'set_spending', 'recruit', 'demobilize', 'invest', 'diplomatic_gesture', 'propose_alliance',
  'propose_trade', 'propose_peace', 'break_alliance', 'cancel_trade', 'impose_sanctions', 'lift_sanctions',
  'declare_war', 'send_aid', 'crackdown', 'propaganda', 'change_government', 'release_territory',
  'respond_proposal', 'call_to_arms',
];
export const SECTORS = ['military', 'welfare', 'infrastructure', 'research', 'industry'];
export const PEACE_TERMS = ['white_peace', 'annex_occupied', 'capitulation'];

// Пласка схема — добре підходить для структурованих відповідей Claude.
export const CommandSchema = z.object({
  type: z.enum(COMMAND_TYPES),
  target: z.string().nullable().describe('Код держави-цілі (ISO3), якщо потрібен'),
  territory: z.string().nullable().describe('Код території (ISO3), якщо потрібен'),
  amount: z.number().nullable().describe('Числове значення: ставка, частка ВВП, млрд $ або тисячі військових'),
  sector: z.enum(SECTORS).nullable(),
  terms: z.enum(PEACE_TERMS).nullable(),
  gov: z.enum(Object.keys(GOV_TYPES)).nullable(),
  proposal_id: z.string().nullable(),
  accept: z.boolean().nullable(),
  reason: z.string().nullable().describe('Коротке обґрунтування рішення'),
});

const EMPTY = { target: null, territory: null, amount: null, sector: null, terms: null, gov: null, proposal_id: null, accept: null, reason: null };
export const cmd = (type, fields = {}) => ({ ...EMPTY, type, ...fields });

const SPENDING_LIMITS = { military: [0, 0.4], welfare: [0, 0.35], infrastructure: [0, 0.12], research: [0, 0.08] };
export const MAX_DEBT_RATIO = 2.0;

const fail = (error) => ({ ok: false, error });
const OK = { ok: true };

export function canPay(n, amount) {
  return n.treasury >= amount || (n.debt + amount - n.treasury) / Math.max(n.gdp, 0.01) < MAX_DEBT_RATIO;
}
export function pay(n, amount) {
  n.treasury -= amount;
  if (n.treasury < 0) {
    n.debt += -n.treasury;
    n.treasury = 0;
  }
  n.treasury = round(n.treasury);
  n.debt = round(n.debt);
}

export const recruitCost = (n, k) => round(k * 0.004 * (0.5 + n.techLevel / 4) * Math.max(0.3, n.gdp / Math.max(n.population, 0.01) / 20), 3);
export const manpowerLimit = (n) => round(n.population * 1000 * (n.gov === 'F' || atWarCached(n) ? 0.06 : 0.025), 1);
const atWarCached = (n) => n._atWar === true;
/** Армія, яку держава може утримувати за поточного військового бюджету (тис.). */
export function sustainableArmy(n) {
  const gdpPc = n.gdp / Math.max(n.population, 0.01);
  const costPerSoldier = 25000 * Math.max(gdpPc, 0.3) ** 0.6 * (n.costScale ?? 1); // $ на рік
  return round((n.gdp * Math.max(n.spending.military, 0.005) * 1e9) / costPerSoldier / 1000, 1);
}

function cooldownKey(actor, kind, target) {
  return `${actor}:${kind}:${target ?? ''}`;
}
function onCooldown(state, actor, kind, target) {
  return (state.cooldowns?.[cooldownKey(actor, kind, target)] ?? -1) > state.turn;
}
function setCooldown(state, actor, kind, target, months) {
  state.cooldowns ??= {};
  state.cooldowns[cooldownKey(actor, kind, target)] = state.turn + months;
}

function needTarget(state, actor, c) {
  if (!c.target) return fail('Не вказано державу-ціль.');
  if (c.target === actor) return fail('Ціль не може бути власною державою.');
  if (!state.nations[c.target]?.alive) return fail(`Держави ${c.target} не існує.`);
  return OK;
}

/** Семантична перевірка команди. Повертає {ok} або {ok:false, error}. */
export function validateCommand(state, actor, raw) {
  const parsed = CommandSchema.safeParse({ ...EMPTY, ...raw });
  if (!parsed.success) return fail(`Некоректний формат команди: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  const c = parsed.data;
  const n = state.nations[actor];
  if (!n?.alive) return fail('Держава-виконавець не існує.');
  n._atWar = atWar(state, actor);
  const finite = (v) => typeof v === 'number' && Number.isFinite(v);

  switch (c.type) {
    case 'set_tax':
      if (!finite(c.amount) || c.amount < 0.05 || c.amount > 0.6) return fail('Податкова ставка має бути від 0.05 до 0.6.');
      return OK;
    case 'set_spending': {
      if (!c.sector || !SPENDING_LIMITS[c.sector]) return fail('Сектор має бути: military, welfare, infrastructure або research.');
      const [lo, hi] = SPENDING_LIMITS[c.sector];
      if (!finite(c.amount) || c.amount < lo || c.amount > hi) return fail(`Витрати на ${c.sector} мають бути від ${lo} до ${hi} ВВП.`);
      return OK;
    }
    case 'recruit': {
      if (!finite(c.amount) || c.amount < 1) return fail('Кількість призовників (тис.) має бути ≥ 1.');
      const free = manpowerLimit(n) - n.army;
      if (c.amount > free) return fail(`Недостатньо мобілізаційного ресурсу: доступно ${Math.max(0, round(free, 1))} тис.`);
      if (!canPay(n, recruitCost(n, c.amount))) return fail('Недостатньо коштів і кредитного ресурсу для мобілізації.');
      return OK;
    }
    case 'demobilize':
      if (!finite(c.amount) || c.amount < 1 || c.amount >= n.army) return fail(`Можна демобілізувати від 1 до ${round(n.army - 1, 1)} тис.`);
      return OK;
    case 'invest':
      if (!c.sector || !['infrastructure', 'research', 'industry', 'welfare'].includes(c.sector)) return fail('Сектор інвестицій: infrastructure, research, industry або welfare.');
      if (!finite(c.amount) || c.amount <= 0) return fail('Сума інвестиції має бути додатною.');
      if (c.amount > n.gdp * 0.1) return fail(`Разова інвестиція не може перевищувати 10% ВВП (${round(n.gdp * 0.1)} млрд $).`);
      if (!canPay(n, c.amount)) return fail('Недостатньо коштів.');
      return OK;
    case 'diplomatic_gesture': {
      const t = needTarget(state, actor, c); if (!t.ok) return t;
      if (!finite(c.amount) || c.amount < -20 || c.amount > 20 || c.amount === 0) return fail('Сила жесту: від -20 до 20 (не 0).');
      if (onCooldown(state, actor, 'gesture', c.target)) return fail('Дипломатичний жест щодо цієї держави можна робити раз на 3 місяці.');
      return OK;
    }
    case 'propose_alliance': {
      const t = needTarget(state, actor, c); if (!t.ok) return t;
      if (areAllied(state, actor, c.target)) return fail('Ви вже союзники.');
      if (warBetween(state, actor, c.target)) return fail('Неможливо під час війни між вами.');
      if (pendingProposal(state, actor, c.target, 'alliance')) return fail('Пропозиція вже очікує відповіді.');
      return OK;
    }
    case 'propose_trade': {
      const t = needTarget(state, actor, c); if (!t.ok) return t;
      if (haveTrade(state, actor, c.target)) return fail('Торговельна угода вже діє.');
      if (warBetween(state, actor, c.target)) return fail('Неможливо під час війни.');
      if (pendingProposal(state, actor, c.target, 'trade')) return fail('Пропозиція вже очікує відповіді.');
      return OK;
    }
    case 'propose_peace': {
      const t = needTarget(state, actor, c); if (!t.ok) return t;
      if (!warBetween(state, actor, c.target)) return fail('Ви не воюєте з цією державою.');
      if (!c.terms) return fail('Вкажіть умови миру: white_peace, annex_occupied або capitulation.');
      if (pendingProposal(state, actor, c.target, 'peace')) return fail('Мирна пропозиція вже очікує відповіді.');
      return OK;
    }
    case 'break_alliance': {
      const t = needTarget(state, actor, c); if (!t.ok) return t;
      if (!areAllied(state, actor, c.target)) return fail('Ви не є союзниками.');
      return OK;
    }
    case 'cancel_trade': {
      const t = needTarget(state, actor, c); if (!t.ok) return t;
      if (!haveTrade(state, actor, c.target)) return fail('Торговельної угоди немає.');
      return OK;
    }
    case 'impose_sanctions': {
      const t = needTarget(state, actor, c); if (!t.ok) return t;
      if (hasSanctions(state, actor, c.target)) return fail('Санкції вже діють.');
      return OK;
    }
    case 'lift_sanctions': {
      const t = needTarget(state, actor, c); if (!t.ok) return t;
      if (!hasSanctions(state, actor, c.target)) return fail('Санкцій немає.');
      return OK;
    }
    case 'declare_war': {
      const t = needTarget(state, actor, c); if (!t.ok) return t;
      if (warBetween(state, actor, c.target)) return fail('Війна вже триває.');
      if (areAllied(state, actor, c.target)) return fail('Спершу розірвіть союз.');
      if (hasTruce(state, actor, c.target)) return fail('Діє перемир\'я після нещодавньої війни (12 місяців).');
      if (n.army < 5) return fail('У вас немає боєздатної армії.');
      if (c.territory && state.territories[c.territory]?.owner !== c.target) return fail('Ціль війни має бути територією держави-противника.');
      return OK;
    }
    case 'send_aid': {
      const t = needTarget(state, actor, c); if (!t.ok) return t;
      if (!finite(c.amount) || c.amount <= 0) return fail('Сума допомоги має бути додатною.');
      if (c.amount > n.treasury) return fail(`У скарбниці лише ${round(n.treasury)} млрд $.`);
      return OK;
    }
    case 'crackdown':
      if (onCooldown(state, actor, 'crackdown')) return fail('Репресії можна проводити не частіше ніж раз на 6 місяців.');
      return OK;
    case 'propaganda':
      if (!finite(c.amount) || c.amount <= 0) return fail('Сума на пропаганду має бути додатною.');
      if (c.amount > n.gdp * 0.02) return fail('Не більше 2% ВВП за кампанію.');
      if (!canPay(n, c.amount)) return fail('Недостатньо коштів.');
      return OK;
    case 'change_government':
      if (!c.gov) return fail('Вкажіть новий тип уряду.');
      if (c.gov === n.gov) return fail('Цей тип уряду вже встановлено.');
      if (onCooldown(state, actor, 'gov')) return fail('Конституційні зміни можливі не частіше ніж раз на 24 місяці.');
      if (n.stability < 30) return fail('Занадто низька стабільність для реформи (потрібно ≥ 30).');
      return OK;
    case 'release_territory': {
      const t = state.territories[c.territory];
      if (!t) return fail('Невідома територія.');
      if (t.owner !== actor) return fail('Ця територія вам не належить.');
      if (t.core === actor || !NATIONS[t.core]) return fail('Ця територія не має власної національної ідентичності для незалежності.');
      if (state.nations[t.core]?.alive) return fail('Ця держава вже існує — передачу здійснюйте мирним договором.');
      if (territoriesOf(state, actor).length <= 1) return fail('Не можна звільнити останню територію.');
      return OK;
    }
    case 'respond_proposal': {
      const p = state.proposals.find((x) => x.id === c.proposal_id);
      if (!p) return fail('Пропозицію не знайдено.');
      if (p.to !== actor) return fail('Ця пропозиція адресована не вам.');
      if (typeof c.accept !== 'boolean') return fail('Вкажіть accept: true або false.');
      return OK;
    }
    case 'call_to_arms': {
      const t = needTarget(state, actor, c); if (!t.ok) return t;
      if (!areAllied(state, actor, c.target)) return fail('Закликати можна лише союзника.');
      if (!atWar(state, actor)) return fail('Ви не перебуваєте у війні.');
      if (pendingProposal(state, actor, c.target, 'join_war')) return fail('Заклик уже надіслано.');
      return OK;
    }
    default:
      return fail('Невідомий тип команди.');
  }
}

function pendingProposal(state, from, to, type) {
  return state.proposals.find((p) => p.from === from && p.to === to && p.type === type);
}

/** Перевірити та застосувати. Повертає {ok, message} або {ok:false, error}. */
export function executeCommand(state, actor, raw, source = 'player') {
  const v = validateCommand(state, actor, raw);
  if (!v.ok) return v;
  const c = CommandSchema.parse({ ...EMPTY, ...raw });
  const res = applyCommand(state, actor, c, source);
  recomputeAggregates(state);
  return res;
}

function applyCommand(state, actor, c, source) {
  const n = state.nations[actor];
  const T = c.target ? state.nations[c.target] : null;
  const ok = (message, importance = 1, nations = [actor]) => {
    if (importance > 0) addEvent(state, source === 'player' ? 'player' : 'diplomacy', message, nations, importance);
    return { ok: true, message };
  };

  switch (c.type) {
    case 'set_tax': {
      const delta = c.amount - n.taxRate;
      n.taxRate = round(c.amount, 3);
      if (delta > 0) n.approval = clamp(n.approval - delta * 120, 0, 100);
      return ok(`${n.name}: податкову ставку встановлено на ${round(c.amount * 100, 1)}%.`, source === 'player' ? 0 : 0);
    }
    case 'set_spending': {
      const old = n.spending[c.sector];
      n.spending[c.sector] = round(c.amount, 3);
      if (c.sector === 'welfare' && c.amount < old) n.approval = clamp(n.approval - (old - c.amount) * 150, 0, 100);
      return ok(`${n.name}: витрати на ${sectorName(c.sector)} — ${round(c.amount * 100, 1)}% ВВП.`, 0);
    }
    case 'recruit': {
      const cost = recruitCost(n, c.amount);
      pay(n, cost);
      n.army = round(n.army + c.amount, 1);
      n.armyQuality = round(clamp((n.armyQuality * (n.army - c.amount) + 0.5 * c.amount) / n.army, 0.3, 2.2), 3);
      n.approval = clamp(n.approval - c.amount / Math.max(n.population, 0.1) / 3, 0, 100);
      return ok(`${n.name} мобілізує ${round(c.amount, 1)} тис. військових (вартість ${cost} млрд $).`, c.amount > 50 ? 1 : 0);
    }
    case 'demobilize':
      n.army = round(n.army - c.amount, 1);
      n.approval = clamp(n.approval + 2, 0, 100);
      return ok(`${n.name} демобілізує ${round(c.amount, 1)} тис. військових.`, 0);
    case 'invest': {
      pay(n, c.amount);
      n.projects ??= [];
      n.projects.push({ id: uid('pr'), sector: c.sector, amount: c.amount, monthsLeft: 12 });
      return ok(`${n.name} запускає національну програму (${sectorName(c.sector)}) на ${round(c.amount)} млрд $.`, 1);
    }
    case 'diplomatic_gesture': {
      setCooldown(state, actor, 'gesture', c.target, 3);
      const mod = c.amount > 0 ? c.amount * (getRelation(state, actor, c.target) < -50 ? 0.4 : 0.8) : c.amount;
      changeRelation(state, actor, c.target, mod);
      remember(state, c.target, actor, c.amount > 0 ? `${n.name} зробила дружній дипломатичний жест${c.reason ? `: ${c.reason}` : ''}.` : `${n.name} публічно образила нас${c.reason ? `: ${c.reason}` : ''}.`, c.amount / 2);
      return ok(`${n.name} → ${T.name}: ${c.amount > 0 ? 'дружній жест' : 'ворожа заява'}${c.reason ? ` («${c.reason}»)` : ''}.`, source === 'ai' && Math.abs(c.amount) < 10 ? 0 : 1, [actor, c.target]);
    }
    case 'propose_alliance':
    case 'propose_trade':
    case 'propose_peace':
    case 'call_to_arms': {
      const type = { propose_alliance: 'alliance', propose_trade: 'trade', propose_peace: 'peace', call_to_arms: 'join_war' }[c.type];
      const war = type === 'peace' ? warBetween(state, actor, c.target) : null;
      const joinWarId = type === 'join_war' ? state.wars.find((w) => w.attackers.includes(actor) || w.defenders.includes(actor))?.id : null;
      const p = { id: uid('prop'), from: actor, to: c.target, type, terms: c.terms ?? null, warId: war?.id ?? joinWarId ?? null, turn: state.turn, text: c.reason ?? null };
      state.proposals.push(p);
      return { ok: true, message: `${n.name} надсилає пропозицію (${proposalName(p)}) державі ${T.name}.`, proposal: p };
    }
    case 'break_alliance': {
      for (const t of state.treaties.filter((x) => x.type === 'alliance' && x.members.includes(actor) && x.members.includes(c.target))) {
        t.members = t.members.filter((m) => m !== actor);
      }
      state.treaties = state.treaties.filter((t) => t.members.length >= 2);
      changeRelation(state, actor, c.target, -30);
      remember(state, c.target, actor, `${n.name} розірвала союз із нами.`, -15);
      return ok(`${n.name} виходить із союзу з ${T.name}.`, 2, [actor, c.target]);
    }
    case 'cancel_trade': {
      for (const t of state.treaties.filter((x) => x.type === 'trade' && x.members.includes(actor) && x.members.includes(c.target))) {
        t.members = t.members.filter((m) => m !== actor);
      }
      state.treaties = state.treaties.filter((t) => t.members.length >= 2);
      changeRelation(state, actor, c.target, -15);
      remember(state, c.target, actor, `${n.name} розірвала торговельну угоду з нами.`, -8);
      return ok(`${n.name} розриває торговельну угоду з ${T.name}.`, 1, [actor, c.target]);
    }
    case 'impose_sanctions':
      state.treaties.push({ id: uid('tr'), type: 'sanctions', name: null, members: [actor, c.target], since: { ...state.date } });
      changeRelation(state, actor, c.target, -25);
      remember(state, c.target, actor, `${n.name} запровадила проти нас санкції.`, -12);
      return ok(`${n.name} запроваджує санкції проти ${T.name}.`, 2, [actor, c.target]);
    case 'lift_sanctions':
      state.treaties = state.treaties.filter((t) => !(t.type === 'sanctions' && t.members[0] === actor && t.members[1] === c.target));
      changeRelation(state, actor, c.target, 10);
      remember(state, c.target, actor, `${n.name} зняла з нас санкції.`, 6);
      return ok(`${n.name} знімає санкції з ${T.name}.`, 1, [actor, c.target]);
    case 'declare_war': {
      const war = declareWar(state, actor, c.target, c.territory);
      if (c.reason) war.casusBelli = c.reason;
      return { ok: true, message: `Війну оголошено: ${war.name}.` };
    }
    case 'send_aid': {
      n.treasury = round(n.treasury - c.amount);
      T.treasury = round(T.treasury + c.amount);
      const impact = clamp((c.amount / Math.max(T.gdp, 1)) * 400, 1, 25);
      changeRelation(state, actor, c.target, impact);
      remember(state, c.target, actor, `${n.name} надала нам допомогу на ${round(c.amount)} млрд $.`, clamp(impact, 2, 20));
      return ok(`${n.name} надає ${T.name} допомогу: ${round(c.amount)} млрд $.`, 1, [actor, c.target]);
    }
    case 'crackdown':
      setCooldown(state, actor, 'crackdown', null, 6);
      n.unrest = clamp(n.unrest - 20, 0, 100);
      n.stability = clamp(n.stability + 6, 0, 100);
      n.approval = clamp(n.approval - (isDemocracy(n.gov) ? 20 : 8), 0, 100);
      for (const other of Object.values(state.nations)) if (other.alive && other.id !== actor && isDemocracy(other.gov)) changeRelation(state, actor, other.id, -2);
      return ok(`${n.name} проводить жорсткі репресії проти опозиції та протестувальників.`, 2);
    case 'propaganda':
      pay(n, c.amount);
      n.approval = clamp(n.approval + clamp((c.amount / n.gdp) * 800, 1, 15), 0, 100);
      return ok(`${n.name} розгортає масштабну інформаційну кампанію.`, 0);
    case 'change_government': {
      setCooldown(state, actor, 'gov', null, 24);
      const was = n.gov;
      n.gov = c.gov;
      n.stability = clamp(n.stability - 15, 0, 100);
      for (const other of Object.values(state.nations)) {
        if (!other.alive || other.id === actor) continue;
        if (isDemocracy(other.gov) && isDemocracy(c.gov) && !isDemocracy(was)) changeRelation(state, actor, other.id, 8);
        if (isDemocracy(other.gov) && !isDemocracy(c.gov) && isDemocracy(was)) changeRelation(state, actor, other.id, -10);
      }
      return ok(`🏛️ ${n.name} змінює державний устрій: ${GOV_TYPES[was]} → ${GOV_TYPES[c.gov]}.`, 2);
    }
    case 'release_territory': {
      const t = state.territories[c.territory];
      const base = NATIONS[t.core];
      t.owner = t.core;
      t.occupiedBy = null;
      const nn = makeNation(t.core, { name: base[0], gov: base[3], territories: [t] }, {}, state);
      nn.army = round(Math.max(2, nn.army * 0.4), 1);
      state.nations[t.core] = nn;
      state.memory[t.core] = { entries: [], summary: '', attitudes: { [actor]: 25 } };
      changeRelation(state, actor, t.core, 40);
      for (const other of Object.values(state.nations)) if (other.alive && other.id !== actor && isDemocracy(other.gov)) changeRelation(state, actor, other.id, 3);
      return ok(`🎉 ${n.name} надає незалежність: постає держава ${base[0]}.`, 3, [actor, t.core]);
    }
    case 'respond_proposal': {
      const p = state.proposals.find((x) => x.id === c.proposal_id);
      return resolveProposal(state, p, c.accept);
    }
    default:
      return { ok: false, error: 'Невідома команда.' };
  }
}

export function sectorName(s) {
  return { military: 'армію', welfare: 'соціальну сферу', infrastructure: 'інфраструктуру', research: 'науку', industry: 'промисловість' }[s] ?? s;
}
export function proposalName(p) {
  return { alliance: 'військовий союз', trade: 'торговельна угода', peace: `мир (${({ white_peace: 'статус-кво', annex_occupied: 'анексія окупованого', capitulation: 'капітуляція' })[p.terms] ?? ''})`, join_war: 'вступ у війну' }[p.type];
}

/** Виконати рішення щодо пропозиції (приймає адресат). */
export function resolveProposal(state, p, accept) {
  state.proposals = state.proposals.filter((x) => x.id !== p.id);
  const A = state.nations[p.from];
  const B = state.nations[p.to];
  if (!A?.alive || !B?.alive) return { ok: false, error: 'Сторона пропозиції більше не існує.' };
  if (!accept) {
    changeRelation(state, p.from, p.to, p.type === 'join_war' ? -20 : -3);
    if (p.type === 'join_war') remember(state, p.from, p.to, `${B.name} відмовилася виконати союзницький обов'язок.`, -20);
    const message = `${B.name} відхиляє пропозицію держави ${A.name}: ${proposalName(p)}.`;
    addEvent(state, 'diplomacy', message, [p.from, p.to], 1);
    return { ok: true, message };
  }
  let message;
  switch (p.type) {
    case 'alliance':
      state.treaties.push({ id: uid('tr'), type: 'alliance', name: `Союз ${A.name} — ${B.name}`, members: [p.from, p.to], since: { ...state.date } });
      changeRelation(state, p.from, p.to, 20);
      remember(state, p.to, p.from, `Ми уклали військовий союз з ${A.name}.`, 10);
      remember(state, p.from, p.to, `Ми уклали військовий союз з ${B.name}.`, 10);
      message = `🤝 ${A.name} і ${B.name} укладають військовий союз.`;
      break;
    case 'trade':
      state.treaties.push({ id: uid('tr'), type: 'trade', name: `Торговельна угода ${A.name} — ${B.name}`, members: [p.from, p.to], since: { ...state.date } });
      changeRelation(state, p.from, p.to, 10);
      remember(state, p.to, p.from, `Ми підписали торговельну угоду з ${A.name}.`, 5);
      message = `📦 ${A.name} і ${B.name} підписують торговельну угоду.`;
      break;
    case 'peace': {
      const war = state.wars.find((w) => w.id === p.warId) ?? warBetween(state, p.from, p.to);
      if (!war) return { ok: false, error: 'Війна вже завершилася.' };
      // Умови пропонує p.from — він «переможець» для annex/capitulation.
      const fromSide = war.attackers.includes(p.from) ? 'attackers' : 'defenders';
      const winnerSide = p.terms === 'white_peace' ? null : fromSide;
      endWar(state, war, winnerSide, p.terms);
      return { ok: true, message: `Мир укладено (${proposalName(p)}).` };
    }
    case 'join_war': {
      const war = state.wars.find((w) => w.id === p.warId);
      if (!war) return { ok: false, error: 'Війна вже завершилася.' };
      joinWar(state, war, p.to, war.attackers.includes(p.from) ? 'attackers' : 'defenders');
      message = `${B.name} виконує союзницький обов'язок і вступає у війну.`;
      break;
    }
  }
  const minor = p.type === 'trade' && Math.min(A.gdp, B.gdp) < 150 && state.playerId !== p.from && state.playerId !== p.to;
  if (!minor) addEvent(state, 'diplomacy', message, [p.from, p.to], p.type === 'trade' ? 1 : 2);
  return { ok: true, message };
}

/** Правилова оцінка пропозиції для AI-держави (коли Claude не залучений). */
export function evaluateProposal(state, p) {
  const rel = getRelation(state, p.to, p.from);
  const B = state.nations[p.to];
  switch (p.type) {
    case 'trade':
      return rel > -10 && !hasSanctions(state, p.to, p.from);
    case 'alliance': {
      const sharedEnemies = alliesOf(state, p.from).length + (B.warExhaustion < 50 ? 1 : 0);
      return rel > 45 || (rel > 25 && sharedEnemies > 0 && B.stability > 40);
    }
    case 'join_war':
      return rel > 30 || areAllied(state, p.from, p.to);
    case 'peace': {
      const war = state.wars.find((w) => w.id === p.warId) ?? warBetween(state, p.from, p.to);
      if (!war) return false;
      const myScore = warScoreFor(state, war, p.to);
      const ex = B.warExhaustion;
      if (p.terms === 'white_peace') return myScore < 20 || ex > 60;
      if (p.terms === 'annex_occupied') return myScore < -25 || (myScore < -10 && ex > 60);
      if (p.terms === 'capitulation') return myScore < -70;
      return false;
    }
    default:
      return false;
  }
}
