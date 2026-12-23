# Krikbuzz Live

Krikbuzz Live is a production-oriented MERN cricket match centre. It includes JWT authentication, role-based admin controls, an always-live simulated T20 match, persistent deliveries, WebSocket replay, scorecards, commentary, analytics, and a responsive match-centre UI.

## Requirements

- Node.js 20.19 or newer
- npm
- MongoDB Atlas connection string (or a local MongoDB instance)
- Redis Cloud TLS endpoint (`rediss://`) for the multi-instance server

## Setup

1. Copy `.env.example` to `server/.env` and set `MONGODB_URI`, a Redis Cloud `rediss://` `REDIS_URL`, and a unique `JWT_SECRET` of at least 32 characters.
2. Install dependencies from the repository root:

   ```sh
   npm install
   ```

3. Start the frontend and API together:

   ```sh
   npm run dev
   ```

Vite runs at `http://localhost:5173` and the API runs at `http://localhost:5000`. The client API URL can be overridden with `VITE_API_URL` (default: `http://localhost:5000/api`).

## Environment

| Variable | Required | Purpose |
| --- | --- | --- |
| `PORT` | No | API port; defaults to `5000` |
| `CLIENT_ORIGIN` | No | Allowed browser origin; defaults to `http://localhost:5173` |
| `MONGODB_URI` | Yes | MongoDB connection string |
| `REDIS_URL` | Yes to start the server | Redis URL using TLS (`rediss://`). The URL is never returned by status endpoints or logged. |
| `JWT_SECRET` | Yes | JWT signing secret; minimum 32 characters |
| `JWT_EXPIRES_IN` | No | Token lifetime; defaults to `7d` |
| `AI_ENABLED` | No | Enables Groq-backed tasks; defaults to `true`. Without a key, deterministic fallbacks remain active. |
| `AI_CHAT_MODERATION_ENABLED` | No | Enables AI review for chat when Groq is configured; defaults to `true`. Configured moderation fails closed if unavailable. |
| `GROQ_API_KEY` | For Groq features | Server-only Groq API key; leave blank to run with deterministic fallbacks. |
| `GROQ_MODEL` | No | Groq model ID; defaults to `openai/gpt-oss-120b` (`llama-3.3-70b-versatile` is no longer offered on current Groq accounts). For `openai/gpt-oss-*` models the server sends `reasoning_effort: "low"` and adds token headroom so JSON output is not truncated. |
| `AI_REQUEST_TIMEOUT_MS` | No | Per-attempt provider timeout (1000–30000 ms); defaults to `8000`. |
| `AI_MAX_CONCURRENCY` | No | Maximum in-flight provider requests; defaults to `6`. |
| `AI_MAX_QUEUE` | No | Maximum queued provider requests; defaults to `100`. |
| `AI_COMMENTARY_ENABLED` | No | Set `false` to keep AI for moderation, questions and summaries but use deterministic ball commentary; defaults to `true`. |
| `AI_REQUESTS_PER_MINUTE` | No | Shared production cap matching the configured Groq account's requests-per-minute limit; `0` disables the cap. Defaults to `10`. |
| `AI_DAILY_RESERVE` | No | When Groq reports this many or fewer requests left for the day, commentary and summaries stop calling the provider so moderation and questions keep working. Defaults to `30`. |
| `SEED_ADMIN_NAME` | For admin seeding | Admin display name |
| `SEED_ADMIN_EMAIL` | For admin seeding | Admin email |
| `SEED_ADMIN_PASSWORD` | For admin seeding | Admin password; minimum 12 characters |

Never commit `.env` files. Public signup creates fan accounts only. To create an admin explicitly, set the three `SEED_ADMIN_*` values and run `npm run seed:admin --workspace=server`; the seed command refuses to overwrite an existing account.

## API

- `GET /api/health` → `{ "status": "ok" }`
- `POST /api/auth/signup` accepts `{ "email", "password", "name" }`
- `POST /api/auth/login` accepts `{ "email", "password" }`
- `GET /api/auth/me` requires `Authorization: Bearer <token>`

Signup and login return `{ "token", "user" }`. Public profiles exclude password hashes.

## Checks

```sh
npm test
npm run build
```

`npm test` runs unit tests, the two 50-client WebSocket load tests (`websocket.load.test.js` and `phase4.load.test.js`, which also simulates chat and predictions) and the MongoDB integration tests (`match.integration.test.js` and `phase4.integration.test.js`). The integration tests need a running MongoDB: by default they use `mongodb://127.0.0.1:27017`, create a throwaway `krikbuzz-test-*` database and drop it afterwards. Set `MONGODB_TEST_URI` to use another server; it must point at a disposable database.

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

The production server requires `REDIS_URL` to be a TLS Redis URL (`rediss://`). Startup creates separate publisher and subscriber connections and verifies PING/PONG plus SET/GET/DEL. Redis Pub/Sub distributes the MongoDB-journaled event stream, while MongoDB's event journal has a seven-day retention index for WebSocket replay after reconnect. A Redis lease elects one simulator leader; a monotonically increasing MongoDB fence prevents an old leader from committing deliveries after leadership changes. Shared locks protect match mutations, and Redis scripts coordinate chat/Ask limits and AI RPM, daily reserve and in-flight capacity. Redis errors fail protected fan requests closed; server and WebSocket clients reconnect and replay from MongoDB.

`GET /api/admin/redis/status` (admin token required) reports sanitized connection readiness, command verification and local simulator leadership; it never includes the configured URL. The public `/api/health` response is unchanged. Set `REDIS_INTEGRATION_TESTS=1` when running the server test suite to opt into tests that connect to the configured Redis endpoint; without that opt-in they are skipped and never contact Redis.

**Operational validation is pending:** the Redis URL currently in the ignored developer env file did not pass TLS URL validation in this implementation session. No live Redis connection, two-process verification, distributed 50-client run, Redis outage/reconnect measurement or failover recovery time is claimed. These checks require a valid `rediss://` URL and a disposable shared MongoDB test database.
