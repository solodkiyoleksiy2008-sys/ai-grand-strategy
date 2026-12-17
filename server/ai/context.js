// Формування стислого текстового опису стану світу для промптів Claude.
import {
  alliesOf, getRelation, govName, neighborsOf, treatiesOf, warsOf, hasSanctions, enemiesOf,
} from '../engine/state.js';
import { memoryDigest } from '../engine/memory.js';
import { warScoreFor } from '../engine/military.js';
import { dateLabel, round } from '../engine/util.js';
import { COMMAND_TYPES } from '../engine/commands.js';

const fmt = (v) => (Math.abs(v) >= 100 ? Math.round(v) : round(v, 1));

export function nationLine(state, n) {
  return `${n.id} «${n.name}» — ${govName(n.gov)}; ВВП ${fmt(n.gdp)} млрд $ (зрост. ${n.growth}%), населення ${fmt(n.population)} млн, армія ${fmt(n.army)} тис. (якість ${round(n.armyQuality, 2)}), технології ${round(n.techLevel, 1)}/10, стабільність ${Math.round(n.stability)}, підтримка ${Math.round(n.approval)}${n.nuclear ? ', ядерна держава' : ''}`;
}

export function nationDetail(state, id, viewer = null) {
  const n = state.nations[id];
  const lines = [nationLine(state, n)];
  lines.push(`Лідер: ${n.leader.name} (${n.leader.title}); риси: ${n.leader.traits.join(', ')}`);
  lines.push(`Фінанси: скарбниця ${fmt(n.treasury)} млрд $, борг ${Math.round((n.debt / Math.max(n.gdp, 0.01)) * 100)}% ВВП, податки ${Math.round(n.taxRate * 100)}%, інфляція ${n.inflation}%, бюджет: армія ${round(n.spending.military * 100, 1)}%, соцсфера ${round(n.spending.welfare * 100, 1)}%, інфраструктура ${round(n.spending.infrastructure * 100, 1)}%, наука ${round(n.spending.research * 100, 1)}% ВВП; заворушення ${Math.round(n.unrest)}, втома від війни ${Math.round(n.warExhaustion)}`);
  const allies = alliesOf(state, id).map((a) => state.nations[a].name);
  if (allies.length) lines.push(`Союзники: ${allies.join(', ')}`);
  const tr = treatiesOf(state, id, 'trade').map((t) => t.name ?? t.members.filter((m) => m !== id).join(','));
  if (tr.length) lines.push(`Торговельні угоди: ${tr.join('; ')}`);
  const sanc = state.treaties.filter((t) => t.type === 'sanctions' && t.members.includes(id)).map((t) => (t.members[0] === id ? `ми проти ${t.members[1]}` : `${t.members[0]} проти нас`));
  if (sanc.length) lines.push(`Санкції: ${sanc.join(', ')}`);
  for (const w of warsOf(state, id)) {
    const enemies = (w.attackers.includes(id) ? w.defenders : w.attackers).map((e) => state.nations[e]?.name).join(', ');
    lines.push(`ВІЙНА «${w.name}» проти: ${enemies}; рахунок війни для нас: ${round(warScoreFor(state, w, id), 0)} (від -100 до 100), триває ${w.months} міс.${w.front ? `; фронт: ${state.territories[w.front.territory]?.name} ${Math.round(w.front.progress)}%` : ''}`);
  }
  const nb = neighborsOf(state, id).map((x) => `${x} ${state.nations[x]?.name} (відносини ${Math.round(getRelation(state, id, x))})`);
  if (nb.length) lines.push(`Сусіди: ${nb.join('; ')}`);
  if (viewer && viewer !== id) lines.push(`Відносини з ${state.nations[viewer]?.name}: ${Math.round(getRelation(state, id, viewer))}`);
  const occupied = Object.values(state.territories).filter((t) => t.owner === id && t.occupiedBy).map((t) => `${t.name} (окупує ${t.occupiedBy})`);
  if (occupied.length) lines.push(`Наші окуповані території: ${occupied.join(', ')}`);
  const claims = (state.claims ?? []).filter((c) => c[0] === id).map((c) => c[1]);
  if (claims.length) lines.push(`Історичні претензії до: ${claims.join(', ')}`);
  const mem = memoryDigest(state, id, 12);
  if (mem) lines.push(`ПАМ'ЯТЬ УРЯДУ:\n${mem}`);
  return lines.join('\n');
}

export function worldOverview(state, limit = 22) {
  const majors = Object.values(state.nations).filter((n) => n.alive).sort((a, b) => b.gdp - a.gdp).slice(0, limit);
  const wars = state.wars.map((w) => `- «${w.name}»: ${w.attackers.join('+')} проти ${w.defenders.join('+')}, рахунок ${round(w.score, 0)}`);
  const alliances = state.treaties.filter((t) => t.type === 'alliance' && t.members.length > 2).map((t) => `${t.name}: ${t.members.join(', ')}`);
  const events = state.events.filter((e) => e.importance >= 2).slice(-20).map((e) => `- [${dateLabel(e.date)}] ${e.text}`);
  return [
    `Дата: ${dateLabel(state.date)} (сценарій «${state.scenarioName}»). Гравець керує державою ${state.playerId} «${state.nations[state.playerId]?.name}».`,
    'ПРОВІДНІ ДЕРЖАВИ:',
    ...majors.map((n) => `- ${nationLine(state, n)}`),
    'ВІЙНИ:',
    ...(wars.length ? wars : ['- немає']),
    'БЛОКИ:',
    ...(alliances.length ? alliances.map((a) => `- ${a}`) : ['- немає']),
    'ОСТАННІ ВАЖЛИВІ ПОДІЇ:',
    ...(events.length ? events : ['- немає']),
  ].join('\n');
}

export const COMMANDS_HELP = `ДОСТУПНІ КОМАНДИ (поле type; невикористані поля = null):
- set_tax: amount = податкова ставка 0.05–0.6
- set_spending: sector (military|welfare|infrastructure|research), amount = частка ВВП (military ≤0.4, welfare ≤0.35, infrastructure ≤0.12, research ≤0.08)
- recruit: amount = тисячі призовників; demobilize: amount = тисячі
- invest: sector (infrastructure|research|industry|welfare), amount = млрд $ (≤10% ВВП) — разова 12-місячна програма
- diplomatic_gesture: target, amount від -20 (образа) до 20 (дружній жест), reason = суть жесту
- propose_alliance | propose_trade: target
- propose_peace: target, terms (white_peace — статус-кво | annex_occupied — ми анексуємо окуповане нами | capitulation — противник капітулює)
- call_to_arms: target = союзник, якого кличемо у нашу війну
- break_alliance | cancel_trade | impose_sanctions | lift_sanctions: target
- declare_war: target, territory = ціль війни (територія противника, або null), reason = casus belli
- send_aid: target, amount = млрд $ зі скарбниці
- crackdown — репресії (стабільність↑, підтримка↓); propaganda: amount = млрд $ (≤2% ВВП)
- change_government: gov (D парламентська демократія, P президентська республіка, A авторитаризм, M абсолютна монархія, C комуністична, T теократія, J хунта, F фашистська диктатура, K конституційна монархія)
- release_territory: territory = підвладна територія з іншою національною ідентичністю — надати незалежність
- respond_proposal: proposal_id, accept (true/false)
Коди держав і територій — ISO3 (наприклад UKR, USA, DEU). Кожна команда буде перевірена рушієм гри; неможливі команди відхиляються.
Допустимі типи: ${COMMAND_TYPES.join(', ')}.`;

export function enemyList(state, id) {
  return enemiesOf(state, id);
}
export { hasSanctions };
