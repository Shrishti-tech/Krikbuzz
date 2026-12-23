# Krikbuzz Live

Krikbuzz Live is a production-oriented MERN cricket match centre. It includes JWT authentication, role-based admin controls, an always-live simulated T20 match, persistent deliveries, WebSocket replay, scorecards, commentary, analytics, and a responsive match-centre UI.

## Requirements

- Node.js 20.19 or newer
- npm
- MongoDB Atlas connection string (or a local MongoDB instance)

## Setup

1. Copy `.env.example` to `server/.env` and set `MONGODB_URI` and a unique `JWT_SECRET` of at least 32 characters.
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
| `JWT_SECRET` | Yes | JWT signing secret; minimum 32 characters |
| `JWT_EXPIRES_IN` | No | Token lifetime; defaults to `7d` |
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
- The simulator and its delivery lock run in a single API process; running several API instances against one database is not supported.
- AI commentary is not implemented yet.
 - AI commentary is not implemented yet.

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

Chat is limited to five accepted messages per authenticated user within a rolling ten-second window. The limit is instance-local, bounded and in-memory; it does not survive restarts or enforce limits across API replicas. Accepted messages are stored in MongoDB with a unique message ID and a match-specific monotonic message sequence.

The current moderation pipeline deterministically rejects explicit abusive language, threats, clearly hateful phrases, character repetition and repeated spam. It is not AI moderation and may include false positives or miss nuanced harmful content.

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

- The chat rate limiter and the match mutation queue are in-memory and per process. They do not survive restarts or coordinate across several API instances.
- Moderation is a deterministic word and phrase list, not AI. It can miss nuanced abuse and can produce false positives. A message rejected by moderation still uses one of the five rate-limit slots.
- The client keeps at most 200 chat messages, 50 of the fan's own predictions and 100 leaderboard rows. Loading older chat beyond 200 messages drops the oldest from view.
- Settlement runs right after the over's final delivery, outside the delivery lock. If the process stops between the two, the startup recovery settles the over.
- Leaderboard ties on name and score fall back to user ID, which is deterministic but arbitrary.
