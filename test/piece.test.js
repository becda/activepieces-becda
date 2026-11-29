'use strict';
// Unit tests against the built bundle (dist/package/src/index.js) with a fake fetch.
// Run with `npm test` (type check, build, then these tests).
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const { becda, becdaAuth } = require('../dist/package/src/index.js');
const pkg = require('../package.json');
const published = require('../dist/package/package.json');

const RUN_ID = 'run-42';
const AUTH = { type: 'CUSTOM_AUTH', props: { apiKey: 'k-secret', tenantId: 'acme co', baseUrl: 'https://becda.test/' } };

/** Replaces global fetch. `responder(req, n)` returns {status, body}; every request is recorded. */
function fakeFetch(responder) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const req = { url, method: init.method, redirect: init.redirect, headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined };
    calls.push(req);
    const { status = 200, body = {}, headers = {} } = await responder(req, calls.length);
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    return new Response(text, { status, headers: { 'Content-Type': 'application/json', ...headers } });
  };
  return { calls, restore: () => (globalThis.fetch = original) };
}

async function runAction(name, propsValue, responder, auth = AUTH) {
  const f = fakeFetch(responder);
  try {
    const output = await becda.getAction(name).run({ auth, propsValue, run: { id: RUN_ID } });
    return { output, calls: f.calls };
  } finally {
    f.restore();
  }
}

async function runActionError(name, propsValue, responder, auth = AUTH) {
  const f = fakeFetch(responder);
  try {
    await becda.getAction(name).run({ auth, propsValue, run: { id: RUN_ID } });
  } catch (error) {
    return { error, calls: f.calls };
  } finally {
    f.restore();
  }
  assert.fail('expected the action to throw');
}

test('package: version header equals package.json; bundle has no runtime dependencies', () => {
  const src = readFileSync(join(__dirname, '..', 'src', 'version.ts'), 'utf8');
  assert.match(src, new RegExp(`CLIENT_VERSION = '${pkg.version.replace(/\./g, '\\.')}'`));
  assert.equal(pkg.license, 'MIT');
  assert.equal(published.name, pkg.name);
  assert.equal(published.version, pkg.version);
  assert.equal(published.main, './src/index.js');
  assert.deepEqual(published.dependencies, {});
});

test('piece: four actions, no triggers, custom auth with key, tenant and base URL', () => {
  const md = becda.metadata();
  assert.equal(md.displayName, 'Becda');
  assert.deepEqual(Object.keys(md.actions).sort(), ['learn', 'predict', 'rollback', 'status']);
  assert.deepEqual(Object.keys(md.triggers), []);
  assert.equal(md.auth.type, 'CUSTOM_AUTH');
  assert.deepEqual(Object.keys(md.auth.props), ['apiKey', 'tenantId', 'baseUrl']);
  assert.equal(md.auth.props.apiKey.type, 'SECRET_TEXT');
  assert.equal(md.auth.props.baseUrl.defaultValue, 'https://api.becda.com');
  assert.match(md.logoUrl, /^data:image\/svg\+xml;base64,/);
});

test('no action has a tenant input: the tenant comes only from the connection', () => {
  for (const action of Object.values(becda.metadata().actions)) {
    assert.equal(Object.keys(action.props).some((p) => /tenant/i.test(p)), false, action.name);
  }
});

test('predict: URL, tenant from connection, headers, body; output keeps route for branching', async () => {
  const answer = { code: '770', confidence: 0.91, route: 'confident', reason: 'Seen many times', auto_approved: true };
  const { output, calls } = await runAction(
    'predict',
    { fields: { supplier: 'T1', unit: 'pcs' }, text: ' paper ', itemId: 'inv-1:1' },
    () => ({ body: answer }),
  );
  assert.equal(calls.length, 1);
  const [req] = calls;
  assert.equal(req.method, 'POST');
  assert.equal(req.url, 'https://becda.test/v2/tenants/acme%20co/predict');
  assert.equal(req.headers.Authorization, 'Bearer k-secret');
  assert.equal(req.headers['X-Becda-Client'], `activepieces/${pkg.version}`);
  assert.match(req.headers['X-Becda-Client'], /^[a-z0-9._-]{1,32}\/[0-9A-Za-z._-]{1,16}$/);
  assert.deepEqual(req.body, { fields: { supplier: 'T1', unit: 'pcs' }, text: 'paper', item_id: 'inv-1:1' });
  assert.deepEqual(output, answer);
});

for (const route of ['known_pattern', 'ask_human', 'no_suggestion']) {
  test(`predict: route ${route} is passed through unchanged`, async () => {
    const answer = { code: route === 'no_suggestion' ? null : '770', confidence: 0.4, route, reason: 'why' };
    const { output } = await runAction('predict', { fields: { a: 1 } }, () => ({ body: answer }));
    assert.equal(output.route, route);
    assert.equal(output.reason, 'why');
  });
}

test('predict: fields as JSON text; empty description and item ID are not sent', async () => {
  const { calls } = await runAction('predict', { fields: '{"supplier":"T1"}', text: '', itemId: '  ' }, () => ({
    body: { route: 'ask_human' },
  }));
  assert.deepEqual(calls[0].body, { fields: { supplier: 'T1' } });
});

test('predict: invalid fields give a clear error and send nothing', async () => {
  for (const fields of ['{bad', '[1,2]', 'null']) {
    const { error, calls } = await runActionError('predict', { fields }, () => ({ body: {} }));
    assert.match(error.message, /"Fields"/);
    assert.equal(calls.length, 0);
  }
});

test('predict: default base URL when the connection leaves it empty', async () => {
  const auth = { type: 'CUSTOM_AUTH', props: { apiKey: 'k', tenantId: 't1', baseUrl: '' } };
  const { calls } = await runAction('predict', { fields: {} }, () => ({ body: {} }), auth);
  assert.equal(calls[0].url, 'https://api.becda.com/v2/tenants/t1/predict');
});

test('connection without key or tenant fails before any request', async () => {
  const auth = { type: 'CUSTOM_AUTH', props: { apiKey: 'k', tenantId: '' } };
  const { error, calls } = await runActionError('status', {}, () => ({ body: {} }), auth);
  assert.match(error.message, /tenant ID/);
  assert.equal(calls.length, 0);
});

test('learn: body has fields, code, number date, description and item ID', async () => {
  const { output, calls } = await runAction(
    'learn',
    { fields: { supplier: 'T1' }, code: ' 770 ', date: '20261128', text: 'paper', itemId: 'inv-1:1' },
    () => ({ body: { status: 'learned', observations: 5 } }),
  );
  assert.equal(calls[0].url, 'https://becda.test/v2/tenants/acme%20co/learn');
  assert.deepEqual(calls[0].body, { fields: { supplier: 'T1' }, code: '770', date: 20261128, text: 'paper', item_id: 'inv-1:1' });
  assert.equal(output.observations, 5);
});

test('learn: ISO date is cut to YYYYMMDD; empty date means today (UTC)', async () => {
  let r = await runAction('learn', { fields: {}, code: '1', date: '2026-03-04T10:00:00Z' }, () => ({ body: {} }));
  assert.equal(r.calls[0].body.date, 20260304);
  r = await runAction('learn', { fields: {}, code: '1' }, () => ({ body: {} }));
  const d = new Date();
  const today = Number(`${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`);
  assert.equal(r.calls[0].body.date, today);
});

test('learn: empty code gives a clear error and sends nothing', async () => {
  const { error, calls } = await runActionError('learn', { fields: {}, code: ' ' }, () => ({ body: {} }));
  assert.match(error.message, /"Code" is empty/);
  assert.equal(calls.length, 0);
});

test('learn with a read-only key: clear message that names the allowed actions', async () => {
  const { error } = await runActionError('learn', { fields: {}, code: '770' }, () => ({
    status: 403,
    body: { error: { code: 'read_only_key', message: 'This key is read-only.' } },
  }));
  assert.match(error.message, /read-only/);
  assert.match(error.message, /Predict/);
  assert.match(error.message, /read\/write key/);
  assert.equal(error.status, 403);
  assert.equal(error.code, 'read_only_key');
});

test('API errors keep the server message, HTTP status and code', async () => {
  const { error } = await runActionError('predict', { fields: {} }, () => ({
    status: 429,
    body: { error: { code: 'rate_limited', message: 'Too many requests.' } },
  }));
  assert.equal(error.message, 'Too many requests. (HTTP 429, rate_limited)');
  const r = await runActionError('status', {}, () => ({ status: 502, body: 'Bad gateway' }));
  assert.equal(r.error.message, 'The Becda API answered with HTTP 502. (HTTP 502)');
});

test('network failure names the base URL', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new TypeError('fetch failed');
  };
  try {
    await assert.rejects(becda.getAction('status').run({ auth: AUTH, propsValue: {} }), /Could not reach the Becda API at https:\/\/becda\.test: fetch failed/);
  } finally {
    globalThis.fetch = original;
  }
});

test('rollback: posts, waits for the job, returns the result; idempotency key header', async () => {
  const { output, calls } = await runAction(
    'rollback',
    { fields: { supplier: 'T1' }, code: '770', date: '20261128', idempotencyKey: 'rb-1', pollIntervalSeconds: 0 },
    (req, n) => {
      if (n === 1) return { status: 202, body: { job_id: 'j 1', status: 'queued' } };
      if (n === 2) return { body: { job_id: 'j 1', status: 'running' } };
      return { body: { job_id: 'j 1', type: 'rollback', status: 'done', result: { removed: 1 } } };
    },
  );
  assert.equal(calls[0].url, 'https://becda.test/v2/tenants/acme%20co/rollback');
  assert.equal(calls[0].headers['Idempotency-Key'], 'rb-1');
  assert.deepEqual(calls[0].body, { fields: { supplier: 'T1' }, code: '770', date: 20261128 });
  assert.equal(calls[1].url, 'https://becda.test/v2/tenants/acme%20co/jobs/j%201');
  assert.equal(calls[1].method, 'GET');
  assert.equal(calls.length, 3);
  assert.deepEqual(output, { job_id: 'j 1', type: 'rollback', job_status: 'done', removed: 1 });
});

test('rollback: without waiting returns the accepted job; empty key defaults to run ID + body hash', async () => {
  const props = { fields: { b: 2, a: 1 }, code: '770', date: '20261128', waitForCompletion: false, idempotencyKey: '' };
  const first = await runAction('rollback', props, () => ({ status: 202, body: { job_id: 'j2', status: 'queued' } }));
  assert.equal(first.calls.length, 1);
  assert.deepEqual(first.output, { job_id: 'j2', status: 'queued' });
  const key = first.calls[0].headers['Idempotency-Key'];
  assert.match(key, /^ap-run-42-[0-9a-f]{32}$/);
  // A retried step (same run, same body, keys in another order) sends the same key.
  const retry = await runAction('rollback', { ...props, fields: { a: 1, b: 2 } }, () => ({ status: 202, body: { job_id: 'j2' } }));
  assert.equal(retry.calls[0].headers['Idempotency-Key'], key);
  // Another body gives another key.
  const other = await runAction('rollback', { ...props, code: '771' }, () => ({ status: 202, body: { job_id: 'j5' } }));
  assert.notEqual(other.calls[0].headers['Idempotency-Key'], key);
});

test('rollback: a failed job becomes an error with the server message', async () => {
  const { error } = await runActionError(
    'rollback',
    { fields: {}, code: '770', pollIntervalSeconds: 0 },
    (req, n) =>
      n === 1
        ? { status: 202, body: { job_id: 'j3' } }
        : { body: { job_id: 'j3', status: 'failed', error: { code: 'not_found', message: 'Record not learned.' } } },
  );
  assert.equal(error.message, 'Record not learned. (HTTP 500, not_found)');
});

test('rollback: stops waiting after the timeout and says the job keeps running', async () => {
  const { error } = await runActionError(
    'rollback',
    { fields: {}, code: '770', pollIntervalSeconds: 0, timeoutSeconds: 0 },
    (req, n) => (n === 1 ? { status: 202, body: { job_id: 'j4' } } : { body: { job_id: 'j4', status: 'running' } }),
  );
  assert.match(error.message, /did not finish within 0 seconds\. It keeps running on the server/);
});

test('status: GET /status', async () => {
  const { output, calls } = await runAction('status', {}, () => ({ body: { observations: 12, cold_start: false } }));
  assert.equal(calls[0].method, 'GET');
  assert.equal(calls[0].url, 'https://becda.test/v2/tenants/acme%20co/status');
  assert.equal(calls[0].body, undefined);
  assert.equal(output.observations, 12);
});

test('connection check calls whoami and reports a bad key', async () => {
  let f = fakeFetch(() => ({ body: { tenant_id: 'acme co', read_only: false } }));
  try {
    assert.deepEqual(await becdaAuth.validate({ auth: AUTH.props, server: {} }), { valid: true });
    assert.equal(f.calls[0].url, 'https://becda.test/v2/tenants/acme%20co/whoami');
  } finally {
    f.restore();
  }
  f = fakeFetch(() => ({ status: 401, body: { error: { code: 'unauthorized', message: 'Invalid API key.' } } }));
  try {
    const r = await becdaAuth.validate({ auth: AUTH.props, server: {} });
    assert.equal(r.valid, false);
    assert.match(r.error, /Invalid API key/);
  } finally {
    f.restore();
  }
});

test('base URL: https only, plain http only for localhost', async () => {
  const withBase = (baseUrl) => ({ type: 'CUSTOM_AUTH', props: { apiKey: 'k', tenantId: 't1', baseUrl } });
  for (const bad of ['http://api.becda.com', 'http://10.0.0.5:8080', 'http://host.docker.internal:18086', 'http://x.localhost', 'http://127.0.0.2', 'ftp://api.becda.com', 'not a url']) {
    const { error, calls } = await runActionError('status', {}, () => ({ body: {} }), withBase(bad));
    assert.equal(calls.length, 0, bad);
    assert.match(error.message, /https:\/\/|not a valid URL/, bad);
  }
  for (const ok of ['http://localhost:18086', 'http://127.0.0.1:8000', 'http://[::1]:8000', 'https://becda.example.com']) {
    const { calls } = await runAction('status', {}, () => ({ body: {} }), withBase(ok));
    assert.equal(calls.length, 1, ok);
  }
  const r = await becdaAuth.validate({ auth: { apiKey: 'k', tenantId: 't1', baseUrl: 'http://api.becda.com' }, server: {} });
  assert.equal(r.valid, false);
  assert.match(r.error, /must start with https:\/\//);
});

test('published package.json has publishConfig access public', () => {
  assert.deepEqual(published.publishConfig, { access: 'public' });
});

test('base URL: the test-only variable allows plain http to a named host', async () => {
  const auth = { type: 'CUSTOM_AUTH', props: { apiKey: 'k', tenantId: 't1', baseUrl: 'http://host.docker.internal:18086' } };
  process.env.BECDA_TEST_ALLOW_HTTP_HOSTS = 'host.docker.internal';
  try {
    const { calls } = await runAction('status', {}, () => ({ body: {} }), auth);
    assert.equal(calls.length, 1);
  } finally {
    delete process.env.BECDA_TEST_ALLOW_HTTP_HOSTS;
  }
  const { error } = await runActionError('status', {}, () => ({ body: {} }), auth);
  assert.match(error.message, /must start with https/);
});

test('redirects are not followed; a 3xx answer is an error', async () => {
  const { error, calls } = await runActionError('status', {}, () => ({
    status: 302,
    body: '',
    headers: { Location: 'https://evil.example/steal' },
  }));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].redirect, 'manual');
  assert.equal(error.status, 302);
  assert.equal(error.code, 'redirect');
  assert.match(error.message, /redirect \(HTTP 302 to https:\/\/evil\.example\/steal\)\. Redirects are not followed/);
});

test('every request asks fetch not to follow redirects', async () => {
  const { calls } = await runAction('predict', { fields: { a: 1 } }, () => ({ body: { route: 'ask_human' } }));
  assert.equal(calls[0].redirect, 'manual');
});

test('learn description says to teach only decisions a person made', () => {
  const d = becda.getAction('learn').description;
  assert.match(d, /Only teach decisions a person made/);
  assert.doesNotMatch(d, /or the code of a decision Predict auto-approved/);
});
