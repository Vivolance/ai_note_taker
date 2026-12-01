import { useState } from 'react';
import { ActivityIndicator } from 'react-native';

import { ActionItemRow } from '@/components/meeting/action-item-row';
import { EventRow } from '@/components/memory/event-row';
import { InsightCard } from '@/components/memory/insight-card';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Screen } from '@/components/ui/screen';
import { Section } from '@/components/ui/section';
import { MEMORY } from '@/config/constants';
import { listOpenActionItems, listRecentlyCompleted } from '@/data/action-items-repo';
import { listActiveEvents, listOpenInsights } from '@/data/memory-repo';
import { useDbQuery } from '@/data/use-db-query';
import type { ActionItemWithMeeting } from '@/domain/types';
import { isOverdue } from '@/lib/time';

const DAY_MS = 24 * 60 * 60 * 1000;

function ItemGroup({ title, items }: { title: string; items: readonly ActionItemWithMeeting[] }) {
  if (items.length === 0) return null;
  return (
    <Section title={`${title} (${items.length})`}>
      <Card>
        {items.map((item) => (
          <ActionItemRow key={item.id} item={item} showMeeting />
        ))}
      </Card>
    </Section>
  );
}

export default function FollowUpsScreen() {
  const [showCompleted, setShowCompleted] = useState(false);
  const open = useDbQuery('open-items', listOpenActionItems, ['action_items', 'meetings']);
  const completed = useDbQuery(
    `completed:${showCompleted}`,
    (db) => (showCompleted ? listRecentlyCompleted(db) : Promise.resolve([])),
    ['action_items', 'meetings'],
  );
  const insights = useDbQuery('open-insights', (db) => listOpenInsights(db, { now: Date.now() }), ['meetings', 'memory']).data ?? [];
  const agenda =
    useDbQuery(
      'agenda',
      (db) => {
        const now = Date.now();
        return listActiveEvents(db, { from: now, to: now + MEMORY.agendaDays * DAY_MS, limit: 50 });
      },
      ['meetings', 'memory'],
    ).data ?? [];

  const items = open.data ?? [];
  const overdue = items.filter((item) => item.dueDate !== null && isOverdue(item.dueDate));
  const upcoming = items.filter((item) => item.dueDate !== null && !isOverdue(item.dueDate));
  const undated = items.filter((item) => item.dueDate === null);
  const clashingIds = new Set(insights.flatMap((insight) => [insight.first.id, insight.second.id]));
  const nothingToShow = items.length === 0 && agenda.length === 0 && insights.length === 0;

  return (
    <Screen title="Follow-ups">
      {open.status === 'loading' ? <ActivityIndicator /> : null}
      {open.status === 'error' ? <Banner tone="error" message={open.error.message} /> : null}

      {open.status === 'success' && nothingToShow ? (
        <EmptyState
          icon="followUps"
          title="You're all caught up"
          message="Action items and plans from your meetings appear here. Items are closed automatically when a later meeting shows they're done, and plans that clash across meetings are flagged."
        />
      ) : null}

      {insights.length > 0 ? (
        <Section title={`Clashes (${insights.length})`}>
          {insights.map((insight) => (
            <InsightCard key={insight.id} insight={insight} />
          ))}
        </Section>
      ) : null}

      {agenda.length > 0 ? (
        <Section title={`Coming up (next ${MEMORY.agendaDays} days)`}>
          <Card>
            {agenda.map((event) => (
              <EventRow key={event.id} event={event} showMeeting clash={clashingIds.has(event.id)} />
            ))}
          </Card>
        </Section>
      ) : null}

      <ItemGroup title="Overdue" items={overdue} />
      <ItemGroup title="Upcoming" items={upcoming} />
      <ItemGroup title="No due date" items={undated} />

      <Button
        variant="ghost"
        label={showCompleted ? 'Hide completed' : 'Show recently completed'}
        onPress={() => setShowCompleted((value) => !value)}
      />
      {showCompleted ? <ItemGroup title="Completed" items={completed.data ?? []} /> : null}
    </Screen>
  );
}
