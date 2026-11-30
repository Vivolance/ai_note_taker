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
import { getAskContext } from '@/data/meetings-repo';
import { getSecret } from '@/data/secrets';
import { useSettings } from '@/hooks/use-settings';
import { useTheme } from '@/hooks/use-theme';
import { estimateCostUsd, formatUsd } from '@/lib/cost';
import { AppError, toUserMessage } from '@/lib/errors';
import { newId } from '@/lib/id';
import { askAcrossMeetings } from '@/services/llm/ask';
import { retrieveMeetingsForQuestion } from '@/services/memory/retrieval';

interface Exchange {
  id: string;
  question: string;
  answer: string;
  citations: { id: string; title: string }[];
  costLabel: string | null;
}

const EXAMPLES = [
  'What did we decide about the budget?',
  'What is still open from last week?',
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
      const apiKey = await getSecret('anthropic');
      if (!apiKey) throw new AppError('missing_api_key', 'Add your Anthropic API key in Settings first.');
      const ids = await retrieveMeetingsForQuestion(db, trimmed);
      const context = await getAskContext(db, ids);
      if (context.length === 0) {
        throw new AppError('unknown', 'There are no processed meetings to search yet.');
      }
      const result = await askAcrossMeetings(trimmed, context, { apiKey, model: settings.model });
      const titles = new Map(context.map((meeting) => [meeting.id, meeting.title]));
      const cost = estimateCostUsd(settings.model, result.inputTokens, result.outputTokens);
      setHistory((previous) => [
        {
          id: newId(),
          question: trimmed,
          answer: result.answer,
          citations: result.citedMeetingIds.map((id) => ({ id, title: titles.get(id) ?? 'Meeting' })),
          costLabel: cost === null ? null : `${result.inputTokens + result.outputTokens} tokens · ${formatUsd(cost)}`,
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
        Ask anything about past meetings. Only the most relevant meeting summaries are sent to Claude, not full
        transcripts, so each question stays cheap.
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
