# Mething: meeting recorder with AI minutes and memory

An iOS and Android app (Expo / React Native, TypeScript). Record a meeting on your phone, and Mething transcribes it, writes structured minutes with the AI model of your choice (Claude, OpenAI, DeepSeek, or a model on your own server), and remembers people, plans and follow-ups across meetings. Everything stays on the phone.

## What it does

**Recording and transcription**
- Keeps recording while the screen is locked. Audio files are small, about 14 MB per hour.
- Speech-to-text uses Deepgram (with speaker labels and no practical length limit) or OpenAI Whisper. You can pick one language, mixed-language, or auto-detect.
- Every step can be retried, and a retry never pays for transcription twice. Meetings cut off when the app was closed are recovered on the next launch.

**AI minutes**
- Each meeting gets a title, summary, decisions, open questions and topics.
- Key points have timestamps; tapping one plays the audio from that moment.
- Action items have an owner, due date and priority. Owners come only from what was said: when someone says "I'll do it" without being named, the app records which voice said it instead of guessing a name.
- **Who's who:** speech-to-text tells voices apart but not who they are, so you say who each voice is with one tap: Me, someone the meeting mentions, or a typed name. The model suggests names only where the transcript shows them ("addressed as Priya at 0:01"), and never applies them on its own. Tasks get their owners at once, and your answers are kept when the minutes are regenerated.
- Works with any model: Claude, OpenAI, Gemini, DeepSeek, OpenRouter, Groq, Mistral, any OpenAI-compatible address, or your own server (vLLM, Ollama, LM Studio).
- Gets usable JSON even from weaker models: it steps down from a strict schema to JSON mode to a plain request, repairs the reply against the schema, and retries once.
- Long meetings are condensed in parts to fit small context windows. vLLM's context size is detected automatically.
- **Regenerate** reruns a meeting with another model without transcribing it again. Each meeting shows its token use and cost.

**Memory across meetings**
- Related meetings are found and grouped into series on the phone, with no tokens spent.
- Follow-ups close automatically when a later meeting shows they're done.
- People, organizations and projects are recognized across meetings without creating duplicates.
- Plans with exact times ("tomorrow at 1:05") are tracked through moves and cancellations, and their history is kept.
- Clashes between plans from different meetings are found by code, not the model. The model is called only to explain a clash that exists.
- **Ask** answers questions about past meetings from compact memories and links to the meetings it used.

**Screens:** Meetings, Record, Follow-ups (clashes, the next 14 days, open items, a badge), Ask and Settings. You can rename meetings and share minutes as Markdown.

**Privacy and data**
- Everything stays on the phone in SQLite. By default, audio is deleted once the minutes exist.
- API keys are kept in the iOS Keychain or Android Keystore, never in the database or logs.
- Backups are encrypted files you save yourself (scrypt and AES-256-GCM). Restoring an older backup upgrades it to the current version.

**Engineering:** strict TypeScript, 203 unit tests, every external reply checked with zod, versioned database migrations, and a schema ready for sync.

---

## 1. What you need

| Item | Why | Where |
|---|---|---|
| Node.js 20+ | Build tooling | https://nodejs.org |
| A model for minutes: an Anthropic API key, **or** an API key for another AI service (OpenAI, Gemini, DeepSeek, OpenRouter, Groq, Mistral…), **or** your own self-hosted model | Writes the minutes and answers questions. See [Choosing the model for minutes and Ask](#choosing-the-model-for-minutes-and-ask). | https://console.anthropic.com |
| Deepgram API key (recommended) **or** OpenAI API key | Speech-to-text. Deepgram identifies speakers and has no practical length limit. OpenAI Whisper has no speaker labels and a 25 MB (~1.5 h) limit. | https://console.deepgram.com / https://platform.openai.com |
| Free Expo account | Cloud builds of the installable app | https://expo.dev/signup |
| Apple Developer Program ($99/yr), iOS only | Required to install a private build on iPhones | https://developer.apple.com/programs |

You enter the API keys inside the app (**Settings → Speech to text** and **Settings → Minutes & Ask model**). They are never put in the source code.

## 2. Run it in development

```bash
npm install
npm test             # unit tests
npm run typecheck    # TypeScript
npm run lint
```

**Quickest way to try it: Expo Go** (no build, works on iPhone and Android, Windows is fine)

1. Install **Expo Go** from the App Store or Play Store.
2. Put the phone on the same Wi-Fi as the PC, then run `npm run go`.
3. Scan the QR code: on iPhone with the Camera app, on Android from inside Expo Go. If Windows asks whether Node.js can use the network, allow it on **Private** networks.
4. If the phone can't connect (guest Wi-Fi, firewall), use `npm run go:tunnel` instead.

In Expo Go, recording stops if you leave the app or lock the screen, and the app.json native settings (background recording, app name and icon) don't apply. Everything else works. For the full app, use a development build:

```bash
npx eas-cli@latest login
npx eas-cli@latest build --profile development --platform android   # or ios
# install the build on your phone from the link/QR code, then:
npx expo start
```

## 3. Install it privately (no App Store / Play Store)

The first EAS build asks to create an Expo project and adds its `projectId` to `app.json`. Accept it.

> **Bundle ID:** `app.json` uses `com.elsonchan.mething` for both platforms. Apple requires the ID to be globally unique, so change it there if it's already taken.

### Android (APK, free)

```bash
npm run build:android:preview
```

The first build asks a few questions. Answer **yes** to each: create an EAS project (adds its id to `app.json`) and generate a new Android keystore (EAS stores it, so later builds can update the installed app).

The build runs in Expo's cloud and takes about 10–20 minutes, plus any queue time. When it finishes, EAS shows a link and a QR code. Open it on each Android phone, download the APK and allow **Install unknown apps** when prompted. If Google Play Protect warns about an unknown developer, choose **More details → Install anyway**. Share the same link with your team.

To ship a new version, run the same command again and install the new APK over the old one. Meetings and keys are kept. The app keeps its own data: anything you entered in Expo Go doesn't carry over.

### iOS (choose one)

**Option A: Ad hoc install link** (up to 100 iPhones per year)

```bash
npx eas-cli@latest device:create      # send this link to each teammate to register their iPhone
npm run build:ios:preview             # EAS creates the provisioning profile for those devices
```

Each person opens the install link on their iPhone. On iOS 16 and later they must also turn on **Settings → Privacy & Security → Developer Mode**. If you add a device later, rebuild so the profile includes it.

**Option B: TestFlight** (private beta, no public listing, easiest for larger teams)

```bash
npx eas-cli@latest build --profile production --platform ios
npx eas-cli@latest submit --platform ios
```

Then add testers in App Store Connect → TestFlight. Internal testers (up to 100 team members) need no review.

**Option C: Free, Mac only** (for trying it yourself). With Xcode installed, plug in your iPhone and run `npx expo run:ios --device --configuration Release`. Without a paid account the app expires after 7 days.

## 4. Using the app

1. **Settings:** enter **Your name** (so the AI can tell which plans are yours), paste the Deepgram or OpenAI key and pick the meeting language (`en`, `zh`, `multi` for mixed-language meetings, `auto` to detect). Then choose the model that writes the minutes: Claude, another AI service, or a self-hosted model.
2. **Record:** optionally enter a title, then tap **Start recording**. Recording continues with the screen locked. Tap **Stop & process**.
3. The meeting moves through *Transcribing…* and *Writing minutes…*. If anything fails (no network, wrong key), it shows **Retry**. Every stage can be resumed, and a retry never pays for transcription twice.
4. **Follow-ups** shows schedule **clashes** first, then plans **coming up** in the next 14 days, then every open action item across meetings, overdue first. Tick an item to close it, or dismiss a clash. The tab badge counts open items and clashes.
5. Each meeting page shows its **Schedule** (plans it made, and whether a later meeting moved or cancelled them) and a **Heads-up** for any clash. Under **Who's speaking**, tap a voice to say who it is; follow-ups waiting for a name are flagged there. If you kept the audio, tap one of the voice's lines to hear it.
6. **Ask** answers questions such as “What did we decide about the budget?” or “What have I agreed to do tomorrow?” and links to the meetings it used.

Tap a meeting's title (or the pencil next to it) to rename it, then tap **Done**. The share button at the top right sends the minutes as text to any app.

> Make sure everyone in a meeting agrees to it being recorded. Laws on recording consent vary by country.

### Backing up

Your meetings live only on the phone, so back them up: **Settings → Backup**.

1. **Choose a backup passphrase** (at least 10 characters) and type it twice. Keep it in a password manager: a backup can't be opened without it, and nobody can reset it.
2. **Back up now** encrypts everything (meetings, transcripts, minutes, follow-ups, people, plans and settings) into one `.mething` file and opens the share sheet. Save it to Google Drive, Files or email. Later backups on this phone don't ask for the passphrase again.
3. **Restore from a backup** on a new or reset phone: pick the file and enter its passphrase. The restore replaces everything on the phone. API keys aren't in backups, so enter them again in Settings.

How it's protected: the key comes from your passphrase through scrypt (N = 2¹⁶, r = 8, p = 1), and the file is encrypted with AES-256-GCM on the phone, so whoever stores the file can't read it. The file's header (date, meeting count, scrypt salt) is readable but tamper-proof. Audio isn't included. Backups made by a newer app version can't be restored into an older one. Backing up is manual for now, and **Settings → Backup** shows when you last did it.

### Connecting to your own server

Go to **Settings → Server connection**, enter the address (and an access token if your server needs one), then tap **Test connection**. A token is sent as `Authorization: Bearer <token>` and stored in the Keychain or Keystore.

**Don't enter `localhost`.** On a phone, `localhost` is the phone itself, not your computer. Use one of these instead:

| Where the app runs | Address to enter |
|---|---|
| Phone on the same Wi-Fi as your PC | `http://<PC Wi-Fi IP>:8038`. Run `ipconfig` and use the **IPv4 Address** under *Wireless LAN adapter Wi-Fi*. |
| Android phone connected by USB | Run `adb reverse tcp:8038 tcp:8038`, then `http://localhost:8038` works |
| Android emulator | `http://10.0.2.2:8038` |
| iOS Simulator (Mac only) | `http://localhost:8038` |
| Anywhere, including mobile data | An `https://` tunnel (Cloudflare Tunnel, ngrok), or a VPN such as Tailscale (`http://100.x.y.z:8038`) |

Checklist for the server on your PC:

1. **Listen on all interfaces**, not just loopback. For example `uvicorn app:app --host 0.0.0.0 --port 8038`, or `app.listen(8038, '0.0.0.0')` in Node. A server bound to `127.0.0.1` only accepts connections from the PC itself.
2. **Open the port in Windows Firewall** and set the Wi-Fi network to *Private*. From an administrator PowerShell:
   `New-NetFirewallRule -DisplayName "Mething API 8038" -Direction Inbound -Protocol TCP -LocalPort 8038 -Action Allow -Profile Private`
3. **No CORS setup is needed.** CORS is a browser rule, and the app is a native client.
4. On iOS, tap **Allow** when asked to *find devices on your local network*. You can change this later in Settings → Privacy & Security → Local Network.

Plain `http://` is allowed for local-network addresses only. iOS uses `NSAllowsLocalNetworking`, and Android release builds use `usesCleartextTraffic` (both in `app.json`). Use `https://` for anything on the internet. These are native settings, so they apply after a new build (`eas build`), not a JavaScript reload.

### Choosing the model for minutes and Ask

The app makes two kinds of model call: one per meeting, which writes the minutes (title, summary, key points, decisions, action items, topics, participants and a memory digest), and one per question on the **Ask** tab. Both go to the provider chosen under **Settings → Minutes & Ask model**:

| Option | What you enter |
|---|---|
| **Claude (Anthropic)** | Anthropic API key, then pick Opus, Sonnet or Haiku. |
| **Another AI service** | Pick OpenAI, Google Gemini, DeepSeek, OpenRouter, Groq or Mistral, or **Other** with the API base URL of any OpenAI-compatible service (the part before `/chat/completions`, e.g. `https://api.together.xyz/v1`). Paste the API key, then type a model id or tap **Load models**. |
| **Self-hosted model** | Set up **Server connection** as above. Leave **Model** blank to use the first model your server lists, or tap **Load models**. `/v1` is added to the server address. |

Every option except Claude uses the OpenAI chat completions format (`/chat/completions`, `/models`). The app asks for JSON matching the minutes schema with `response_format: json_schema`. If a provider rejects that, the app retries with JSON mode and then with a plain request, and it validates the reply either way. Models with structured output give the most reliable results. Replies are streamed so that long summaries don't hit the phone's network idle timeout.

#### Self-hosted models (e.g. DeepSeek on your PC)

- **Context size.** vLLM reports each model's context length (`--max-model-len`) at `/v1/models`, and the app reads it before every meeting, so nothing needs setting. Tap **Check server** under **Context size (tokens)** to see what it reports. For servers that don't report it, set the field to the server's context length: `num_ctx` for Ollama, `-c` for llama.cpp. The default is 16,384. If the server still refuses a prompt as too long (its token count is exact, the app's is an estimate), the app condenses more and tries once more. About a quarter of it (at most 8,192 tokens) is kept free for the reply and for a reasoning model's thinking. A meeting that doesn't fit is condensed in parts: each part becomes notes, with a word limit sized so they fit, that keep timestamps, speaker labels, the lines that show who a speaker is, decisions, commitments and plans, and the minutes are written from the notes. With 16k that happens for meetings longer than about an hour; with 32k, about two hours. The minimum is about 4k.
- **Replies are repaired, then retried once.** Self-hosted models often wrap the JSON in reasoning (`<think>…</think>`, or only the closing tag with R1-style templates), Markdown or prose, or slip on details: `"High"` for `"high"`, a number as text, `key_points` for `keyPoints`, a missing list, key points as plain strings. These are fixed against the schema, and one bad item doesn't discard the rest of a list. If a reply still misses most of the schema, the request is retried once with a note saying what was wrong.
- **Time limit.** A request to your server may take up to 30 minutes, to allow for slow GPUs.
- **Larger models extract more reliably.** A small distilled model may miss a plan or follow-up that a large one catches; **Regenerate** reruns a meeting with the current model.

Transcription always uses Deepgram or OpenAI, whichever model writes the minutes.

---

## 5. How it works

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

### People, plans and clashes

The memory layer keeps three things next to the minutes, all on the phone:

- **Entities:** people, organizations and projects, with the names they're known by (`Acme`, `Acme Pte Ltd` and `ACME` are one organization). Before each meeting is summarized, the app finds the known entities named in the transcript and gives the model just those, with short refs, so it reuses them instead of creating duplicates. Anything the model doesn't link is matched by normalized name; only an unambiguous match merges, because a wrong merge would mix two people's plans.
- **Plans (events):** anything with a date that a meeting agreed or changed, resolved to exact local times ("tomorrow at 1:05" said in a meeting on 30 Nov becomes 1 Dec 13:05). Meetings and work with no stated length are assumed to take 1 hour, and the app says so. A later meeting that moves or cancels a plan adds a new record that replaces it instead of editing it, so history is kept and deleting that later meeting restores the original plan.
- **Clashes (insights):** after each meeting, its plans are compared with every other current plan. Two plans clash when their times overlap and they share a person or organization, or both need you. Near-simultaneous plans with similar titles are flagged as a possible duplicate instead. This check is deterministic code, so it costs no tokens and doesn't miss a 5-minute overlap between plans from different meetings. Only when a clash is found does the model get a small request (the two plans and their meetings' notes) to explain it and suggest options. That cost is added to the meeting's token count.

Deadlines and all-day plans never clash. Clashes disappear on their own when either plan is moved, cancelled or over, or when you dismiss them.

### Keeping token use low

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

Each meeting shows its actual token use and estimated cost at the bottom of its page. Update prices in `src/config/constants.ts` if Anthropic's pricing changes.

### Keeping storage low

- Audio is recorded at 16 kHz mono AAC, 32 kbps (~14 MB per hour, about a quarter of the default quality). Speech-to-text models resample to 16 kHz anyway.
- By default **audio is deleted once the minutes exist** (toggle in Settings). Minutes and transcripts take about 100 KB per hour.
- Each meeting's similarity vector keeps only its top 60 terms (~1 KB).

### Similar meetings and series

After the minutes are written, the meeting is scored against every earlier meeting:
`0.6 × cosine(TF-IDF vectors) + 0.3 × topic overlap + 0.1 × participant overlap`, plus a boost when Claude confirmed the relation.
Scores ≥ 0.25 show as **Related meetings**. Scores ≥ 0.45 put the meeting in the same **series** (for example a weekly stand-up). The thresholds are in `MEMORY` in `src/config/constants.ts`.

## 6. Project structure

```
src/
  app/                      Expo Router screens (files here are routes)
    (tabs)/                 Meetings · Record · Follow-ups · Ask · Settings
    meeting/[id].tsx        Meeting minutes page
  components/               UI components (ui/ = generic, meeting/ and memory/ = feature)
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
  lib/                      Time, errors, ids, cost helpers
```

Notes on the design:

- **Layering.** Screens call services and repositories. Services don't import UI. Pure logic (memory, prompts, parsers) has no native imports and is unit-tested in `__tests__/` folders.
- **Data integrity.** Migrations are versioned with `PRAGMA user_version`, foreign keys cascade, and the minutes and their derived memory (people, plans) are saved in one exclusive transaction. Whether a plan or clash still applies is worked out when it's read, so nothing goes stale.
- **Ready for sync.** Every record has a UUID and a last-changed time, and every deletion leaves a row in `tombstones`, so a later backup or multi-device sync can replay changes without a schema redesign.
- **Untrusted data is validated.** Speech-to-text responses, Claude output and stored JSON are all checked with zod. User text is quoted before it reaches FTS queries or prompt tags.
- **Errors.** Every failure becomes an `AppError` with a user-safe message and is stored on the meeting with a Retry action. Meetings interrupted by an app kill are recovered on the next launch.
- **Secrets.** Keys live in SecureStore (`WHEN_UNLOCKED_THIS_DEVICE_ONLY`) and are never logged or written to SQLite.

## 7. Limitations and next steps

- **API keys live on each phone.** That's fine for a private app used by a trusted team. Before wider distribution, put a small backend in front of the Claude and speech-to-text APIs so keys never ship to devices.
- If the app is force-closed during upload or summarization, that step stops. The meeting shows **Retry** on the next launch.
- Very long meetings in OpenAI mode are limited to 25 MB (~1.5 h). Use Deepgram for longer ones.
- Voice separation works from one phone microphone, so it sometimes splits one person into two voices (give both the same name in Who's who) or merges two similar voices into one, which can't be undone in the app. OpenAI transcription has no voice separation, so its meetings have no Who's who step.
- Backups are manual, and the whole database is held in memory while it's encrypted, which is fine for thousands of meetings. Automatic backup to your own server would reuse the same encrypted file.
- Possible additions: import audio files, automatic backup or sync across devices, calendar integration for titles and attendees, on-device speech-to-text (whisper.cpp) behind the existing `TranscriptionProvider` interface.
