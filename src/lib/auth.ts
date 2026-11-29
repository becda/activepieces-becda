import { PieceAuth, Property } from '@activepieces/pieces-framework';

import { becdaRequest } from './client';

export const becdaAuth = PieceAuth.CustomAuth({
  displayName: 'Becda connection',
  description:
    'Find the API key and tenant ID in the Becda portal under "API keys". A read-only key can run Predict and Get Status only.',
  required: true,
  props: {
    apiKey: PieceAuth.SecretText({
      displayName: 'API Key',
      description: 'The Becda API key.',
      required: true,
    }),
    tenantId: Property.ShortText({
      displayName: 'Tenant ID',
      description: 'The tenant (company) ID the key belongs to. Every action uses this tenant.',
      required: true,
    }),
    baseUrl: Property.ShortText({
      displayName: 'Base URL',
      description: 'Only change this for a self-hosted or test Becda server. Must be https://; plain http is allowed only for localhost, 127.0.0.1 and ::1.',
      required: false,
      defaultValue: 'https://api.becda.com',
    }),
  },
  validate: async ({ auth }) => {
    try {
      await becdaRequest(auth, 'GET', 'whoami', { timeoutMs: 15000 });
      return { valid: true };
    } catch (error) {
      return { valid: false, error: (error as Error).message };
    }
  },
});
