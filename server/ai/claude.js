// Клієнт Claude API (лише на сервері). Ключ береться з ANTHROPIC_API_KEY і ніколи не передається у frontend.
// Усі виклики — структуровані відповіді (output_config.format з JSON-схемою) + повторна перевірка zod-схемою.
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';

export const MODEL = process.env.CLAUDE_MODEL || 'claude-opus-5-5';
const MAX_CONCURRENT = Number(process.env.CLAUDE_MAX_CONCURRENT || 3);

let client = null;
let testClient = null;
export function aiAvailable() {
  return Boolean(testClient || process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
}
/** Лише для автотестів: підмінити HTTP-клієнт (наприклад, Anthropic із власним fetch). */
export function setClientForTesting(c) {
  testClient = c;
}
function getClient() {
  if (testClient) return testClient;
  if (!aiAvailable()) throw new AIUnavailableError();
  client ??= new Anthropic({ maxRetries: 2, timeout: 180_000 });
  return client;
}

export class AIUnavailableError extends Error {
  constructor() {
    super('Claude API не налаштовано: задайте ANTHROPIC_API_KEY у змінних середовища сервера.');
    this.code = 'AI_UNAVAILABLE';
  }
}
export class AIResponseError extends Error {
  constructor(message, details) {
    super(message);
    this.code = 'AI_BAD_RESPONSE';
    this.details = details;
  }
}

// Простий семафор, щоб не перевантажувати API паралельними запитами.
let active = 0;
const queue = [];
async function withSlot(fn) {
  if (active >= MAX_CONCURRENT) await new Promise((r) => queue.push(r));
  active++;
  try {
    return await fn();
  } finally {
    active--;
    queue.shift()?.();
  }
}

export const usageStats = { calls: 0, failures: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 };

/**
 * Структурований виклик Claude.
 * @param {object} p
 * @param {string} p.system — системний промпт (стабільний, кешується)
 * @param {string} p.prompt — змінна частина (стан світу + запит)
 * @param {import('zod').ZodType} p.schema — zod-схема відповіді (повна, з межами значень)
 * @param {'low'|'medium'|'high'} [p.effort]
 * @param {Array} [p.history] — попередні повідомлення [{role, content}]
 * @param {string} p.label — мітка для журналу
 * @param {object} [p.log] — масив для журналу викликів (state.aiLog)
 */
export async function structuredCall({ system, prompt, schema, effort = 'low', history = [], label, log, maxTokens = 16000 }) {
  const c = getClient();
  const format = betaZodOutputFormat(schema);
  const messages = [...history, { role: 'user', content: prompt }];
  let lastError = null;

  for (let attempt = 0; attempt < 2; attempt++) {
    const started = Date.now();
    try {
      const response = await withSlot(() =>
        c.beta.messages.create({
          model: MODEL,
          max_tokens: maxTokens,
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
          system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
          messages,
          output_config: { effort, format: { type: format.type, schema: format.schema } },
        }),
      );
      usageStats.calls++;
      usageStats.inputTokens += response.usage?.input_tokens ?? 0;
      usageStats.outputTokens += response.usage?.output_tokens ?? 0;
      usageStats.cacheReadTokens += response.usage?.cache_read_input_tokens ?? 0;

      if (response.stop_reason === 'refusal') {
        throw new AIResponseError(`Claude відмовився відповідати (${response.stop_details?.category ?? 'без категорії'}).`);
      }
      if (response.stop_reason === 'max_tokens') throw new AIResponseError('Відповідь Claude обрізана (max_tokens).');
      const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
      let json;
      try {
        json = JSON.parse(text);
      } catch {
        throw new AIResponseError('Claude повернув некоректний JSON.', text.slice(0, 500));
      }
      const parsed = schema.safeParse(json);
      if (!parsed.success) {
        throw new AIResponseError(
          `Відповідь не відповідає схемі: ${parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
          json,
        );
      }
      log?.push({ at: new Date().toISOString(), label, ok: true, ms: Date.now() - started, model: response.model, usage: response.usage ? { in: response.usage.input_tokens, out: response.usage.output_tokens } : null });
      trimLog(log);
      return parsed.data;
    } catch (err) {
      lastError = err;
      usageStats.failures++;
      log?.push({ at: new Date().toISOString(), label, ok: false, ms: Date.now() - started, error: describeError(err) });
      trimLog(log);
      // Повторюємо лише некоректну відповідь моделі; помилки API вже повторює SDK.
      if (!(err instanceof AIResponseError) || attempt === 1) break;
    }
  }
  throw lastError;
}

function trimLog(log) {
  if (log && log.length > 100) log.splice(0, log.length - 100);
}

export function describeError(err) {
  if (err instanceof Anthropic.AuthenticationError) return 'Помилка автентифікації Claude API (перевірте ANTHROPIC_API_KEY).';
  if (err instanceof Anthropic.RateLimitError) return 'Перевищено ліміт запитів Claude API — спробуйте пізніше.';
  if (err instanceof Anthropic.BadRequestError) return `Claude API відхилив запит: ${err.message}`;
  if (err instanceof Anthropic.APIConnectionError) return 'Немає з\'єднання з Claude API.';
  if (err instanceof Anthropic.APIError) return `Помилка Claude API (${err.status ?? '?'}): ${err.message}`;
  return err?.message ?? String(err);
}
