// AI-агенти на основі Claude: лідери держав (дипломатія), стратегічний шар, накази гравця, хроніка, пам'ять.
import { z } from 'zod';
import { structuredCall } from './llm.js';
import { worldOverview, nationDetail, COMMANDS_HELP } from './context.js';
import { CommandSchema, executeCommand, resolveProposal, proposalName } from '../engine/commands.js';
import { InitiativeSchema, startInitiative, INITIATIVE_KINDS, KINDS } from '../engine/initiatives.js';
import { addEvent, changeRelation, atWar } from '../engine/state.js';
import { remember, needsSummary, MEMORY_LIMIT } from '../engine/memory.js';
import { clamp, dateLabel, uid, round } from '../engine/util.js';

const ROLEPLAY_RULES = `Ти — рушій політичної симуляції в grand strategy sandbox. Ти відіграєш уряди держав як раціональних, але людських акторів із власними інтересами, ідеологією, страхами та пам'яттю.
Правила:
- Дій в інтересах СВОЄЇ держави, зважаючи на її економіку, армію, союзи, внутрішню політику та пам'ять про минулі події. Не підігравай гравцю.
- Будь послідовним із рисами лідера та історією відносин; пам'ятай образи та послуги.
- Пропонуй лише дії, які реально можливі в межах наданих команд і ресурсів держави.
- Пиши українською мовою. Відповідай лише JSON за заданою схемою.
- Це вигадана симуляція: висловлювання є ігровою дипломатією, а не реальною позицією реальних осіб.`;

const nationIdSchema = z.string().min(2).max(4);

// ---------- 1. Дипломатичні переговори з лідером ----------
export const LeaderReplySchema = z.object({
  reply: z.string().min(1).max(2500).describe('Пряма відповідь лідера гравцеві від першої особи'),
  tone: z.enum(['friendly', 'neutral', 'cold', 'hostile']),
  relation_change: z.number().min(-15).max(15).describe('Зміна відносин після розмови'),
  proposal_decisions: z.array(z.object({ proposal_id: z.string(), accept: z.boolean(), reason: z.string().max(400) })).max(5),
  commands: z.array(CommandSchema).max(3).describe('Дії, які лідер здійснює в результаті розмови (виконавець — його держава)'),
  memory_note: z.string().max(300).nullable().describe('Що уряд запам\'ятає з цієї розмови (або null)'),
});

export async function leaderChat(state, targetId, message) {
  const player = state.playerId;
  const T = state.nations[targetId];
  const P = state.nations[player];
  state.chats[targetId] ??= [];
  const chat = state.chats[targetId];
  const pending = state.proposals.filter((p) => p.from === player && p.to === targetId);
  const history = chat.slice(-12).map((m) => ({ role: m.role === 'player' ? 'user' : 'assistant', content: m.role === 'player' ? m.text : JSON.stringify({ reply: m.text }) }));
  // Історія має чергуватися user/assistant і починатися з user.
  while (history.length && history[0].role !== 'user') history.shift();

  const system = `${ROLEPLAY_RULES}\nЗараз ти — ${T.leader.name}, ${T.leader.title} держави ${T.name} (${T.id}). Ти ведеш приватні переговори з керівництвом держави ${P.name} (${player}).`;
  const prompt = `СТАН СВІТУ:\n${worldOverview(state)}\n\nТВОЯ ДЕРЖАВА:\n${nationDetail(state, targetId, player)}\n\nСПІВРОЗМОВНИК:\n${nationDetail(state, player)}\n\n${
    pending.length ? `ПРОПОЗИЦІЇ ВІД СПІВРОЗМОВНИКА, ЩО ЧЕКАЮТЬ ТВОГО РІШЕННЯ:\n${pending.map((p) => `- id=${p.id}: ${proposalName(p)}${p.text ? ` («${p.text}»)` : ''}`).join('\n')}\nМожеш прийняти/відхилити їх через proposal_decisions.\n` : ''
  }\n${COMMANDS_HELP}\n\nПОВІДОМЛЕННЯ ВІД ${P.leader.name} (${P.name}):\n«${message}»\n\nДай відповідь як ${T.leader.name}. Команди в commands виконуватиме твоя держава (${targetId}).`;

  const result = await structuredCall({ system, prompt, schema: LeaderReplySchema, effort: 'medium', history, label: `chat:${targetId}`, log: state.aiLog });

  chat.push({ role: 'player', text: message, turn: state.turn, date: dateLabel(state.date) });
  chat.push({ role: 'leader', text: result.reply, tone: result.tone, turn: state.turn, date: dateLabel(state.date) });
  if (chat.length > 40) chat.splice(0, chat.length - 40);

  changeRelation(state, targetId, player, clamp(result.relation_change, -15, 15));
  const outcomes = [];
  for (const d of result.proposal_decisions) {
    const p = state.proposals.find((x) => x.id === d.proposal_id && x.from === player && x.to === targetId);
    if (!p) { outcomes.push({ ok: false, error: `Пропозиція ${d.proposal_id} не знайдена — рішення проігноровано.` }); continue; }
    outcomes.push({ ...resolveProposal(state, p, d.accept), reason: d.reason });
  }
  for (const c of result.commands) {
    outcomes.push({ ...executeCommand(state, targetId, c, 'ai'), command: c });
  }
  if (result.memory_note) remember(state, targetId, player, `Переговори з ${P.name}: ${result.memory_note}`, result.relation_change / 2);
  return { reply: result.reply, tone: result.tone, relationChange: result.relation_change, outcomes };
}

// ---------- 2. Рішення лідера щодо офіційної пропозиції ----------
const ProposalDecisionSchema = z.object({
  accept: z.boolean(),
  statement: z.string().max(600).describe('Офіційна заява щодо рішення'),
});

export async function decideProposal(state, proposal) {
  const T = state.nations[proposal.to];
  const F = state.nations[proposal.from];
  const system = `${ROLEPLAY_RULES}\nЗараз ти — ${T.leader.name}, ${T.leader.title} держави ${T.name} (${T.id}).`;
  const prompt = `СТАН СВІТУ:\n${worldOverview(state)}\n\nТВОЯ ДЕРЖАВА:\n${nationDetail(state, T.id, F.id)}\n\nДЕРЖАВА, ЩО ПРОПОНУЄ:\n${nationDetail(state, F.id)}\n\nОФІЦІЙНА ПРОПОЗИЦІЯ від ${F.name}: ${proposalName(proposal)}${proposal.text ? `. Супровідний лист: «${proposal.text}»` : ''}.\nПрийми рішення в інтересах своєї держави.`;
  const r = await structuredCall({ system, prompt, schema: ProposalDecisionSchema, effort: 'low', label: `proposal:${T.id}`, log: state.aiLog });
  return r;
}

// ---------- 3. Стратегічний хід AI-держав ----------
export const StrategySchema = z.object({
  decisions: z.array(z.object({
    nation: nationIdSchema,
    assessment: z.string().max(800).describe('Внутрішня оцінка ситуації урядом'),
    public_statement: z.string().max(500).nullable().describe('Публічна заява для світових ЗМІ або null'),
    commands: z.array(CommandSchema).max(4),
    initiatives: z.array(InitiativeSchema).max(2).describe('Нові довгострокові програми чи переговори (або порожньо)'),
    memory_note: z.string().max(300).nullable(),
  })).max(10),
});

export function pickStrategicNations(state, count) {
  const alive = Object.values(state.nations).filter((n) => n.alive && n.isAI);
  const scored = alive.map((n) => {
    let s = Math.log10(1 + n.gdp) * 10 + Math.log10(1 + n.army) * 4;
    if (atWar(state, n.id)) s += 25;
    if (state.proposals.some((p) => p.to === n.id || p.from === n.id)) s += 8;
    const lastTurn = n.lastStrategicTurn ?? -999;
    s += Math.min(30, (state.turn - lastTurn) / 2); // ротація
    return { id: n.id, s };
  });
  return scored.sort((a, b) => b.s - a.s).slice(0, count).map((x) => x.id);
}

export async function strategicTurn(state, nationIds) {
  const system = `${ROLEPLAY_RULES}\nТи одночасно керуєш урядами кількох держав (кожна діє незалежно, у власних інтересах, без координації між собою, якщо вони не союзники). Ухвали стратегічні рішення на найближчі місяці.`;
  const prompt = `СТАН СВІТУ:\n${worldOverview(state)}\n\n${nationIds.map((id) => `=== ДЕРЖАВА ${id} ===\n${nationDetail(state, id)}`).join('\n\n')}\n\n${COMMANDS_HELP}\n\nДОВГОСТРОКОВІ ПРОГРАМИ (initiatives.kind): ${INITIATIVE_KINDS.map((k) => `${k} — ${KINDS[k].name} (${KINDS[k].min}–${KINDS[k].max} міс.${KINDS[k].target ? ', потрібен target' : ''})`).join('; ')}. intensity: low|medium|high.\n\nДля КОЖНОЇ держави (${nationIds.join(', ')}) поверни одне рішення: оцінку, необов'язкову публічну заяву, 0–4 команди та 0–2 нові програми. Уникай безглуздих дій; війну оголошуй лише за реальних мотивів і шансів. Поле nation — код держави.`;
  const result = await structuredCall({ system, prompt, schema: StrategySchema, effort: 'medium', label: `strategy:${nationIds.join(',')}`, log: state.aiLog });

  const report = [];
  for (const d of result.decisions) {
    if (!nationIds.includes(d.nation) || !state.nations[d.nation]?.alive || !state.nations[d.nation].isAI) {
      report.push({ nation: d.nation, error: 'Держава не входила до запиту — рішення відхилено.' });
      continue;
    }
    const n = state.nations[d.nation];
    n.lastStrategicTurn = state.turn;
    n.lastAssessment = d.assessment;
    const results = d.commands.map((c) => ({ command: c, ...executeCommand(state, d.nation, c, 'ai') }));
    for (const ini of d.initiatives ?? []) results.push({ initiative: ini, ...startInitiative(state, d.nation, ini, { source: 'ai' }) });
    if (d.public_statement) {
      addEvent(state, 'statement', `🎙️ ${n.leader.name} (${n.name}): «${d.public_statement}»`, [d.nation], 2);
    }
    if (d.memory_note) remember(state, d.nation, null, d.memory_note, 0);
    report.push({ nation: d.nation, assessment: d.assessment, results });
  }
  return report;
}

// ---------- 4. Довільні накази гравця ----------
export const OrderSchema = z.object({
  feasibility: z.enum(['feasible', 'partial', 'impossible']),
  interpretation: z.string().max(600).describe('Як уряд зрозумів наказ'),
  narrative: z.string().max(1200).describe('Опис виконання та наслідків для хроніки'),
  commands: z.array(CommandSchema).max(6),
  refusal_reason: z.string().max(500).nullable(),
});

export async function interpretOrder(state, text) {
  const id = state.playerId;
  const system = `${ROLEPLAY_RULES}\nТи — апарат уряду держави гравця. Гравець віддає накази природною мовою; твоє завдання — перетворити їх на конкретні ігрові команди, оцінити здійсненність та описати виконання. Не вигадуй ресурсів, яких немає. Якщо наказ неможливий — поясни чому.`;
  const prompt = `СТАН СВІТУ:\n${worldOverview(state)}\n\nДЕРЖАВА ГРАВЦЯ:\n${nationDetail(state, id)}\n\n${COMMANDS_HELP}\n\nНАКАЗ ГРАВЦЯ: «${text}»`;
  const r = await structuredCall({ system, prompt, schema: OrderSchema, effort: 'medium', label: 'orders', log: state.aiLog });
  const results = r.commands.map((c) => ({ command: c, ...executeCommand(state, id, c, 'player') }));
  addEvent(state, 'order', `📜 Наказ уряду ${state.nations[id].name}: ${r.narrative}`, [id], 2);
  return { ...r, results };
}

// ---------- 5. Світова хроніка ----------
export const ChronicleSchema = z.object({
  articles: z.array(z.object({
    headline: z.string().max(160),
    body: z.string().max(1200),
    nations: z.array(nationIdSchema).max(6),
    category: z.enum(['politics', 'war', 'economy', 'diplomacy', 'society']),
  })).min(1).max(6),
});

export async function writeChronicle(state, sinceTurn) {
  const events = state.events.filter((e) => e.turn > sinceTurn && e.importance >= 1).slice(-60);
  if (!events.length) return [];
  const system = `${ROLEPLAY_RULES}\nТи — редакція міжнародного інформаційного агентства у світі симуляції. Пиши живі, аналітичні новини на основі ЛИШЕ наданих подій і даних (не вигадуй подій, яких не було; аналізуй причини й можливі наслідки).`;
  const prompt = `СТАН СВІТУ:\n${worldOverview(state)}\n\nПОДІЇ ЗА ПЕРІОД:\n${events.map((e) => `- [${dateLabel(e.date)}] ${e.text}`).join('\n')}\n\nНапиши 3–6 статей про найважливіше.`;
  const r = await structuredCall({ system, prompt, schema: ChronicleSchema, effort: 'low', label: 'chronicle', log: state.aiLog });
  const articles = r.articles.map((a) => ({ id: uid('news'), ...a, nations: a.nations.filter((x) => state.nations[x]), date: { ...state.date }, turn: state.turn }));
  state.news.push(...articles);
  if (state.news.length > 120) state.news.splice(0, state.news.length - 120);
  return articles;
}

// ---------- 6. Стиснення довготривалої пам'яті ----------
export const MemorySummarySchema = z.object({
  summary: z.string().max(1500).describe('Стислий підсумок історії відносин і ключових подій з погляду уряду'),
  attitudes: z.array(z.object({ nation: nationIdSchema, value: z.number().min(-60).max(60), reason: z.string().max(200) })).max(12),
});

export async function summarizeMemory(state, nationId) {
  const mem = state.memory[nationId];
  const n = state.nations[nationId];
  const system = `${ROLEPLAY_RULES}\nТи — аналітичний відділ уряду держави ${n.name}. Стисни архів спогадів у довготривалу пам'ять: що держава пам'ятає, кому вдячна, на кого тримає образу.`;
  const prompt = `ПОПЕРЕДНІЙ ПІДСУМОК: ${mem.summary || '(немає)'}\nПОТОЧНІ СТАВЛЕННЯ: ${JSON.stringify(mem.attitudes)}\nАРХІВ СПОГАДІВ:\n${mem.entries.map((e) => `- [${e.date}] ${e.text}`).join('\n')}\n\nКоди держав: ${Object.keys(state.nations).filter((k) => state.nations[k].alive).join(',')}`;
  const r = await structuredCall({ system, prompt, schema: MemorySummarySchema, effort: 'low', label: `memory:${nationId}`, log: state.aiLog });
  mem.summary = r.summary;
  for (const a of r.attitudes) if (state.nations[a.nation] && a.nation !== nationId) mem.attitudes[a.nation] = round(clamp(a.value, -60, 60), 1);
  mem.entries = mem.entries.slice(-Math.floor(MEMORY_LIMIT / 2));
  return r;
}

export { needsSummary };
