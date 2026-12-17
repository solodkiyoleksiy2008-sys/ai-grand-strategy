// Внутрішня політика: стабільність, підтримка, заворушення, вибори, перевороти, повстання та випадкові події.
import { NATIONS } from '../data/nations.js';
import { addEvent, atWar, isDemocracy, makeNation, territoriesOf, changeRelation, recomputeAggregates } from './state.js';
import { remember } from './memory.js';
import { clamp, random, round, pick } from './util.js';

const GOV_STABILITY = { D: 62, K: 64, P: 56, A: 52, M: 58, C: 56, T: 50, J: 38, F: 58 };

export function processPolitics(state) {
  for (const n of Object.values(state.nations)) {
    if (!n.alive) continue;
    const war = atWar(state, n.id);
    const s = n.spending;
    const target =
      (GOV_STABILITY[n.gov] ?? 50) +
      (s.welfare - 0.12) * 90 +
      n.growth * 1.5 -
      n.unrest / 3 -
      n.warExhaustion / 3 -
      Math.max(0, n.inflation - 5) * 1.2 -
      Math.max(0, n.taxRate - 0.32) * 60 +
      (n.approval - 50) / 5;
    n.stability = round(clamp(n.stability + (clamp(target, 0, 100) - n.stability) * 0.07, 0, 100), 2);

    const approvalTarget = 50 + n.growth * 3 + (s.welfare - 0.12) * 120 - Math.max(0, n.inflation - 4) * 1.5 - n.warExhaustion / 4 - Math.max(0, n.taxRate - 0.3) * 80;
    n.approval = round(clamp(n.approval + (clamp(approvalTarget, 0, 100) - n.approval) * 0.05 + (random(state) - 0.5) * 1.5, 0, 100), 2);

    const unrestTarget = (100 - n.stability) / 2.2 + Math.max(0, n.inflation - 6) + Math.max(0, 40 - n.approval) / 2;
    n.unrest = round(clamp(n.unrest + (unrestTarget - n.unrest) * 0.06, 0, 100), 2);

    if (!war) n.warExhaustion = round(clamp(n.warExhaustion - 1.5, 0, 100), 2);

    // Вибори в демократіях кожні 48 місяців.
    if (isDemocracy(n.gov) && state.turn - n.lastElectionTurn >= 48) {
      n.lastElectionTurn = state.turn;
      if (n.approval < 45) {
        const old = n.leader.name;
        n.leader = { name: `Опозиційний уряд (${n.name})`, title: n.leader.title, traits: shiftTraits(state, n.leader.traits) };
        n.approval = 58;
        n.stability = clamp(n.stability - 3, 0, 100);
        addEvent(state, 'politics', `🗳️ Вибори в ${n.name}: уряд «${old}» програє, до влади приходить опозиція.`, [n.id], 2);
        remember(state, n.id, null, 'Вибори змінили уряд — новий кабінет переглядає курс попередників.', 0);
      } else {
        n.approval = clamp(n.approval + 5, 0, 100);
        addEvent(state, 'politics', `🗳️ Вибори в ${n.name}: чинна влада зберігає мандат.`, [n.id], 1);
      }
    }

    // Переворот
    if (n.stability < 18 && random(state) < 0.04) {
      const old = n.leader.name;
      n.gov = 'J';
      n.leader = { name: 'Військова рада', title: 'Голова хунти', traits: ['мілітарист', 'жорсткий', 'нестабільний'] };
      n.stability = 35;
      n.unrest = clamp(n.unrest - 15, 0, 100);
      for (const o of Object.values(state.nations)) if (o.alive && o.id !== n.id && isDemocracy(o.gov)) changeRelation(state, n.id, o.id, -8);
      addEvent(state, 'politics', `🪖 Військовий переворот у ${n.name}! «${old}» усунуто, владу захопила хунта.`, [n.id], 3);
      remember(state, n.id, null, `Військовий переворот повалив уряд «${old}».`, 0);
    } else if (n.unrest > 85 && random(state) < 0.03) {
      const newGov = isDemocracy(n.gov) ? pick(state, ['A', 'J']) : pick(state, ['D', 'P']);
      n.gov = newGov;
      n.leader = { name: 'Революційний уряд', title: 'Голова тимчасового уряду', traits: ['революційний', 'ідеалістичний', 'недосвідчений'] };
      n.stability = 30;
      n.unrest = 40;
      addEvent(state, 'politics', `🔥 Революція в ${n.name}! Старий режим впав.`, [n.id], 3);
    }
  }
  processTerritoryUnrest(state);
  randomEvents(state);
}

function shiftTraits(state, traits) {
  const pool = ['прагматичний', 'популіст', 'реформатор', 'консерватор', 'яструб', 'голуб миру', 'технократ', 'націоналіст', 'проєвропейський', 'багатовекторний'];
  return [pick(state, pool), traits?.[1] ?? pick(state, pool), pick(state, pool)];
}

// Сепаратизм: неядерні та окуповані території можуть повстати й проголосити незалежність.
function processTerritoryUnrest(state) {
  for (const t of Object.values(state.territories)) {
    const owner = state.nations[t.owner];
    if (!owner) continue;
    const foreign = t.core !== t.owner && NATIONS[t.core];
    const target = (foreign ? 45 : 5) + (100 - owner.stability) / 4 + (t.occupiedBy ? 25 : 0) - owner.spending.welfare * 60 - owner.army / Math.max(owner.population * 30, 1);
    t.unrest = round(clamp(t.unrest + (clamp(target, 0, 100) - t.unrest) * 0.05, 0, 100), 2);
    if (foreign && !t.occupiedBy && t.unrest > 70 && !state.nations[t.core]?.alive && random(state) < 0.015) {
      const base = NATIONS[t.core];
      t.owner = t.core;
      const nn = makeNation(t.core, { name: base[0], gov: base[3], territories: [t] }, {}, state);
      nn.army = round(Math.max(2, nn.army * 0.5), 1);
      nn.stability = 45;
      state.nations[t.core] = nn;
      state.memory[t.core] = { entries: [], summary: '', attitudes: { [owner.id]: -30 } };
      remember(state, t.core, owner.id, `Ми здобули незалежність, повставши проти ${owner.name}.`, -10);
      changeRelation(state, owner.id, t.core, -50);
      owner.stability = clamp(owner.stability - 6, 0, 100);
      addEvent(state, 'politics', `✊ Повстання на території ${t.name}: проголошено незалежну державу ${base[0]} (від ${owner.name}).`, [owner.id, t.core], 3);
      recomputeAggregates(state);
    }
  }
}

const RANDOM_EVENTS = [
  { p: 0.002, text: (n) => `🌊 Стихійне лихо в ${n.name}: повені та руйнування інфраструктури.`, apply: (s, n) => { for (const t of territoriesOf(s, n.id)) t.gdp = round(t.gdp * 0.985, 3); n.stability -= 3; } },
  { p: 0.0015, text: (n) => `📉 Фінансова криза в ${n.name}: обвал ринків і банківська паніка.`, apply: (s, n) => { for (const t of territoriesOf(s, n.id)) t.gdp = round(t.gdp * 0.97, 3); n.approval -= 8; n.inflation += 3; } },
  { p: 0.0015, text: (n) => `🔬 Технологічний прорив у ${n.name}: нові галузі приваблюють інвестиції.`, apply: (s, n) => { n.techLevel = Math.min(10, n.techLevel + 0.15); } },
  { p: 0.002, text: (n) => `📢 Масові протести в ${n.name}: опозиція вимагає змін.`, apply: (s, n) => { n.unrest += 12; n.approval -= 6; }, cond: (n) => n.approval < 45 },
  { p: 0.0012, text: (n) => `🛢️ Відкриття великих родовищ ресурсів у ${n.name}.`, apply: (s, n) => { for (const t of territoriesOf(s, n.id)) t.gdp = round(t.gdp * 1.02, 3); } },
  { p: 0.001, text: (n) => `🦠 Епідемія в ${n.name}: навантаження на систему охорони здоров'я.`, apply: (s, n) => { n.stability -= 4; for (const t of territoriesOf(s, n.id)) t.gdp = round(t.gdp * 0.99, 3); } },
  { p: 0.0015, text: (n) => `🕵️ Корупційний скандал в уряді ${n.name}.`, apply: (s, n) => { n.approval -= 10; }, cond: (n) => isDemocracy(n.gov) || n.gov === 'P' },
];

function randomEvents(state) {
  for (const n of Object.values(state.nations)) {
    if (!n.alive) continue;
    for (const ev of RANDOM_EVENTS) {
      if (ev.cond && !ev.cond(n)) continue;
      if (random(state) < ev.p * 0.6) {
        ev.apply(state, n);
        n.stability = clamp(n.stability, 0, 100);
        n.approval = clamp(n.approval, 0, 100);
        n.unrest = clamp(n.unrest, 0, 100);
        addEvent(state, 'event', ev.text(n), [n.id], n.gdp > 500 ? 2 : n.gdp > 60 || !n.isAI ? 1 : 0);
      }
    }
  }
}
