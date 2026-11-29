'use strict';
// Runs the four actions of the BUILT piece (dist/package/src/index.js) against a real, LOCAL Becda API.
// No Activepieces needed: it calls each action's run() with the same context shape the engine gives.
// Usage: node e2e/api-smoke.js <creds.json from ../n8n-nodes-becda/e2e/seed.py> <base URL, e.g. http://127.0.0.1:18086>
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { becda } = require('../dist/package/src/index.js');

const [credsPath, baseUrl] = process.argv.slice(2);
if (!credsPath || !baseUrl) {
  console.error('usage: node e2e/api-smoke.js <creds.json> <base URL>');
  process.exit(2);
}
const creds = JSON.parse(readFileSync(credsPath, 'utf8'));
const auth = (apiKey) => ({ type: 'CUSTOM_AUTH', props: { apiKey, tenantId: creds.tenantId, baseUrl } });
const rw = auth(creds.apiKey);
const ro = auth(creds.readOnlyKey);
const run = (name, propsValue, a = rw) => becda.getAction(name).run({ auth: a, propsValue });

const record = { fields: { supplier: 'SMOKE-1', unit: 'kg' }, text: 'smoke test item', date: '20261128' };

(async () => {
  const before = await run('status', {});
  console.log('status:', JSON.stringify(before));

  const learned = await run('learn', { ...record, code: '601', itemId: 'smoke:1' });
  console.log('learn:', JSON.stringify(learned));
  assert.equal(learned.status, 'learned');

  const predicted = await run('predict', { fields: record.fields, text: record.text, itemId: 'smoke:2' });
  console.log('predict:', JSON.stringify(predicted));
  assert.ok(['confident', 'known_pattern', 'ask_human', 'no_suggestion'].includes(predicted.route));
  assert.equal(typeof predicted.reason, 'string');

  const rolled = await run('rollback', { ...record, code: '601', pollIntervalSeconds: 0.5, timeoutSeconds: 60 });
  console.log('rollback:', JSON.stringify(rolled));
  assert.equal(rolled.job_status, 'done');

  const after = await run('status', {}, ro);
  console.log('status (read-only key):', JSON.stringify(after));
  assert.equal(after.observations, before.observations);

  await assert.rejects(run('learn', { ...record, code: '601' }, ro), (e) => {
    console.log('learn (read-only key) error:', e.message);
    return /read-only/.test(e.message) && e.status === 403;
  });
  await assert.rejects(run('status', {}, auth('wrong-key')), (e) => {
    console.log('wrong key error:', e.message);
    return e.status === 401;
  });
  console.log('OK: all real-API checks passed');
})().catch((e) => {
  console.error('FAILED:', e);
  process.exit(1);
});
