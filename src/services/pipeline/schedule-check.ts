import type { SQLiteDatabase } from 'expo-sqlite';

import { MEMORY } from '@/config/constants';
import { addMeetingUsage, getAskContext } from '@/data/meetings-repo';
import { listActiveEvents, listOpenInsights, saveConflicts, setInsightAdvice } from '@/data/memory-repo';
import type { Insight, ScheduledEvent } from '@/domain/types';
import { adviseOnConflict } from '@/services/llm/advice';
import type { ConflictPromptPlan } from '@/services/llm/prompts';
import type { LlmTarget } from '@/services/llm/target';
import { findConflicts } from '@/services/memory/schedule';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Compares a meeting's current plans with every other current plan around the
 * same time (locally, zero tokens) and stores new clashes. Returns their ids.
 */
export async function detectScheduleConflicts(db: SQLiteDatabase, meetingId: string, now: number): Promise<string[]> {
  const fresh = await listActiveEvents(db, { from: now, to: Number.MAX_SAFE_INTEGER, meetingId });
  if (fresh.length === 0) return [];
  const from = Math.min(...fresh.map((event) => event.startAt)) - DAY_MS;
  const to = Math.max(...fresh.map((event) => event.endAt)) + DAY_MS;
  const existing = await listActiveEvents(db, { from, to, excludeMeetingId: meetingId });
  return saveConflicts(db, findConflicts(fresh, existing, now));
}

async function toPromptPlans(db: SQLiteDatabase, insight: Insight): Promise<[ConflictPromptPlan, ConflictPromptPlan]> {
  const meetings = await getAskContext(db, [...new Set([insight.first.meetingId, insight.second.meetingId])]);
  const plan = (event: ScheduledEvent): ConflictPromptPlan => {
    const meeting = meetings.find((entry) => entry.id === event.meetingId);
    return {
      title: event.title,
      startAt: event.startAt,
      endAt: event.endAt,
      allDay: event.allDay,
      endAssumed: event.endAssumed,
      involved: event.involved,
      owner: event.owner,
      location: event.location,
      meeting: {
        title: event.meetingTitle,
        createdAt: meeting?.createdAt ?? event.startAt,
        summary: meeting?.summary ?? null,
        keyPoints: meeting?.keyPoints.slice(0, 5) ?? [],
        decisions: meeting?.decisions.slice(0, 5) ?? [],
      },
    };
  };
  return [plan(insight.first), plan(insight.second)];
}

/**
 * Asks the model to explain new clashes and suggest fixes. Best effort: a
 * clash is already shown without this, so failures are only logged. The
 * tokens are added to the meeting's usage.
 */
export async function explainConflicts(
  db: SQLiteDatabase,
  meetingId: string,
  insightIds: readonly string[],
  llm: LlmTarget,
): Promise<void> {
  const insights = await listOpenInsights(db, { now: Date.now(), ids: insightIds.slice(0, MEMORY.maxAdvicePerMeeting) });
  for (const insight of insights) {
    try {
      const [first, second] = await toPromptPlans(db, insight);
      const result = await adviseOnConflict(
        { kind: insight.kind, first, second, sharedNames: insight.sharedNames },
        llm,
      );
      await setInsightAdvice(db, insight.id, result.advice);
      await addMeetingUsage(db, meetingId, result.inputTokens, result.outputTokens);
    } catch (error) {
      if (__DEV__) console.warn('Explaining a schedule clash failed', error);
    }
  }
}
