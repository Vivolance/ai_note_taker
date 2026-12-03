import type { ActionItem, Meeting, ScheduledEvent } from '@/domain/types';

import { minutesToMarkdown } from '../markdown';

const meeting: Meeting = {
  id: 'm1',
  title: 'Apollo budget review',
  titleLocked: false,
  createdAt: new Date(2026, 10, 30, 10).getTime(),
  durationMs: 30 * 60_000,
  status: 'ready',
  error: null,
  audioUri: null,
  summary: 'Budget approved.',
  digest: 'digest',
  continuityNotes: null,
  detail: {
    keyPoints: [
      { text: 'Budget approved', importance: 'high', at: 75 },
      { text: 'QA on track', importance: 'medium', at: null },
    ],
    decisions: ['Approve Q1 budget'],
    openQuestions: ['Who owns vendor comms?'],
    participants: [{ speakerLabel: 'S1', name: 'Sam', evidence: null }],
  },
  seriesId: 'm1',
  topics: ['apollo'],
  model: 'claude-opus-5-5',
  inputTokens: 1000,
  outputTokens: 200,
  speakers: { S1: { name: 'Sam', isMe: true }, S3: { name: 'Sam', isMe: true } },
  updatedAt: 0,
};

const item: ActionItem = {
  id: 'a1',
  meetingId: 'm1',
  text: 'Update forecast',
  owner: 'Sam',
  ownerSpeaker: null,
  dueDate: '2026-12-04',
  priority: 'high',
  status: 'open',
  completedAt: null,
  resolvedByMeetingId: null,
  createdAt: 0,
};

describe('minutesToMarkdown', () => {
  it('renders all minute sections', () => {
    const markdown = minutesToMarkdown(meeting, [
      item,
      { ...item, id: 'a2', text: 'Book room', owner: null, dueDate: null, status: 'done' },
      { ...item, id: 'a3', text: 'Call the venue', owner: null, ownerSpeaker: 'S2', dueDate: null },
    ]);
    expect(markdown).toContain('# Apollo budget review');
    expect(markdown).toContain('## Summary\nBudget approved.');
    expect(markdown).toContain('- **Budget approved** _(01:15)_');
    expect(markdown).toContain('- QA on track');
    expect(markdown).toContain('## Decisions\n- Approve Q1 budget');
    expect(markdown).toContain('- [ ] Update forecast (Sam, due 2026-12-04)');
    expect(markdown).toContain('- [x] Book room');
    // A voice nobody has named yet shows as such, not as a guessed name.
    expect(markdown).toContain('- [ ] Call the venue (Speaker 2)');
    expect(markdown).toContain('## Open questions\n- Who owns vendor comms?');
    // Confirmed names only, once each (voice separation can split one person in two).
    expect(markdown).toContain('Participants: Sam');
    expect(markdown).not.toContain('Participants: Sam, Sam');
    expect(markdown).not.toContain('## Schedule');
  });

  it('lists the meeting’s plans, striking through ones changed later', () => {
    const plan: ScheduledEvent = {
      id: 'e1',
      meetingId: meeting.id,
      meetingTitle: meeting.title,
      title: 'Start migration',
      kind: 'work',
      status: 'planned',
      startAt: new Date(2026, 11, 2, 13).getTime(),
      endAt: new Date(2026, 11, 2, 14).getTime(),
      allDay: false,
      endAssumed: true,
      involvesMe: true,
      owner: null,
      location: null,
      saidAt: null,
      involved: ['Acme Corp'],
      entityIds: ['acme'],
      supersededBy: null,
    };
    const moved = { ...plan, id: 'e2', title: 'Demo', supersededBy: { meetingId: 'm9', meetingTitle: 'Later', status: 'planned' as const, startAt: 0 } };
    const markdown = minutesToMarkdown(meeting, [], [plan, moved]);
    expect(markdown).toMatch(/## Schedule\n- .+: Start migration \(with Acme Corp\)\n- ~~.+: Demo~~ \(with Acme Corp, moved later\)/);
  });
});
