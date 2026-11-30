import { useState } from 'react';
import { ActivityIndicator } from 'react-native';

import { ActionItemRow } from '@/components/meeting/action-item-row';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Screen } from '@/components/ui/screen';
import { Section } from '@/components/ui/section';
import { listOpenActionItems, listRecentlyCompleted } from '@/data/action-items-repo';
import { useDbQuery } from '@/data/use-db-query';
import type { ActionItemWithMeeting } from '@/domain/types';
import { isOverdue } from '@/lib/time';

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

  const items = open.data ?? [];
  const overdue = items.filter((item) => item.dueDate !== null && isOverdue(item.dueDate));
  const upcoming = items.filter((item) => item.dueDate !== null && !isOverdue(item.dueDate));
  const undated = items.filter((item) => item.dueDate === null);

  return (
    <Screen title="Follow-ups">
      {open.status === 'loading' ? <ActivityIndicator /> : null}
      {open.status === 'error' ? <Banner tone="error" message={open.error.message} /> : null}

      {open.status === 'success' && items.length === 0 ? (
        <EmptyState
          icon="followUps"
          title="You're all caught up"
          message="Action items from your meetings appear here. Items are closed automatically when a later meeting shows they're done."
        />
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
