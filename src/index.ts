import { createPiece } from '@activepieces/pieces-framework';
import { PieceCategory } from '@activepieces/shared';

import { learnAction } from './lib/actions/learn';
import { predictAction } from './lib/actions/predict';
import { rollbackAction } from './lib/actions/rollback';
import { statusAction } from './lib/actions/status';
import { becdaAuth } from './lib/auth';
import { LOGO_URL } from './logo';

export { becdaAuth };

export const becda = createPiece({
  displayName: 'Becda',
  description:
    'Decision model for repeated choices such as account or category codes. It learns from approvals, decides when it is sure and asks a person, with a reason, when it is not.',
  auth: becdaAuth,
  logoUrl: LOGO_URL,
  authors: ['becda'],
  categories: [PieceCategory.ACCOUNTING, PieceCategory.ARTIFICIAL_INTELLIGENCE],
  actions: [predictAction, learnAction, rollbackAction, statusAction],
  triggers: [],
});
