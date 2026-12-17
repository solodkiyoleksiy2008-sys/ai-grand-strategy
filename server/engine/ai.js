// Правиловий AI держав: працює щомісяця для КОЖНОЇ держави, незалежно від гравця.
// Стратегічний шар Claude (server/ai/strategist.js) періодично додає глибші рішення для ключових держав.
import {
  alliesOf, areAllied, atWar, getRelation, haveTrade, hasSanctions, isDemocracy, militaryPower,
  neighborsOf, warsOf, changeRelation, baseRelation, addEvent,
} from './state.js';
import { executeCommand, evaluateProposal, resolveProposal, cmd, manpowerLimit, recruitCost, canPay, sustainableArmy } from './commands.js';
import { warScoreFor, hasTruce } from './military.js';
import { random, round, clamp } from './util.js';
import { startInitiative, activeInitiatives } from './initiatives.js';

const AGGRESSIVE_TRAITS = ['агресив', 'експансіоніст', 'реваншист', 'мілітарист', 'фанатик', 'яструб', 'провокатор', 'ризиков'];

export function aggression(n) {
  let a = { F: 2.2, J: 1.5, A: 1.2, C: 1.1, T: 1.2, M: 0.9, P: 0.7, D: 0.4, K: 0.45 }[n.gov] ?? 1;
  for (const t of n.leader?.traits ?? []) if (AGGRESSIVE_TRAITS.some((k) => t.includes(k))) a += 0.6;
  return a;
}

function threatLevel(state, n) {
  const own = militaryPower(n) + alliesOf(state, n.id).reduce((s, a) => s + militaryPower(state.nations[a]) * 0.5, 0);
  let maxThreat = 0;
  for (const nb of neighborsOf(state, n.id)) {
    const rel = getRelation(state, n.id, nb);
    if (rel > -25 && !warsOf(state, n.id).length) continue;
    maxThreat = Math.max(maxThreat, militaryPower(state.nations[nb]) / Math.max(own, 1));
  }
  return maxThreat;
}

export function runRuleAI(state) {
  for (const n of Object.values(state.nations)) {
    if (!n.alive || !n.isAI) continue;
    try {
      aiFiscal(state, n);
      aiMilitary(state, n);
      if (random(state) < 0.25) aiDiplomacy(state, n);
      aiWar(state, n);
      if (n.gdp > 40 && random(state) < 0.03) aiInitiative(state, n);
    } catch (e) {
      console.error('AI error for', n.id, e);
    }
  }
  processProposalsForAI(state);
  driftRelations(state);
}

/** Власні довгострокові програми AI-держав: відповідають на їхні поточні проблеми. */
function aiInitiative(state, n) {
  if (activeInitiatives(state, n.id).length >= 3) return;
  const options = [];
  const threat = threatLevel(state, n);
  if (n.inflation > 10) options.push(['crisis_response', 6]);
  if (n.stability < 40) options.push(['social_program', 5], ['propaganda_campaign', isDemocracy(n.gov) ? 1 : 4]);
  if (n.growth < 1.5) options.push(['economic_reform', 3], ['investment_attraction', n.stability > 40 ? 3 : 0], ['export_development', 2]);
  if (threat > 0.8 || atWar(state, n.id)) options.push(['defense_industry', 3], ['military_buildup', 3 * aggression(n)]);
  options.push(['infrastructure_program', 1.5], ['education_science', n.techLevel < 6 ? 1.5 : 0.7], ['energy_independence', 0.6]);
  // Дипломатія: зближення з державою, з якою вже непогані відносини.
  const partners = Object.values(state.nations).filter((o) => o.alive && o.id !== n.id && o.gdp > n.gdp * 0.3
    && getRelation(state, n.id, o.id) > 15 && !areAllied(state, n.id, o.id));
  const partner = partners.length ? partners[Math.floor(random(state) * partners.length)] : null;
  if (partner) {
    options.push(['diplomatic_campaign', 1]);
    if (!haveTrade(state, n.id, partner.id)) options.push(['trade_negotiation', 1.5]);
    if (threat > 0.6 && getRelation(state, n.id, partner.id) > 35) options.push(['alliance_negotiation', 1.2]);
  }
  const total = options.reduce((s, [, w]) => s + w, 0);
  let r = random(state) * total;
  const [kind] = options.find(([, w]) => (r -= w) <= 0) ?? options[0];
  const durations = { mobilization: 3, propaganda_campaign: 6, crisis_response: 9, social_program: 12, trade_negotiation: 6, alliance_negotiation: 9, diplomatic_campaign: 12 };
  const needsTarget = ['diplomatic_campaign', 'trade_negotiation', 'alliance_negotiation'].includes(kind);
  startInitiative(state, n.id, {
    kind, target: needsTarget ? partner?.id ?? null : null, duration: durations[kind] ?? 18,
    intensity: n.treasury > n.gdp * 0.02 ? 'medium' : 'low', title: null,
  }, { source: 'ai' });
}

function act(state, n, c) {
  const r = executeCommand(state, n.id, c, 'ai');
  return r.ok;
}

function aiFiscal(state, n) {
  const b = n.lastBudget;
  if (!b) return;
  const debtRatio = n.debt / Math.max(n.gdp, 0.01);
  if (!atWar(state, n.id) && (n.inflation > 12 || debtRatio > 1.2) && n.spending.military > 0.03) {
    act(state, n, cmd('set_spending', { sector: 'military', amount: round(Math.max(0.03, n.spending.military - 0.01), 3) }));
    return;
  }
  if (b.balance < -0.03 * n.gdp && debtRatio > 0.9) {
    if (n.taxRate < 0.42 && n.approval > 35) act(state, n, cmd('set_tax', { amount: round(n.taxRate + 0.01, 3) }));
    else if (n.spending.welfare > 0.06) act(state, n, cmd('set_spending', { sector: 'welfare', amount: round(n.spending.welfare - 0.005, 3) }));
  } else if (b.balance > 0.02 * n.gdp && n.unrest > 30 && n.spending.welfare < 0.3) {
    act(state, n, cmd('set_spending', { sector: 'welfare', amount: round(n.spending.welfare + 0.005, 3) }));
  } else if (b.balance > 0.03 * n.gdp && n.spending.research < 0.04 && random(state) < 0.3) {
    act(state, n, cmd('set_spending', { sector: 'research', amount: round(n.spending.research + 0.002, 3) }));
  }
  if (n.unrest > 70 && !isDemocracy(n.gov) && random(state) < 0.2) act(state, n, cmd('crackdown'));
}

function aiMilitary(state, n) {
  const threat = threatLevel(state, n);
  const war = atWar(state, n.id);
  if ((threat > 0.8 || war) && n.spending.military < (war ? 0.12 : 0.05)) {
    act(state, n, cmd('set_spending', { sector: 'military', amount: round(n.spending.military + 0.004, 3) }));
  } else if (!war && n.spending.military > 0.05 && threat < 0.8) {
    act(state, n, cmd('set_spending', { sector: 'military', amount: round(n.spending.military - 0.005, 3) }));
  } else if (!war && threat < 0.3 && n.spending.military > 0.03 && random(state) < 0.1) {
    act(state, n, cmd('set_spending', { sector: 'military', amount: round(n.spending.military - 0.002, 3) }));
  }
  if (!war && n.army > sustainableArmy(n) * 1.3 && n.army > 10) {
    act(state, n, cmd('demobilize', { amount: round(n.army * 0.04, 1) }));
  }
  // Реваншисти з територіальними претензіями переозброюються в мирний час.
  const hasClaims = (state.claims ?? []).some((c) => c[0] === n.id && state.nations[c[1]]?.alive);
  if (!war && hasClaims && aggression(n) >= 1.5) {
    if (n.spending.military < 0.14) act(state, n, cmd('set_spending', { sector: 'military', amount: round(Math.min(0.14, n.spending.military + 0.004), 3) }));
    const free = Math.min(manpowerLimit(n), sustainableArmy(n)) - n.army;
    if (free > 5 && canPay(n, recruitCost(n, Math.min(free, n.army * 0.02 + 2)))) act(state, n, cmd('recruit', { amount: round(Math.min(free, n.army * 0.02 + 2), 1) }));
  }
  if (threat > 1 || war) {
    const cap = sustainableArmy(n) * (war ? 1.5 : 1.1);
    const free = Math.min(manpowerLimit(n), cap) - n.army;
    const want = round(Math.min(free, n.army * 0.03 + 1), 1);
    if (want >= 1 && canPay(n, recruitCost(n, want)) && n.debt / Math.max(n.gdp, 1) < 1.4) act(state, n, cmd('recruit', { amount: want }));
  }
}

function aiDiplomacy(state, n) {
  // Підтримка дружніх держав, на які напали.
  if (n.treasury > n.gdp * 0.01 && n.gdp > 200) {
    for (const w of state.wars) {
      for (const d of w.defenders) {
        if (d === n.id || w.attackers.includes(n.id) || w.defenders.includes(n.id)) continue;
        if (getRelation(state, n.id, d) > 45 && getRelation(state, n.id, w.attackers[0]) < 0 && random(state) < 0.3) {
          act(state, n, cmd('send_aid', { target: d, amount: round(Math.min(n.treasury * 0.2, n.gdp * 0.0008), 2) }));
          return;
        }
      }
    }
  }
  const ids = Object.keys(state.nations).filter((id) => id !== n.id && state.nations[id].alive);
  const candidates = [...neighborsOf(state, n.id), ids[Math.floor(random(state) * ids.length)]];
  const other = candidates[Math.floor(random(state) * candidates.length)];
  if (!other) return;
  const rel = getRelation(state, n.id, other);
  if (rel > 30 && !haveTrade(state, n.id, other) && !atWar(state, other)) {
    act(state, n, cmd('propose_trade', { target: other }));
  } else if (rel > 60 && !areAllied(state, n.id, other) && threatLevel(state, n) > 0.5) {
    act(state, n, cmd('propose_alliance', { target: other }));
  } else if (rel < -55 && !hasSanctions(state, n.id, other) && isDemocracy(n.gov) && n.gdp > 100) {
    act(state, n, cmd('impose_sanctions', { target: other }));
  } else if (rel > -10 && hasSanctions(state, n.id, other) && random(state) < 0.2) {
    act(state, n, cmd('lift_sanctions', { target: other }));
  } else if (rel < 20 && rel > -40 && random(state) < 0.3) {
    act(state, n, cmd('diplomatic_gesture', { target: other, amount: 5 }));
  }
}

function aiWar(state, n) {
  // Мир, якщо війна йде погано
  for (const w of warsOf(state, n.id)) {
    const lead = w.attackers[0] === n.id || w.defenders[0] === n.id;
    if (!lead) continue;
    const score = warScoreFor(state, w, n.id);
    const enemy = w.attackers.includes(n.id) ? w.defenders[0] : w.attackers[0];
    if (state.proposals.some((p) => p.from === n.id && p.type === 'peace')) continue;
    if (score < -35 || n.warExhaustion > 75) {
      act(state, n, cmd('propose_peace', { target: enemy, terms: score < -60 ? 'annex_occupied' : 'white_peace' }));
    } else if (score > 45 && random(state) < 0.15) {
      act(state, n, cmd('propose_peace', { target: enemy, terms: score > 85 ? 'capitulation' : 'annex_occupied' }));
    }
  }
  if (atWar(state, n.id) || n.stability < 45 || n.warExhaustion > 20) return;
  const ag = aggression(n);
  if (random(state) > 0.003 * ag) return;
  const myPower = militaryPower(n);
  const claims = new Set((state.claims ?? []).filter((c) => c[0] === n.id).map((c) => c[1]));
  let best = null;
  for (const nb of neighborsOf(state, n.id)) {
    const T = state.nations[nb];
    if (!T?.alive || areAllied(state, n.id, nb) || hasTruce(state, n.id, nb)) continue;
    const rel = getRelation(state, n.id, nb);
    const claim = claims.has(nb);
    if (rel > (claim ? 0 : isDemocracy(n.gov) ? -75 : -55)) continue;
    // Оборона цілі: власна армія + союзники + «покровителі» (держави з дуже теплими відносинами до цілі).
    let defense = militaryPower(T) * 1.2 + alliesOf(state, nb).reduce((s, a) => s + militaryPower(state.nations[a]) * 0.6, 0);
    for (const o of Object.values(state.nations)) {
      if (!o.alive || o.id === n.id || o.id === nb || areAllied(state, o.id, nb)) continue;
      if (getRelation(state, o.id, nb) > 45 && getRelation(state, o.id, n.id) < 20) defense += militaryPower(o) * 0.25;
    }
    const ratio = myPower / Math.max(defense, 1);
    if (T.nuclear && !n.nuclear) continue;
    if (ratio > (claim ? 1.2 : 1.8) && (!best || ratio > best.ratio)) best = { id: nb, ratio, claim };
  }
  if (best) act(state, n, cmd('declare_war', { target: best.id, reason: best.claim ? 'Історичні територіальні претензії' : 'Загроза безпеці та ворожість' }));
}

export function processProposalsForAI(state) {
  for (const p of [...state.proposals]) {
    const to = state.nations[p.to];
    if (!to?.alive || !state.nations[p.from]?.alive) {
      state.proposals = state.proposals.filter((x) => x !== p);
      continue;
    }
    if (!to.isAI) {
      // Пропозиції гравцю живуть 6 місяців.
      if (state.turn - p.turn > 6) state.proposals = state.proposals.filter((x) => x !== p);
      continue;
    }
    if (p.claudePending) continue; // рішення ухвалює Claude (переговори)
    if (state.turn - p.turn < 1) continue; // AI «обдумує» щонайменше місяць
    resolveProposal(state, p, evaluateProposal(state, p));
  }
}

// Відносини повільно повертаються до бази (ідеологія + довготривала пам'ять + договори).
function driftRelations(state) {
  for (const [key, val] of Object.entries(state.relations)) {
    const [a, b] = key.split('|');
    if (!state.nations[a]?.alive || !state.nations[b]?.alive) {
      delete state.relations[key];
      continue;
    }
    let target = baseRelation(state, a, b);
    if (areAllied(state, a, b)) target += 40;
    if (haveTrade(state, a, b)) target += 15;
    if (hasSanctions(state, a, b) || hasSanctions(state, b, a)) target -= 30;
    if (warsOf(state, a).some((w) => (w.attackers.includes(a) && w.defenders.includes(b)) || (w.attackers.includes(b) && w.defenders.includes(a)))) target = -90;
    const nv = round(val + (clamp(target, -100, 100) - val) * 0.015, 1);
    state.relations[key] = nv;
  }
}


