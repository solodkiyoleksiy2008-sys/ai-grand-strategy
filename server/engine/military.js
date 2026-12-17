// Військова система: оголошення війн, залучення союзників, бої, окупація, мирні договори.
import { TERRITORIES } from '../world/map.js';
import {
  addEvent, alliesOf, areAllied, changeRelation, getRelation, militaryPower, recomputeAggregates,
  territoriesOf, warBetween, warsOf, isDemocracy,
} from './state.js';
import { remember } from './memory.js';
import { clamp, random, round, uid, dateLabel } from './util.js';

export const TRUCE_MONTHS = 12;

export function hasTruce(state, a, b) {
  return (state.truces ?? []).some(
    (t) => ((t.a === a && t.b === b) || (t.a === b && t.b === a)) && t.untilTurn > state.turn,
  );
}

export function declareWar(state, attacker, defender, goalTerritory = null) {
  const A = state.nations[attacker];
  const D = state.nations[defender];
  const war = {
    id: uid('war'),
    name: `Війна: ${A.name} проти ${D.name}`,
    attackers: [attacker],
    defenders: [defender],
    goal: goalTerritory,
    score: 0,
    startDate: { ...state.date },
    months: 0,
    battles: [],
  };
  state.wars.push(war);
  changeRelation(state, attacker, defender, -60);
  A.stability = clamp(A.stability - (isDemocracy(A.gov) ? 8 : 3), 0, 100);
  addEvent(state, 'war', `⚔️ ${A.name} оголошує війну державі ${D.name}!`, [attacker, defender], 3);
  remember(state, defender, attacker, `${A.name} напала на нас і розв'язала війну.`, -30);
  remember(state, attacker, defender, `Ми оголосили війну державі ${D.name}.`, -5);

  // Союзники оборонця приходять на допомогу (AI — автоматично, гравцю — запит).
  for (const ally of alliesOf(state, defender)) {
    if (ally === attacker || areAllied(state, ally, attacker)) continue;
    const n = state.nations[ally];
    if (!n.alive || warBetween(state, ally, attacker)) continue;
    if (!n.isAI) {
      state.proposals.push({
        id: uid('prop'), from: defender, to: ally, type: 'join_war', warId: war.id, terms: null,
        turn: state.turn, text: `${D.name} закликає вас виконати союзницькі зобов'язання у війні проти ${A.name}.`,
      });
      continue;
    }
    if (getRelation(state, ally, defender) > 20 || random(state) < 0.7) joinWar(state, war, ally, 'defenders');
  }
  // Союзники нападника — лише за бажанням.
  for (const ally of alliesOf(state, attacker)) {
    const n = state.nations[ally];
    if (!n.isAI || !n.alive || areAllied(state, ally, defender) || warBetween(state, ally, defender)) continue;
    if (getRelation(state, ally, defender) < -40 && random(state) < 0.5) joinWar(state, war, ally, 'attackers');
  }
  return war;
}

export function joinWar(state, war, nationId, side) {
  if (war.attackers.includes(nationId) || war.defenders.includes(nationId)) return;
  war[side].push(nationId);
  const n = state.nations[nationId];
  const enemies = side === 'attackers' ? war.defenders : war.attackers;
  for (const e of enemies) {
    changeRelation(state, nationId, e, -40);
    remember(state, e, nationId, `${n.name} вступила у війну проти нас.`, -15);
  }
  const friends = side === 'attackers' ? war.attackers : war.defenders;
  for (const f of friends) if (f !== nationId) remember(state, f, nationId, `${n.name} прийшла нам на допомогу у війні.`, 20);
  addEvent(state, 'war', `${n.name} вступає у війну «${war.name}» на боці ${side === 'attackers' ? 'нападників' : 'оборонців'}.`, [nationId, ...enemies], 2);
}

function sidePower(state, ids) {
  return ids.reduce((s, id) => s + militaryPower(state.nations[id]), 0);
}

// Території противника, доступні для наступу (суходолом або морським десантом).
function frontTargets(state, attackersSide, defendersSide) {
  const held = new Set(
    Object.values(state.territories)
      .filter((t) => (attackersSide.includes(t.owner) && !t.occupiedBy) || attackersSide.includes(t.occupiedBy))
      .map((t) => t.id),
  );
  const land = [];
  const all = [];
  for (const t of Object.values(state.territories)) {
    if (!defendersSide.includes(t.owner) || attackersSide.includes(t.occupiedBy)) continue;
    all.push(t);
    if (TERRITORIES[t.id].neighbors.some((nb) => held.has(nb))) land.push(t);
  }
  return { land, all };
}

// Вибір наступної цілі наступу для сторони, що перемагає.
function pickFrontTarget(state, war, winners, losers) {
  const liberate = Object.values(state.territories).filter((t) => winners.includes(t.owner) && losers.includes(t.occupiedBy));
  if (liberate.length) return liberate[Math.floor(random(state) * liberate.length)];
  const { land, all } = frontTargets(state, winners, losers);
  const navyW = winners.reduce((s, id) => s + state.nations[id].navy, 0);
  const navyL = losers.reduce((s, id) => s + state.nations[id].navy, 0);
  let pool = land;
  if (!pool.length && navyW > navyL * 1.3 && Math.abs(war.score) > 30) pool = all; // морський десант
  if (!pool.length) return null;
  return pool.find((t) => t.id === war.goal) ?? pool.sort((a, b) => a.population - b.population)[Math.floor(random(state) * Math.min(3, pool.length))];
}

function setContested(state, war) {
  for (const t of Object.values(state.territories)) if (t.contestedWar === war.id) { t.contested = 0; t.contestedWar = null; }
  if (war.front) {
    const t = state.territories[war.front.territory];
    if (t) { t.contested = round(war.front.progress, 1); t.contestedWar = war.id; }
  }
}

/**
 * Поступове просування фронту: сторона, що перемагає, нарощує контроль над територією (0–100%).
 * На 100% територія окупована (або звільнена). Якщо перевага переходить до іншої сторони — фронт відкочується.
 */
function frontStep(state, war, ratio) {
  const leadSide = war.score >= 0 ? 'attackers' : 'defenders';
  const otherSide = leadSide === 'attackers' ? 'defenders' : 'attackers';
  const push = clamp(Math.abs(war.score) / 5 + Math.abs(ratio - 0.5) * 20, 1, 18);
  if (war.front && !state.territories[war.front.territory]) war.front = null;
  if (war.front) {
    const t = state.territories[war.front.territory];
    const size = 1 + Math.log10(1 + t.population) / 1.5;
    war.front.progress += (war.front.side === leadSide ? push : -push) / size;
    if (war.front.progress <= 0) war.front = null;
    else if (war.front.progress >= 100) {
      const winners = war[war.front.side];
      if (t.occupiedBy && winners.includes(t.owner)) {
        t.occupiedBy = null;
        addEvent(state, 'battle', `🏳️ ${state.nations[t.owner].name} звільняє територію ${t.name}.`, [t.owner], 2);
      } else {
        const occupier = winners.slice().sort((a, b) => militaryPower(state.nations[b]) - militaryPower(state.nations[a]))[0];
        t.occupiedBy = occupier;
        t.unrest = clamp(t.unrest + 30, 0, 100);
        addEvent(state, 'battle', `🚩 ${state.nations[occupier].name} окуповує територію ${t.name} (${state.nations[t.owner].name}).`, [occupier, t.owner], 2);
        remember(state, t.owner, occupier, `${state.nations[occupier].name} окупувала нашу територію ${t.name}.`, -12);
      }
      war.front = null;
    }
  }
  if (!war.front && Math.abs(war.score) > 8) {
    const target = pickFrontTarget(state, war, war[leadSide], war[otherSide]);
    if (target) {
      war.front = { territory: target.id, side: leadSide, progress: 1 };
      addEvent(state, 'battle', `🔥 Бої за ${target.name}: наступає ${state.nations[war[leadSide][0]].name}.`, [war[leadSide][0], target.owner], 1);
    }
  }
  if (war.front) war.front.progress = round(war.front.progress, 1);
  setContested(state, war);
}

export function processWars(state) {
  for (const war of [...state.wars]) {
    war.attackers = war.attackers.filter((id) => state.nations[id]?.alive);
    war.defenders = war.defenders.filter((id) => state.nations[id]?.alive);
    if (!war.attackers.length || !war.defenders.length) {
      endWar(state, war, war.attackers.length ? 'attackers' : 'defenders', 'capitulation');
      continue;
    }
    war.months += 1;
    const pA = sidePower(state, war.attackers);
    const pD = sidePower(state, war.defenders) * 1.2; // бонус оборони
    const ratio = pA / Math.max(pA + pD, 1);
    const swing = (ratio - 0.5) * 12 + (random(state) - 0.5) * 6 - war.score * 0.03;
    war.score = round(clamp(war.score + swing, -100, 100), 1);

    // Втрати пропорційні інтенсивності та силі протилежної сторони.
    const intensity = 0.006 + random(state) * 0.01;
    const lossA = applyCasualties(state, war.attackers, intensity * (1.2 - ratio));
    const lossD = applyCasualties(state, war.defenders, intensity * (0.2 + ratio));
    war.battles.push({ turn: state.turn, date: dateLabel(state.date), lossA, lossD, score: war.score });
    if (war.battles.length > 24) war.battles.shift();

    for (const id of [...war.attackers, ...war.defenders]) {
      const n = state.nations[id];
      n.warExhaustion = clamp(n.warExhaustion + 1.2 + (id === war.attackers[0] || id === war.defenders[0] ? 0.8 : 0), 0, 100);
    }

    frontStep(state, war, ratio);

    // Капітуляція: усі території сторони окуповані.
    for (const [side, other] of [['defenders', 'attackers'], ['attackers', 'defenders']]) {
      const lead = war[side][0];
      const ts = territoriesOf(state, lead);
      if (ts.length && ts.every((t) => t.occupiedBy && war[other].includes(t.occupiedBy))) {
        endWar(state, war, other, 'capitulation');
        break;
      }
    }

    // Затяжна війна без переможця — автоматичне перемир'я.
    if (state.wars.includes(war) && war.months > 30 && Math.abs(war.score) < 15) {
      const exA = state.nations[war.attackers[0]].warExhaustion;
      const exD = state.nations[war.defenders[0]].warExhaustion;
      if (exA > 70 && exD > 70) endWar(state, war, null, 'white_peace');
    }
  }
  recomputeAggregates(state);
}

function applyCasualties(state, side, rate) {
  let total = 0;
  for (const id of side) {
    const n = state.nations[id];
    const loss = round(n.army * clamp(rate, 0.001, 0.05), 1);
    n.army = round(Math.max(1, n.army - loss), 1);
    n.population = Math.max(0.001, n.population - loss / 1000 / 3);
    total += loss;
  }
  return round(total, 1);
}

/**
 * Завершення війни. winnerSide: 'attackers' | 'defenders' | null.
 * terms: 'white_peace' — повернення окупованого; 'annex_occupied' — переможці анексують окуповане;
 * 'capitulation' — переможці забирають усе (окуповане — окупантам, решта — лідеру).
 */
export function endWar(state, war, winnerSide, terms) {
  const idx = state.wars.indexOf(war);
  if (idx === -1) return;
  state.wars.splice(idx, 1);
  war.front = null;
  setContested(state, war);
  const winners = winnerSide ? war[winnerSide] : [];
  const losers = winnerSide ? war[winnerSide === 'attackers' ? 'defenders' : 'attackers'] : [];
  const all = [...war.attackers, ...war.defenders];
  const transferred = [];

  for (const t of Object.values(state.territories)) {
    if (!t.occupiedBy) continue;
    const involved = all.includes(t.owner) && all.includes(t.occupiedBy);
    if (!involved) continue;
    if (terms !== 'white_peace' && winners.includes(t.occupiedBy) && losers.includes(t.owner)) {
      transferred.push(`${t.name} → ${state.nations[t.occupiedBy].name}`);
      t.owner = t.occupiedBy;
    }
    t.occupiedBy = null;
  }
  if (terms === 'capitulation' && winners.length) {
    for (const l of losers) {
      for (const t of territoriesOf(state, l)) {
        t.owner = winners[0];
        transferred.push(`${t.name} → ${state.nations[winners[0]].name}`);
      }
    }
  }

  state.truces = (state.truces ?? []).filter((t) => t.untilTurn > state.turn);
  for (const a of war.attackers) for (const d of war.defenders) state.truces.push({ a, b: d, untilTurn: state.turn + TRUCE_MONTHS });

  for (const id of all) {
    const n = state.nations[id];
    if (!n) continue;
    n.warExhaustion = clamp(n.warExhaustion - 25, 0, 100);
    if (winners.includes(id)) { n.stability = clamp(n.stability + 6, 0, 100); n.approval = clamp(n.approval + 10, 0, 100); }
    if (losers.includes(id)) { n.stability = clamp(n.stability - 10, 0, 100); n.approval = clamp(n.approval - 15, 0, 100); }
  }
  for (const l of losers) for (const w of winners) remember(state, l, w, `Ми програли війну державі ${state.nations[w].name}${transferred.length ? ' і втратили території' : ''}.`, transferred.length ? -25 : -10);
  for (const w of winners) for (const l of losers) remember(state, w, l, `Ми перемогли державу ${state.nations[l].name} у війні.`, 0);

  const termText = { white_peace: 'білий мир (статус-кво)', annex_occupied: 'анексія окупованих територій', capitulation: 'повна капітуляція' }[terms];
  addEvent(
    state,
    'peace',
    `🕊️ Завершено «${war.name}»: ${termText}.${transferred.length ? ` Зміни кордонів: ${transferred.join(', ')}.` : ''}`,
    all,
    3,
  );
  recomputeAggregates(state);
  for (const id of all) {
    const n = state.nations[id];
    if (n && n.territoryCount === 0 && n.alive === false) {
      addEvent(state, 'annex', `☠️ Держава ${n.name} припинила існування.`, [id], 3);
      cleanupDeadNation(state, id);
    }
  }
}

export function cleanupDeadNation(state, id) {
  state.treaties = state.treaties
    .map((t) => ({ ...t, members: t.members.filter((m) => m !== id) }))
    .filter((t) => t.members.length >= 2);
  state.proposals = state.proposals.filter((p) => p.from !== id && p.to !== id);
  for (const w of [...state.wars]) {
    w.attackers = w.attackers.filter((m) => m !== id);
    w.defenders = w.defenders.filter((m) => m !== id);
  }
}

/** Оцінка війни з погляду держави: >0 — виграє. */
export function warScoreFor(state, war, nationId) {
  return war.attackers.includes(nationId) ? war.score : -war.score;
}

export function nationWars(state, id) {
  return warsOf(state, id).map((w) => ({ war: w, score: warScoreFor(state, w, id) }));
}
