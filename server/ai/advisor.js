// AI-радник гравця — центр управління державою.
// Гравець пише довільною мовою; радник аналізує актуальний стан світу (структурований контекст із рушія),
// відповідає, за потреби ставить уточнювальне запитання і пропонує ПЛАН — конкретні дії, кожна з яких
// попередньо перевіряється рушієм. Нічого не змінюється, доки гравець не затвердить план.
import { z } from 'zod';
import { structuredCall } from './llm.js';
import { worldOverview, nationDetail, COMMANDS_HELP } from './context.js';
import { CommandSchema, validateCommand, executeCommand } from '../engine/commands.js';
import { InitiativeSchema, KINDS, INITIATIVE_KINDS, validateInitiative, startInitiative, activeInitiatives, monthlyCost } from '../engine/initiatives.js';
import { addEvent, influenceOf } from '../engine/state.js';
import { remember } from '../engine/memory.js';
import { dateLabel, uid, round } from '../engine/util.js';

const ADVISOR_RULES = `Ти — головний стратегічний радник і апарат уряду держави гравця в геополітичній пісочниці.
Гравець — глава держави. Він пише тобі довільною мовою: накази, питання, довгострокові цілі.
Правила:
- Спирайся ЛИШЕ на наданий стан світу: не вигадуй показників, подій, угод чи союзів, яких немає в контексті.
- Будь чесним радником: називай ризики, обмеження бюджету й можливу реакцію інших держав. Не підлещуйся.
- Якщо наказ неоднозначний або має кілька принципово різних варіантів — задай одне коротке уточнювальне запитання (clarifying_question) і не пропонуй план.
- Інакше запропонуй план (plan): 1–8 конкретних дій. Кожна дія — АБО миттєва команда (type "command"), АБО тривала програма (type "initiative").
- Реформи, програми, переговори про угоди й союзи мають бути ініціативами з реалістичною тривалістю, а не миттєвими командами.
- Пропонуй лише те, що держава може собі дозволити (див. скарбницю, борг, вартість програм). Кожну дію рушій перевірить і неможливу відхилить.
- Для простого питання без потреби діяти план може бути null.
- Пиши українською, коротко й по суті. Відповідай лише JSON за схемою.
- Це вигадана симуляція: висловлювання є ігровою дипломатією, а не позицією реальних осіб.`;

const INITIATIVES_HELP = `ДОСТУПНІ ІНІЦІАТИВИ (тривалі програми; поле initiative.kind):
${INITIATIVE_KINDS.map((k) => `- ${k}: ${KINDS[k].name} — ${KINDS[k].desc} Тривалість ${KINDS[k].min}–${KINDS[k].max} міс.; вартість ≈${round(KINDS[k].cost * 100, 2)}% ВВП/рік за intensity=medium (low ×0.5, high ×1.6)${KINDS[k].target ? '; потрібен target (держава-партнер)' : ''}${KINDS[k].negotiation ? '; наприкінці партнер вирішує, чи підписати угоду' : ''}`).join('\n')}`;

export const PlanActionSchema = z.object({
  title: z.string().min(1).max(140).describe('Коротка назва дії для гравця'),
  description: z.string().max(600).describe('Що саме робимо, навіщо та очікуваний ефект і ризики'),
  type: z.enum(['command', 'initiative']),
  command: CommandSchema.nullable().describe('Для type=command; інакше null'),
  initiative: InitiativeSchema.nullable().describe('Для type=initiative; інакше null'),
});

export const AdvisorSchema = z.object({
  message: z.string().min(1).max(3000).describe('Відповідь гравцю: аналіз ситуації та рекомендації'),
  clarifying_question: z.string().max(400).nullable(),
  plan: z.object({
    title: z.string().max(140),
    summary: z.string().max(800).describe('Логіка плану та очікувані наслідки, зокрема реакція інших держав'),
    actions: z.array(PlanActionSchema).min(1).max(8),
  }).nullable(),
});

export const SuggestionsSchema = z.object({
  situation: z.string().max(600).describe('Стислий аналіз головних викликів держави зараз'),
  suggestions: z.array(z.object({
    title: z.string().max(90),
    rationale: z.string().max(400),
    order: z.string().max(400).describe('Готовий текст наказу, який гравець може надіслати радникові'),
  })).min(3).max(6),
});

function ensureAdvisor(state) {
  state.advisor ??= { messages: [], plans: [], suggestions: null };
  return state.advisor;
}

/** Опис програм, що тривають, і останніх рішень — щоб радник пам'ятав власні попередні кроки. */
function playerProgramsText(state) {
  const id = state.playerId;
  const act = activeInitiatives(state, id).map((i) => `- ${i.title} [${KINDS[i.kind].name}${i.target ? `, партнер ${i.target}` : ''}]: ${i.elapsed}/${i.duration} міс.${i.stalledNow ? ' (ПРИЗУПИНЕНО — бракує коштів)' : ''}`);
  const done = (state.initiatives ?? []).filter((i) => i.nation === id && i.status !== 'active').slice(-6)
    .map((i) => `- ${i.title}: ${({ success: 'успішно завершено', failed: 'провалено', cancelled: 'згорнуто' })[i.status]}`);
  const plans = ensureAdvisor(state).plans.slice(-6).map((p) => `- [${dateLabel(p.date)}] план «${p.title}»: ${({ pending: 'очікує рішення', approved: 'затверджено', partial: 'затверджено частково', rejected: 'відхилено гравцем' })[p.status] ?? p.status}`);
  return [
    `Міжнародний вплив держави гравця: ${influenceOf(state, id)}/100.`,
    'ПРОГРАМИ, ЩО ТРИВАЮТЬ:', ...(act.length ? act : ['- немає']),
    'НЕЩОДАВНО ЗАВЕРШЕНІ ПРОГРАМИ:', ...(done.length ? done : ['- немає']),
    'ОСТАННІ ПЛАНИ РАДНИКА:', ...(plans.length ? plans : ['- немає']),
  ].join('\n');
}

/** Попередня перевірка дії рушієм (без змін стану). */
export function checkAction(state, a) {
  const id = state.playerId;
  if (a.type === 'command') {
    if (!a.command) return { ok: false, error: 'Порожня команда.' };
    const v = validateCommand(state, id, a.command);
    return v.ok ? { ok: true } : { ok: false, error: v.error };
  }
  if (!a.initiative) return { ok: false, error: 'Порожня ініціатива.' };
  const v = validateInitiative(state, id, a.initiative);
  return v.ok ? { ok: true, monthlyCost: v.monthlyCost } : { ok: false, error: v.error };
}

export async function advise(state, text, { focus = null } = {}) {
  const adv = ensureAdvisor(state);
  const id = state.playerId;
  const P = state.nations[id];
  const F = focus && focus !== id ? state.nations[focus] : null;
  // Історія розмови: репліки гравця — user, відповіді радника й підсумки рішень — assistant (сусідні об'єднуємо).
  const history = [];
  for (const m of adv.messages.slice(-12)) {
    const role = m.role === 'player' ? 'user' : 'assistant';
    if (history.at(-1)?.role === role) history.at(-1).content += `\n\n${m.text}`;
    else history.push({ role, content: m.text });
  }
  while (history.length && history[0].role !== 'user') history.shift();
  while (history.length && history.at(-1).role === 'user') history.pop();

  const system = `${ADVISOR_RULES}\nДержава гравця: ${P.name} (${id}); глава держави: ${P.leader.name}, ${P.leader.title}.`;
  const prompt = `СТАН СВІТУ:\n${worldOverview(state)}\n\nДЕРЖАВА ГРАВЦЯ:\n${nationDetail(state, id)}\n${playerProgramsText(state)}\n${
    F ? `\nДЕРЖАВА, ПРО ЯКУ ЙДЕТЬСЯ:\n${nationDetail(state, F.id, id)}\n` : ''
  }\n${COMMANDS_HELP}\n\n${INITIATIVES_HELP}\n\nЗВЕРНЕННЯ ГЛАВИ ДЕРЖАВИ${F ? ` (щодо держави ${F.name}, ${F.id})` : ''}:\n«${text}»`;

  const r = await structuredCall({ system, prompt, schema: AdvisorSchema, effort: 'medium', history, label: 'advisor', log: state.aiLog, maxTokens: 12000 });

  const date = { ...state.date };
  adv.messages.push({ id: uid('msg'), role: 'player', text, turn: state.turn, date, focus: F?.id ?? null });
  let plan = null;
  if (r.plan && !r.clarifying_question) {
    // Старі нерозглянуті плани застарівають.
    for (const p of adv.plans) if (p.status === 'pending') p.status = 'expired';
    plan = {
      id: uid('plan'), title: r.plan.title, summary: r.plan.summary, status: 'pending', turn: state.turn, date,
      actions: r.plan.actions.map((a) => {
        const action = { id: uid('act'), title: a.title, description: a.description, type: a.type, command: a.type === 'command' ? a.command : null, initiative: a.type === 'initiative' ? a.initiative : null, status: 'pending', result: null };
        action.check = checkAction(state, action);
        return action;
      }),
    };
    adv.plans.push(plan);
    if (adv.plans.length > 40) adv.plans.splice(0, adv.plans.length - 40);
  }
  const reply = r.clarifying_question ? `${r.message}\n\n❓ ${r.clarifying_question}` : r.message;
  adv.messages.push({ id: uid('msg'), role: 'advisor', text: reply, turn: state.turn, date, planId: plan?.id ?? null, question: Boolean(r.clarifying_question) });
  if (adv.messages.length > 80) adv.messages.splice(0, adv.messages.length - 80);
  return { message: reply, plan };
}

/** Затвердження плану (усього або вибраних дій). Кожна дія ще раз перевіряється рушієм у момент виконання. */
export function approvePlan(state, planId, actionIds = null) {
  const adv = ensureAdvisor(state);
  const plan = adv.plans.find((p) => p.id === planId);
  if (!plan) return { ok: false, error: 'План не знайдено.' };
  if (plan.status !== 'pending') return { ok: false, error: 'Цей план уже розглянуто або він застарів.' };
  const chosen = new Set(actionIds ?? plan.actions.map((a) => a.id));
  const id = state.playerId;
  const results = [];
  for (const a of plan.actions) {
    if (!chosen.has(a.id)) { a.status = 'skipped'; continue; }
    const r = a.type === 'command'
      ? executeCommand(state, id, a.command, 'player')
      : startInitiative(state, id, a.initiative, { source: 'player', planId });
    a.status = r.ok ? 'done' : 'failed';
    a.result = r.ok ? r.message : r.error;
    results.push({ action: a.title, ok: r.ok, message: a.result });
  }
  const okCount = results.filter((r) => r.ok).length;
  plan.status = okCount === plan.actions.length ? 'approved' : okCount > 0 ? 'partial' : 'rejected';
  plan.decidedTurn = state.turn;
  if (okCount) addEvent(state, 'player', `📜 ${state.nations[id].name}: уряд затвердив план «${plan.title}» (${okCount} з ${plan.actions.length} заходів).`, [id], 2);
  remember(state, id, null, `Затверджено план «${plan.title}»: ${results.filter((r) => r.ok).map((r) => r.action).join('; ')}`, 0);
  const text = `Рішення виконано (${okCount}/${results.length}):\n${results.map((r) => `${r.ok ? '✅' : '❌'} ${r.action} — ${r.message}`).join('\n')}`;
  adv.messages.push({ id: uid('msg'), role: 'system', text, turn: state.turn, date: { ...state.date }, planId });
  return { ok: true, plan, results };
}

export function rejectPlan(state, planId) {
  const adv = ensureAdvisor(state);
  const plan = adv.plans.find((p) => p.id === planId);
  if (!plan) return { ok: false, error: 'План не знайдено.' };
  if (plan.status !== 'pending') return { ok: false, error: 'Цей план уже розглянуто.' };
  plan.status = 'rejected';
  for (const a of plan.actions) a.status = 'skipped';
  adv.messages.push({ id: uid('msg'), role: 'system', text: `План «${plan.title}» відхилено.`, turn: state.turn, date: { ...state.date }, planId });
  return { ok: true, plan };
}

/** «Стратегічний аналіз»: 3–6 пропозицій, з яких гравець може обрати наказ. */
export async function suggestActions(state) {
  const adv = ensureAdvisor(state);
  const id = state.playerId;
  const P = state.nations[id];
  const system = `${ADVISOR_RULES}\nДержава гравця: ${P.name} (${id}). Зараз завдання — запропонувати 3–6 найважливіших стратегічних напрямів дій саме для цієї ситуації.`;
  const prompt = `СТАН СВІТУ:\n${worldOverview(state)}\n\nДЕРЖАВА ГРАВЦЯ:\n${nationDetail(state, id)}\n${playerProgramsText(state)}\n\n${INITIATIVES_HELP}\n\nДай стислий аналіз і 3–6 конкретних напрямів. Поле order — природний текст наказу від імені глави держави.`;
  const r = await structuredCall({ system, prompt, schema: SuggestionsSchema, effort: 'low', label: 'suggestions', log: state.aiLog, maxTokens: 6000 });
  adv.suggestions = { turn: state.turn, date: { ...state.date }, situation: r.situation, items: r.suggestions };
  return adv.suggestions;
}

/** Представлення для клієнта: показуємо актуальну оцінку здійсненності кожної дії. */
export function advisorView(state) {
  const adv = ensureAdvisor(state);
  const plans = adv.plans.slice(-12).map((p) => ({
    ...p,
    actions: p.actions.map((a) => {
      const check = p.status === 'pending' ? checkAction(state, a) : a.check;
      const cost = a.type === 'initiative' && a.initiative && KINDS[a.initiative.kind] ? monthlyCost(state.nations[state.playerId], a.initiative.kind, a.initiative.intensity) : null;
      return { ...a, check, monthlyCost: cost, kindName: a.initiative ? KINDS[a.initiative.kind]?.name : null, icon: a.initiative ? KINDS[a.initiative.kind]?.icon : '⚡' };
    }),
  }));
  return { messages: adv.messages.slice(-40), plans, suggestions: adv.suggestions };
}
