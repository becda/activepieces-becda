import { createAction } from '@activepieces/pieces-framework';

import { becdaAuth } from '../auth';
import { becdaRequest } from '../client';

export const statusAction = createAction({
  auth: becdaAuth,
  name: 'status',
  displayName: 'Get Status',
  description: 'Get the tenant status: number of learned records, cold start, alarm and closed codes.',
  props: {},
  async run(context) {
    return await becdaRequest(context.auth, 'GET', 'status');
  },
});
