# How Writ works

The details behind the [README](../README.md): the pipeline, speakers, the memory layer, how the app gets usable output from any model, and the design choices.

## The pipeline

```
Record (16 kHz mono AAC)
   │
   ▼
Speech-to-text (Deepgram / OpenAI) ──► transcript segments (with speakers)
   │
   ▼  local, zero tokens
Compact transcript ─► find ≤3 similar past meetings (TF-IDF cosine on-device)
   │                     └─ their 60-word digests + their open follow-ups
   ▼
Model (structured output, one request)      ◄── known people named in the transcript (≤30)
   ├─ title, summary, key points (+timestamps),     + upcoming plans (≤15), picked locally
   │  decisions, action items, open questions
   ├─ topics (reusing your existing tag vocabulary), suggested names for voices
   ├─ 60-word memory digest
   ├─ which earlier meetings it continues / which earlier follow-ups are now done
   └─ people & organizations, and plans with exact times (new / moves / cancels)
   │
   ▼  local
Index: term vector + topics + FTS5 search ─► links, series, auto-closed follow-ups
Memory: entity resolution ─► people; plans ─► clash check against all current plans
   │
   ▼  only if a clash was found
Model (small request) ─► explanation, key points, suggestions
   │
   ▼
Delete audio (default) ─► keep minutes + transcript
```

Every step is stored on the meeting, so any of them can be retried, and a retry never pays for transcription twice.

## Speakers and owners

Deepgram separates the voices in one recording and labels them S1, S2…, but it doesn't know who anyone is, and the model that writes the minutes only ever sees text. So the minutes are written as an observer:

- An action item gets an owner name only when the words say who ("Priya will send it", or "Daniel, can you…?" answered with yes). Otherwise it records the voice that took it on (`ownerSpeaker`), shown as "Speaker 2".
- The model may suggest who a voice is, with the line that shows it ("addressed as Priya at 0:01"). Suggestions are shown as suggestions and never applied on their own.
- The user names each voice under **Who's speaking**. The answer is stored with the meeting (`meetings.speakers_json`) and fills in that voice's follow-ups at once, without a model call. When the minutes are regenerated, the names go to the model as confirmed and are applied again afterwards.

OpenAI Whisper doesn't separate voices, so its meetings get owners only from what was said.

## People, plans and clashes

The memory layer keeps three things next to the minutes, all on the phone:

- **Entities:** people, organizations and projects, with the names they're known by (`Acme`, `Acme Pte Ltd` and `ACME` are one organization). Before each meeting is summarized, the app finds the known entities named in the transcript and gives the model just those, with short refs, so it reuses them instead of creating duplicates. Anything the model doesn't link is matched by normalized name; only an unambiguous match merges, because a wrong merge would mix two people's plans.
- **Plans (events):** anything with a date that a meeting agreed or changed, resolved to exact local times ("tomorrow at 1:05" said in a meeting on 30 Nov becomes 1 Dec 13:05). Meetings and work with no stated length are assumed to take 1 hour, and the app says so. A later meeting that moves or cancels a plan adds a new record that replaces it instead of editing it, so history is kept and deleting that later meeting restores the original plan.
- **Clashes (insights):** after each meeting, its plans are compared with every other current plan. Two plans clash when their times overlap and they share a person or organization, or both need you. Near-simultaneous plans with similar titles are flagged as a possible duplicate instead. This check is deterministic code, so it costs no tokens and doesn't miss a 5-minute overlap between plans from different meetings. Only when a clash is found does the model get a small request (the two plans and their meetings' notes) to explain it and suggest options. That cost is added to the meeting's token count.

Deadlines and all-day plans never clash. Clashes disappear on their own when either plan is moved, cancelled or over, or when you dismiss them.

## Similar meetings and series

After the minutes are written, the meeting is scored against every earlier meeting:
`0.6 × cosine(TF-IDF vectors) + 0.3 × topic overlap + 0.1 × participant overlap`, plus a boost when the model confirmed the relation.
Scores ≥ 0.25 show as **Related meetings**. Scores ≥ 0.45 put the meeting in the same **series** (for example a weekly stand-up). The thresholds are in `MEMORY` in `src/config/constants.ts`.

## Getting usable output from any model

Claude requests use structured output with a zod schema. Every other option uses the OpenAI chat completions format (`/chat/completions`, `/models`). The app asks for JSON matching the minutes schema with `response_format: json_schema`. If a provider rejects that, it retries with JSON mode and then with a plain request, and it validates the reply either way. Replies are streamed so that long summaries don't hit the phone's network idle timeout.

Replies are repaired, then retried once. Models often wrap the JSON in reasoning (`<think>…</think>`, or only the closing tag with R1-style templates), Markdown or prose, or slip on details: `"High"` for `"high"`, a number as text, `key_points` for `keyPoints`, a missing list, key points as plain strings. These are fixed against the schema, and one bad item doesn't discard the rest of a list. If a reply still misses most of the schema, the request is retried once with a note saying what was wrong.

## Self-hosted models: fitting the context

- **Context size.** vLLM reports each model's context length (`--max-model-len`) at `/v1/models`, and the app reads it before every meeting. **Check server** under **Context size (tokens)** shows what it reports. For servers that don't report it, set that field to the server's context length: `num_ctx` for Ollama, `-c` for llama.cpp. The default is 16,384, and the minimum is about 4k.
- **Room for the reply.** About a quarter of the context (at most 8,192 tokens) is kept free for the reply and for a reasoning model's thinking.
- **Condensing.** A meeting that doesn't fit is condensed in parts. Each part becomes notes, with a word limit sized so they fit, that keep timestamps, speaker labels, the lines that show who a speaker is, decisions, commitments and plans. The minutes are then written from the notes. With 16k that happens for meetings longer than about an hour; with 32k, about two hours.
- **Too long anyway.** The server's token count is exact and the app's is an estimate. If the server still refuses a prompt as too long, the app condenses more and tries once more.
- **Time limit.** A request to your server may take up to 30 minutes, to allow for slow GPUs.

## Keeping token use low

| Technique | Effect |
|---|---|
| Similar-meeting search runs **on the device** (TF-IDF vectors, topic and participant overlap, SQLite FTS5) | Finding related meetings costs zero tokens |
| Only **≤3 digests (~60 words each)** and **≤15 open follow-ups** of related meetings go into the prompt | Memory context is bounded at roughly 1–2k tokens, however many meetings you have |
| Transcript **compaction**: filler words and stutters removed, same-speaker segments merged under one timestamp | 20–25% fewer transcript tokens on English meetings, 13% on Chinese |
| Short aliases (`M1`, `A3`) instead of UUIDs in prompts | Saves ~20 tokens per reference, and hallucinated ids are dropped |
| **Ask** sends summaries, key points and open items, never transcripts | A question costs a few thousand tokens |
| **Regenerate** reuses the stored transcript | No repeated speech-to-text cost |
| Model picker in Settings (Opus 5.5 default, Sonnet 5.5, Haiku 5.5) | Trade quality for cost |
| No prompt caching, on purpose | Meetings are processed hours apart, so a cache write (1.25× price) would almost never be read back |

Each meeting shows its token use at the bottom of its page, and the estimated cost for Claude models. Update prices in `src/config/constants.ts` if Anthropic's pricing changes.

## Keeping storage low

- Audio is recorded at 16 kHz mono AAC, 32 kbps (~14 MB per hour, about a quarter of the default quality). Speech-to-text models resample to 16 kHz anyway.
- By default **audio is deleted once the minutes exist** (toggle in Settings). Minutes and transcripts take about 100 KB per hour.
- Each meeting's similarity vector keeps only its top 60 terms (~1 KB).

## Backups

A backup is the whole database in one `.writ` file. Files made before the app was renamed (`.mething`) restore the same way: the format and its signature haven't changed. The key comes from the passphrase through scrypt (N = 2¹⁶, r = 8, p = 1), and the file is encrypted with AES-256-GCM on the phone, so whoever stores the file can't read it. The file's header (date, meeting count, scrypt salt) is readable but tamper-proof. Audio and API keys aren't included. Restoring runs the database migrations, so an older backup is upgraded to the current version; a backup made by a newer app version can't be restored into an older one.

## Project structure

```
src/
  app/                      Expo Router screens (files here are routes)
    (tabs)/                 Meetings · Record · Follow-ups · Ask · Settings
    meeting/[id].tsx        Meeting minutes page
  components/               UI components (ui/ = generic, meeting/, memory/ and settings/ = feature)
  config/constants.ts       Models, prices, memory thresholds, defaults
  data/                     SQLite schema and migrations, repositories (meetings, follow-ups, memory), secure key storage, query hook
  domain/types.ts           Core types
  services/
    pipeline/               Orchestrates record → transcribe → summarize → index
    transcription/          Provider interface + Deepgram / OpenAI implementations
    llm/                    Claude client, OpenAI-compatible client (AI services, self-hosted), provider choice, prompts, zod output schemas
    memory/                 Tokenizer, term vectors, similarity, retrieval, transcript compaction, entity resolution, clash detection
    backup/                 Encrypted backup file format (pure: scrypt, header, AES-GCM via an injected cipher) and backup/restore
    server/                 Your own server: address parsing and diagnostics, authenticated fetch with timeout
    audio/, export/         Recording options and file storage, Markdown export
  lib/                      Time, errors, ids, cost and speaker helpers
```

## Design notes

- **Layering.** Screens call services and repositories. Services don't import UI. Pure logic (memory, prompts, parsers, speakers) has no native imports and is unit-tested in `__tests__/` folders.
- **Data integrity.** Migrations are versioned with `PRAGMA user_version`, foreign keys cascade, and the minutes and their derived memory (people, plans) are saved in one exclusive transaction. Whether a plan or clash still applies is worked out when it's read, so nothing goes stale.
- **Ready for sync.** Every record has a UUID and a last-changed time, and every deletion leaves a row in `tombstones`, so a later backup or multi-device sync can replay changes without a schema redesign.
- **Untrusted data is validated.** Speech-to-text responses, model output and stored JSON are all checked with zod. User text is quoted before it reaches FTS queries or prompt tags.
- **Errors.** Every failure becomes an `AppError` with a user-safe message and is stored on the meeting with a Retry action. Meetings interrupted by an app kill are recovered on the next launch.
- **Secrets.** Keys live in SecureStore (`WHEN_UNLOCKED_THIS_DEVICE_ONLY`) and are never logged or written to SQLite.
- **Network rules.** Plain `http://` is allowed only for local-network addresses: iOS uses `NSAllowsLocalNetworking`, and Android release builds use `usesCleartextTraffic` (both in `app.json`). These are native settings, so they apply after a new build, not a JavaScript reload.
