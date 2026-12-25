# Krikbuzz Live

Krikbuzz Live is a real-time cricket match centre built on the MERN stack. A simulated T20 match plays one delivery about every 3 seconds, and every delivery is stored in MongoDB. Ball-by-ball updates reach fans over WebSockets, and missed balls are replayed when a fan reconnects. Fans can follow the scorecard, commentary and analytics, predict the next over, chat, and ask questions answered from the match data. The backend runs as two coordinated replicas in production.

| | |
| --- | --- |
| **Live app** | https://krikbuzz-live-chi-gilt.vercel.app |
| **API health** | https://backend-production-1b918b30.up.railway.app/api/health |
| **Architecture** | [ARCHITECTURE.md](ARCHITECTURE.md): diagrams, data model, realtime pipeline, Redis coordination, security and scaling analysis |
| **Deployment** | [DEPLOYMENT.md](DEPLOYMENT.md): hosting setup, production verification records and rollback |

## Contents

- [Features](#features)
- [Screenshots](#screenshots)
- [Architecture](#architecture)
- [Stack](#stack)
- [Getting started](#getting-started)
- [Environment variables](#environment-variables)
- [API and WebSocket reference](#api-and-websocket-reference)
- [Game rules](#game-rules)
- [AI features and guardrails](#ai-features-and-guardrails)
- [Testing](#testing)
- [Production verification](#production-verification)
- [Known limitations](#known-limitations)

## Features

| Area | What it does |
| --- | --- |
| Accounts and roles | Signup and login with bcrypt-hashed passwords and JWTs. Public signup always creates a fan; admins are created only by a seed script. There is an admin-only operations page. |
| Always-live simulation | The server bowls a delivery about every 3 s whether or not anyone is watching. Each ball is stored with a sequence number, so the match resumes exactly where it stopped after a restart. |
| Real-time updates | WebSocket updates for every ball, commentary, prediction, leaderboard and chat event. On reconnect, missed balls and events are replayed in order (`since` / `sinceEvent`). |
| Match centre | Nine tabs: Overview, Scorecard, Commentary (updates live), Analytics, Match Info, Predictions, Fan Arena, Leaderboard and Ask the Match. |
| Predictions and leaderboard | Fans predict the runs in the next over. A prediction closes when the over starts and scores 10, 3 or 0 points. Settlement happens exactly once, and the leaderboard updates live. |
| Fan chat | Rate limited, filtered by a deterministic word list and moderated by AI. If moderation is unavailable, the message is refused (fails closed). |
| AI (Groq) | Ball commentary, grounded answers to fan questions, and innings summaries. Every figure is checked against stored match data. When AI output is unavailable or fails a check, the app shows a deterministic version, labelled as such. |
| PWA and offline | Installable. A saved scorecard is shown when the app is offline, and the app catches up when it reconnects. |
| Push and voice | Wicket notifications through Web Push (VAPID). Voice input for questions and read-aloud answers (Web Speech API). |
| Horizontal scaling | Redis leader election with MongoDB fencing, Pub/Sub fan-out, and rate limits and AI budgets shared across replicas. Runs in production as two replicas. |

## Screenshots

Taken from the deployed site.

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

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[React PWA] --- SW[Service worker + IndexedDB scorecard]
  end
  Vercel[Vercel static hosting] -- app shell --> UI
  UI -- HTTPS /api --> EDGE{{HTTPS / WSS edge}}
  UI -- WSS /ws --> EDGE
  subgraph Backend["Backend: two replicas, RUNTIME_MODE=distributed"]
    A["Replica A<br/>REST + WebSocket<br/>simulator leader"]
    B["Replica B<br/>REST + WebSocket<br/>follower"]
  end
  EDGE --> A & B
  A & B <--> REDIS[("Private Redis<br/>lease · locks · rate limits<br/>AI budget · Pub/Sub")]
  A & B --> DB[(MongoDB Atlas)]
  A & B --> GROQ[Groq API]
  A & B --> WP[Browser push services]
```

- **One simulator leader.** A Redis lease decides which replica runs the simulator. Each delivery is committed with a fenced, sequence-checked MongoDB update, so a stale leader can never write a ball.
- **One journal, one publish.** Each event gets a match-wide `eventSeq`, is journaled in MongoDB, sent to the replica's own clients and published once to Redis. The other replica then sends it to its clients. Clients de-duplicate by `eventSeq`.
- **Replay from MongoDB.** A reconnecting client sends its last ball and event sequence numbers and receives everything it missed, in order, before any new live event.
- **Fails closed.** Without Redis, no replica can hold the lease, so the simulator pauses rather than running twice, and requests that need shared limits return 503.

[ARCHITECTURE.md](ARCHITECTURE.md) has the sequence diagrams, the data model with its indexes, the Redis key design, the AI guardrails, the security controls, and an analysis of the bottlenecks at 100,000 concurrent fans.

## Stack

| Layer | Technology |
| --- | --- |
| Frontend | React 18, Vite 6, React Router, zustand, Recharts, `vite-plugin-pwa` (Workbox), IndexedDB |
| Backend | Node.js 22, Express, `ws`, Mongoose 9, zod, `web-push`, Helmet, `express-rate-limit`, bcryptjs, jsonwebtoken |
| Data and coordination | MongoDB Atlas; Redis (leases, locks, rate limits, Pub/Sub) in distributed mode |
| AI | Groq `openai/gpt-oss-120b` through its OpenAI-compatible API, with optional failover to a secondary provider |
| Hosting | Vercel (frontend), Railway (backend replicas and private Redis), MongoDB Atlas |
| Tests | Jest and supertest (server), `node --test` with `fake-indexeddb` (client) |

## Getting started

### Requirements

- Node.js 22.x and npm
- A MongoDB connection string (Atlas or local)
- For distributed mode only: Redis with Lua scripting and Pub/Sub. External providers must use TLS (`rediss://`); plain `redis://` is accepted only for a private `*.railway.internal` host.

### Run locally (single instance, no Redis)

1. Copy `server/.env.example` to `server/.env`. Set `MONGODB_URI`, a unique `JWT_SECRET` of at least 32 characters, and `RUNTIME_MODE=single-instance`.
2. Optional settings:
   - Set `GROQ_API_KEY` for the AI features. Without it, the app uses labelled deterministic fallbacks.
   - Run `npm run generate:vapid --workspace=server` for push notifications.
   - Copy `client/.env.example` to `client/.env`.
3. Install the dependencies and start the app from the repository root:

   ```sh
   npm install
   npm run dev
   ```

   The frontend runs at `http://localhost:5173` and the API at `http://localhost:5000`. The client reads `VITE_API_URL` (default `http://localhost:5000/api`) and derives the WebSocket URL from it.
4. Optional: to create an admin, set `SEED_ADMIN_NAME`, `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` (12+ characters), then run `npm run seed:admin --workspace=server`. The seed script refuses to overwrite an existing account.

### Run two coordinated instances (distributed mode)

Set `REDIS_URL` and leave `RUNTIME_MODE` at its default (`distributed`). Then start two processes that share MongoDB, Redis and `REDIS_KEY_PREFIX`:

```sh
# from server/, in two terminals
PORT=5000 INSTANCE_ID=api-a npm start
PORT=5001 INSTANCE_ID=api-b npm start
```

On Windows PowerShell: `$env:PORT=5001; $env:INSTANCE_ID="api-b"; npm start`. `npm run verify:distributed --workspace=server` runs an automated check across two processes (40 checks).

For production hosting, see [DEPLOYMENT.md](DEPLOYMENT.md).

## Environment variables

Never commit `.env` files. The `.env.example` files contain placeholders only.

| Variable | Required | Purpose |
| --- | --- | --- |
| `NODE_ENV` | No | `development` (default), `test` or `production`. Production rejects `*` and non-HTTPS origins and the example `JWT_SECRET`. |
| `PORT` | No | API port (default `5000`). Hosting platforms set it automatically. |
| `TRUST_PROXY` | No | Number of reverse-proxy hops (default `1` in production), so per-IP limits see the real client address. |
| `CLIENT_ORIGIN` | No | Comma-separated allowed browser origins for CORS and WebSocket upgrades (default `http://localhost:5173`). |
| `MONGODB_URI` | Yes | MongoDB connection string. |
| `JWT_SECRET` / `JWT_EXPIRES_IN` | Yes / No | Signing secret (at least 32 characters) and token lifetime (default `7d`). |
| `RUNTIME_MODE` | No | `distributed` (default; requires Redis) or `single-instance` (exactly one process, no Redis). The server never falls back silently. |
| `REDIS_URL` | Distributed mode | `rediss://` URL, or `redis://` only for a `*.railway.internal` host. Never logged or returned by any endpoint. |
| `REDIS_KEY_PREFIX` | No | Prefix for every Redis key and the Pub/Sub channel (default `krikbuzz`). |
| `INSTANCE_ID` | No | Process identity used in logs, leadership and the fence owner. On Railway the replica ID is appended. |
| `SIMULATOR_LEASE_MS` / `SIMULATOR_LEADER_POLL_MS` | No | Leader lease (default `10000`) and renewal interval (default `3000`; must be less than half the lease). |
| `GROQ_API_KEY` / `GROQ_MODEL` / `GROQ_API_BASE_URL` | For AI | Server-only key, model (default `openai/gpt-oss-120b`) and base URL. |
| `AI_ENABLED` / `AI_COMMENTARY_ENABLED` / `AI_CHAT_MODERATION_ENABLED` | No | Turn the AI tasks on or off (default `true`). |
| `AI_PRIMARY_PROVIDER` / `AI_SECONDARY_PROVIDER` | No | `groq`, `gemini`, `openrouter` or `openai-compatible`. The secondary provider defaults to `none`. |
| `GEMINI_API_KEY` / `GEMINI_MODEL`, `OPENROUTER_API_KEY` / `OPENROUTER_MODEL` | For failover | Secondary provider credentials. |
| `AI_COMMENTARY_MODEL` / `AI_MODERATION_MODEL` / `AI_ASK_MODEL` / `AI_SUMMARY_MODEL` | No | Optional model override for each task. |
| `AI_REQUEST_TIMEOUT_MS` / `AI_MAX_CONCURRENCY` / `AI_MAX_QUEUE` | No | Timeout per attempt (default `8000`), requests in flight (default `6`) and queue size (default `100`). |
| `AI_REQUESTS_PER_MINUTE` / `AI_DAILY_RESERVE` | No | Shared per-minute cap (default `10`). Commentary stops when the provider reports this many daily requests or fewer remaining (default `30`; production uses `60`), so the rest stay available for moderation and questions. |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` | For push | Web Push keys and contact URI. The private key stays on the server. |
| `SEED_ADMIN_NAME` / `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` | For admin seeding | Used only by `npm run seed:admin`. |
| `VITE_API_URL` | Frontend build | Backend URL including `/api`. `https://<host>/api` gives `wss://<host>/ws`. Production builds reject non-HTTPS values. |

## API and WebSocket reference

Unknown match IDs return 404. Errors never include stack traces or database messages.

**Auth and admin**
- `GET /api/health` → `{ "status": "ok" }` (does not depend on the AI provider)
- `POST /api/auth/signup` `{ name, email, password }` and `POST /api/auth/login` `{ email, password }` → `{ token, user }`
- `GET /api/auth/me` (Bearer token)
- `GET /api/admin/operations`, `GET /api/admin/redis/status`, `POST /api/admin/redis/verify`, `GET /api/admin/ai/status` (admin only; metrics for the serving process only)

**Match**
- `GET /api/matches`, `GET /api/matches/:id`
- `GET /api/matches/:id/balls?since=<seq>`: replay of deliveries after `seq`
- `GET /api/matches/:id/scorecard`, `GET /api/matches/:id/analytics`
- `GET /api/matches/:id/commentary?limit=20&cursor=<seq>&filter=all|boundaries|wickets|extras`, or `?since=<seq>` to recover after a reconnect
- `GET /api/matches/:id/summaries?matchCycle=<n>`
- `POST /api/matches/:id/simulate`: one extra delivery. Admins only (401 without a token, 403 for fans); a follower replica returns 409.

**Predictions and leaderboard**
- `POST /api/matches/:id/predictions` `{ innings, over, bucket }`: authenticated; `over` must be the open over. Returns 409 for a duplicate and 400 once the over has started.
- `GET /api/matches/:id/predictions/me`, `GET /api/matches/:id/predictions/status`
- `GET /api/matches/:id/leaderboard?limit=100[&matchCycle=<n>]` → `{ scope, matchCycle, leaderboard, currentUser }`

**Chat and Ask the Match**
- `POST /api/matches/:id/chat` `{ text, clientMessageId? }` → 201. Errors: 400 (empty or over 500 characters), 401, 422 (rejected by moderation), 429 with `Retry-After`, 503 (moderation unavailable). A repeated `clientMessageId` returns the stored message with `duplicate: true`.
- `GET /api/matches/:id/chat?limit=30&before=<messageSeq>`, `GET /api/matches/:id/chat/status`
- `POST /api/matches/:id/ask` `{ question }` (3–300 characters; 10 per minute per IP) → `{ answer, source, matchCycle, innings, asOfSeq }`

**Push**
- `GET /api/push/config` and `GET`/`PUT`/`DELETE /api/push/matches/:id/subscription` (fan token)

**WebSocket:** `wss://<host>/ws?matchId=<id>&since=<seq>[&sinceEvent=<eventSeq>]`
- The server replays missed balls, then missed journal events, then continues with the live stream.
- Event types:
  - `ball`
  - `commentary_update`
  - `innings_summary`
  - `prediction_window`
  - `prediction_settled`
  - `leaderboard_update`
  - `chat_message`
- Non-ball events never change the ball sequence.

## Game rules

**Scoring**
- Wides and no-balls are illegal deliveries and do not count towards the six legal balls of an over.
- Wides are not balls faced; no-balls are.
- Byes and leg byes are not charged to the bowler. Run-outs are not bowler wickets.
- An innings ends after 120 legal balls, 10 wickets or a successful chase. The chase target includes the runs off the final ball of the first innings.
- A new match cycle starts automatically after the second innings.

**Predictions**
- Over numbers start at 1. At the start of an innings, fans predict over 1. Once over N has started, the window moves to over N+1.
- The server alone decides which over is open.
- Buckets are `0-5`, `6-10` and `11+`, settled from the stored delivery totals, including extras.
- Points: correct bucket 10, adjacent bucket 3, otherwise 0.
- One prediction per fan per over, enforced by a unique index.
- Predictions for an innings that ends early are cancelled.
- The leaderboard is cumulative across match cycles. Ties are broken by correct predictions, then accuracy, then name.

**Chat**
- At most 5 accepted messages per user in any 10 s, shared across replicas.
- Messages are 1–500 characters, stored as plain text.
- Every message passes the deterministic filter and then AI moderation.

## AI features and guardrails

- **Server-side only.** Provider keys stay on the server. The model receives a small snapshot of match facts built by the server and never queries the database.
- **Grounding.** JSON response mode. Every cited fact ID must exist and every number must match the stored data. Output that fails is not shown: it is replaced by a labelled deterministic version (commentary, summaries) or refused (Ask the Match returns 503).
- **Prompt injection.** Injection-style questions are rejected with 400. Score and player questions are answered directly from match data, with no AI call.
- **Moderation fails closed.** If the provider is unavailable, times out or is over quota, chat posts return 503 rather than being published unmoderated.
- **Budget and priority.** Shared per-minute and daily budgets, with priority given to moderation, then questions, then summaries, then commentary. Background work never uses the last part of the daily quota.
- **Isolation from scoring.** AI never blocks or changes scoring: commentary arrives as a separate `commentary_update` keyed by ball sequence.
- **Honest labels.** The UI marks genuine provider output "AI-assisted" and fallbacks "Verified fallback".

## Testing

```sh
npm test                                   # server Jest suite (needs MongoDB; uses a throwaway database)
npm test --prefix client                   # client tests
npm run build                              # production frontend build
REDIS_INTEGRATION_TESTS=1 npx jest tests/redis.integration.test.js   # from server/, live Redis suite
npm run verify:distributed --workspace=server                         # two real processes, 40 checks
```

The integration tests create a disposable `krikbuzz-test-*` database (set `MONGODB_TEST_URI` to use another server) and drop it afterwards. The live Redis suite is skipped unless it is enabled explicitly.

| Suite | Latest result |
| --- | --- |
| Server (serial run) | 191 passed, 3 skipped (the live Redis suite) |
| Live Redis integration | 3 of 3 passed |
| Client | 16 of 16 passed |
| Two-process distributed check | 40 of 40 passed (failover 12.8 s) |
| Production build | passes |

In a parallel Jest run on a 4-core machine, one MongoDB signup test can exceed Jest's default 5 s timeout. It performs about four bcrypt cost-12 hashes. It passes in serial runs and on its own. This is a test-timing issue, not a production defect.

The suites include two 50-client WebSocket load tests. They also cover predictions and chat (concurrency, exactly-once settlement, restart recovery, idempotency) and AI validation and fallbacks.

## AI Usage Log

AI coding tools were used throughout development to assist
with implementation, debugging, testing and documentation.
I directed the feature requirements, made technical decisions,
reviewed implementation results and manually verified the
application's functionality and deployment.

## Production verification

Run against the deployed frontend and backend from outside the hosting network on 25 December 2026. The temporary test accounts were deleted afterwards. Full records are in [DEPLOYMENT.md](DEPLOYMENT.md#0b-final-production-verification-25-december-2026).

| Check | Result |
| --- | --- |
| 50 concurrent WebSocket clients, 250 s | Clients split 24/26 across the two replicas, with one simulator leader throughout. 4,150 of 4,150 expected deliveries arrived: 0 missing, 0 duplicate, 0 out of order. |
| Delivery latency (corrected for clock offset) | Average 168 ms, P50 163 ms, P95 203 ms, P99 225 ms, max 382 ms. Median ball interval 3,001 ms. |
| Reconnect and replay | 10 clients offline for 15 s missed 62 deliveries. All 62 were replayed in order before any new ball, in 776 ms on average (954 ms max). |
| Always live | With no clients connected for 60 s, 23 balls were generated and stored, one every 3.0 s. |
| Leader failover (deployment restart) | A new leader took over with a higher fence after pauses of 15.1 s and 18.3 s. All clients replayed with no gaps. |
| Redis restart | No client disconnects; no missing or duplicate deliveries. |
| Cross-replica consistency | The chat limit was enforced exactly once across replicas (5 accepted, 3 limited). Concurrent duplicate predictions returned 201, 409, 409. Ball history was contiguous, with no gaps. |
| API contract | 51 checks. 49 passed as written; the 2 failures were errors in the test script (the server's results were correct). A real prediction settled once with the correct points. |
| Browser | 21 of 21 focused checks passed (PWA, live scoreboard and commentary, Ask the Match, voice, offline scorecard and recovery). The layout review found no problems at 390, 768 and 1366 px in both themes. |
| Voice input | Verified manually with a real microphone. |
| Security | HTTP redirects to HTTPS. HSTS and `nosniff` are set and `X-Powered-By` is absent. Foreign origins get 403 (CORS and WebSocket). Tampered and `alg=none` tokens get 401. Responses contain no stack traces. A secret scan of the repository, its history, the live bundle, API responses and logs found no credentials. |

## Known limitations

- **AI commentary coverage (M6a): partial.**
  - The free Groq quota (10 requests a minute, 100 a day) covers about 0.2% of deliveries; in production, 46 of about 22,000 balls had Groq commentary.
  - Every other ball shows labelled deterministic commentary.
  - When the daily quota is exhausted, chat moderation fails closed and chat posts return 503 until the quota resets.
  - Grounding checks verify facts and numbers, but cannot prove every phrase is semantically correct.
- **Simulated data:** one demo match (India vs Australia) with a simplified outcome model (about an 18% wicket chance per ball). Byes, leg byes, run-outs, lbw and stumpings are supported by the scorecard but never generated. There is no real-world data feed.
- **Failover window:** no deliveries are produced for about 13–18 s after the leader stops unexpectedly. A graceful stop releases the lease immediately.
- **Not tested in production:** killing a single replica (the hosting platform offers no per-replica kill). This case is covered locally by the two-process check. The Ask and authentication limits were verified locally only, so as not to spend AI quota or lock out the test IP.
- **Per-process metrics:** the admin operations page reports only the replica serving the request.
- **Journal retention:** realtime events are kept for 7 days. Older history is recovered from stored balls.
- **Read aloud:** checked automatically (the answer is passed to `speechSynthesis`). There is no separate Stop control.
- **Push delivery:** exactly-once delivery cannot be guaranteed if a process fails just after the push service accepts a notification.
- **Dependencies:** `npm audit --omit=dev` reports 4 moderate advisories in build-time tooling (`vite-plugin-pwa` → `workbox-build` → `glob`/`minimatch`). None of this code ships to browsers or the server.
- **Scale:** verified with 2 replicas and 50 concurrent clients. For the work needed at 100,000 fans, see [ARCHITECTURE.md](ARCHITECTURE.md#14-scaling-bottlenecks-at-100000-concurrent-fans).
- **Hosting:** The application is deployed using cloud hosting services and is subject to provider resource limits.
