import type { ConflictAdvice, InsightKind } from '@/domain/types';

import { buildConflictPrompt, CONFLICT_SYSTEM_PROMPT, type ConflictPromptPlan, normalizeConflictAdvice } from './prompts';
import { ConflictAdviceSchema } from './schemas';
import { requestStructured } from './structured';
import type { LlmTarget } from './target';

export interface AdviceResult {
  advice: ConflictAdvice;
  inputTokens: number;
  outputTokens: number;
}

/**
 * Explains a clash that was found locally and suggests how to resolve it.
 * Only called when a clash exists, with just the two plans and their meetings'
 * notes, so it costs a few hundred tokens.
 */
export async function adviseOnConflict(
  conflict: { kind: InsightKind; first: ConflictPromptPlan; second: ConflictPromptPlan; sharedNames: readonly string[] },
  target: LlmTarget,
): Promise<AdviceResult> {
  const raw = await requestStructured(target, {
    system: CONFLICT_SYSTEM_PROMPT,
    user: buildConflictPrompt(conflict.kind, conflict.first, conflict.second, conflict.sharedNames),
    schemaName: 'conflict_advice',
    schema: ConflictAdviceSchema,
    effort: 'low',
  });
  return { advice: normalizeConflictAdvice(raw.output), inputTokens: raw.inputTokens, outputTokens: raw.outputTokens };
}
