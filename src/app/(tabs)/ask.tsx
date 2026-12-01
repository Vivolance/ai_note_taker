import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Screen } from '@/components/ui/screen';
import { TextField } from '@/components/ui/text-field';
import { Spacing } from '@/constants/theme';
import { MEMORY } from '@/config/constants';
import { getAskContext } from '@/data/meetings-repo';
import { listActiveEvents, listOpenInsights } from '@/data/memory-repo';
import { useSettings } from '@/hooks/use-settings';
import { useTheme } from '@/hooks/use-theme';
import { estimateCostUsd, formatUsd } from '@/lib/cost';
import { AppError, toUserMessage } from '@/lib/errors';
import { newId } from '@/lib/id';
import { askAcrossMeetings } from '@/services/llm/ask';
import { resolveLlmTarget } from '@/services/llm/target';
import { retrieveMeetingsForQuestion } from '@/services/memory/retrieval';

interface Exchange {
  id: string;
  question: string;
  answer: string;
  citations: { id: string; title: string }[];
  costLabel: string | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

const EXAMPLES = [
  'What did we decide about the budget?',
  'What have I agreed to do tomorrow, and does anything clash?',
  'Summarize everything discussed with the design team.',
];

export default function AskScreen() {
  const db = useSQLiteContext();
  const theme = useTheme();
  const settings = useSettings();
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<Exchange[]>([]);

  const ask = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || loading) return;
    setLoading(true);
    setError(null);
    try {
      const llm = await resolveLlmTarget(db, settings);
      const ids = await retrieveMeetingsForQuestion(db, trimmed);
      const context = await getAskContext(db, ids);
      if (context.length === 0) {
        throw new AppError('unknown', 'There are no processed meetings to search yet.');
      }
      // Upcoming plans and open clashes are small, so they're always included.
      const now = Date.now();
      const [events, clashes] = await Promise.all([
        listActiveEvents(db, { from: now, to: now + MEMORY.agendaDays * DAY_MS, limit: 30 }),
        listOpenInsights(db, { now }),
      ]);
      const result = await askAcrossMeetings(trimmed, context, llm, {
        events,
        clashes: clashes.map((clash) => ({ kind: clash.kind, first: clash.first.title, second: clash.second.title })),
      });
      const titles = new Map(context.map((meeting) => [meeting.id, meeting.title]));
      const tokens = result.inputTokens + result.outputTokens;
      const cost = llm.provider === 'claude' ? estimateCostUsd(llm.model, result.inputTokens, result.outputTokens) : null;
      setHistory((previous) => [
        {
          id: newId(),
          question: trimmed,
          answer: result.answer,
          citations: result.citedMeetingIds.map((id) => ({ id, title: titles.get(id) ?? 'Meeting' })),
          costLabel: cost === null ? `${tokens} tokens` : `${tokens} tokens · ${formatUsd(cost)}`,
        },
        ...previous,
      ]);
      setQuestion('');
    } catch (askError) {
      setError(toUserMessage(askError));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Screen title="Ask">
      <ThemedText type="small" themeColor="textSecondary">
        Ask anything about past meetings. Only the most relevant meeting summaries are sent to the model, not full
        transcripts, so each question stays small and cheap.
      </ThemedText>

      <TextField
        value={question}
        onChangeText={setQuestion}
        placeholder="e.g. What did Sam commit to last week?"
        multiline
        onSubmitEditing={() => void ask(question)}
      />
      <Button label="Ask" icon="sparkles" loading={loading} disabled={!question.trim()} onPress={() => void ask(question)} />

      {error ? <Banner tone="error" message={error} /> : null}

      {history.length === 0 ? (
        <View style={styles.examples}>
          {EXAMPLES.map((example) => (
            <Pressable key={example} accessibilityRole="button" onPress={() => setQuestion(example)}>
              <ThemedText type="small" style={{ color: theme.tint }}>
                “{example}”
              </ThemedText>
            </Pressable>
          ))}
        </View>
      ) : null}

      {history.map((exchange) => (
        <Card key={exchange.id}>
          <ThemedText type="smallBold" themeColor="textSecondary">
            {exchange.question}
          </ThemedText>
          <ThemedText selectable>{exchange.answer}</ThemedText>
          {exchange.citations.length > 0 ? (
            <View style={styles.citations}>
              {exchange.citations.map((citation) => (
                <Pressable
                  key={citation.id}
                  accessibilityRole="link"
                  onPress={() => router.push({ pathname: '/meeting/[id]', params: { id: citation.id } })}>
                  <ThemedText type="caption" style={{ color: theme.tint }}>
                    ↗ {citation.title}
                  </ThemedText>
                </Pressable>
              ))}
            </View>
          ) : null}
          {exchange.costLabel ? (
            <ThemedText type="caption" themeColor="textSecondary">
              {exchange.costLabel}
            </ThemedText>
          ) : null}
        </Card>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  examples: { gap: Spacing.two },
  citations: { gap: Spacing.one },
});
