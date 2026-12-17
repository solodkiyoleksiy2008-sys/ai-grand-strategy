import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

process.env.SAVE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-saves-'));
const { default: app } = await import('../server/index.js');

test('HTTP API: нова гра, хід, команда, збереження і завантаження', async () => {
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body) => {
    const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, data: await r.json() };
  };
  try {
    const meta = await call('GET', '/api/meta');
    assert.equal(meta.status, 200);
    assert.ok(!JSON.stringify(meta.data).includes('sk-ant'), 'ключ не потрапляє в клієнт');
    const g = await call('POST', '/api/games', { scenarioId: 'modern', playerId: 'DEU' });
    assert.equal(g.status, 200);
    const id = g.data.id;
    const t = await call('POST', `/api/games/${id}/tick`, { months: 2 });
    assert.equal(t.data.view.turn, 2);
    const bad = await call('POST', `/api/games/${id}/command`, { command: { type: 'set_tax', amount: 5 } });
    assert.equal(bad.data.ok, false);
    const ok = await call('POST', `/api/games/${id}/command`, { command: { type: 'set_tax', amount: 0.3 } });
    assert.equal(ok.data.ok, true);
    assert.equal(ok.data.view.nations.DEU.taxRate, 0.3);
    const chat = await call('POST', `/api/games/${id}/chat`, { target: 'FRA', message: 'Привіт' });
    if (!process.env.ANTHROPIC_API_KEY) assert.equal(chat.status, 503, 'без ключа — чесна помилка, а не вигадана відповідь');
    const sv = await call('POST', `/api/games/${id}/save`, { name: 'api-test' });
    assert.ok(sv.data.file);
    const list = await call('GET', '/api/saves');
    assert.equal(list.data.length, 1);
    const ld = await call('POST', `/api/saves/${encodeURIComponent(sv.data.file)}/load`);
    assert.equal(ld.data.turn, 2);
    assert.equal(ld.data.nations.DEU.taxRate, 0.3);
    const evil = await call('POST', '/api/saves/..%2F..%2Fetc%2Fpasswd/load');
    assert.notEqual(evil.status, 200);
  } finally {
    server.close();
  }
});
