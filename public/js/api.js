// Обгортка HTTP API. Клієнт не має доступу до ключа Claude — усі AI-запити виконує сервер.
async function request(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  let data;
  try {
    data = await res.json();
  } catch {
    throw new Error(`Сервер повернув некоректну відповідь (${res.status}).`);
  }
  if (!res.ok || data?.ok === false && !data.view) {
    const e = new Error(data?.error || `Помилка ${res.status}`);
    e.status = res.status;
    e.data = data;
    throw e;
  }
  return data;
}

export const api = {
  meta: () => request('GET', '/api/meta'),
  map: () => request('GET', '/api/map'),
  scenarioNations: (id) => request('GET', `/api/scenarios/${id}/nations`),
  newGame: (scenarioId, playerId) => request('POST', '/api/games', { scenarioId, playerId }),
  state: (id) => request('GET', `/api/games/${id}`),
  nation: (id, nid) => request('GET', `/api/games/${id}/nations/${nid}`),
  tick: (id, months = 1) => request('POST', `/api/games/${id}/tick`, { months }),
  command: (id, command) => request('POST', `/api/games/${id}/command`, { command }),
  chat: (id, target, message) => request('POST', `/api/games/${id}/chat`, { target, message }),
  orders: (id, text) => request('POST', `/api/games/${id}/orders`, { text }),
  aiTurn: (id) => request('POST', `/api/games/${id}/ai-turn`, {}),
  settings: (id, patch) => request('POST', `/api/games/${id}/settings`, patch),
  saves: () => request('GET', '/api/saves'),
  save: (id, name) => request('POST', `/api/games/${id}/save`, { name }),
  load: (file) => request('POST', `/api/saves/${encodeURIComponent(file)}/load`),
  deleteSave: (file) => request('DELETE', `/api/saves/${encodeURIComponent(file)}`),
  importSave: (json) => request('POST', '/api/import', json),
  exportUrl: (id) => `/api/games/${id}/export`,
};

// Конструктор команди у форматі схеми сервера.
export function cmd(type, fields = {}) {
  return { type, target: null, territory: null, amount: null, sector: null, terms: null, gov: null, proposal_id: null, accept: null, reason: null, ...fields };
}
