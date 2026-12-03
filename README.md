<p align="center"><img src="docs/logo.png" width="96" alt="Writ logo: a red seal with a sound wave that forms a W"></p>

<h1 align="center">Writ</h1>

<p align="center"><b>The written record of every meeting.</b></p>

Writ is a meeting recorder for Android and iPhone. It transcribes a meeting and writes structured minutes: a summary, key points, decisions, open questions, and follow-ups with owners and due dates. It also keeps a memory of people and plans across meetings. It closes follow-ups that a later meeting resolves, tracks plans as they are moved or cancelled, and flags conflicts between them.

Transcription uses Deepgram or OpenAI. The minutes are written by the model you configure: Claude, any OpenAI-compatible API, or a model on your own server. Meeting data is stored on the device.

## Design principles

- **Attribution is never guessed.** Speech-to-text separates voices but can't identify them, and the model that writes the minutes only sees text. A task is assigned to a person only when the transcript says who ("Priya will send it"). Otherwise it is attributed to the voice that took it on, and you map each voice to a person once.
- **Memory is computed, not generated.** Related-meeting search, entity resolution and clash detection run on the device in plain code. They cost no tokens and give the same answer every time. The model is called again only to explain a conflict that the code has already found.
- **The model is replaceable.** Every model goes through the same structured-output path. Badly formatted replies are repaired against the schema and retried once, and transcripts too long for a small context window are condensed first.
- **Data stays with the user.** Meetings live in SQLite on the phone, and API keys live in the iOS Keychain or Android Keystore. Backups are encrypted files the user keeps.

## Features

| Area | Capabilities |
|---|---|
| **Recording** | Records with the screen locked, at about 14 MB per hour of audio. Transcribed by Deepgram, which separates speakers, or OpenAI Whisper. Handles one language, mixed languages, or automatic detection. |
| **Minutes** | Title, summary, key points with the important ones marked, decisions, open questions and topics. If the audio is kept, a key point's timestamp replays that moment. |
| **Follow-ups** | Tasks with owner, due date and priority, listed across all meetings with overdue ones first. A task is closed automatically when a later meeting shows it is done. |
| **Who's speaking** | Each voice is shown with sample lines. You assign it once to yourself, a known person or a typed name, and its tasks take that owner immediately. The model's suggestions are shown with the line that supports them and are never applied on their own. |
| **Schedule and conflicts** | Plans with exact times ("tomorrow at 1:05", "next Monday at 10") are tracked through moves and cancellations, and their history is kept. Overlapping plans raise a **Heads-up** with an explanation and options. |
| **Related meetings** | Meetings on the same subject are linked, and recurring ones are grouped into a series. |
| **Ask** | Questions about past meetings ("What did we decide about the budget?"), answered with links to the meetings used. |
| **Model choice** | Claude, OpenAI, Gemini, DeepSeek, OpenRouter, Groq, Mistral, any OpenAI-compatible API, or a self-hosted server (vLLM, Ollama, LM Studio). A meeting can be regenerated with another model without transcribing it again. |
| **Privacy** | Local storage, audio deleted after processing by default, keys in the platform's secure storage, and backups encrypted with scrypt and AES-256-GCM. |

## How it works

1. **Record** on your phone.
2. **Transcribe:** the audio goes to Deepgram or OpenAI, which return the words and tell the voices apart.
3. **Write the minutes:** the transcript goes to the model you chose, along with short notes from related past meetings.
4. **Remember:** on the phone, Writ links people, tracks plans, checks for conflicts and closes finished follow-ups. This step runs locally and makes no model calls.

## Get started

### What you need

| | Android | iPhone |
|---|---|---|
| **A speech-to-text key** | [Deepgram](https://console.deepgram.com) (recommended) or [OpenAI](https://platform.openai.com) | Same |
| **A model for the minutes** | An [Anthropic](https://console.anthropic.com) key for Claude, a key for another AI service, or your own server. See [Choosing a model](#choosing-a-model). | Same |
| **A computer** | Windows, macOS or Linux, with [Node.js](https://nodejs.org) 20+ and [Git](https://git-scm.com) | Same |
| **To install the full app** | A free [Expo](https://expo.dev/signup) account | A free Expo account, plus the [Apple Developer Program](https://developer.apple.com/programs) ($99 a year) or a Mac |

Keys are entered in the app, never in the code. One OpenAI key can cover both speech to text and the minutes.

### 1. Get the code

```bash
git clone https://github.com/Vivolance/ai_note_taker.git
cd ai_note_taker
npm install
```

### 2. Install on a phone

There are two ways to run Writ:
- **Expo Go:** no build needed, on either platform. Recording stops when the screen locks or the app is in the background, and the app is served from your computer, which has to stay on. Use it for evaluation.
- **A full build:** needed for real meetings.

#### Try it in Expo Go (Android and iPhone)

1. Install **Expo Go** from Google Play or the App Store.
2. Connect the phone to the same Wi-Fi as your computer, then run `npm run go`.
3. Scan the QR code. On Android, scan it from inside Expo Go; on iPhone, use the Camera app.

If the phone can't connect (guest Wi-Fi, a firewall, a phone hotspot), run `npm run go:tunnel` instead. On Windows, allow Node.js on **Private** networks when asked. If Expo Go asks you to sign in, use the same Expo account as on your computer.

#### Install the full app

Builds run in Expo's cloud, so you don't need Android Studio or Xcode. Before your first build:

1. Run `npx eas-cli@latest login` with your Expo account.
2. In `app.json`, delete the `extra.eas` block if there is one, because it links to someone else's Expo project. Change `ios.bundleIdentifier` and `android.package` to your own, such as `com.yourname.writ`.

**Android (free)**

```bash
npm run build:android:preview
```

1. Answer **yes** to each question (create an Expo project, generate a keystore). The build takes about 10–20 minutes.
2. Open the link it prints on your phone, download the APK, and allow **Install unknown apps**. If Play Protect warns about an unknown developer, tap **More details → Install anyway**.
3. To update later, run the same command and install the new APK over the old one. Your meetings are kept.

**iPhone** (pick one)

- **TestFlight** (Apple Developer Program, recommended for teams):
  1. Run `npx eas-cli@latest build --profile production --platform ios`, then `npx eas-cli@latest submit --platform ios`.
  2. In App Store Connect → TestFlight → **Internal Testing**, add yourself and up to 100 teammates. Everyone installs Writ from the TestFlight app, and internal testing needs no App Review.
- **Install link** (Apple Developer Program, up to 100 iPhones a year):
  1. Register each iPhone with `npx eas-cli@latest device:create`.
  2. Run `npm run build:ios:preview` and open the link on the iPhone.
  3. Turn on **Settings → Privacy & Security → Developer Mode**.
- **Free, with a Mac:** with Xcode installed, plug in the iPhone and run `npx expo run:ios --device --configuration Release`. Without a paid account the app stops opening after 7 days; run the command again to renew it.

An iPhone can't install an Android APK, so iPhone needs one of the routes above.

### 3. Set up Writ

Open **Settings**:

1. **About you:** your name, so Writ knows which plans and tasks are yours.
2. **Speech to text:** choose **Deepgram** (needed for Who's speaking) or **OpenAI Whisper**, then paste the key. Set the **Meeting language**: a code such as `en`, `zh`, `ja` or `es`, `multi` for mixed-language meetings (Deepgram), or `auto` to detect it.
3. **Minutes & Ask model:** choose Claude, another AI service, or a self-hosted model. See [Choosing a model](#choosing-a-model).
4. **Storage** (optional): turn on **Keep audio after processing** if you want to replay moments and voices. Otherwise audio is deleted once the minutes exist.

### 4. Record your first meeting

1. Open **Record**, add a title if you like, and tap **Start recording**.
2. Tap **Stop & process** when the meeting ends. The meeting moves through *Transcribing…* and *Writing minutes…*. How long that takes depends on the meeting's length and the model.
3. Open the meeting from **Meetings**.

> Make sure everyone agrees to being recorded. Recording-consent laws vary by country.

## Using Writ

**Meetings.** Each meeting page shows, from the top:
- **Summary** and **Key points**: tap a time to replay that moment.
- **Decisions**.
- **Schedule:** plans the meeting made, and whether a later one moved or cancelled them.
- **Open questions**.
- **Heads-up:** any clash.
- **Follow-ups:** tick a task to close it.
- **Closed from earlier meetings:** tasks this meeting showed were done.
- **Who's speaking**.
- **Related meetings**.
- **Transcript**.

Tap the title to rename the meeting. The share button sends the minutes as text to any app, and **Regenerate** rewrites them, for example with a different model.

**Who's speaking.** Speech to text tells voices apart (Speaker 1, Speaker 2…) but can't know who they are. For each voice, Writ shows a few of its lines (tap one to hear it, if you kept the audio), a suggestion when the conversation gave one away ("Maybe Priya: addressed as Priya at 0:01"), and how many tasks are waiting for a name. Tap the voice and pick **Me**, a suggestion, a person Writ already knows, or type a name. Its tasks get that owner straight away, and your answers stay when the minutes are regenerated.

**Follow-ups.** One list for everything: clashes first, then plans coming up in the next 14 days, then every open task across meetings, overdue first. The tab's badge counts what needs attention.

**Ask.** Type a question about past meetings. Answers are generated from per-meeting summaries rather than full transcripts, which keeps each request small, and each answer links to the meetings it used.

**If something fails** (no network, a wrong key), the meeting shows **Retry**. Every step can be resumed, and a retry never pays for transcription twice. A meeting interrupted by closing the app is recovered on the next launch.

### Android and iPhone differences

| | Android | iPhone |
|---|---|---|
| **Installing** | APK, free | TestFlight or install link (Apple Developer Program), or free from a Mac (renew every 7 days) |
| **Trying without installing** | Expo Go | Expo Go |
| **Recording with the screen locked** | Yes, with a notification while it records | Yes |
| **API keys stored in** | Android Keystore | iOS Keychain |
| **Saving a backup** | The share sheet: Google Drive, Files, email… | The share sheet: Files, iCloud Drive, email… |
| **Connecting to your own server** | Works on your local network | Tap **Allow** when Writ asks to find devices on your local network |

## Choosing a model

The model writes each meeting's minutes and answers **Ask**. Set it in **Settings → Minutes & Ask model**.

| Option | Best for | Setup |
|---|---|---|
| **Claude** (default) | The most reliable minutes | An Anthropic API key. Pick **Opus 5.5** (best), **Sonnet 5.5** (about half the cost) or **Haiku 5.5** (fastest and cheapest). |
| **Another AI service** | Using a key you already have | Pick **OpenAI**, **Google Gemini**, **DeepSeek**, **OpenRouter**, **Groq** or **Mistral**, paste the key, then tap **Load models**. For any other OpenAI-compatible service, pick **Other** and enter its API base URL, such as `https://api.together.xyz/v1`. |
| **Self-hosted model** | Keeping transcripts on your own hardware, with no per-token cost | A model served by vLLM, Ollama or LM Studio, or a gateway in front of several servers. See below. |

- Larger models catch more plans and follow-ups. Writ repairs and retries badly formatted replies, so smaller models work too.
- Each meeting shows the tokens it used, and the estimated cost for Claude.
- Speech to text always uses Deepgram or OpenAI, whichever model writes the minutes.

### Using your own server

1. **Make the server reachable from your phone.** By default these servers only accept connections from the computer they run on.

   | Server | Listen on your network | Default port |
   |---|---|---|
   | vLLM | `vllm serve <model> --host 0.0.0.0` | 8000 |
   | Ollama | Set `OLLAMA_HOST=0.0.0.0` before starting Ollama | 11434 |
   | LM Studio | Turn on **Serve on Local Network** in its server settings | 1234 |

2. **Open the port in your firewall.** On Windows, set the network to *Private*, then run this in an administrator PowerShell (with your port):
   `New-NetFirewallRule -DisplayName "Writ model server" -Direction Inbound -Protocol TCP -LocalPort 8000 -Action Allow -Profile Private`
3. **Connect Writ.** In **Settings → Server connection**, enter the address (and an access token, if the server needs one), then tap **Test connection**. Under **Minutes & Ask model**, choose **Self-hosted model**, then leave **Model** blank or tap **Load models**.

| Your phone | Address to enter |
|---|---|
| On the same network as the server | `http://<computer's IP>:<port>`. On Windows, run `ipconfig` and use the IPv4 address. |
| Android, connected by USB | Run `adb reverse tcp:8000 tcp:8000`, then use `http://localhost:8000` |
| Away from home | A VPN such as Tailscale (`http://100.x.y.z:8000`), or an `https://` tunnel such as Cloudflare Tunnel or ngrok |

- **Addresses:**
  - Don't enter `localhost` unless you've connected by USB as above; on a phone, it means the phone itself.
  - Use `https://` for a server on the public internet. Plain `http://` only works on your local network.
- **Context size:** Writ reads it from vLLM automatically. For Ollama, llama.cpp or a gateway that doesn't report it, set **Context size (tokens)** to the model's context length. Meetings too long to fit are condensed in parts first.

## Privacy and backups

- **What leaves the phone:** audio goes to your speech-to-text service. The transcript goes to the model you chose, which can be your own server. Nothing else leaves the phone.
- **What stays:** meetings, minutes, transcripts and Writ's memory are stored only on your phone. Audio is deleted after processing unless you keep it.
- **Keys:** stored in the iOS Keychain or Android Keystore, never in the app's database or logs.

**Back up** in **Settings → Backup**:
1. Choose a passphrase of at least 10 characters. Keep it in a password manager, because nobody can reset it.
2. Tap **Back up now** and save the encrypted `.writ` file wherever you like.

To move to a new phone, install Writ, tap **Restore from a backup**, pick the file and enter the passphrase, then enter your API keys again. Backups don't include keys or audio.

## For developers

**Stack:** Expo SDK 58 (React Native) with Expo Router, strict TypeScript, expo-sqlite with FTS5, and zod.

```bash
npm test             # 203 unit tests
npm run typecheck
npm run lint
```

For day-to-day work, install a development build once (`npx eas-cli@latest build --profile development --platform android`, or `ios`), then run `npx expo start`.

**Data layer.** Every external reply is validated with zod, migrations are versioned, and each meeting's minutes and derived memory are saved in one transaction. Records carry UUIDs, timestamps and deletion tombstones, so sync can be added without a schema redesign.

[docs/how-it-works.md](docs/how-it-works.md) covers the pipeline, speaker attribution, the memory layer, structured output across providers, and context fitting for self-hosted models.

## Limitations

- **API keys live on each phone.** That's fine for personal use or a trusted team. A wider release should put a small backend in front of the APIs.
- **Voice separation isn't perfect.** One phone microphone sometimes splits a person into two voices (give both the same name) or merges two similar voices.
- **OpenAI Whisper** has a 25 MB (~1.5 hour) limit per recording and doesn't separate voices.
- **Backups are manual.**
