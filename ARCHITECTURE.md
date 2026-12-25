# Krikbuzz Live — Architecture

This document describes how Krikbuzz Live is built, as implemented in this repository. For setup and the API reference see [README.md](README.md); for hosting see [DEPLOYMENT.md](DEPLOYMENT.md).

## Contents

1. [System overview](#1-system-overview)
2. [Backend process](#2-backend-process)
3. [Data model](#3-data-model)
4. [Always-live simulator and persistent scoring](#4-always-live-simulator-and-persistent-scoring)
5. [Realtime pipeline and WebSocket fan-out](#5-realtime-pipeline-and-websocket-fan-out)
6. [Reconnect and replay](#6-reconnect-and-replay)
7. [Redis coordination](#7-redis-coordination)
8. [Predictions and leaderboard](#8-predictions-and-leaderboard)
9. [Fan chat and moderation](#9-fan-chat-and-moderation)
10. [AI features and guardrails](#10-ai-features-and-guardrails)
11. [Wicket push notifications](#11-wicket-push-notifications)
12. [Frontend, PWA and offline mode](#12-frontend-pwa-and-offline-mode)
13. [Security](#13-security)
14. [Scaling bottlenecks at 100,000 concurrent fans](#14-scaling-bottlenecks-at-100000-concurrent-fans)

## 1. System overview

```mermaid
flowchart LR
  subgraph Client["Browser"]
    UI["React PWA<br/>(zustand, Recharts)"]
    SW["Service worker<br/>(app shell)"]
    IDB[("IndexedDB<br/>saved scorecards")]
    UI --- SW
    UI --- IDB
  end

  VERCEL["Vercel<br/>static hosting"] -- "HTML / JS / CSS" --> UI

  subgraph Railway["Railway (private network)"]
    LB{{"Railway edge<br/>HTTPS + WSS"}}
    subgraph R1["Backend replica A"]
      A1["Express REST"]
      W1["WebSocket server"]
      S1["Simulator<br/>(leader)"]
    end
    subgraph R2["Backend replica B"]
      A2["Express REST"]
      W2["WebSocket server"]
      S2["Simulator<br/>(follower)"]
    end
    REDIS[("Redis<br/>lease · locks · limits<br/>AI budget · Pub/Sub")]
    LB --> A1 & W1 & A2 & W2
    R1 <--> REDIS
    R2 <--> REDIS
  end

  UI -- "HTTPS /api" --> LB
  UI -- "WSS /ws" --> LB
  R1 & R2 --> MONGO[("MongoDB Atlas")]
  R1 & R2 --> GROQ["Groq API<br/>(server-side only)"]
  R1 & R2 --> PUSH["Browser push services<br/>(VAPID)"]
```

- **Frontend:** a React single-page application served by Vercel. It talks to the backend over HTTPS (REST) and WSS (WebSocket). Its only build-time setting is the backend URL.
- **Backend:** one Node.js codebase (Express, `ws`) running as two replicas. Each replica serves REST and WebSocket traffic. Only the replica holding the Redis lease runs the simulator.
- **MongoDB Atlas** is the source of truth: match state, deliveries, the event journal, users, predictions, chat, AI output and push data.
- **Redis** runs on the hosting provider's private network with no public endpoint. It provides coordination (leadership, locks, rate limits, AI budget) and cross-replica event fan-out (Pub/Sub). Nothing durable is kept only in Redis.
- **Runtime modes:** `RUNTIME_MODE=distributed` (production) or `single-instance` (exactly one process, no Redis, used for local development).

## 2. Backend process

| Module | Responsibility |
| --- | --- |
| `server/src/config/env.js` | Validates every setting with zod before anything starts. In production it rejects wildcard or non-HTTPS origins, the example JWT secret, and a non-TLS Redis URL (except a `*.railway.internal` host). |
| `server/src/app.js` | Express app: Helmet, CORS allow-list, 10 kB JSON limit, routes and the error handler. |
| `server/src/services/simulatorService.js`, `matchService.js`, `scoringService.js` | Generate deliveries, apply the scoring rules and commit them to MongoDB. |
| `server/src/services/simulatorLeadership.js` | Redis lease and MongoDB fence for the single simulator leader. |
| `server/src/services/realtimeEventBus.js` | Allocates `eventSeq`, writes the journal, sends to local clients and publishes to Redis. |
| `server/src/services/webSocketService.js` | WebSocket upgrade with origin check, per-client replay, de-duplication, heartbeat and slow-client protection. |
| `server/src/services/redisService.js`, `redisCoordinationService.js` | Redis connections (separate publisher and subscriber), Lua scripts for the lease, locks, rate limits and AI admission. |
| `server/src/services/aiService.js`, `aiBudget.js`, `aiContentService.js`, `commentaryService.js`, `inningsSummaryService.js`, `matchAssistantService.js`, `moderationService.js`, `chatModerationService.js` | Provider queue, budget and failover; commentary batches; innings summaries; grounded answers; chat moderation. |
| `server/src/services/predictionService.js` | Prediction window, settlement and leaderboard. |
| `server/src/services/pushNotificationService.js` | VAPID push jobs for wickets. |

Startup order: validate the configuration, connect MongoDB, then Redis (distributed mode), create the demo match if missing (never reset), build indexes, start push and the event bus, start the leadership loop and simulator, then listen. On `SIGTERM` the process closes WebSockets (code 1001), releases the lease, closes Redis, HTTP and MongoDB, and exits; exit is forced after 10 s.

## 3. Data model

```mermaid
erDiagram
  USER ||--o{ PREDICTION : makes
  USER ||--o{ CHAT_MESSAGE : posts
  USER ||--o{ PUSH_SUBSCRIPTION : registers
  MATCH ||--o{ BALL : "has (seq)"
  MATCH ||--o{ REALTIME_EVENT : "journals (eventSeq)"
  MATCH ||--o{ PREDICTION : "per over"
  MATCH ||--o{ CHAT_MESSAGE : "per match (messageSeq)"
  MATCH ||--o{ INNINGS_SUMMARY : "per innings"
  MATCH ||--o{ PUSH_NOTIFICATION_JOB : "per wicket"

  USER { string name  string email "unique"  string passwordHash "bcrypt, never selected"  string role "fan|admin" }
  MATCH { string matchId "unique"  int currentSeq  int eventSeq  int chatSeq  int matchCycle  int inningsIdentifier  int simulatorFence  string simulatorOwner  object liveState "score, batters, bowler, target" }
  BALL { string matchId  int seq "unique with matchId"  int eventSeq  int matchCycle  int innings  int over  int ball  int runs "includes extras"  int extras  bool isLegal  bool wicket  object scoreAfterBall  string commentary  string commentaryStatus "pending|ready|fallback"  string commentaryProvider }
  REALTIME_EVENT { string matchId  int eventSeq "unique with matchId"  string type  int ballSeq  object payload  date createdAt "TTL 7 days" }
  PREDICTION { objectId userId  string matchId  int matchCycle  int innings  int over  string bucket "0-5|6-10|11+"  string status "pending|settled|cancelled"  int actualRuns  int pointsAwarded }
  CHAT_MESSAGE { string matchId  objectId userId  string displayName  string text  string messageId  int messageSeq "unique with matchId"  string clientMessageId "unique per user"  string moderationProvider }
  INNINGS_SUMMARY { string matchId  int matchCycle  int innings "unique triple"  string status  string summary  array highlights "exactly three"  string provider }
  PUSH_SUBSCRIPTION { objectId userId  string matchId  string endpointHash "unique per user+match"  string endpoint  object keys }
  PUSH_NOTIFICATION_JOB { string matchId  int matchCycle  int seq "unique triple"  string status  array sentEndpointHashes  date expiresAt "TTL" }
```

| Collection | Key indexes | Retention |
| --- | --- | --- |
| `matches` | `matchId` unique | permanent |
| `balls` | `{matchId, seq}` unique | permanent (about 387 bytes a ball) |
| `realtimeevents` | `{matchId, eventSeq}` unique; TTL on `createdAt` | 7 days |
| `predictions` | `{userId, matchId, matchCycle, innings, over}` unique; `{matchId, status, matchCycle, innings, over}` | permanent |
| `chatmessages` | `{matchId, messageSeq}` unique; `{userId, clientMessageId}` unique (partial) | permanent |
| `inningssummaries` | `{matchId, matchCycle, innings}` unique | permanent |
| `pushsubscriptions` | `{userId, matchId, endpointHash}` unique | until unsubscribed or expired at the push service |
| `pushnotificationjobs` | `{matchId, matchCycle, seq}` unique; TTL on `expiresAt` | short-lived |
| `users` | `email` unique | permanent |

## 4. Always-live simulator and persistent scoring

- The demo match (India vs Australia, T20, clearly marked as simulated) plays one delivery about every 3 seconds, whether or not anyone is connected. That is about 28,800 deliveries a day.
- **Scoring rules:**
  - Wides and no-balls are illegal deliveries and do not count towards the six-ball over.
  - An innings ends after 120 legal balls, 10 wickets or a successful chase.
  - A new match cycle starts automatically after the second innings.
  - `runs` on a ball already includes its extras.
- **Commit path (fenced):** each delivery is committed with a conditional update on the match document. The update requires:
  - the leader's `simulatorFence` and `simulatorOwner`
  - the expected `currentSeq`

  The ball document is inserted under the unique `{matchId, seq}` index. A stale leader (paused, partitioned or replaced) therefore cannot write a ball, and two writers can never create the same sequence number.
- **Restart:** the next ball continues from the stored `currentSeq`. A new leader first re-broadcasts any committed ball that the previous leader had not yet journaled.
- **Admin trigger:** `POST /api/matches/:id/simulate` produces one extra delivery through the same fenced path. It is admin-only (401 without a token, 403 for fans) and returns 409 on a follower.

## 5. Realtime pipeline and WebSocket fan-out

Every public change becomes one journaled event with a match-wide `eventSeq`. Event types:
- `ball`
- `commentary_update`
- `innings_summary`
- `prediction_window`
- `prediction_settled`
- `leaderboard_update`
- `chat_message`

```mermaid
sequenceDiagram
  participant SIM as Simulator (leader replica)
  participant M as MongoDB
  participant BUS as Event bus (leader)
  participant WSA as WebSocket server A
  participant R as Redis Pub/Sub
  participant WSB as WebSocket server B
  participant C as Fans

  SIM->>M: fenced commit (match state + ball, seq N)
  SIM->>BUS: ball event
  BUS->>M: $inc Match.eventSeq → E
  BUS->>M: insert RealtimeEvent (E) · set Ball.eventSeq
  BUS->>WSA: broadcast(event E)
  WSA-->>C: send to every local client
  BUS->>R: PUBLISH once per event
  R-->>WSB: message
  WSB-->>C: send to every local client
```

- **One publish per event:** Redis traffic depends on the number of events, not the number of connected fans.
- **Ordering:** each instance publishes its own events one at a time, in journal order (a promise chain in `realtimeEventBus.broadcast`).
- **Client-side de-duplication:** each WebSocket client keeps a contiguous `eventSeq` watermark plus a bounded set of early arrivals. An event that arrives through both the local path and Redis, or out of order across instances, is delivered only once. Balls are also de-duplicated by `seq`.
- **Slow clients:** a socket with more than 1 MB of unsent data is closed with code 1013, so one slow consumer cannot grow the server's memory.
- **Heartbeat:** the server pings every 30 s and terminates sockets that did not answer the previous ping.
- **Measured in production on 25 December 2026:**
  - 50 clients split 24/26 across two replicas received 4,150 of 4,150 expected deliveries, with 0 missing, duplicate or out of order.
  - Latency from `generatedAt` to client arrival, corrected for clock offset: average 168 ms, P99 225 ms, max 382 ms.

## 6. Reconnect and replay

Contract: `wss://<backend-host>/ws?matchId=<id>&since=<seq>[&sinceEvent=<eventSeq>]`.

```mermaid
sequenceDiagram
  participant C as Client
  participant API as REST
  participant WS as WebSocket server (any replica)
  participant M as MongoDB

  Note over C: connection lost — backoff 0.5 s, 1 s, 2 s … max 30 s (+ jitter)
  C->>API: GET /matches/:id (snapshot) · GET /balls?since=lastSeq
  C->>API: re-read prediction window, own predictions, leaderboard, chat, commentary
  C->>WS: connect ?since=lastSeq&sinceEvent=lastEventSeq
  WS->>M: balls with seq > since (ascending)
  WS-->>C: replayed balls, in order
  WS->>M: journal events with eventSeq > max(sinceEvent, eventSeq of ball `since`)
  WS-->>C: replayed non-ball events
  Note over WS: live events that arrive during replay are buffered,<br/>then delivered after it (duplicates skipped)
  WS-->>C: live stream continues
```

- **Server:**
  - The server replays balls first, then journal events.
  - It never replays events older than the client's last ball. A first visit connects from the snapshot position rather than replaying the whole journal.
  - Live events are held in a per-client buffer until the replay ends.
- **Client (`client/src/hooks/useLiveMatch.js`):**
  - The client catches up over REST before reconnecting.
  - If a ball arrives with a gap in the sequence numbers, it closes the socket and reconnects to fill the gap.
  - It stores `lastSeq` and `lastEventSeq` in session storage.
- **Measured in production:**
  - 10 clients that were offline for 15 s recovered all 62 missed deliveries, in order, before any newer live ball. This took 776 ms on average (954 ms at most) after reconnecting.
  - Clients reconnected to either replica.

## 7. Redis coordination

| Key / channel (under `REDIS_KEY_PREFIX`) | Purpose | Lifetime |
| --- | --- | --- |
| simulator lease | `SET NX PX` lease; renewed and released by token-checked Lua scripts | 10 s, renewed every 3 s |
| `match-mutation:<matchId>` | Serialises deliveries, predictions and settlement across replicas | ≤ 20 s |
| rate-limit windows | Atomic Lua sliding window keyed by SHA-256 of the user or IP: chat 5 per 10 s per user, Ask the Match 10 per minute per IP, auth 30 per 15 minutes per IP | ≤ 15 minutes |
| AI admission and daily budget | Shared requests per minute, in-flight capacity and the provider's daily reserve | 60 s / 24 h |
| `<prefix>:realtime:v1` | Pub/Sub channel for cross-replica fan-out | — |

- **Leadership and failover:**
  - Every replica runs the leadership loop.
  - When the lease holder stops renewing (crash or Redis loss), the lease expires after `SIMULATOR_LEASE_MS`. A follower acquires it on its next poll, increments the MongoDB fence and continues from the last committed ball.
  - Measured locally with the leader killed: about 12.8–16 s. Measured in production with a full deployment restart: a new leader with a higher fence, and pauses of 15.1 s and 18.3 s.
  - A graceful stop releases the lease immediately.
- **Fails closed:**
  - If Redis is unreachable, no replica can hold the lease, so the simulator pauses rather than running twice.
  - Requests that need a shared limit return 503.
  - Events that cannot be published stay in the MongoDB journal and are replayed when the subscriber reconnects.
- **Measured in production:** a Redis restart (data reloaded from its volume) caused no client disconnects and no missing or duplicate deliveries.
- **Redis transport:**
  - TLS (`rediss://`) is required for any external Redis provider.
  - Plain `redis://` is accepted only for a `*.railway.internal` host, which is reachable only on the provider's encrypted private network.
  - The production Redis has no public domain and no TCP proxy.
- **Command volume:** about 140–160 commands a minute with two replicas, mostly lease upkeep, AI admission and about three publishes per ball. No command is issued per connected client.

## 8. Predictions and leaderboard

- **Window:**
  - Fans predict the runs in the *next* over in buckets `0-5`, `6-10` or `11+`.
  - The server derives the target over from the authoritative match state. An over that has started is refused (400), and the window moves on to the next over.
- **One prediction per fan per over:** enforced by the unique index `{userId, matchId, matchCycle, innings, over}`. A duplicate returns 409, including concurrent submissions across replicas.
- **Settlement:**
  - After the sixth legal ball of an over, the pending predictions for that over are settled from the persisted ball totals, including extras.
  - Points: correct bucket 10, adjacent bucket 3, otherwise 0.
  - Settlement changes only `pending` records, so it happens exactly once.
  - Predictions for an innings that ends early are cancelled.
  - Startup recovery settles or cancels anything left pending.
- **Leaderboard:**
  - Cumulative across match cycles by default (optionally filtered to one cycle): an aggregation over settled predictions, with ties broken by correct predictions, then accuracy, then name, then user ID.
  - A `leaderboard_update` with the top 100 rows is broadcast after each settlement.
  - Each fan's own row is returned by the REST endpoint even when outside the top 100.

## 9. Fan chat and moderation

1. Authenticated `POST /api/matches/:id/chat {text, clientMessageId?}`. Text is 1–500 characters and stored as plain text.
2. **Idempotency:** a repeated `clientMessageId` returns the stored message (200, `duplicate: true`). It is not stored, broadcast or rate-limited again.
3. **Rate limit:** 5 accepted messages per 10 s per user, shared across replicas (429 with `Retry-After`).
4. **Deterministic filter:** abusive terms, threats, hateful phrases, character repetition and repeated spam are rejected (422) without an AI call.
5. **AI moderation (Groq):** abusive or threatening content is rejected (422). If the provider is unavailable, times out or is over quota, the post is refused with 503 ("Chat moderation is temporarily unavailable"). It is never published unmoderated (fails closed).
6. **Accepted messages** get a match-wide `messageSeq` and are broadcast as `chat_message`. Public payloads contain no email or user ID.

## 10. AI features and guardrails

| Feature | Input given to the model | Validation | When unavailable |
| --- | --- | --- | --- |
| Ball commentary | Fact IDs and values from persisted deliveries (batched, one batch per match at a time) | JSON mode; one line per delivery; cited fact IDs must exist; numbers must match the facts | Persisted, labelled deterministic commentary ("Verified fallback") |
| Ask the Match | A server-built snapshot of the current match. The model never queries the database. | Prompt-injection patterns rejected (400). Score and player questions answered directly from data with no AI call (`source: match_data`). AI answers are checked against the facts; an answer that fails is refused (503) rather than shown. | 503 for AI-only questions; data questions still answered |
| Innings summary | Persisted scorecard facts for a completed innings | Exactly three highlights, all fact-checked | Labelled deterministic summary |
| Chat moderation | Message text only | Structured verdict | Fails closed (503) |

- **Keys stay on the server:** provider keys never reach the browser. `/api/health` never depends on the provider.
- **Priority** under contention: moderation, Ask the Match, summaries, commentary.
- **Budget:**
  - Background work (commentary, summaries) uses at most two thirds of `AI_REQUESTS_PER_MINUTE`.
  - Background work stops when the provider reports `AI_DAILY_RESERVE` requests or fewer remaining today, so the rest serves fans.
  - Admission is shared across replicas through Redis.
- **AI never affects scoring:** commentary is an independent update keyed by `seq` (`commentary_update`). Only the leader schedules background AI work. Results are written only while the record is still pending, so a duplicate or stale worker cannot overwrite them.
- **Labels:** the UI shows "AI-assisted" only for genuine provider output. Everything else is labelled as verified or standard.
- **Free-quota limitation:** the provider's free tier (100 requests a day) covers about 0.2% of deliveries. In production on 25 December 2026, 46 of about 22,000 balls had AI commentary. AI commentary for every delivery (M6a) is therefore **not** met.

## 11. Wicket push notifications

- **Subscribing:** the browser asks for notification permission only after the fan clicks **Enable**.
  - Subscriptions are stored per user and match, and endpoints are accepted only from allow-listed HTTPS push services.
  - The VAPID public key comes from an authenticated endpoint. The private key never leaves the server.
- **Jobs:** each wicket ball creates at most one job, enforced by the unique `{matchId, matchCycle, seq}` index.
  - Jobs are leased, sent in bounded batches, retried on transient errors, and record each endpoint they were sent to. Expired subscriptions are removed.
  - A notification `tag` collapses duplicates on the device.
  - Exactly-once delivery cannot be guaranteed if a process fails just after the push service accepts a message.

## 12. Frontend, PWA and offline mode

- **Stack:** React 18 with Vite, React Router, and zustand stores (auth and live match in session storage).
  - Routes are lazy-loaded, and the Analytics tab loads Recharts only when opened.
- **Match centre tabs:** Overview, Scorecard, Commentary, Analytics, Match Info, Predictions, Fan Arena, Leaderboard and Ask the Match.
  - The Commentary tab merges live deliveries and `commentary_update` events into its paged list without polling.
- **PWA:**
  - Manifest with 192 px, 512 px and maskable icons.
  - The Workbox service worker precaches the app shell and static assets only. It never caches API responses.
  - Updates need the user's confirmation.
- **Offline mode:**
  - A sanitized public scorecard for up to five matches is kept in IndexedDB. Older match cycles or lower sequence numbers never overwrite newer records.
  - When live data is unreachable, the page shows the saved scorecard labelled "Last known" and disables predictions, chat, Ask the Match and admin actions.
  - It leaves offline mode after a successful reload once the socket is live. This also covers the case where no browser `online` event fires.
- **Voice:** the Web Speech API fills the editable question box and never submits automatically. Read aloud uses `speechSynthesis`. Unsupported browsers and denied microphone permission show clear messages.

## 13. Security

- **Authentication:**
  - Passwords are hashed with bcrypt (cost 12) and the hash is never returned.
  - JWTs are signed with HMAC using a secret of at least 32 characters. Tampered or `alg=none` tokens are rejected.
  - Public signup always creates `fan`; any `role` in the body is ignored. Admins are created only by the seed script.
- **Authorization:** fans get 403 from the admin operations and simulate routes. Admin routes need a valid admin token.
- **Transport:**
  - HTTPS and WSS only, and HTTP redirects to HTTPS.
  - Helmet headers (HSTS, CSP, `nosniff`, frame options).
  - The frontend build fails unless the backend URL is HTTPS.
- **Origins:**
  - CORS allows only the configured frontend origins (403 otherwise).
  - WebSocket upgrades with a foreign `Origin` are refused with 403.
- **Input:**
  - zod validation on every body.
  - A 10 kB JSON limit.
  - Chat stored as plain text.
  - Prompt-injection filtering before any AI call.
- **Rate limits:** per user or IP, shared across replicas, and they fail closed.
- **Errors:** no stack traces or database messages in responses; errors of 500 and above return a generic message.
- **Secrets:**
  - Server environment only; `.env` files are gitignored and the `.env.example` files hold placeholders.
  - Only `VITE_API_URL` and the VAPID public key reach the browser.
  - Redis has no public endpoint.
- **Database:** a least-privilege MongoDB user (`readWrite` on the application database only), over TLS.
- **Dependency audit:** 4 moderate `npm audit` warnings remain in build-time tooling (`vite-plugin-pwa` → `workbox-build` → `glob`/`minimatch`). They are not shipped to browsers or the server.

## 14. Scaling bottlenecks at 100,000 concurrent fans

**Verified capacity:**
- Two replicas, 50 concurrent production WebSocket clients, one delivery every 3 seconds, and normal chat and prediction traffic.
- Everything below is an engineering analysis of the current code, not a measurement. Figures marked "estimate" are order-of-magnitude reasoning.

| # | Bottleneck at 100,000 fans | Where in the code | Why it limits scale | Mitigation |
| --- | --- | --- | --- | --- |
| 1 | **Sockets per replica** | `webSocketService.js` | Each Node.js process is single-threaded and holds every socket's buffers. In production, RSS grew by about 6 MB for 24–26 sockets per replica, too small a sample to extrapolate precisely. At 100,000 sockets the deployment needs many replicas, plus kernel and file-descriptor tuning. Two replicas are not enough. | Scale out horizontally (stateless replicas already work behind a random load balancer). Size replicas by measured sockets per GB. Consider a dedicated WebSocket gateway tier. |
| 2 | **JSON serialised again for every client** | `sendSafely` calls `JSON.stringify(delivery)` per client | With about 4–6 events per ball, each event is serialised once per connected client: about 100,000 serialisations per event across the fleet, at 20 balls a minute. | Serialise once per event and send the same string or buffer to all clients. Optionally use permessage-deflate. |
| 3 | **Single event publisher per instance, with 3 MongoDB writes per event** | `realtimeEventBus.broadcastNow`: `$inc` on the single `Match` document, `RealtimeEvent.create`, `Ball.updateOne`, in strict sequence | Every chat message is a journaled event. Throughput is bounded by sequential round trips and one hot document. Estimate: at 20–30 ms per write, a few dozen events a second per instance — far below what 100,000 chatting fans would produce. | Allocate `eventSeq` in Redis (`INCR`) or Redis Streams. Batch journal writes. Take chat out of the strict global journal and give it its own sequence and stream. Shard by match. |
| 4 | **Chat fan-out volume** | `chat_message` sent to every client | The limit of 5 messages per 10 s per user allows up to about 50,000 messages a second in theory. Broadcasting each to 100,000 sockets is far beyond any single cluster, and unreadable for fans. | Slow-mode per match, sampled or "top" chat, sharded chat rooms, server-side aggregation. |
| 5 | **AI moderation per chat message** | `moderateWithAI` on every accepted post | Any per-message AI call is impossible at this volume on free or modest quotas. Because moderation fails closed, chat would stop. | Deterministic filter first (already in place), then AI only for borderline messages or a sample. Batch moderation. Use a dedicated moderation model with a high quota. |
| 6 | **`prediction_settled` payload grows with predictors** | `matchService` broadcasts `settlements: settled.map(...)` to every client | One entry per settled prediction is sent to every client: with N predictors, about N × N bytes per over. | Broadcast only the over result (three bucket outcomes). Each fan reads their own result from REST or a per-user channel. |
| 7 | **Leaderboard recomputed in full** | `rankLeaderboard`: aggregation over all settled predictions plus `User.find` for every ranked user, after every over (about every 18 s) | The cost grows with total predictions and is paid on every over and every leaderboard request. | Incremental scores (`$inc` on a per-user score document, or a Redis sorted set), cached top-N, rank lookups from the sorted set. |
| 8 | **Reconnect storms** | Replay queries per connection (`balls` and `realtimeevents`) | A deploy or network blip makes all fans reconnect together, each running MongoDB queries. The client backoff (0.5 s to 30 s with 250 ms jitter) spreads this only partly. | Rolling deploys with draining. Wider jitter. Cache recent events in memory or Redis so replay of the last few minutes skips MongoDB. Admission control. |
| 9 | **MongoDB tier** | Atlas M0 in production | The shared tier limits connections, throughput and storage (512 MB; about 11 MB a day of ball history). | A dedicated cluster, read replicas for replay and leaderboards, archiving old deliveries. |
| 10 | **Redis single node** | Pub/Sub, locks, rate limits | Pub/Sub cost scales with events × replicas, not fans, so it is not the first limit. Rate-limit `EVAL`s scale with requests. A single node is a single point of failure. | Managed Redis with replication and failover. Separate the coordination and fan-out instances. |
| 11 | **Simulator failover pause** | Lease 10 s, poll 3 s | About 13–18 s with no deliveries after the leader dies. The pause is the same at any scale, but more fans notice it. | Shorter lease with faster renewal, or a standby that takes over as soon as the leader is lost. |
| 12 | **Per-process admin metrics** | `/api/admin/operations` | Metrics are per replica, with no fleet-wide view. | Export metrics to a central monitoring system. |

**Unchanged at any fan count:**
- One simulator leader.
- Fenced commits and unique sequence indexes.
- Replay by sequence number.
- Idempotent chat and predictions.
- Fail-closed behaviour.

These remain correct at higher scale. The limits above concern throughput and cost, not correctness.
