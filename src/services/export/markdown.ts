import type { ActionItem, Meeting, ScheduledEvent } from '@/domain/types';
import { formatClock, formatDuration, formatEventWhen, formatMeetingDate } from '@/lib/time';

/** Plain-text/Markdown minutes for sharing via the system share sheet. */
export function minutesToMarkdown(
  meeting: Meeting,
  actionItems: readonly ActionItem[],
  events: readonly ScheduledEvent[] = [],
): string {
  const lines: string[] = [`# ${meeting.title}`, `${formatMeetingDate(meeting.createdAt)} · ${formatDuration(meeting.durationMs)}`];
  const detail = meeting.detail;

  if (meeting.summary) lines.push('', '## Summary', meeting.summary);

  if (detail?.keyPoints.length) {
    lines.push('', '## Key points');
    for (const point of detail.keyPoints) {
      const marker = point.importance === 'high' ? '**' : '';
      const at = point.at !== null ? ` _(${formatClock(point.at)})_` : '';
      lines.push(`- ${marker}${point.text}${marker}${at}`);
    }
  }

  if (detail?.decisions.length) {
    lines.push('', '## Decisions', ...detail.decisions.map((decision) => `- ${decision}`));
  }

  if (actionItems.length) {
    lines.push('', '## Action items');
    for (const item of actionItems) {
      const meta = [item.owner, item.dueDate ? `due ${item.dueDate}` : null].filter(Boolean).join(', ');
      lines.push(`- [${item.status === 'done' ? 'x' : ' '}] ${item.text}${meta ? ` (${meta})` : ''}`);
    }
  }

  if (events.length) {
    lines.push('', '## Schedule');
    for (const event of events) {
      const changed = event.status === 'cancelled' || event.supersededBy ? '~~' : '';
      const meta = [
        event.involved.length ? `with ${event.involved.join(', ')}` : null,
        event.status === 'tentative' ? 'tentative' : null,
        event.supersededBy ? (event.supersededBy.status === 'cancelled' ? 'cancelled later' : 'moved later') : null,
      ].filter(Boolean);
      lines.push(`- ${changed}${formatEventWhen(event)}: ${event.title}${changed}${meta.length ? ` (${meta.join(', ')})` : ''}`);
    }
  }

  if (detail?.openQuestions.length) {
    lines.push('', '## Open questions', ...detail.openQuestions.map((question) => `- ${question}`));
  }

  if (detail?.participants.length) {
    lines.push('', `Participants: ${detail.participants.map((participant) => participant.name).join(', ')}`);
  }

  return lines.join('\n');
}
