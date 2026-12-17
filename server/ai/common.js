// Спільне для всіх AI-провайдерів: помилки, статистика, обмеження паралельних запитів, журнал.
export class AIUnavailableError extends Error {
  constructor() {
    super('AI не налаштовано: задайте GEMINI_API_KEY (безкоштовно) або ANTHROPIC_API_KEY у файлі .env на сервері.');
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

export const usageStats = { calls: 0, failures: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 };

/** Семафор, щоб не перевантажувати API паралельними запитами. */
export function makeLimiter(max) {
  let active = 0;
  const queue = [];
  return async function withSlot(fn) {
    if (active >= max) await new Promise((r) => queue.push(r));
    active++;
    try {
      return await fn();
    } finally {
      active--;
      queue.shift()?.();
    }
  };
}

export function trimLog(log) {
  if (log && log.length > 100) log.splice(0, log.length - 100);
}

/** Розбір тексту відповіді: JSON + повна перевірка zod-схемою. */
export function parseStructured(text, schema, who) {
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new AIResponseError(`${who} повернув некоректний JSON.`, String(text).slice(0, 500));
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw new AIResponseError(
      `Відповідь не відповідає схемі: ${parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
      json,
    );
  }
  return parsed.data;
}
