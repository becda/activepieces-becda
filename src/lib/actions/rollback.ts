import { createAction, Property } from '@activepieces/pieces-framework';

import { becdaAuth } from '../auth';
import { becdaRequest, defaultIdempotencyKey, normalizeDate, parseFields, waitForJob, withOptional } from '../client';
import { codeProp, dateProp, fieldsProp, textProp } from '../props';

export const rollbackAction = createAction({
  auth: becdaAuth,
  name: 'rollback',
  displayName: 'Roll Back Learned Record',
  description:
    'Undo one wrongly taught record exactly. Send the same fields, code, date and description that were learned. Needs a read/write key.',
  props: {
    fields: fieldsProp(),
    code: codeProp('The code that was taught by mistake.'),
    date: dateProp(),
    text: textProp(),
    waitForCompletion: Property.Checkbox({
      displayName: 'Wait for Completion',
      description:
        'Wait until the rollback job is done. The rollback runs as a background job on the server and can take several seconds on large tenants.',
      required: false,
      defaultValue: true,
    }),
    pollIntervalSeconds: Property.Number({
      displayName: 'Poll Interval (Seconds)',
      required: false,
      defaultValue: 2,
    }),
    timeoutSeconds: Property.Number({
      displayName: 'Timeout (Seconds)',
      description: 'Stop waiting after this time. The job keeps running on the server.',
      required: false,
      defaultValue: 120,
    }),
    idempotencyKey: Property.ShortText({
      displayName: 'Idempotency Key',
      description:
        'Retrying with the same key returns the same job instead of starting a second rollback. Empty: a key made from this flow run and the request body, so a retried step never rolls back twice.',
      required: false,
    }),
  },
  async run(context) {
    const p = context.propsValue;
    const code = String(p.code ?? '').trim();
    if (!code) throw new Error('"Code" is empty. Map the code that was taught by mistake.');
    const body: Record<string, unknown> = {
      fields: parseFields(p.fields),
      code,
      date: normalizeDate(p.date),
    };
    withOptional(body, 'text', p.text);
    const key = String(p.idempotencyKey ?? '').trim() || defaultIdempotencyKey(context.run?.id, body);
    const accepted = await becdaRequest(context.auth, 'POST', 'rollback', {
      body,
      headers: { 'Idempotency-Key': key },
    });
    if (p.waitForCompletion === false) return accepted;
    const job = await waitForJob(context.auth, String(accepted['job_id']), {
      pollIntervalSeconds: typeof p.pollIntervalSeconds === 'number' ? p.pollIntervalSeconds : 2,
      timeoutSeconds: typeof p.timeoutSeconds === 'number' ? p.timeoutSeconds : 120,
    });
    const result = (job['result'] ?? {}) as Record<string, unknown>;
    return { job_id: job['job_id'], type: job['type'], job_status: job['status'], ...result };
  },
});
