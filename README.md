# Krikbuzz Live

Krikbuzz Live is a production-oriented MERN cricket match centre. It includes JWT authentication, role-based admin controls, an always-live simulated T20 match, persistent deliveries, WebSocket replay, scorecards, commentary, analytics, and a responsive match-centre UI.

**Live:** https://krikbuzz-live-chi-gilt.vercel.app

- API health: https://backend-production-1b918b30.up.railway.app/api/health
- Hosting: Vercel (frontend), Railway (backend, two replicas in distributed mode with a private Railway Redis since 25 December 2026) and MongoDB Atlas (database). See [DEPLOYMENT.md](DEPLOYMENT.md#0-live-production-deployment-24-december-2026) for the deployment record, verification results and limitations.

## Features

- **Accounts:** signup and login with bcrypt-hashed passwords and JWTs; fan and admin roles; an admin-only operations page.
- **Always-live simulated T20:** the server bowls a delivery about every 3 seconds whether or not anyone is watching. Each ball is stored in MongoDB with a sequence number, so the match resumes exactly where it stopped after a restart.
- **Real time:** WebSocket updates for every ball, with replay of missed balls on reconnect (`since=<seq>`).
- **Match centre:** nine tabs: Overview, Scorecard, Commentary, Analytics, Match Info, Predictions, Fan Arena, Leaderboard and Ask the Match.
- **Predictions and leaderboard:** predict the runs in the next over; predictions lock when the over starts, and settle to +10, +3 or 0 points.
- **Fan chat:** rate limited and moderated by AI before it is stored. Moderation fails closed: if the AI is unavailable, the message is refused.
- **AI features (Groq):** ball commentary, grounded answers to fan questions, and innings summaries. Every number an answer or summary uses must come from the match data. When the AI is unavailable or over budget, a labelled deterministic version is shown instead.
- **PWA:** installable, with a saved scorecard that works offline and catches up on reconnect.
- **Wicket push notifications** through Web Push (VAPID).
- **Voice:** speak a question to Ask the Match, and have answers read aloud (Web Speech API).
- **Scaling:** Redis leadership, fencing, Pub/Sub fan-out and shared rate limits for running several API instances (`RUNTIME_MODE=distributed`). Verified locally with two instances, and in production with two Railway replicas since 25 December 2026 (see Part 2 below).

## AI provider reliability

The backend supports an optional primary and secondary OpenAI-compatible provider: Groq, Gemini, OpenRouter or a configured compatible endpoint. Task-specific model overrides are available for commentary, moderation, Ask the Match and innings summaries. Requests use bounded priority queues, timeouts, limited retries, exponential recovery, and provider failover.

Ball commentary is persisted as an independent sequence-mapped update. Pending deliveries are recovered after restart and sent to the provider in one request per batch (up to 20 deliveries), with response validation before each sequence is persisted and broadcast. Only one batch per match runs at a time; deliveries that arrive meanwhile go into the next batch. A new batch starts as soon as a delivery arrives, so in live play a batch usually holds one or two deliveries. Larger batches occur only when recovering pending deliveries after a restart. No provider failure changes the scoreboard or prevents WebSocket ball delivery. The UI and admin operations page distinguish AI-ready and accurately labelled deterministic fallback content.

## Stack

| Layer | Technology |
| --- | --- |
| Frontend | React 18, Vite 6, React Router, zustand, Recharts, `vite-plugin-pwa` (Workbox), IndexedDB |
| Backend | Node.js 22, Express, `ws`, Mongoose 9, zod, `web-push`, Helmet, `express-rate-limit` |
| Data and coordination | MongoDB Atlas; Redis (TLS, native protocol) in distributed mode only |
| AI | Groq `openai/gpt-oss-120b`, with per-minute and daily budgets |
| Hosting | Vercel (frontend), Railway (backend), MongoDB Atlas M0 |
| Tests | Jest and supertest (server), `node --test` with `fake-indexeddb` (client) |

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[React PWA] --- SW[Service worker + IndexedDB scorecard]
  end
  UI -- HTTPS /api --> API
  UI -- WSS /ws --> WS
  Vercel[Vercel static hosting] -- app shell --> UI
  subgraph Railway["Railway backend (single instance)"]
    API[Express REST API] --- WS[WebSocket server]
    SIM[Match simulator, 3 s per ball] --> WS
    SIM --> AI[AI service with budget]
    API --> AI
    SIM --> PUSH[Push service]
  end
  API --> DB[(MongoDB Atlas)]
  SIM --> DB
  AI --> GROQ[Groq API]
  PUSH --> WP[Browser push services]
  API -. distributed mode only .-> REDIS[(Redis: leadership, Pub/Sub, shared limits)]
```

## Screenshots

These are from the deployed site, taken on 24 December 2026.

| Match centre (dark) | Match centre (light) |
| --- | --- |
| ![Match centre overview](docs/screenshots/match-overview.png) | ![Match centre in the light theme](docs/screenshots/match-overview-light.png) |
| **Scorecard** | **Analytics** |
| ![Scorecard tab](docs/screenshots/scorecard.png) | ![Analytics tab](docs/screenshots/analytics.png) |
| **Predictions** | **Fan Arena (moderated chat)** |
| ![Predictions tab](docs/screenshots/predictions.png) | ![Fan Arena tab](docs/screenshots/fan-arena.png) |
| **Ask the Match and innings summaries** | **Commentary** |
| ![Ask the Match tab](docs/screenshots/ask-the-match.png) | ![Commentary tab](docs/screenshots/commentary.png) |
| **Landing page** | **Admin operations** |
| ![Landing page](docs/screenshots/landing.png) | ![Admin operations page](docs/screenshots/admin.png) |

<img src="docs/screenshots/mobile-match.png" alt="Match centre on a 390 px phone" width="260">

## Requirements

- Node.js 22.x (pinned in `engines`)
- npm
- MongoDB Atlas connection string (or a local MongoDB instance)
- For distributed mode only: a TLS Redis endpoint (`rediss://`), or plain `redis://` on a Railway private-network host (`*.railway.internal`), with Lua scripting and Pub/Sub, for example Upstash Redis (verified with Upstash, Redis 8.4). With `RUNTIME_MODE=single-instance` no Redis is needed.

## Setup

1. Copy `.env.example` (or `server/.env.example`) to `server/.env` and set `MONGODB_URI`, a `rediss://` `REDIS_URL` (see [Upstash Redis setup](#upstash-redis-setup)), and a unique `JWT_SECRET` of at least 32 characters. Optionally copy `client/.env.example` to `client/.env`.
2. Install dependencies from the repository root:

   ```sh
   npm install
   ```

3. Start the frontend and API together:

   ```sh
   npm run dev
   ```

Vite runs at `http://localhost:5173` and the API runs at `http://localhost:5000`. The client API URL can be overridden with `VITE_API_URL` (local default: `http://localhost:5000/api`; the WebSocket URL is derived from it).

For production hosting (Vercel frontend, always-on Node backend, MongoDB Atlas, Upstash, Groq, VAPID), see [DEPLOYMENT.md](DEPLOYMENT.md).

## Environment

| Variable | Required | Purpose |
| --- | --- | --- |
| `NODE_ENV` | No | `development` (default), `test` or `production`. Production rejects `*` and non-HTTPS origins in `CLIENT_ORIGIN`, rejects the example `JWT_SECRET`, trusts one proxy hop by default and logs warnings when Groq or VAPID keys are missing. |
| `PORT` | No | API port; defaults to `5000`. Hosting platforms inject it. |
| `TRUST_PROXY` | No | Reverse-proxy hops in front of the API (0–10). Defaults to `1` in production and `0` otherwise, so IP-based rate limits see the real client address behind a hosting proxy. |
| `CLIENT_ORIGIN` | No | Comma-separated allowed browser origins (`scheme://host[:port]`, no path or trailing slash) for CORS and WebSocket upgrades; defaults to `http://localhost:5173` |
| `MONGODB_URI` | Yes | MongoDB connection string |
| `REDIS_URL` | Yes to start the server | Redis URL using TLS (`rediss://`). The URL is never returned by status endpoints or logged. |
| `RUNTIME_MODE` | No | `distributed` (default) requires Redis; `single-instance` explicitly disables Redis coordination and uses process-local rate limits, locks and AI admission. It must not be used for multiple API instances. |
| `REDIS_KEY_PREFIX` | No | Prefix for every Redis key and the Pub/Sub channel; defaults to `krikbuzz`. Instances that must coordinate share a prefix; tests use unique prefixes. |
| `INSTANCE_ID` | No | Identifier for this API process in logs, leadership and the MongoDB fence owner; defaults to a random UUID. Give each instance a unique value. |
| `SIMULATOR_LEASE_MS` | No | Simulator leadership lease; defaults to `10000`. A crashed leader is replaced after at most this long plus one poll interval. |
| `SIMULATOR_LEADER_POLL_MS` | No | How often the leader renews and followers try to acquire the lease; defaults to `3000`. Must be less than half of `SIMULATOR_LEASE_MS`. |
| `GROQ_API_BASE_URL` | No | Groq API base URL; defaults to `https://api.groq.com/openai/v1`. Plain `http://` is accepted only for `localhost` mock providers used in tests. |
| `JWT_SECRET` | Yes | JWT signing secret; minimum 32 characters |
| `JWT_EXPIRES_IN` | No | Token lifetime; defaults to `7d` |
| `AI_ENABLED` | No | Enables Groq-backed tasks; defaults to `true`. Without a key, deterministic fallbacks remain active. |
| `AI_CHAT_MODERATION_ENABLED` | No | Enables AI review for chat when Groq is configured; defaults to `true`. Configured moderation fails closed if unavailable. |
| `GROQ_API_KEY` | For Groq features | Server-only Groq API key; leave blank to run with deterministic fallbacks. |
| `GROQ_MODEL` | No | Groq model ID; defaults to `openai/gpt-oss-120b` (`llama-3.3-70b-versatile` is no longer offered on current Groq accounts). For `openai/gpt-oss-*` models the server sends `reasoning_effort: "low"` and adds token headroom so JSON output is not truncated. |
| `AI_PRIMARY_PROVIDER` / `AI_SECONDARY_PROVIDER` | No | Provider failover order: `groq`, `gemini`, `openrouter`, or `openai-compatible`; secondary defaults to `none`. |
| `GEMINI_API_KEY` / `GEMINI_MODEL` | For Gemini failover | Google Gemini API key and model. The Gemini OpenAI-compatible endpoint is used server-side. |
| `OPENROUTER_API_KEY` / `OPENROUTER_MODEL` | For OpenRouter failover | OpenRouter API key and model. |
| `AI_COMMENTARY_MODEL` / `AI_MODERATION_MODEL` / `AI_ASK_MODEL` / `AI_SUMMARY_MODEL` | No | Optional task-specific model overrides. |
| `AI_REQUEST_TIMEOUT_MS` | No | Per-attempt provider timeout (1000–30000 ms); defaults to `8000`. |
| `AI_MAX_CONCURRENCY` | No | Maximum in-flight provider requests; defaults to `6`. |
| `AI_MAX_QUEUE` | No | Maximum queued provider requests; defaults to `100`. |
| `AI_COMMENTARY_ENABLED` | No | Set `false` to keep AI for moderation, questions and summaries but use deterministic ball commentary; defaults to `true`. |
| `AI_REQUESTS_PER_MINUTE` | No | Shared production cap matching the configured Groq account's requests-per-minute limit; `0` disables the cap. Defaults to `10`. |
| `AI_DAILY_RESERVE` | No | When Groq reports this many or fewer requests left for the day, commentary stops calling the provider. Summaries continue until half this number is left. The rest is kept for moderation and questions. Defaults to `30`; production uses `60`. Background work (commentary and summaries) is also limited to two thirds of `AI_REQUESTS_PER_MINUTE`, with one slot kept for summaries. |
| `VAPID_PUBLIC_KEY` | For push notifications | Public Web Push application-server key. Generate a local pair with `npm run generate:vapid --workspace=server`; never commit the private key. |
| `VAPID_PRIVATE_KEY` | For push notifications | Private Web Push key. The generator writes it only to the ignored `server/.env` file and does not print it. |
| `VAPID_SUBJECT` | For push notifications | Contact URI (`mailto:` or `https://`) used by Web Push providers. Replace the generator's placeholder with an operator-controlled contact before production. |
| `SEED_ADMIN_NAME` | For admin seeding | Admin display name |
| `SEED_ADMIN_EMAIL` | For admin seeding | Admin email |
| `SEED_ADMIN_PASSWORD` | For admin seeding | Admin password; minimum 12 characters |
| `VITE_API_URL` | Frontend build (required on Vercel) | Set in `client/.env` or the Vercel project. Backend base URL including `/api`; `https://<host>/api` gives `wss://<host>/ws`. Vercel builds fail without it, and production builds reject non-HTTPS values other than localhost. |

Never commit `.env` files. Public signup creates fan accounts only. To create an admin explicitly, set the three `SEED_ADMIN_*` values and run `npm run seed:admin --workspace=server`; the seed command refuses to overwrite an existing account.

## API

- `GET /api/health` → `{ "status": "ok" }`
- `POST /api/auth/signup` accepts `{ "email", "password", "name" }`
- `POST /api/auth/login` accepts `{ "email", "password" }`
- `GET /api/auth/me` requires `Authorization: Bearer <token>`
- `GET /api/admin/operations` requires an admin token and reports process-local runtime metrics.
- `POST /api/admin/redis/verify` requires an admin token and explicitly runs Redis PING and SET/GET/DEL verification. Routine status reads use cached verification results.
- `GET /api/push/config`, `GET /api/push/matches/:id/subscription`, `PUT /api/push/matches/:id/subscription`, and `DELETE /api/push/matches/:id/subscription` require a fan token. Browser permission is requested only after the user presses Enable.

Signup and login return `{ "token", "user" }`. Public profiles exclude password hashes.

## Checks

```sh
npm test
npm run build
```

`npm test` runs the server Jest suite, including the two 50-client WebSocket load tests (`websocket.load.test.js` and `phase4.load.test.js`, which also simulates chat and predictions) and MongoDB integration tests. The integration tests need a running MongoDB: by default they use `mongodb://127.0.0.1:27017`, create a throwaway `krikbuzz-test-*` database and drop it afterwards. Set `MONGODB_TEST_URI` to use another server; it must point at a disposable database. `npm test --prefix client` runs the IndexedDB offline-scorecard tests.

The live Redis suite (`redis.integration.test.js`, 3 tests) is skipped unless `REDIS_INTEGRATION_TESTS=1` is set, so `npm test` never contacts Redis by default:

```sh
REDIS_INTEGRATION_TESTS=1 npx jest tests/redis.integration.test.js   # from server/
npm run verify:distributed --workspace=server                         # two-process check, see below
```

## Phase 2: Simulated live cricket

The backend automatically initializes match ID `demo` and generates a delivery every three seconds. The match uses India versus Australia and is explicitly marked as a simulation.

- REST match list: `GET /api/matches`
- Match snapshot: `GET /api/matches/demo`
- Replay: `GET /api/matches/demo/balls?since=102`
- Scorecard: `GET /api/matches/demo/scorecard`
- Admin delivery trigger: `POST /api/matches/demo/simulate` with `Authorization: Bearer <admin-token>`
- WebSocket replay/live stream: `ws://localhost:5000/ws?matchId=demo&since=0`

The scoring engine counts only wides and no-balls as illegal deliveries. Wides and no-balls do not consume the six legal deliveries in an over. An innings ends after 120 legal deliveries, ten wickets, or a successful chase. Match cycles restart automatically after the second innings. This implementation uses a simplified batting/bowling statistic model and deterministic UI commentary.

## Phase 3 match centre

### API

- Live dashboard: `GET /api/matches`
- Match snapshot: `GET /api/matches/:id`
- Replay: `GET /api/matches/:id/balls?since=<seq>`
- Scorecard: `GET /api/matches/:id/scorecard`: batting (runs, balls, 4s, 6s, strike rate, dismissal), players yet to bat, bowling (overs, runs, wickets, economy, wides, no-balls), extras breakdown and fall of wickets for each innings of the current match cycle
- Analytics: `GET /api/matches/:id/analytics`: runs progression, runs per over, scoring breakdown and match statistics for each innings of the current cycle
- Commentary: `GET /api/matches/:id/commentary?limit=20&cursor=<seq>&filter=all|boundaries|wickets|extras&matchCycle=<n>`: newest first. Pass the returned `nextCursor` to load older deliveries; it is `null` on the last page. `limit` is clamped to 1–100.
- Protected admin trigger: `POST /api/matches/:id/simulate` (admins only: 401 without a token, 403 for fans)
- WebSocket: `/ws?matchId=<id>&since=<seq>` replays deliveries after `since`, then streams live deliveries

Unknown match IDs return `404` from every match endpoint.

### Scoring rules

- Wides are not balls faced; no-balls are.
- Byes and leg byes are not charged to the bowler.
- Only bowled, caught, lbw and stumped are bowler wickets; run-outs dismiss the batter without crediting the bowler.
- The sixth legal ball of an over belongs to that over and to its bowler.
- The chase target includes the runs scored off the first innings' final ball.

### Frontend

Routes: `/`, `/login`, `/signup`, `/dashboard` and `/matches/:matchId`. The match centre has five tabs: Overview, Scorecard, Commentary, Analytics and Match Info. The scoreboard updates over the WebSocket; after a disconnect the client reconnects with exponential backoff and replays missed deliveries by sequence number.

Every route is lazy-loaded, and the Analytics tab loads Recharts only when it is first opened, so the landing, login and signup pages never download chart code. Production build sizes (minified):

| Chunk | Before | After |
| --- | --- | --- |
| Main entry (`index-*.js`) | 884.94 kB (270.98 kB gzip) | 370.64 kB (124.68 kB gzip) |
| Analytics tab with Recharts (`AnalyticsView-*.js`) | in main entry | 468.63 kB (134.38 kB gzip), loaded on demand |
| Match centre page (`MatchCentrePage-*.js`) | in main entry | 14.17 kB (4.42 kB gzip) |

Set `VITE_API_URL` in the client environment for an external API origin; the WebSocket URL is derived from that origin and uses `wss:` when the API uses `https:`. Set `CLIENT_ORIGIN` to one browser origin or a comma-separated origin list.

### Known limitations

- All match data is simulated: there is one demo match (India vs Australia) and no real-world data feed.
- The outcome model is simplified. Each delivery has about an 18% chance of a wicket, so innings usually end all out well before 20 overs. The simulator only produces dots, runs, wides, no-balls, bowled and caught. Byes, leg byes, run-outs, lbw and stumpings are supported by the scorecard but never generated.
- Maidens are always reported as 0. A tied chase is reported as a win for the bowling side.
- A batter appears in the batting table only after facing a delivery; until then they are listed in `yetToBat`.
- Deliveries replayed over the WebSocket carry a partial scoreboard (score, overs, run rate). The client keeps the other fields, such as target and players, from its last full scoreboard until the next live delivery.
- When a match ends the next one starts immediately. Its result stays on the scoreboard, labelled "Previous match", until the following match ends.
- Production multi-instance simulation and event coordination require Redis as described in Phase 6 Part 1.

## Phase 4 predictions, leaderboard and fan chat

### Prediction rules

Prediction over numbers are one-based. Over 1 is the first over. At the start of an innings, fans predict over 1. After 6 legal deliveries in over 1, fans may predict over 2. The backend derives the target from the authoritative match state; the frontend never decides whether a prediction is open.

Prediction bucket values are exactly `0-5`, `6-10`, and `11+`. A completed over is settled from persisted delivery totals, including wides and no-balls. Totals of 0–5, 6–10 and 11 or more award a correct prediction 10 points, an adjacent bucket 3 points and a non-adjacent bucket 0 points.

Predictions are stored permanently with a unique compound index on user, match, match cycle, innings and over. If an innings ends before the target over completes, pending predictions for that innings are cancelled. Predictions are recovered and completed or cancelled after startup where required.

The main leaderboard is cumulative across match cycles for the demo match. It is calculated from settled Prediction records. Ranking ties break by correct predictions, then accuracy, then display name and then user ID.

### Prediction API

- `POST /api/matches/:id/predictions` — authenticated prediction submission
- `GET /api/matches/:id/predictions/me` — authenticated prediction history
- `GET /api/matches/:id/predictions/status` — current server-authoritative prediction window
- `GET /api/matches/:id/leaderboard?limit=100&matchCycle=<n>` — public leaderboard. Returns `{ scope, matchCycle, leaderboard, currentUser }`.
  - Without `matchCycle` the scope is `cumulative`: points from every simulated match cycle of this match ID. This is what the Leaderboard tab and the `/leaderboard` page show.
  - With `matchCycle` the scope is `match_cycle`: one simulated match only. An invalid value returns 400.
  - When a valid token is sent, `currentUser` is the caller's own ranked row, even if it falls outside `limit`. Otherwise it is `null`.

### Fan chat API

- `POST /api/matches/:id/chat` — authenticated chat submission `{ text, clientMessageId? }`. Returns 201, 400 for an empty or over-500-character message, 401 without a token, 422 when moderation rejects it, and 429 (with `Retry-After`) when rate limited. If `clientMessageId` was already used by this fan, the stored message is returned with 200 and `duplicate: true`. It is not stored, broadcast or counted against the rate limit again.
- `GET /api/matches/:id/chat?limit=30&before=<messageSeq>` — cursor-paginated chat history

Chat is limited to five accepted messages per authenticated user within a rolling ten-second window. Production uses a shared Redis rolling-window limiter; the test app without Redis uses a bounded in-memory fallback. Accepted messages are stored in MongoDB with a unique message ID and a match-specific monotonic message sequence.

The deterministic moderation filter rejects explicit abusive language, threats, clearly hateful phrases, character repetition and repeated spam. Phase 5 can add AI review when Groq is configured; it does not replace the deterministic filter, and configured AI moderation fails closed when unavailable. Both layers may include false positives or miss nuanced harmful content.

### Phase 4 WebSocket events

The existing `/ws?matchId=<id>&since=<seq>` connection remains valid. Cricket ball events keep the existing `type: "ball", seq: ...` contract. Additional public events are:

- `prediction_window`
- `prediction_settled`
- `leaderboard_update`
- `chat_message`

Chat identifiers are separate from cricket sequence numbers. Personal prediction history is recovered through authenticated REST endpoints.

### Phase 4 routes and UI

The protected Match Centre includes Predictions, Fan Arena and Leaderboard tabs. The dedicated `/leaderboard` route is also available and updates live. Both show cumulative rankings and highlight the signed-in fan by user ID.

On every reconnect the client re-reads the prediction window, its own predictions, the leaderboard and the latest chat page, both before and after the socket opens. Chat history is merged rather than replaced. While a client replays missed balls, the server buffers chat and prediction events and delivers them after the replay instead of dropping them. Each fan's own result is matched on match cycle, innings, over and bucket.

### Phase 4 verification

- **Automated tests:**
  - [server/tests/phase4.integration.test.js](server/tests/phase4.integration.test.js) runs against MongoDB. It covers:
    - submission, invalid input, duplicate and concurrent duplicate submissions
    - locking on a wide or no-ball first delivery, and racing simulator deliveries
    - 10/3/0 scoring with extras, and exactly-once settlement
    - restart recovery, cancellation, and isolation between innings and cycles
    - leaderboard ranking, tie-breaks and persistence
    - chat validation, the rate limit (including concurrency and reset) and moderation
    - plain-text storage, `clientMessageId` de-duplication, pagination and replay buffering
  - [server/tests/phase4.load.test.js](server/tests/phase4.load.test.js) is the 50-client WebSocket test. It runs with prediction settlement and chat activity, and the simulator ticks every 250 ms.
- **Browser:** two fan accounts in separate Edge sessions were checked against the production build:
  - signup and login
  - the shared live match
  - predictions, locking and settlement
  - live leaderboard updates
  - chat, rate limiting and moderation
  - reconnect recovery of balls and chat
  - prediction history after refresh
  - all eight tabs
  - 390, 768 and 1366 px layouts
  - WCAG AA text contrast in light and dark modes

### Phase 4 known limitations

- Without the Redis-enabled server runtime, the test app's chat rate limiter and match mutation queue use in-memory fallbacks. Production startup requires Redis and uses shared limits and mutation locks.
- The Phase 4 moderation baseline is a deterministic word and phrase list. Phase 5 can add AI review when configured; either layer can miss nuanced abuse or produce false positives. A rejected message still uses one of the five rate-limit slots.
- The client keeps at most 200 chat messages, 50 of the fan's own predictions and 100 leaderboard rows. Loading older chat beyond 200 messages drops the oldest from view.
- Settlement runs right after the over's final delivery, outside the delivery lock. If the process stops between the two, the startup recovery settles the over.
- Leaderboard ties on name and score fall back to user ID, which is deterministic but arbitrary.

## Phase 5 AI match features

The match centre retains its eight Phase 4 tabs and adds **Ask the Match** as a ninth tab. AI work runs asynchronously and never blocks delivery generation or changes ball sequence numbers. Groq credentials and requests stay on the server; neither the client nor `/api/health` depends on the provider being available.

### Configure Groq

Set `GROQ_API_KEY` in the server environment to enable Groq-backed commentary, complex match questions, innings summaries, and chat moderation. The default `GROQ_MODEL` is `openai/gpt-oss-120b`; change it if the account uses a different supported production model. No Groq SDK is required: the server uses Node's built-in `fetch` against Groq's OpenAI-compatible chat-completions API.

Without a key, the server starts normally. Commentary and completed-innings summaries use clearly labelled deterministic, persisted fallbacks. Simple score/player questions are answered from match data; questions needing AI return 503. If AI chat moderation is enabled and a key is configured, a provider error, timeout, invalid response, or full queue rejects the post with 503 rather than allowing an unchecked message. With no configured key or with AI moderation explicitly disabled, the existing deterministic filters continue to operate.

AI calls use JSON response mode, schema/fact checks, a bounded priority queue, per-attempt timeouts, one retry for transient provider failures (5xx or timeout), and server-side failure/latency/queue counters. Moderation is prioritized over questions, summaries, and commentary.

Requests are budgeted against the provider's limits. Commentary and summaries may use at most two thirds of `AI_REQUESTS_PER_MINUTE` and stop once Groq's reported daily remaining requests fall to `AI_DAILY_RESERVE`; when skipped they are persisted immediately with the deterministic fallback. A provider 429 is not retried: the service backs off for the `Retry-After` period and returns 503 with `Retry-After` to fans. A moderation or question request that could not start within `AI_REQUEST_TIMEOUT_MS` is rejected at once with `Retry-After` rather than waiting. In the Redis-enabled server runtime, provider request admission, daily reserve and in-flight capacity are shared across instances; per-instance queue depth and metrics remain local.

### API and event behavior

- `POST /api/matches/:id/ask` accepts `{ "question": "..." }` (3–300 characters), is limited to 10 requests per IP per minute, and returns `{ answer, source, matchCycle, innings, asOfSeq }`. The assistant retrieves a server-generated snapshot of the current match and never runs model-generated database queries. Prompt-injection-style requests are rejected.
- `GET /api/matches/:id/summaries?matchCycle=<n>` returns persisted innings summaries, with `status` identifying `ready` versus deterministic `fallback`.
- `GET /api/matches/:id/commentary?since=<seq>&limit=100` supports recovery of generated commentary after reconnect. Ball records include commentary, status, provider and model fields when available.
- `GET /api/matches/:id/chat/status` returns the public moderation mode (`groq` or `deterministic`); chat posts are identified with their moderation provider.
- `GET /api/admin/ai/status` requires an admin token and reports provider configuration, queue depth, request/failure counts and aggregate latency. It never returns the API key. `GET /api/health` remains exactly `{ "status": "ok" }`.

The existing WebSocket connection additionally emits `commentary_update` and `innings_summary`. These are non-ball events keyed by match ID, cycle, innings and delivery sequence; they never advance or create gaps in the ball sequence. On reconnect the client recovers persisted commentary and summaries through REST, and keeps analytics lazy-loaded.

AI commentary and summaries are generated only from persisted delivery/scorecard facts and are stored so they survive a restart. Pending commentary is retried at startup; completed innings without a stored summary are rebuilt from their persisted deliveries. The model's structured fact references and numeric claims are validated before persistence. Invalid or unavailable AI commentary/summary output is replaced with a deterministic result.

### Phase 5 verification

- `npm test -- --testTimeout=10000`: 8 suites and 135 tests passed, including MongoDB-backed recovery/moderation checks and the existing 50-client load tests. The default 5-second Jest timeout was intermittently exceeded by an existing authentication integration test in this shared environment; that test passes when run on its own.
- `npm run build`: production client build passed.
- Local browser smoke: signup, dashboard-to-assistant navigation, all nine match-centre tabs, a score question, deterministic chat posting, light/dark mode, and 390/768/1366 px layouts.
- Live Groq smoke test on 23 December 2026 with `openai/gpt-oss-120b` (the account had no access to `llama-3.3-70b-versatile`), running the simulator for four minutes:
  - Moderation: normal and critical messages accepted (340–482 ms); a threat and a personal insult absent from the word list rejected by Groq as `threatening_content` and `abusive_language` (425–531 ms); word-list abuse rejected deterministically in 34 ms without a provider call.
  - Ask the Match: a score question answered from match data (88 ms); innings-overview and most-effective-bowler questions answered by Groq in 683 and 391 ms, with every figure matching the scorecard; a prompt-injection request rejected with 400.
  - Commentary: 8 Groq commentaries persisted with provider `groq` and model recorded, delivered 506–635 ms after their ball; 2 outputs with invented figures were rejected by fact validation; the other 72 balls used the persisted deterministic fallback because of the request budget.
  - Innings summary: a Groq summary persisted with status `ready` and exactly three highlights taken from the stored facts (889 ms).
  - Scoring was unaffected: 80 consecutive balls over WebSocket with no gaps, at 2958–3036 ms intervals.

### Phase 5 limitations

- Groq model availability, quotas and latency depend on the configured account and region. The account used for the smoke test allowed 10 requests per minute and 100 requests per day per model, which cannot support AI commentary for every ball (20 balls a minute): the smoke test persisted 8 Groq commentaries, rejected 2 outputs that invented figures, and used deterministic fallbacks for 72 balls. Continuous AI commentary is not supported by that quota. Groq limits vary by account, model and region; the model's documented base limits also include token-per-minute and token-per-day caps, so operators must check actual account limits and response headers. If the daily quota is exhausted, configured AI moderation fails closed and chat posts return 503 until quota becomes available. A higher tier may increase capacity but does not guarantee commentary for every delivery.
- Grounding validation checks response structure, cited fact IDs and numeric values; it cannot prove every natural-language phrasing is semantically correct. The assistant therefore receives only a small, explicit match-data snapshot and does not have arbitrary database or tool access.
- The test-only app configuration retains in-memory fallbacks; production startup requires Redis and shares question/chat rate limits and AI request admission across instances.
- The simulator remains a simplified, always-live simulation; AI features do not add an external cricket data feed.

## Phase 6 Part 1: Redis multi-instance coordination

### Upstash Redis setup

1. Create an Upstash Redis database (the verified setup used the free plan, region Mumbai, TLS enabled, eviction disabled). Keep eviction disabled: locks, leases and rate-limit windows must never be evicted silently.
2. Copy the native Redis connection string (not the REST URL or token) from the database page: `rediss://default:<password>@<name>.upstash.io:6379`.
3. Put it in `server/.env` as `REDIS_URL`. The server rejects non-TLS URLs and `redis-cli` commands, and verifies the Upstash certificate (Let's Encrypt) with certificate checking enabled.

At startup each process connects separately for commands/publishing and for subscribing, verifies PING/PONG and SET/GET/DEL, and logs a sanitized readiness line, for example:

```
instance=api-a | mongodb=connected | redis=connected (TLS, prefix krikbuzz) | groq=configured (openai/gpt-oss-120b) | websocket=/ws | simulatorLeader=true
```

The first connection gives up after three retries with a sanitized reason (for example `Redis connection failed: ERR_SSL_WRONG_VERSION_NUMBER`) instead of hanging; after a successful connection, reconnection is retried indefinitely.

### Running two instances

Both instances use the same `server/.env` (same MongoDB, Redis and `REDIS_KEY_PREFIX`) with different ports and instance IDs:

```sh
# terminal 1 (from server/)
PORT=5000 INSTANCE_ID=api-a npm start
# terminal 2
PORT=5001 INSTANCE_ID=api-b npm start
```

On Windows PowerShell: `$env:PORT=5001; $env:INSTANCE_ID="api-b"; npm start`. Add the second port's frontend origin to `CLIENT_ORIGIN` if a browser connects to it.

### Architecture

- **Simulator leadership.** Every instance runs a leadership loop. A Redis lease (`SET NX PX`, renewed and released by token-checked Lua scripts) elects one simulator leader. On acquiring the lease the leader increments a MongoDB fencing token (`simulatorFence`, with `simulatorOwner`). Every delivery commit is a conditional MongoDB update that requires the leader's fence, owner and the expected `currentSeq`, so a stale leader (paused process, lost lease, network partition) cannot commit a delivery even if it still believes it is leader. Followers serve REST and WebSocket traffic normally; manual admin simulation on a follower returns 409.
- **Match mutations.** Deliveries, predictions and other match changes run under a shared Redis lock (`match-mutation:<matchId>`), so predictions and settlement are serialized against deliveries across instances.
- **Event flow.** An instance that produces an event (delivery, scoreboard, prediction window or settlement, leaderboard, chat, AI commentary or innings summary) allocates the next `eventSeq` in MongoDB, writes the event to the `realtimeevents` journal (seven-day TTL), sends it to its own WebSocket clients, then publishes it once on `<prefix>:realtime:v1`. Other instances fan it out to their clients. One PUBLISH is sent per event regardless of the number of connected clients. Each instance sends its own events in journal order. WebSocket clients deduplicate by `eventSeq` with a contiguous watermark plus a set of early arrivals, so an event that arrives after a higher-numbered one from another instance is still delivered once.
- **Recovery.** Clients reconnect with `since` (ball sequence) and `sinceEvent` (journal sequence) and receive missed events from MongoDB in order. When a subscriber reconnects to Redis, the instance replays the journal to its connected clients, because Pub/Sub does not redeliver messages published during the outage. A new leader first broadcasts any recent delivery that the previous leader committed but did not journal before failing, then continues the match.
- **Failover.** If the leader stops renewing (crash, kill, Redis loss), its lease expires after `SIMULATOR_LEASE_MS`; a follower acquires it on its next poll, increments the fence and continues from the last persisted delivery. A leader whose renewal fails drops leadership immediately. If Redis is unavailable to every instance, nobody can acquire the lease, so a Redis failure stops the simulator rather than starting several.
- **Rate limits.** Chat (5 per 10 s per user), Ask the Match (10 per minute per IP) and authentication (30 per 15 minutes per IP) use one atomic Lua sliding-window script on Redis keyed by a SHA-256 of the identity. Switching instances does not reset them. If Redis is unavailable these requests fail closed with 503.
- **AI coordination.** AI commentary and innings summaries are started only by the simulator leader. AI provider admission (requests per minute, the Groq daily reserve and in-flight capacity) is shared through Redis. Commentary and summaries are written only while their record is still pending, so a stale or duplicate worker cannot overwrite a newer result; deterministic fallbacks stay labelled `fallback`/`deterministic`.

For local development without Redis, set `RUNTIME_MODE=single-instance`. The server then keeps MongoDB journaling and local WebSocket delivery but disables distributed leadership, Pub/Sub, shared rate limits, match locks and shared AI admission. Distributed mode remains the default and fails startup if `REDIS_URL` is absent; the server never silently falls back.

`GET /api/admin/redis/status` (admin token required) reports sanitized connection readiness, the last PING/PONG and SET/GET/DEL verification, local simulator leadership and fence, and `commandsSent` counters for this process. It performs no Redis commands while polling; administrators can explicitly re-run verification with `POST /api/admin/redis/verify`. The protected `/admin` page polls process-local metrics every 10 seconds; it does not claim to aggregate multiple instances. Neither endpoint includes the Redis URL. `GET /api/health` remains exactly `{"status":"ok"}`.

### Verification results (23 December 2026, Upstash Redis free plan, Mumbai)

- Live connectivity (native Redis protocol over TLS, certificate verification on): TLS 1.3 handshake in 252–305 ms (Let's Encrypt certificate); unauthenticated PING refused with `NOAUTH`; wrong password refused with `WRONGPASS`; AUTH `+OK`; PING/PONG 39 ms round trip; SET/GET across connections; PX expiry; `SET NX PX` with exactly one winner; Lua renewal and release only by the owner; EVALSHA; Pub/Sub 20/20 messages in order (35–83 ms); four simultaneous connections.
- Live Redis suite (`REDIS_INTEGRATION_TESTS=1`): 3/3 passed — command verification, shared limits and Pub/Sub; lease exclusivity with takeover only after expiry and no renewal or release by the stale holder; a real network outage through a local TCP proxy (TLS still verified against the Upstash host) with disconnect detection, reconnection, resubscription and journal-recovery trigger.
- Startup with the real configuration: MongoDB, Upstash, Groq and WebSocket ready, one leader, `/api/health` `{"status":"ok"}`, 11 consecutive deliveries in 31 s at 2.90–3.26 s intervals (average 3.03 s).
- Two real API processes (`npm run verify:distributed`, isolated MongoDB database and Redis prefix, mock Groq), final run 40/40 checks:
  - exactly one leader; identical match state on both instances; the follower refuses manual simulation (409); the leader's manual simulation goes through the fenced path; fans cannot simulate (403);
  - 50 WebSocket clients (25 per instance): every chat message received exactly once on both instances; a duplicate `clientMessageId` sent through the other instance is deduplicated; AI-moderated and word-list abuse rejected (422); chat history readable from either instance;
  - predictions through either instance, duplicates through the other instance rejected (409), settlement delivered exactly once per client and scored 10/3/0 correctly against the persisted balls;
  - shared limits: Ask 10 allowed then 429 (`Retry-After` 59); 20 concurrent chat posts split across both instances gave exactly 5 accepted and 15 rejected with 429 and `Retry-After`; authentication allowed exactly 30 attempts per IP across both instances, then 429;
  - 2000 of 2000 expected deliveries received; 0 missing, 0 duplicate, 0 out of order, including 5 clients moved from one instance to the other and 20 clients whose instance was killed;
  - live delivery latency (commit to client): average 148 ms, p95 224 ms, max 257 ms over 1635 live receipts in normal operation; the same maximum including the failover window; cross-instance spread for the same ball average 23 ms, p95 79 ms, max 90 ms;
  - reconnect recovery to the other instance after 9 s offline: 88 ms average (90 ms max); clients of the killed instance reconnected in 34 ms average (43 ms max);
  - failover: the survivor delivered the next ball 13.0 s after the leader was killed with `SIGKILL` (12.4–16.0 s across five runs; bound = lease 10 s + poll 3 s + delivery interval 3 s); fence increased; a restarted former leader stayed a follower;
  - MongoDB: ball sequence contiguous and unique, runs and wickets consistent ball to ball, event journal sequence unique, one innings summary per innings, one mock provider commentary call per ball with no cross-instance duplication.
- Production frontend build and a browser run of the production preview against two instances: 12/12 checks — all nine tabs, AI commentary labelled, prediction and chat through the UI visible on the other instance, moderation, both Ask answer types, admin Trigger Delivery, WebSocket reconnection after a backend restart without gaps, no horizontal overflow at 390/768/1366 px on any tab in either theme, Ask the Match text contrast at least 5.74:1 in both themes.

### Upstash command consumption

Measured with the `commandsSent` counters over a quiet minute (no API traffic, AI commentary enabled with an unlimited mock provider, 20 deliveries per minute). Upstash does not bill PING, AUTH, INFO and similar operational commands.

| Source | Leader / minute | Follower / minute |
| --- | --- | --- |
| Simulator lease renewal (leader) or acquisition attempt (follower), every 3 s | 20 EVAL | 20 SET |
| Match-mutation lock per delivery (acquire + release) | 20 SET + 20 EVAL | — |
| Event publication (ball, AI commentary update, prediction window, occasional settlement/leaderboard) | ~62 PUBLISH | — |
| AI admission, permit release and daily-budget update per AI commentary | 60 EVAL | — |
| **Total** | **~182** | **20** |

Rate limiting adds one EVAL per chat post, Ask question and login/signup; chat posts and predictions also take the mutation lock; event deduplication and recovery read MongoDB, not Redis. No command is issued per connected WebSocket client and the only polling loop is the lease loop (renewal was reduced from every second to every 3 s, saving about 80 commands a minute for two instances).

Estimated continuous use: two instances with AI commentary for every ball ≈ 291,000 commands a day (≈ 8.7 million a month); a single instance with AI commentary disabled ≈ 100 a minute ≈ 144,000 a day (≈ 4.3 million a month). **The Upstash free plan (500,000 commands a month, 250 MB) cannot sustain continuous simulation**: it covers about 1.7 days a month with two instances, or about 3.5 days with one instance and AI commentary disabled. Continuous operation needs a paid Upstash plan or a lower delivery rate. Memory stays bounded: every coordination key has a TTL (locks and leases ≤ 20 s, rate-limit windows ≤ 15 minutes, AI request windows 60 s, the AI daily key 24 h); four keys existed at steady state. If Upstash rejects commands (for example when a quota is exhausted), lease renewal fails and the leader stops, no follower can acquire leadership, fan requests that need Redis return 503, and events that cannot be published remain in the MongoDB journal for replay.

### Known limitations

- Failover takes up to about 16 s (lease, poll interval and delivery interval); no deliveries are produced in that window. A graceful stop releases the lease immediately.
- Pub/Sub does not redeliver messages published while a subscriber is disconnected; instances replay the MongoDB journal to their clients after resubscribing, and clients recover on reconnect.
- The journal keeps events for seven days; replay of older events relies on persisted balls.
- The current Groq plan (10 requests per minute and 100 per day per model) cannot provide AI commentary for every delivery (20 a minute); most balls use the deterministic fallback, and once the daily quota is exhausted configured AI moderation fails closed, so chat posts return 503 until quota is available. The distributed tests therefore use a mock provider.
- The AI queue and its metrics remain per process; only admission is shared.
- The admin operations page reports metrics for only the serving process; cross-instance aggregation is not implemented.
- Crash failover was tested with `SIGKILL`. On Windows a real `SIGTERM` cannot be delivered to a child process, so the graceful shutdown handler was verified by emitting `SIGTERM` inside the process (Phase 6 Part 3A): it closes WebSockets, releases the simulator lease, closes Redis, HTTP and MongoDB, and exits with code 0; a 10-second timer forces exit if anything hangs.
- The free Upstash plan does not support continuous operation (see above), and these measurements are from one machine; they do not establish capacity beyond two instances and 50 clients.

## Phase 6 Part 2: installable PWA and fan utilities

- The client has an installable manifest, original Krikbuzz app icons, an install-help prompt and a user-confirmed service-worker update prompt. The service worker precaches only the app shell and static build assets, and uses the shell for offline page navigation; it does not cache authenticated API responses.
- The match centre saves a sanitized public scorecard for up to five recent matches in IndexedDB. Cache records include the match cycle, ball sequence and last-saved time. Older-cycle or lower-sequence responses cannot overwrite newer records. When live data is unreachable, the app labels the scorecard as last known and disables predictions, chat, Ask the Match and admin delivery actions until REST state and the WebSocket are recovered.
- Optional wicket notifications use the browser's explicit permission prompt, VAPID, and per-user/per-match subscriptions. Endpoints are accepted only from allow-listed HTTPS push-provider hosts and are not returned or logged. Durable notification jobs are uniquely keyed by match, cycle and ball, use bounded batches and concurrency, retry transient provider errors and remove expired subscriptions. A notification `tag` reduces visible duplicates, but external push delivery cannot be guaranteed exactly once if a process fails after a provider accepts a message.
- Generate local VAPID settings with `npm run generate:vapid --workspace=server`. The command refuses to overwrite an existing key pair and writes values only to ignored `server/.env`; set `VAPID_SUBJECT` to a valid operator contact before production. Push remains disabled when the VAPID settings are incomplete.
- Ask the Match supports optional browser speech recognition to populate the editable question field and speech synthesis for reading an answer. Speech recognition support and processing depend on the browser; transcripts still use the existing grounded Ask API and are never submitted automatically.
- The protected `/admin` page displays actual instance, database, Redis, WebSocket, AI and push status. Redis PING/SET/GET/DEL are run at startup or on explicit administrator request, not on every page poll. AI counters and Redis command counts are per process.

### Phase 6 Part 2 verification

- Server suite: `npm test` — 15 suites passed, one suite skipped; 162 tests passed and 3 were skipped.
- Isolated chat/prediction load test: 50/50 WebSocket clients connected; 42 deliveries reached every client with 0 missing and 0 duplicates; average/p95/maximum live delivery latency was 15.3/54/99 ms. Reconnect replay succeeded. Chat, prediction settlement and the AI moderation path ran with controlled mock moderation responses; no real provider quota was used.
- Client offline-cache suite: 3/3 passed. Production build passed and generated a service worker with 27 precache entries.
- Browser smoke against the local production preview: service worker controlled the page, manifest returned HTTP 200, 24 cached requests contained no `/api/` responses, and an offline direct navigation loaded the app shell before the protected route redirected to the cached login screen. Landing and login pages had no horizontal overflow at 390, 768 and 1366 px.

The authenticated offline scorecard view and external browser push delivery were not verified in the browser; offline data sanitization, version ordering and retention are covered by automated tests. AI commentary remains quota-limited; deterministic fallback commentary is still used when the provider budget or output checks reject a response.

## Phase 6 Part 3A: production readiness (before deployment)

Deployment settings, environment variables, runtime-mode and capacity guidance are in [DEPLOYMENT.md](DEPLOYMENT.md). Production hardening in this phase:

- **Startup validation:** configuration is validated before any service loads, so an invalid value ends in one sanitized line and exit code 1, not a stack trace. With `NODE_ENV=production`, `CLIENT_ORIGIN` must list exact `https://` origins (`*` is rejected), and the example `JWT_SECRET` is refused.
- **Origins:** CORS rejections now return `403` (previously `500`), and WebSocket upgrades from a foreign `Origin` are refused with `403`.
- **Proxy IPs:** Express trusts one proxy hop in production (`TRUST_PROXY`), so per-IP rate limits see real clients behind a hosting proxy.
- **Error messages:** raw MongoDB duplicate-key messages are no longer sent to clients.
- **Graceful shutdown:** waits for keep-alive connections, disconnects MongoDB and forces exit after 10 s.
- **Frontend URLs:** API and WebSocket URLs come from one module (`client/src/services/endpoints.js`). Production bundles contain no localhost URL, and Vercel builds fail without an HTTPS `VITE_API_URL`.
- **Hosting files:** `client/vercel.json` holds the SPA rewrites and cache headers. A root `npm start` script was added, Node `22.x` is pinned, and the `.env.example` templates for client and server are complete.

Verification on 24 December 2026, local machine (isolated MongoDB databases, mock Groq, real VAPID configuration, real Upstash for the distributed check):

- **Production smoke test: 23/23 checks passed.** The backend was started with `NODE_ENV=production npm start`. The checks were:
  - Configuration failures: a wildcard origin, distributed mode without Redis, and an unreachable MongoDB each failed cleanly, with no credentials in the output.
  - Admin seeding, health, CORS (allowed and 403), signup, login and `/me`, and admin authorization (401, 403 and 200).
  - Push configuration. A WebSocket from the frontend origin got contiguous balls; a foreign origin got 403.
  - A hard restart resumed at the next sequence, contiguous in the database.
  - The manifest, icons and service worker were served, and the service worker activated.
  - Browser direct navigation to all 7 routes, login, a live match centre, and the admin page shown to admins only. There were no page errors and no insecure requests.
  - A distributed-mode production start acquired Upstash TLS leadership.
- **Graceful shutdown:** `SIGTERM` was emitted in-process, because Windows cannot deliver it. Both modes exited with code 0, in 33 ms (single-instance) and 122 ms (distributed). The WebSocket closed with code 1001, and the distributed lease was released.
- **Tests:** `npm test` (server) ran 16 suites with 1 skipped: 182 tests passed and 3 were skipped (the live Redis suite). The client `npm test` passed 6 of 6. The production build passed, with 27 precache entries.

## Phase 6 Part 3B: production deployment (24 December 2026)

- **Frontend:** https://krikbuzz-live-chi-gilt.vercel.app on Vercel, deployed automatically from GitHub `main`.
- **Backend:** https://backend-production-1b918b30.up.railway.app on Railway, in Amsterdam, in `single-instance` mode with no Redis. It does not demonstrate live multi-instance scaling; distributed mode is unchanged and documented.
- **Database:** MongoDB Atlas M0 in Frankfurt, with a least-privilege database user.
- **Live verification:** every feature was checked against the deployed URLs: authentication, routes, live WSS scoreboard, reconnection, nine tabs, predictions, Groq-moderated chat, Ask the Match, Groq AI commentary with labelled fallbacks, innings summaries, PWA, offline scorecard, a real wicket push notification, voice controls and the admin dashboard. Details are in [DEPLOYMENT.md](DEPLOYMENT.md#0-live-production-deployment-24-december-2026).
- **Bugs fixed during deployment:**
  - Sessions were lost on network errors.
  - Browser push subscriptions were rejected because of `expirationTime`.
  - Edge (WNS) push endpoints were not allowed.
- **Tests:**
  - server: 184 passed and 3 skipped (the live Redis suite)
  - client: 8 passed
- **Cost:** $0 so far (Railway trial credit used: $0.0013). Groq free capacity covers AI commentary for only some balls, so AI commentary for every delivery is **not** met without paid AI capacity.


## Final verification (24 December 2026)

**Fixes made in this pass**

- **Innings summaries:** continuous commentary used every background AI slot, so production summaries always fell back. The AI budget now keeps one slot a minute and a share of the daily reserve for summaries, and production summaries now come from Groq. The client also hid every summary after the 30th; it now shows the newest.
- **Intermittent test:** the 50-client load test failed whenever an innings ended inside its 12-second window. Its AI stub now answers the summary task.
- **Railway:** the deploy settings are stored on the service, so `railway.json` was removed (see [DEPLOYMENT.md](DEPLOYMENT.md)).
- **UI found in a deployed-site review:**
  - light-theme contrast of delivery badges and amber text
  - an inert "Ask the Match" header item
  - a "Current over" label on a list of recent deliveries
  - an overlapping dashboard label
  - the admin Redis card in single-instance mode

**Results**

- **Tests:**
  - Server: 186 passed and 3 skipped (the live Redis suite). Five back-to-back full runs found the one intermittent failure, now fixed; the load test then passed 3 of 3 repeats.
  - Client: 10 of 10 passed.
  - The production build passed.
- **Deployed-site review:** landing, login, signup, dashboard, leaderboard, all nine match tabs and the admin page were checked at 390, 768 and 1366 px in both themes. Every view had no horizontal overflow, no unnamed controls, no unlabelled inputs, no images without alt text, no broken links and no console errors.
- **Production data after 6 deploys:** 1,984 balls, contiguous, with no duplicate sequence numbers. Each ball has a journal entry. The median ball interval is 3.0 s, and the only gap over 6 s was 8.5 s, during a deploy.
- **Security:**
  - Unknown origins get 403 for both CORS and WebSocket upgrades.
  - Admin routes return 401 without a valid token.
  - Login is rate limited (30 per 15 minutes) and empty bodies are rejected with 400.
  - HSTS, CSP, `nosniff` and `X-Frame-Options` are set, and HTTP redirects to HTTPS.
  - No secrets were found in the built bundle, and `.env` files are ignored.
  - `npm audit` reports 4 moderate advisories, in build-time `glob` and `minimatch` under `vite-plugin-pwa` and Workbox. They don't ship to the browser or the server. The fixes need major-version changes that `npm` can't apply safely, so they are accepted for now.

**Limitations**

- **AI quota:** Groq's free quota covers AI commentary for only part of each day. Other balls use labelled deterministic commentary.
- **Scaling:** distributed Redis mode is verified locally with two instances, not in production.
- **Voice input:** the controls and browser APIs were checked, but voice input needs a real microphone.

## AI commentary fix (25 December 2026)

- **Problem:** after the batching change (`f08ceaf`), production received no AI commentary. The latest 100 deliveries, and all 397 since the deploy, used the deterministic fallback.
- **Root cause:** Groq rejected every batch request with HTTP 400: *"'messages' must contain the word 'json' in some form, to use 'response_format' of type 'json_object'."* The batch prompt never mentioned JSON. It also didn't list the allowed fact IDs. The batch path discarded the error without logging it, so it didn't show up in the Railway logs.
- **Not the cause:** quota. Groq still reported 77 daily requests left, and 0 requests were rate limited. Innings summaries, which use a different prompt, kept succeeding.
- **Fix:**
  - The batch prompt mentions JSON and lists the fact IDs.
  - Real provider failures are logged again.
  - Only one batch per match runs at a time. The previous code could send two concurrent requests for the same pending deliveries.
- **Verification:**
  - A new integration test failed on `f08ceaf` and passes now.
  - One controlled real Groq batch call returned valid, fact-checked JSON for the right sequence in 728 ms.
- **Remaining limit:** the free Groq quota of 10 requests a minute and 100 a day. Commentary stops when 60 daily requests remain, so it gets about 40 requests a day at most. At one ball every 3 seconds (about 28,800 balls a day), that covers well under 1% of deliveries. Every other delivery shows labelled deterministic commentary.
- **Failover:** provider failover is covered by unit tests only. Production has no secondary provider configured (`AI_SECONDARY_PROVIDER=none`), so it can't fail over.


## Part 1 closure (25 December 2026)

- **Reported server failures:** the reported 8 failures (178 passed, 8 failed, 3 skipped) could not be reproduced, and their logs were not available. On this machine `f08ceaf` passed every test in 3 separate full runs. With MongoDB unreachable, 107 tests fail, so a database outage alone does not explain the report.
- **Current tests:** server 189 passed, 0 failed, 3 skipped (the live Redis suite); client 10 of 10 passed. The production build passes.
- **Live scores froze in the browser:** browser verification found that a first visit connected with replay cursors of 0. The server then replayed the whole 7-day event journal (about 56,000 events) and held live events back, so the page showed "Live" while the score stopped moving. The client now connects from the snapshot's position, and the server no longer replays events from before the client's last ball. A regression test covers this.
- **Verified in the browser on the deployed site:**
  - The score follows each ball without a reload.
  - The Overview tab's latest commentary updates on every ball.
  - Persisted Groq commentary is shown and labelled "AI-assisted"; deterministic lines are labelled "Verified fallback", and no line carries both labels.
  - AI innings summaries are displayed.
  - There were no page errors.
  - The Commentary tab is a paged history list. It loads when opened or filtered, not on every ball. (Superseded on 25 December 2026: it now updates live; see Part 2.)
- **M6 (AI commentary):** partial. AI commentary works, but the free Groq quota covers well under 1% of deliveries.

## Part 2: live Commentary tab and production Redis scaling (25 December 2026)

### Live Commentary tab
- **Live updates:** the Commentary tab now updates from the existing WebSocket stream. It uses no polling, no second socket and no extra AI requests.
  - New deliveries appear at the top as they are bowled.
  - A deterministic line is replaced in place when its `commentary_update` arrives with the AI version.
- **Kept behaviour:** the active filter (all, boundaries, wickets, extras), "Load older" pagination, ordering (newest first, de-duplicated by `seq`) and the reader's scroll position are kept.
- **After a reconnect:** missed lines are fetched once with `commentary?since=`.
- **Labels:** each line is labelled "AI-assisted", "Verified fallback" or "Generating…".
- **Verification:** the browser check passed 11/11 on the deployed site. While the tab stayed open it went from 21 to 24 lines, with 0 commentary REST requests in 10 s, 1 socket, and the wickets filter holding for live additions. "Load older" gave 41 lines. The scroll anchor moved 1 px. After an offline reconnect: +7 lines, 0 duplicates, newest seq equal to the scoreboard.
- The helper logic is covered by `client/tests/commentaryFeed.test.js` (6 tests).

### Production distributed mode
The live backend now runs **two Railway replicas in `RUNTIME_MODE=distributed`**. They coordinate through a private Railway Redis service (`redis.railway.internal`, no public exposure). The public URLs are unchanged. Setup, measurements, cost and rollback are in [DEPLOYMENT.md section 0a](DEPLOYMENT.md#0a-distributed-production-mode-25-december-2026).

- **Instance identity:** each replica appends `RAILWAY_REPLICA_ID` to `INSTANCE_ID`, so replicas sharing one configuration still have unique identities (`server/src/utils/instanceId.js`).
- **Redis URL rule:** `REDIS_URL` must be `rediss://` (TLS). The one exception is plain `redis://` to a `*.railway.internal` host on Railway's private network. Look-alike hosts are rejected (`server/tests/runtimeMode.test.js`).
- **Provider choice:**
  - Upstash free (500K commands a month) would last about 2 days at the measured 6.7M commands a month.
  - Redis Cloud free has no TLS.
  - Railway Redis has no command quota and costs about $0.40 a month in memory and CPU.
- **Verified in production** (from outside Railway, using the admin operations endpoint and real WebSocket clients):
  - two instance IDs and one leader in every sample
  - clients connected to both replicas
  - 0 missing, duplicate or out-of-order deliveries
  - latency: average 247 ms, P95 277 ms
  - controlled failover (a deployment restart): a new leader with a higher fence; ball generation paused for 15–18 s; every client reconnected and replayed with no gaps
  - Redis restart survived with no disconnects
  - the shared chat limit was enforced exactly once across replicas
  - chat and predictions consistent and de-duplicated across replicas
  - database integrity intact
  - the temporary test account and its data were deleted
- **Not verified in production:** killing a single replica, because Railway has no API for it and per-replica SSH needs an account SSH key. That case is covered locally by `npm run verify:distributed` (40/40; failover 12.8 s). The Ask the Match and authentication limits were also verified only locally with a mocked AI provider, to avoid using real Groq quota or locking out the IP.
- **Limits:**
  - **Cost:** two replicas cost about $7 a month at the measured usage, so the $5 trial credit runs out around mid-January 2027.
  - **After the trial:** Railway's Free plan allows 1 replica per service, so keeping two replicas needs Hobby ($5 a month), which requires the owner's approval.
  - **Rollback:** switching back to single-instance mode is documented and takes about a minute.
- **Tests:**
  - server: 191 passed, 3 skipped (a full serial run). Two parallel runs each had timing-only failures (a 5 s test timeout and a latency check under load) that pass when the suites run on their own.
  - live Redis integration: 3 of 3 (isolated prefix)
  - client: 16 of 16
  - production build: passes

## Part 3: final production verification (25 December 2026)

Run against the deployed site and backend, from outside Railway. Five temporary `qa-p3-*@example.test` accounts were used and then deleted, with their 1 chat message and 1 prediction; production is back to its 2 users. Full figures are in [DEPLOYMENT.md section 0b](DEPLOYMENT.md#0b-final-production-verification-25-december-2026).

- **50-client load test (M3):** 50 clients on `/ws?matchId=demo&since=<seq>` for 250 s.
  - Clients split 24 and 26 across the two replicas, with one simulator leader throughout (fence 4).
  - 83 balls produced 4,150 of 4,150 expected deliveries: 0 missing, 0 duplicate, 0 out of order, none over 1 s.
  - Latency from `generatedAt` to arrival, corrected for this machine's measured clock offset: average 168 ms, P50 163 ms, P95 203 ms, P99 225 ms, max 382 ms.
  - Ball interval: median 3,001 ms.
- **Reconnect and replay:** 10 clients were disconnected for 15 s and missed 62 deliveries in total. All 62 were replayed in order, before any new ball, within 776 ms on average (954 ms at most).
- **Always live:** with no clients connected for 60 s, 23 balls were still generated and persisted, one every 3.0 s. Reconnecting clients received all of them.
- **API contract:** 51 checks covering health, signup/login/me, matches, balls replay, predictions, chat, Ask the Match, leaderboard, admin authorization, CORS, the WebSocket origin check and error responses. 49 passed when the script ran. The other 2 failures were mistakes in the test script; the server's results were correct:
  - The over total double-counted extras. In the ball data `runs` already includes the extra, and the server's `actualRuns` (15) is right.
  - The lock check expected a "locked" window state. A started over is refused with 400, and the window moves straight on to the next over.

  A real prediction settled once with the correct 3 points (adjacent bucket) and appeared on the leaderboard.
- **Browser:**
  - **Focused checks:** 21 of 21 passed: PWA manifest, icons, service worker and installability; live scoreboard; live Commentary tab; Ask the Match; read aloud; voice paths; offline scorecard with disabled actions; recovery; no mixed content or console errors.
  - **Layout review:** all pages and tabs at 390, 768 and 1366 px, in light and dark themes, plus admin. No problems found.
- **Fix found by this verification (`605a0ab`):** if the backend was briefly unavailable, or the page was reloaded while offline, the match centre stayed on the "Last known" saved scorecard with actions disabled, even after live data resumed. It now reloads the match once the live connection returns. Before the fix the banner never cleared in the diagnostic run (more than 80 s). After it, the banner clears about 1 s after the socket goes Live.
- **Tests:**
  - server: 191 passed, 3 skipped (serial)
  - live Redis integration: 3 of 3
  - client: 16 of 16
  - production build: passes
  - **Parallel-only failure:** in a parallel Jest run, the MongoDB signup test can exceed Jest's default 5 s timeout. It performs about 4 `bcryptjs` cost-12 operations (822 ms each on this machine when idle) plus Atlas round trips, while 4 workers share 4 cores. It passes in serial runs and on its own. It is a test-environment timing issue, not a production defect, and the timeout was not raised.
- **Known limits:**
  - **AI commentary (M6a): PARTIAL.** About 0.2% of deliveries have Groq commentary because of the free quota (100 requests a day).
  - **Hosting:** the Railway trial credit ($4.90 left) runs out around 14 January 2027. Keeping two replicas after that needs the Hobby plan.
  - **Voice input:** real microphone input was later verified by the project owner (see the final submission check below).

## Final submission check (25 December 2026)

- **Production:** the website and `/api/health` are healthy. Both Railway replicas are up, with exactly one simulator leader, private Railway Redis and MongoDB Atlas connected, and one delivery every 3 s with contiguous sequence numbers.
- **Repository:** `main` matches GitHub and the working tree is clean. The `.env.example` files hold placeholders only, and a secret scan by exact value (repository, history, live bundle, API responses, logs) found no exposed credentials.
- **Manual checks:**
  - Real microphone voice input: **PASS** (by the project owner).
  - Read aloud: passed the automated check (the answer text is passed to `speechSynthesis`). There is no separate Stop control.
  - Old Redis Cloud database: deleted; nothing used it.
  - Admin credentials: kept in a password manager.
- **Known limits:**
  - **AI commentary covers about 0.2% of deliveries** (46 of 21,992) on the free Groq quota, so M6(a) is **PARTIAL**. Every other delivery uses clearly labelled deterministic commentary.
  - **Hosting:** the Railway trial credit runs out around **14 January 2027**. Two replicas after that need the Hobby plan ($5 a month); otherwise roll back to one instance ([DEPLOYMENT.md section 0a](DEPLOYMENT.md#0a-distributed-production-mode-25-december-2026)).
