This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

Use `bunx` instead of `npx` if the project uses bun (`bun.lock` present).

```bash
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add — resolves SDK-compatible versions
npx expo start              # start the dev server
npx expo lint               # lint
npx tsc --noEmit            # typecheck
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

Run lint and typecheck before declaring any task done.

## Navigation & Routing

- Use **Expo Router** for all navigation. Routes live in `src/app/` — every file there is a screen, `_layout.tsx` files define navigators. Keep non-route code (components, hooks, utils) outside `src/app/`.
- Import `Link`, `router`, and `useLocalSearchParams` from `expo-router`.
- Docs: https://docs.expo.dev/router/introduction.md

## Building with EAS

Use EAS to build, sign, and submit the app in the cloud (`eas build`, `eas submit`) and to ship over-the-air updates (`eas update`) — no local Xcode or Android Studio required. Run EAS CLI as `bunx eas-cli <command>` in Bun projects, or `npx eas-cli@latest <command>` otherwise; substitute that for bare `eas` in docs examples.
Docs: https://docs.expo.dev/eas/index.md

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `npx expo run:ios|android` locally, or `eas build --profile development`.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md

## This project (Mething)

Meeting recorder: record → speech-to-text (Deepgram/OpenAI) → Claude structured minutes → local memory index. See README.md §5–6 for the architecture.

- Screens in `src/app/` stay thin; logic lives in `src/services/` and `src/data/`.
- Pure modules (`services/memory`, `services/llm/prompts.ts`, `services/transcription/parsers.ts`, `lib/`) must not import native modules, so they stay unit-testable. Tests live in `__tests__/` next to the code (`npm test`).
- Schema changes: append a new entry to `MIGRATIONS` in `src/data/db.ts`; never edit a shipped one.
- After a write, repositories call `notifyChange(...)` so `useDbQuery` consumers refresh.
- Claude calls use `@anthropic-ai/sdk` `client.beta.messages.parse` with `betaZodOutputFormat` and server-side fallbacks (`fallbacks: "default"`, except on Haiku). Check `stop_reason` before reading output.
- Every structured model request (Claude or OpenAI-compatible) goes through `requestStructured` in `src/services/llm/structured.ts`; don't add per-feature provider branches.
- OpenAI-compatible replies are parsed with `parseModelJson` (`services/llm/json-repair.ts`), which repairs small slips against the zod schema; `requestChatJson` retries an unusable reply once. Self-hosted targets carry `contextTokens`: `generateMinutes` condenses transcripts that don't fit (`services/llm/context-budget.ts`). Keep new schemas flat and give every field a clear empty value so repair works.
- Memory layer: the model only extracts people and plans. Clash detection (`services/memory/schedule.ts`) and entity resolution (`services/memory/entities.ts`) are deterministic and pure. Plans are never edited when they change: a later event row supersedes them (`supersedes_id`), and "current" is derived at read time in `data/memory-repo.ts`. Writes to memory tables notify the `'memory'` channel.
- Sync readiness: new tables get a UUID `id`, `updated_at`, and an `AFTER DELETE` trigger writing to `tombstones`.
- API keys only via `src/data/secrets.ts` (SecureStore). Never log them or store them in SQLite.
- Self-hosted context size: `generateMinutes` prefers what the server reports at `/models` (`detectContextTokens`; vLLM `max_model_len`) over the `serverContextTokens` setting. "Prompt too long" HTTP errors become `ContextExceededError` (never retried as a format rejection), and `generateMinutes` re-fits and retries once.
- Backups (`services/backup/`): `format.ts` is pure (scrypt via `@noble/hashes` 1.x, which stays CJS for Jest, and the file header; AES-GCM is injected), and `backup.ts` does the native parts (expo-crypto AES, expo-file-system, expo-sharing, SQLite serialize/backup). A backup is the whole database, so new tables are included automatically. Restore runs `initDatabase`, so older backups migrate forward. Bump `BACKUP_FORMAT` only when the file layout changes, not the schema.
- Before finishing: `npm run typecheck && npm run lint && npm test`.
- Calls to the user's own server go through `serverFetch` in `src/services/server/client.ts` (base URL from settings, bearer token from secrets, timeout, actionable network errors). Don't call `fetch` with the server URL directly.
