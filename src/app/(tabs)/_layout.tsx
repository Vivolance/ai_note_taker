import { NativeTabs } from 'expo-router/native-tabs';

import { countOpenActionItems } from '@/data/action-items-repo';
import { countOpenInsights } from '@/data/memory-repo';
import { useDbQuery } from '@/data/use-db-query';
import { useTheme } from '@/hooks/use-theme';

export default function TabsLayout() {
  const theme = useTheme();
  // Open follow-ups plus open schedule clashes: both need the user's attention.
  const openCount =
    useDbQuery(
      'follow-ups-badge',
      async (db) => (await countOpenActionItems(db)) + (await countOpenInsights(db, Date.now())),
      ['action_items', 'meetings', 'memory'],
    ).data ?? 0;

  return (
    <NativeTabs
      backgroundColor={theme.background}
      indicatorColor={theme.backgroundSelected}
      labelStyle={{ selected: { color: theme.tint } }}>
      <NativeTabs.Trigger name="index">
        <NativeTabs.Trigger.Label>Meetings</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="list.bullet.rectangle" md="description" />
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="record">
        <NativeTabs.Trigger.Label>Record</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="mic.fill" md="mic" />
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="follow-ups">
        <NativeTabs.Trigger.Label>Follow-ups</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="checklist" md="checklist" />
        {openCount > 0 ? <NativeTabs.Trigger.Badge>{openCount > 99 ? '99+' : String(openCount)}</NativeTabs.Trigger.Badge> : null}
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="ask">
        <NativeTabs.Trigger.Label>Ask</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="bubble.left.and.bubble.right" md="forum" />
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="settings">
        <NativeTabs.Trigger.Label>Settings</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="gearshape" md="settings" />
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
