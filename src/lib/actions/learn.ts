import { createAction } from '@activepieces/pieces-framework';

import { becdaAuth } from '../auth';
import { becdaRequest, normalizeDate, parseFields, withOptional } from '../client';
import { codeProp, dateProp, fieldsProp, itemIdProp, textProp } from '../props';

export const learnAction = createAction({
  auth: becdaAuth,
  name: 'learn',
  displayName: 'Learn Approved or Corrected Code',
  description:
    'Teach Becda the code a person approved or chose instead of the suggestion. Only teach decisions a person made: do not send back the code of a decision Predict auto-approved. Needs a read/write key. Note: "Test step" also teaches the record.',
  props: {
    fields: fieldsProp(),
    code: codeProp('The code a person approved or chose instead of the suggestion, for example the account code 770.'),
    date: dateProp(),
    text: textProp(),
    itemId: itemIdProp(),
  },
  async run(context) {
    const p = context.propsValue;
    const code = String(p.code ?? '').trim();
    if (!code) throw new Error('"Code" is empty. Map the code the person approved.');
    const body: Record<string, unknown> = {
      fields: parseFields(p.fields),
      code,
      date: normalizeDate(p.date),
    };
    withOptional(body, 'text', p.text);
    withOptional(body, 'item_id', p.itemId);
    return await becdaRequest(context.auth, 'POST', 'learn', { body });
  },
});
