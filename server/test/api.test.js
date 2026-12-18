import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';

let server;
let base;

before(async () => {
  process.env.HMAC_PEPPER = 'a'.repeat(32);
  const { app } = await import('../src/server.js');
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.closeAllConnections?.();
  server.close();
});

test('GET /api/health -> 200', async () => {
  const res = await fetch(`${base}/api/health`);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).status, 'ok');
});

test('malformed id -> 400 and never echoes submitted secrets', async () => {
  const secret = 'hunter2-very-secret';
  const res = await fetch(`${base}/api/projects/not-an-id/snapshots`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ environment: 'dev', rawText: `JWT_SECRET=${secret}` }),
  });
  assert.equal(res.status, 400);
  assert.ok(!(await res.text()).includes(secret));

  const res2 = await fetch(`${base}/api/projects/${secret}/diff`);
  assert.equal(res2.status, 400);
  assert.ok(!(await res2.text()).includes(secret));
});

test('malformed JSON -> 400 without echoing the body; unknown route -> 404', async () => {
  const res = await fetch(`${base}/api/projects`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{"rawText":"API_TOKEN=leak-me-123',
  });
  assert.equal(res.status, 400);
  assert.ok(!(await res.text()).includes('leak-me-123'));
  assert.equal((await fetch(`${base}/api/nope`)).status, 404);
});
