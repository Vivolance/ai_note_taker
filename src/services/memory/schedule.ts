import { MEMORY } from '@/config/constants';
import type { EventKind, EventStatus, InsightKind } from '@/domain/types';

import { jaccard } from './similarity';
import { tokenize } from './text';

/*
 * Clash detection across meetings. The model only extracts plans; whether two
 * plans collide is decided here, deterministically, at zero token cost. That
 * makes a 5-minute overlap between plans made in different meetings reliable
 * to catch, which a model reading one meeting at a time can't do.
 */

export interface PlanForConflicts {
  id: string;
  title: string;
  kind: EventKind;
  status: EventStatus;
  startAt: number;
  endAt: number;
  allDay: boolean;
  involvesMe: boolean;
  entityIds: readonly string[];
}

export interface DetectedConflict {
  kind: InsightKind;
  /** The plan that starts first. */
  firstId: string;
  secondId: string;
  sharedEntityIds: string[];
}

/** Plans that block out time: not cancelled, not all-day, not a deadline, and not over yet. */
function occupiesTime(plan: PlanForConflicts, now: number): boolean {
  return plan.status !== 'cancelled' && !plan.allDay && plan.kind !== 'deadline' && plan.endAt > now && plan.endAt > plan.startAt;
}

export function titleSimilarity(a: string, b: string): number {
  return jaccard(tokenize(a), tokenize(b));
}

/**
 * Finds clashes between newly extracted plans and each other or existing ones.
 * Two plans conflict when their times overlap and they share a person or
 * organization, or both need the user. Near-simultaneous plans with similar
 * titles are reported as a likely duplicate (the same plan mentioned twice)
 * rather than a clash.
 */
export function findConflicts(
  fresh: readonly PlanForConflicts[],
  existing: readonly PlanForConflicts[],
  now: number,
): DetectedConflict[] {
  const pool = [...existing.filter((plan) => !fresh.some((other) => other.id === plan.id)), ...fresh];
  const seen = new Set<string>();
  const conflicts: (DetectedConflict & { startAt: number })[] = [];

  for (const a of fresh) {
    if (!occupiesTime(a, now)) continue;
    for (const b of pool) {
      if (b.id === a.id || !occupiesTime(b, now)) continue;
      const key = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
      if (seen.has(key)) continue;
      seen.add(key);

      if (!(a.startAt < b.endAt && b.startAt < a.endAt)) continue;
      const shared = a.entityIds.filter((id) => b.entityIds.includes(id));
      if (shared.length === 0 && !(a.involvesMe && b.involvesMe)) continue;

      const [first, second] = a.startAt < b.startAt || (a.startAt === b.startAt && a.id < b.id) ? [a, b] : [b, a];
      const duplicate =
        Math.abs(a.startAt - b.startAt) <= MEMORY.duplicateWindowMinutes * 60_000 &&
        titleSimilarity(a.title, b.title) >= MEMORY.duplicateTitleSimilarity;
      conflicts.push({
        kind: duplicate ? 'duplicate' : 'clash',
        firstId: first.id,
        secondId: second.id,
        sharedEntityIds: shared,
        startAt: first.startAt,
      });
    }
  }

  return conflicts.sort((a, b) => a.startAt - b.startAt).map(({ startAt: _startAt, ...conflict }) => conflict);
}

/**
 * Upcoming plans worth showing the model, so it can tell when a meeting moves
 * or cancels one: plans involving the entities in this meeting first, then the
 * soonest.
 */
export function selectEventsForPrompt<T extends { startAt: number; entityIds: readonly string[] }>(
  upcoming: readonly T[],
  entityIds: ReadonlySet<string>,
  limit: number,
): T[] {
  const involved = (plan: T) => plan.entityIds.some((id) => entityIds.has(id));
  return [...upcoming]
    .sort((a, b) => Number(involved(b)) - Number(involved(a)) || a.startAt - b.startAt)
    .slice(0, limit);
}
