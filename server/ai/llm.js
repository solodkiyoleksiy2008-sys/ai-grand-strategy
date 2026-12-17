// Вибір AI-провайдера: Claude (платно) або Google Gemini (безкоштовний рівень з лімітами).
// AI_PROVIDER=claude|gemini задає його явно; інакше обирається той, для якого є ключ (спершу Claude).
import { claudeAvailable, claudeCall, describeClaudeError, MODEL as CLAUDE_MODEL } from './claude.js';
import { geminiAvailable, geminiCall, describeGeminiError, geminiModelName } from './gemini.js';
import { AIUnavailableError, AIResponseError, usageStats } from './common.js';

export { AIUnavailableError, AIResponseError, usageStats };

export function aiProvider() {
  const wanted = String(process.env.AI_PROVIDER || '').trim().toLowerCase();
  if (wanted === 'claude') return claudeAvailable() ? 'claude' : null;
  if (wanted === 'gemini') return geminiAvailable() ? 'gemini' : null;
  if (claudeAvailable()) return 'claude';
  if (geminiAvailable()) return 'gemini';
  return null;
}

export const aiAvailable = () => aiProvider() !== null;

/** Опис для інтерфейсу: назва провайдера й моделі. */
export function aiInfo() {
  const p = aiProvider();
  if (p === 'claude') return { available: true, provider: 'claude', providerName: 'Claude', model: CLAUDE_MODEL, free: false };
  if (p === 'gemini') return { available: true, provider: 'gemini', providerName: 'Gemini', model: geminiModelName(), free: true };
  return { available: false, provider: null, providerName: 'AI', model: null, free: false };
}

export function structuredCall(params) {
  const p = aiProvider();
  if (p === 'claude') return claudeCall(params);
  if (p === 'gemini') return geminiCall(params);
  return Promise.reject(new AIUnavailableError());
}

export function describeError(err) {
  return aiProvider() === 'gemini' ? describeGeminiError(err) : describeClaudeError(err);
}
