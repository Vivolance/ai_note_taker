import type { NormalizedEvent, NormalizedMinutes } from '@/services/llm/prompts';

import { findEntityIndex, type KnownEntity, resolveEntities, type ResolvedEntity } from './entities';

/** What a processed meeting adds to the memory layer, ready to store. */
export interface MeetingMemory {
  entities: ResolvedEntity[];
  events: (NormalizedEvent & { entityIndexes: number[] })[];
}

/**
 * Resolves the meeting's people and organizations against the known ones and
 * links each plan to them. Plan participants the model didn't list as entities
 * are added, so a clash check can still match them by name.
 */
export function buildMeetingMemory(minutes: NormalizedMinutes, known: readonly KnownEntity[]): MeetingMemory {
  const named = minutes.events.flatMap((event) => event.involved);
  const listed = new Set(minutes.entities.map((entity) => entity.name.toLowerCase()));
  const extra = [...new Set(named)]
    .filter((name) => !listed.has(name.toLowerCase()))
    .map((name) => ({ existingId: null, name, type: 'other' as const, aliases: [], speakerLabel: null }));

  const entities = resolveEntities([...minutes.entities, ...extra], known);
  const events = minutes.events.map((event) => ({
    ...event,
    entityIndexes: [
      ...new Set(event.involved.map((name) => findEntityIndex(entities, name)).filter((index) => index !== -1)),
    ],
  }));
  return { entities, events };
}

export type { ResolvedEntity };
