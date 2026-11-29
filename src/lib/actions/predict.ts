import { createAction } from '@activepieces/pieces-framework';

import { becdaAuth } from '../auth';
import { becdaRequest, parseFields, withOptional } from '../client';
import { fieldsProp, itemIdProp, textProp } from '../props';

export const predictAction = createAction({
  auth: becdaAuth,
  name: 'predict',
  displayName: 'Predict Code',
  description:
    'Suggest a code for one record. Branch the flow with a Router on "auto_approved": true means it may be processed without a person; send everything else to a person. "route" and "reason" say why.',
  props: {
    fields: fieldsProp(),
    text: textProp(),
    itemId: itemIdProp(),
  },
  async run(context) {
    const body: Record<string, unknown> = { fields: parseFields(context.propsValue.fields) };
    withOptional(body, 'text', context.propsValue.text);
    withOptional(body, 'item_id', context.propsValue.itemId);
    return await becdaRequest(context.auth, 'POST', 'predict', { body });
  },
});
