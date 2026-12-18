import { Injectable } from '@nestjs/common';
import type { ProviderInfo, ReviewItemView, ReviewDecisionResult } from '@seqstudio/contracts';
import { AppFailure } from './errors.js';

/** Placeholder replaced by the full review implementation in the P5 milestone. */
@Injectable()
export class ReviewService {
  providers(): ProviderInfo[] {
    return [];
  }
  run(_r: unknown): never {
    throw new AppFailure('UNSUPPORTED', 'Review checks are not available yet.');
  }
  list(_caseId: string): ReviewItemView[] {
    return [];
  }
  preview(_r: unknown): never {
    throw new AppFailure('UNSUPPORTED', 'Review checks are not available yet.');
  }
  decide(_r: unknown): ReviewDecisionResult {
    throw new AppFailure('UNSUPPORTED', 'Review checks are not available yet.');
  }
}
