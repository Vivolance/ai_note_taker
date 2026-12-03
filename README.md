<p align="center"><img src="docs/logo.png" width="96" alt="Writ logo: a red seal with a sound wave that forms a W"></p>

<h1 align="center">Writ</h1>

<p align="center"><b>The written record of every meeting.</b></p>

Record a meeting on your phone and get minutes you can act on: a summary, decisions, follow-ups with owners and due dates, and a memory of people and plans across meetings. Writ runs on iPhone and Android, works with the AI model of your choice, and keeps your meetings on your phone.

## Features

- **Records with the screen locked.** Audio takes about 14 MB per hour.
- **Transcripts** from Deepgram (tells voices apart) or OpenAI Whisper, in one language, mixed-language or auto-detect.
- **Minutes** with a title, summary, key points (tap a timestamp to hear that moment), decisions, open questions, and follow-ups with owners, due dates and priority.
- **Who's speaking.** Speech-to-text can tell voices apart but not who they are, so you name each voice once and its follow-ups get that owner. The AI only suggests names, with the line that shows it, and never presents a guess as fact.
- **Memory across meetings.** Follow-ups close when a later meeting shows they're done. Plans are tracked through moves and cancellations, clashes between them are flagged, and related meetings are grouped into series.
- **Ask** questions such as "What did we decide about the budget?" or "What have I agreed to do tomorrow?"
- **Any AI model:** Claude, OpenAI, Gemini, DeepSeek, OpenRouter, Groq, Mistral, any OpenAI-compatible service, or a model on your own server.
- **Private by default.** Meetings stay in a database on the phone, and audio is deleted once the minutes exist. Keys are kept in the iOS Keychain or Android Keystore, and backups are encrypted files you keep.

## Quick start

### 1. Get your API keys

| For | Options | Where to get a key |
|---|---|---|
| Speech to text | **Deepgram** (recommended: tells voices apart, no length limit) or **OpenAI Whisper** (no voice separation, up to ~1.5 hours per recording) | [console.deepgram.com](https://console.deepgram.com) or [platform.openai.com](https://platform.openai.com) |
| Writing the minutes | Claude, another AI service, or your own server: see [Choosing a model](#choosing-a-model) | [console.anthropic.com](https://console.anthropic.com) for Claude |

You enter keys in the app, never in the code. One OpenAI key can cover both.

### 2. Get the code

You need [Node.js](https://nodejs.org) 20 or later and [Git](https://git-scm.com).

```bash
git clone https://github.com/Vivolance/ai_note_taker.git
cd ai_note_taker
npm install
```

### 3. Put it on your phone

| | Android | iPhone |
|---|---|---|
| **Try it in Expo Go** (no build) | Free | Free |
| **Install the full app** | Free | Apple Developer Program ($99 a year), or free from a Mac for 7 days at a time |

In Expo Go, recording stops when you lock the screen or switch apps, so install the full app for real meetings.

#### Try it in Expo Go

1. Install **Expo Go** from the App Store or Google Play.
2. Connect the phone to the same Wi-Fi as your computer and run `npm run go`.
3. Scan the QR code: on iPhone with the Camera app, on Android from inside Expo Go.

If the phone can't connect (guest Wi-Fi, firewall), run `npm run go:tunnel` instead. On Windows, allow Node.js on **Private** networks when asked.

#### Install the full app

Builds run in Expo's cloud, so you don't need Android Studio or Xcode. Before your first build:

1. Create a free account at [expo.dev](https://expo.dev/signup) and run `npx eas-cli@latest login`.
2. In `app.json`, delete the `extra.eas` block if there is one (it links to someone else's Expo project), and change `ios.bundleIdentifier` and `android.package` to your own, such as `com.yourname.writ`.

**Android**

```bash
npm run build:android:preview
```

Answer **yes** to each question (create an EAS project, generate a keystore). The build takes about 10–20 minutes. Open the link it prints on your phone, download the APK, and allow **Install unknown apps**. If Play Protect warns about an unknown developer, tap **More details → Install anyway**. To update later, run the same command and install the new APK over the old one. Your meetings are kept.

**iPhone** (pick one)

- **Install link** (Apple Developer Program, up to 100 iPhones a year): register each iPhone with `npx eas-cli@latest device:create`, then run `npm run build:ios:preview` and open the link on the iPhone. On iOS 16 and later, turn on **Settings → Privacy & Security → Developer Mode**. Rebuild after registering another iPhone.
- **TestFlight** (Apple Developer Program, easiest for a team): run `npx eas-cli@latest build --profile production --platform ios`, then `npx eas-cli@latest submit --platform ios`, and add testers in App Store Connect → TestFlight.
- **Free, with a Mac and Xcode:** plug in the iPhone and run `npx expo run:ios --device --configuration Release`. Without a paid account the app stops opening after 7 days. Run the command again to renew it.

### 4. Set up the app

Open **Settings**:

1. **About you:** enter your name, so the AI knows which plans and tasks are yours.
2. **Speech to text:** pick Deepgram or OpenAI Whisper, paste the key, and choose the meeting language (`multi` for mixed-language meetings, `auto` to detect it).
3. **Minutes & Ask model:** choose a model (see below).

Then open **Record**, tap **Start recording**, and tap **Stop & process** when the meeting ends.

### 5. Use it

- The meeting moves through *Transcribing…* and *Writing minutes…*. If something fails (no network, a wrong key), tap **Retry**. A retry never pays for transcription twice.
- Under **Who's speaking**, tap a voice to say who it is. Follow-ups waiting for a name are flagged there.
- **Follow-ups** lists clashes, plans in the next 14 days, and every open task. Tick a task to close it.
- **Ask** answers questions about past meetings and links to the ones it used.
- On a meeting, tap the title to rename it. The share button sends the minutes to any app, and **Regenerate** rewrites them with another model without transcribing again.

> Make sure everyone agrees to being recorded. Recording-consent laws vary by country.

## Choosing a model

The model writes each meeting's minutes and answers **Ask** questions. Set it in **Settings → Minutes & Ask model**.

| Option | Best for | Setup |
|---|---|---|
| **Claude** (default) | The most reliable minutes | An Anthropic API key. Pick **Opus 5.5** (best), **Sonnet 5.5** (about half the cost) or **Haiku 5.5** (fastest and cheapest). |
| **Another AI service** | Using a key you already have | Pick **OpenAI**, **Google Gemini**, **DeepSeek**, **OpenRouter**, **Groq** or **Mistral**, paste the key, then tap **Load models** and choose one. For any other OpenAI-compatible service, pick **Other** and enter its API base URL, such as `https://api.together.xyz/v1`. |
| **Self-hosted model** | Keeping transcripts on your own hardware, with no per-token cost | A model served by vLLM, Ollama or LM Studio. See [Using your own server](#using-your-own-server). |

- Larger models catch more plans and follow-ups. Models that support structured output are the most reliable, but the app repairs and retries replies from those that don't.
- Each meeting shows the tokens it used, and the estimated cost for Claude models.
- Speech to text always goes to Deepgram or OpenAI, whichever model writes the minutes.

### Using your own server

1. **Make the server reachable from your phone.** By default these servers only accept connections from the computer they run on.

   | Server | Listen on your network | Default port |
   |---|---|---|
   | vLLM | `vllm serve <model> --host 0.0.0.0` | 8000 |
   | Ollama | Set `OLLAMA_HOST=0.0.0.0` before starting Ollama | 11434 |
   | LM Studio | Turn on **Serve on Local Network** in its server settings | 1234 |

2. **Open the port in your firewall.** On Windows, set the Wi-Fi network to *Private*, then run this in an administrator PowerShell (with your port):
   `New-NetFirewallRule -DisplayName "Writ model server" -Direction Inbound -Protocol TCP -LocalPort 8000 -Action Allow -Profile Private`
3. **Connect the app.** In **Settings → Server connection**, enter the address (and an access token, if your server needs one), then tap **Test connection**. Under **Minutes & Ask model**, choose **Self-hosted model**. Leave **Model** blank to use the first model the server lists, or tap **Load models**.

Which address to enter:

| Your phone | Address |
|---|---|
| On the same Wi-Fi as the server | `http://<computer's IP>:<port>`. On Windows, run `ipconfig` and use the IPv4 address under Wi-Fi. |
| Android, connected by USB | Run `adb reverse tcp:8000 tcp:8000`, then use `http://localhost:8000` |
| Away from home | A VPN such as Tailscale (`http://100.x.y.z:8000`), or an `https://` tunnel such as Cloudflare Tunnel or ngrok |

- **Don't enter `localhost` otherwise.** On a phone, `localhost` is the phone itself.
- **Use `https://` for a server on the public internet.** Plain `http://` only works for local-network addresses.
- **iPhone:** tap **Allow** when Writ asks to find devices on your local network.
- **Context size:** with vLLM, the app reads the model's context size automatically. For Ollama or llama.cpp, set **Context size (tokens)** to the server's context length. Meetings too long to fit are condensed in parts first.

## Backups

Your meetings live only on your phone, so back them up in **Settings → Backup**:

1. Choose a passphrase of at least 10 characters. Keep it in a password manager, because nobody can reset it.
2. Tap **Back up now** and save the encrypted `.writ` file to Google Drive, Files or email.

To move to a new phone, install Writ, tap **Restore from a backup**, pick the file and enter the passphrase. API keys and audio aren't in backups, so enter your keys again.

## For developers

```bash
npm test             # 203 unit tests
npm run typecheck
npm run lint
```

For the full app while developing, install a development build once with `npx eas-cli@latest build --profile development --platform android` (or `ios`), then run `npx expo start`.

```
Record ─► Speech to text ─► compact transcript ─► find similar past meetings (on device)
                                                          │
            minutes, follow-ups, people and plans ◄─ Model (one structured request)
                                                          │
      Memory: link people, track plans, check clashes, group series (code, no tokens)
```

- **No guessed names.** The model never hears audio, so it names an owner only when the words say who. Otherwise it records the voice, and the user's answer fills it in without another model call.
- **Memory in code.** Similar-meeting search (TF-IDF and FTS5), entity resolution and clash detection run on the phone and cost no tokens. The model is called again only to explain a clash.
- **Works with weaker models.** Requests step down from a strict schema to JSON mode to a plain request. Replies are repaired against the schema and retried once, and long transcripts are condensed to fit small context windows.
- **Solid data layer.** Every external reply is validated with zod. Migrations are versioned, each meeting is saved in one transaction, and records are ready for sync (UUIDs, timestamps, tombstones).

The pipeline, memory layer and design choices are covered in detail in [docs/how-it-works.md](docs/how-it-works.md).

## Limitations

- **API keys live on each phone.** That's fine for personal use or a trusted team. A wider release should put a small backend in front of the APIs.
- **Voice separation isn't perfect.** One phone microphone sometimes splits a person into two voices (give both the same name) or merges two similar voices.
- **OpenAI Whisper** has a 25 MB (~1.5 hour) limit per recording and no voice separation.
- **A force-close stops processing.** If the app is force-closed while processing, the meeting shows **Retry** on the next launch.
- **Backups are manual.**
