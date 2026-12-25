# Krikbuzz Live — Production Deployment Guide

This guide covers deploying the frontend to Vercel and the backend to an always-running Node.js host, using MongoDB Atlas, Redis (a private Railway Redis service in production; Upstash for the isolated local tests), Groq and Web Push (VAPID). Every setting below comes from this repository. Values in `<angle brackets>` are placeholders: replace them with your real values, and never commit them.

- Repository: `https://github.com/Shrishti-tech/Krikbuzz`
- Branch: `main`
- Node.js: `22.x` (pinned in `engines` in `package.json`, `client/package.json` and `server/package.json`)

## 0. Live production deployment (24 December 2026)

| | |
| --- | --- |
| Frontend | https://krikbuzz-live-chi-gilt.vercel.app (Vercel Hobby, project `krikbuzz-live`, root `client`, connected to GitHub `main`, so every push deploys) |
| Backend | https://backend-production-1b918b30.up.railway.app (Railway project `krikbuzz-live`, service `backend`, region Amsterdam `ams`, **2 replicas** since 25 December 2026; see section 0a) |
| Health | https://backend-production-1b918b30.up.railway.app/api/health returns `{"status":"ok"}` |
| WebSocket | `wss://backend-production-1b918b30.up.railway.app/ws?matchId=demo&since=0` (accepts only the frontend origin) |
| Database | MongoDB Atlas M0, project `Krikbuzz Live`, cluster `krikbuzz-live` (AWS Frankfurt `EU_CENTRAL_1`), database `krikbuzz`. The user `krikbuzz-app` has `readWrite@krikbuzz` only. Network access `0.0.0.0/0`, because Railway's free and trial plans have no static outbound IP. |
| Runtime | `RUNTIME_MODE=distributed` since 25 December 2026: two replicas, with a private Railway Redis service (section 0a). From 24 to 25 December it ran in `single-instance` mode. |
| AI | Groq free tier, `openai/gpt-oss-120b`. `AI_REQUESTS_PER_MINUTE=10`, `AI_DAILY_RESERVE=60` |
| Push | The existing VAPID key pair. `VAPID_SUBJECT` is the frontend URL. |

The backend also accepts optional Gemini, OpenRouter or OpenAI-compatible provider credentials. Provider keys remain server-only; configure `AI_PRIMARY_PROVIDER` and `AI_SECONDARY_PROVIDER` only when valid credentials have been added. No provider account, API key or paid plan is created by repository code.

**Configuration in use**
- The deploy settings are stored on the Railway service itself (set through the Railway API, so no `railway.json` or config-as-code file is involved, and the 2027-01-01 `railway.json` cutoff does not affect this deployment):
  - start command `npm start`; build command `echo Backend has no build step`
  - health check `/api/health`, 120 s timeout
  - restart policy `ON_FAILURE`, up to 10 retries. The server exits with code 0 only after a graceful `SIGTERM` shutdown, which Railway sends itself. Crashes and startup failures exit non-zero, so they restart automatically. A deploy with `railway up` resets the policy to `ON_FAILURE`, even if it was set to `ALWAYS` through the API beforehand.
  - no deployment overlap, 10 s draining
  - no build step, because the frontend is deployed on Vercel
- Backend variables were set with `railway variable set`, with secrets sent through `--stdin`:
  - `NODE_ENV`, `CLIENT_ORIGIN`, `RUNTIME_MODE`, `MONGODB_URI`, `JWT_SECRET`, `JWT_EXPIRES_IN`, `INSTANCE_ID`
  - `AI_*`, `GROQ_API_KEY`, `GROQ_MODEL`
  - `VAPID_*`
- The frontend's only variable is `VITE_API_URL=https://backend-production-1b918b30.up.railway.app/api`.
- The production admin was seeded with `railway run --service backend -- npm run seed:admin --workspace=server`. Its credentials are kept privately by the operator, not in this repository.

**Live verification (24 December 2026)**

Run against the deployed URLs from outside both platforms, in headless Microsoft Edge, with a QA fan account that was deleted afterwards. The results:

| Area | Result |
| --- | --- |
| Health, HTTPS | 200 `{"status":"ok"}` with a valid certificate. Plain HTTP redirects to HTTPS with a 301. |
| Routes | Direct navigation to `/`, `/login`, `/signup`, `/dashboard`, `/leaderboard`, `/matches/demo` and `/admin` all return 200. A missing asset returns 404. `sw.js` is served `no-store`. |
| Authentication | Signup and login through the live frontend; `/admin` works for the seeded admin; a fan is redirected to `/dashboard` |
| WebSocket | The browser connected to `wss://…/ws`. The score advanced about every 3 s and the sequence stayed contiguous. A foreign `Origin` got 403. |
| Reconnection | Offline, then online: the client caught up to the server sequence (476 vs 476) with no gaps |
| Match centre | All nine tabs render |
| Predictions | Submitted in the UI and stored |
| Chat | A benign message was approved by Groq moderation and stored (`moderationProvider=groq`). A threatening message was rejected with 422 and never stored. |
| Ask the Match | Answered and labelled "AI answer · grounded in match data" |
| AI commentary | 30 balls came from Groq (`groq/ready`); the rest are labelled deterministic fallbacks once the budget reserve is reached |
| Innings summaries | Generated. The latest is a labelled deterministic fallback, because the daily Groq budget had dropped below the reserve. |
| PWA | Manifest served; service worker active over HTTPS |
| Offline scorecard | After going offline and reloading, the shell loads from the service worker and shows the saved scorecard, labelled "Last updated" |
| Wicket push | Subscribed in Edge (Windows push service). A real wicket (ball 413) was accepted by the push service and shown by the service worker as "Wicket at Krikbuzz Live". |
| Voice | Voice input and Read aloud buttons are present, and the browser speech APIs are available. This is a UI-level check; no microphone was used. |
| Security | No page errors and no `http:` or `ws:` requests. No stack traces in responses. |

**Production issues found and fixed during deployment**
- **Sessions ended on network errors.** The session check at startup logged fans out on any failure, so a reload while offline or during a redeploy ended the session and hid the offline scorecard. Only 401 or 403 now end a session.
- **Push from real browsers was rejected.** The server schema refused `PushSubscription.toJSON()`, because browsers include `expirationTime`. So no real browser could enable push.
- **Edge push endpoints were not allowed.** Edge on Windows uses `*.notify.windows.com`, which was missing from the push endpoint allow-list.
- **The Vercel CLI broke `.gitignore`.** It appended `.env*`, which would have ignored the `.env.example` templates. The rule was removed.

**Measured resource use and cost**
- **Railway (first hour):** CPU averaged 0.02 vCPU. The Node process used about 140 MB of memory (RSS), peaking at 494 MB during deploys, when old and new containers briefly overlap. Network traffic was well under 2 MB.
- **Estimated Railway usage:** $2–3 a month, using Railway's rates of $10 per GB of memory a month and $20 per vCPU a month. That is within the $5 monthly credit.
- **Actual spend so far:** $0. Railway trial credit used: $0.0013. Vercel Hobby, Atlas M0 and Groq free cost $0. Redis is not used.

**Operator actions and limits**
1. **Railway trial.** The workspace is on Railway's 30-day trial, created on 24 December 2026, with a $5 credit and no card. When the trial ends or the credit runs out, Railway stops the deployment. Before about 23 January 2027, choose the **Free** plan ($0, $5 a month of credit) or Hobby ($5 a month) in the Railway dashboard, then redeploy.
   - On Free, services sleep after 5–10 minutes with no outbound traffic. The simulator writes to MongoDB every 3 seconds, which Railway counts as outbound traffic, so it should stay awake. Free also limits a service to 0.5 GB of RAM and **1 replica**, so distributed mode with 2 replicas needs Hobby after the trial (section 0a).
2. **GitHub auto-deploy for the backend (optional).** Railway can't see the repository until you install the Railway GitHub app with access to `Shrishti-tech/Krikbuzz` (https://github.com/apps/railway-app/installations/new). Then run `railway service source connect --repo Shrishti-tech/Krikbuzz --branch main --service backend`. Until then, redeploy the backend from a clean checkout with `railway up --ci --service backend`.
3. **Railway configuration.** Done: the settings above now live on the service, and `railway.json` was removed from the repository. Change them in the service settings in the Railway dashboard. Even if two deployments ever overlapped, each ball is committed only when the stored sequence matches (`MATCH_STATE_CONFLICT` otherwise), and `{matchId, seq}` is a unique index, so a second simulator cannot write duplicate balls.
4. **Groq quota.** The free quota (reported as 10 requests a minute and 100 a day) gives about 30–40 AI commentary requests a day. Each request usually covers one or two deliveries, which is well under 1% of the roughly 28,800 deliveries a day. No secondary AI provider is configured, so failover is not active in production. Background work is limited to two thirds of each minute, with one slot kept for innings summaries. Commentary stops when 60 daily requests remain, summaries when 30 remain, and the rest are kept for moderation and Ask the Match. After that, commentary and summaries use labelled fallbacks. If the daily quota runs out completely, chat returns 503 until it resets. Continuous AI commentary on every ball needs paid capacity (section 6), which is not enabled.
5. **Storage.** Atlas M0 (512 MB) grows by about 11 MB a day from ball history (section 4).
6. **Region.** The backend runs in Amsterdam and the database in Frankfurt. Railway chooses the region on the free and trial plans.

## 0a. Distributed production mode (25 December 2026)

Since 25 December 2026 the backend runs as **two replicas in distributed mode**, coordinated through a private Railway Redis service in the same project. The public URLs did not change.

**Setup**
| | |
| --- | --- |
| Redis | Railway service `Redis` (image `redis:8.2`, 500 MB volume at `/data`, password set). It has no public domain and no TCP proxy, so it can be reached only on Railway's private network (`redis.railway.internal`, encrypted WireGuard between services). |
| Backend | `multiRegionConfig: { ams: { numReplicas: 2 } }`. Railway spreads incoming connections randomly across replicas, with no sticky sessions. |
| Variables | `RUNTIME_MODE=distributed`, `REDIS_URL=${{Redis.REDIS_URL}}` (a Railway reference variable, so the password is never copied), `REDIS_KEY_PREFIX=krikbuzz-prod`, `INSTANCE_ID=railway-ams`. Each replica appends its own `RAILWAY_REPLICA_ID`, giving IDs such as `railway-ams-bb0ca775-c42`. MongoDB, JWT, AI and VAPID settings are unchanged and shared. |
| TLS rule | `REDIS_URL` must use `rediss://`. The only exception is plain `redis://` to a `*.railway.internal` host, which never leaves the private network. Look-alike hosts such as `redis.railway.internal.example.com` are rejected. |

**Why Railway Redis and not Upstash or Redis Cloud**
- Distributed mode uses about 156 Redis commands a minute with 2 replicas (measured in production; see below), which is about 6.7 million a month.
- The Upstash free plan allows 500K a month, enough for about 2 days. Its pay-as-you-go plan would cost about $13 a month.
- Redis Cloud's free plan has no TLS, so it is excluded.
- Railway Redis has no command quota. It is billed only for its memory and CPU, about $0.40 a month at the measured 34 MB and 0.003 vCPU.

**How the switch was made (no uncoordinated simulators)**
1. The new code was deployed first, still in single-instance mode. The old code would have rejected the private-network URL.
2. The distributed variables were set with `--skip-deploys`.
3. The replica count was set to 2.
4. A single `railway up` replaced the single instance (deployment overlap 0) with two distributed replicas.
5. Exactly one replica took the Redis lease, with fence 2. A replica that loses the lease cannot commit a ball: MongoDB fencing, commits conditional on `currentSeq`, and the unique `{matchId, seq}` index all prevent it. The switch paused ball generation for 14.2 s.

**Production verification (25 December 2026, run from outside Railway)**
| Check | Result |
| --- | --- |
| Two instances, one leader | Both replica IDs seen through `/api/admin/operations`, with exactly one `leader=true` in every sample |
| Clients on different instances | 10 clients: 5 on each replica (8/2 in another run, 5/3 in the chat check) |
| Cross-instance delivery | 10 clients for 60 s: 210 deliveries, 0 missing, 0 duplicate, 0 out of order. Arrival spread between clients on different replicas: average 16 ms, max 42 ms. |
| Latency | From the ball's `generatedAt` to arrival at a client outside Railway: average 247 ms, P95 277 ms, max 278 ms. This includes internet transit and any clock offset between the two machines. |
| Controlled failover | A Railway deployment restart (both replicas restarted, with 10 clients connected). Leadership moved from fence 3 to fence 4, and the longest pause in ball generation was 18.3 s (the first run: 15.1 s, fence 2 to 3). All 10 clients reconnected and replayed. Each received every ball 20345–20390: 0 missing, 0 duplicate, 0 out of order. Railway has no API to restart one replica, and per-replica SSH needs an SSH key on the account, so a single-leader kill was verified only locally (12.8 s, see `npm run verify:distributed`). |
| Redis outage | The Redis service was restarted with 8 clients connected. It reloaded its keys from the volume, both replicas reconnected on their own, and the leader kept fence 4. There were no client disconnects and 0 missing, duplicate or out-of-order deliveries. One ball was delayed by 5.4 s. |
| Shared chat limit | 8 concurrent posts spread across both replicas: exactly 5 accepted by the limiter, 3 got 429. These posts were rejected by the built-in rules, so no AI request was made. |
| Chat | One message (moderated by Groq): received exactly once by all 8 clients on both replicas. Three retries with the same `clientMessageId` were deduplicated (200). History was consistent on every request. |
| Predictions | 3 concurrent identical submissions: 1 accepted (201), 2 rejected (409). Consistent on every read. |
| Data integrity | 20,399 balls with no gaps and no duplicate seqs. 61,600 journal events with no duplicate eventSeq. One innings summary per innings. |
| Test data | One temporary `qa-dist-*@example.test` account, with its 1 chat message and 1 prediction, was deleted afterwards. Production users: 2, as before. |

Ask the Match (10 a minute) and the authentication limit (30 per 15 minutes) share Redis in the same way. They were verified only locally, with a mocked AI provider (`npm run verify:distributed`, 40/40 checks). Testing them in production would have used real Groq quota or locked the IP out for 15 minutes.

**Redis command consumption (production, 2 replicas)**
| Source | Commands a minute |
| --- | --- |
| Event publishing (about 3 events a ball: the ball, its commentary update, and related events) | about 60 |
| AI admission, release and daily-budget scripts | about 40 |
| Leader lease renewal | about 20 |
| Lease and acquire attempts (both replicas) | about 40 |
| **Total** | **about 156 a minute: about 9.4K an hour, 225K a day, 6.7M a month** |

Each delivery causes about 5–6 commands. The rest is background coordination that runs whether or not balls are being delivered. On Railway Redis the number of commands has no effect on cost, so the command paths were not changed this late in the project. The simulator still produces one ball every 3 s.

**Resource use and cost with 2 replicas**
- **Backend (both replicas together):** about 0.54 GB of memory (peak 0.79 GB during the deploy) and 0.07 vCPU. Each Node process uses about 116–121 MB RSS.
- **Redis:** about 34 MB of memory and 0.003 vCPU.
- **Estimated cost:** about $0.24 a day (about $7 a month) at Railway's rates. It is still covered by the trial credit: about $0.09 of the $5 had been used by 25 December.
- **The credit will not last the full 30 days at this rate.** At about $0.24 a day, the remaining credit runs out around 13–14 January 2027, before the trial ends on about 23 January.
- **After the trial**, the Free plan allows only 1 replica per service (and 0.5 GB of RAM). Keeping 2 replicas needs Hobby ($5 a month, including $5 of usage). That is a paid decision for the operator and is not enabled.

**Rollback to single-instance mode (about 1 minute)**
```sh
railway variable set RUNTIME_MODE=single-instance --service backend --skip-deploys
railway api 'mutation { serviceInstanceUpdate(serviceId:"<backend service id>", environmentId:"<environment id>", input:{ multiRegionConfig: { ams: { numReplicas: 1 } } }) }'
railway up --ci --service backend
```
`REDIS_URL` can stay set, because single-instance mode ignores Redis. The `Redis` service can then be removed in the dashboard to stop its (small) cost.

## 0b. Final production verification (25 December 2026)

Run from outside Railway against https://krikbuzz-live-chi-gilt.vercel.app and https://backend-production-1b918b30.up.railway.app.

**Deployed architecture at verification time**
- **Vercel** serves the frontend.
- **Railway** runs the `backend` service with 2 replicas, `railway-ams-bb0ca775-c42` (leader, fence 4) and `railway-ams-efdad1b6-e78`, in `RUNTIME_MODE=distributed`. A private Railway `Redis` service on `redis.railway.internal` has no domain and no TCP proxy.
- **MongoDB Atlas** M0 holds the data.
- **Groq** free tier provides the AI features.

### 50-client WebSocket load test (M3)
Contract: `wss://…/ws?matchId=demo&since=<seq>`. Window: 09:10:08–09:14:18 UTC.

| Measure | Result |
| --- | --- |
| Connected clients | 50 of 50 (open time: average 979 ms, max 1,516 ms, including the TLS handshake from India to Amsterdam) |
| Clients per instance | 24 on `efdad1b6`, 26 on `bb0ca775` (stable across 24 samples) |
| Duration | 250 s |
| Simulator leaders | 1 (`bb0ca775`, fence 4) in all 28 samples; match `simulatorOwner` unchanged |
| Unique balls | 83 (seq 20695–20777), contiguous in MongoDB |
| Ball interval | median 3,001 ms, P95 3,009 ms, max 3,050 ms |
| Expected / actual deliveries | 4,150 / 4,150 |
| Missing / duplicate / out of order | 0 / 0 / 0 |
| Latency (generatedAt to arrival), corrected | average 167.5 ms, P50 163, P95 203, P99 225, max 382 ms (n = 4,075 live deliveries) |
| Latency, raw | average 229.5 ms, P50 225, P95 265, P99 287, max 444 ms |
| Deliveries over 1 s | 0 |
| Arrival spread across all clients for one ball | average 44 ms, P95 76 ms, max 202 ms |
| Memory | RSS 116–117 MB before, 122–124 MB at peak per replica (heap 39 → 45 MB) |
| Redis commands | 582 in 251 s from both replicas (about 139 a minute) |
| Railway credit | about $0.005 for the 28-minute verification window |

**Measurement uncertainty.** Latency compares the server's `generatedAt` with the client's arrival time. The client clock was measured against `time.cloudflare.com` (NTP) and found to be 60–74 ms ahead (median 62 ms). The corrected figures subtract 62 ms, so they are accurate to roughly ±15 ms plus any offset of Railway's clock, which is assumed to be NTP-synchronised. The figures include internet transit from the test machine (India) to Amsterdam. They are ball-delivery times, not WebSocket ping times. The cross-client spread does not depend on either clock.

### Reconnection and replay
- 10 clients (spread across both replicas) closed their sockets for 15 s and reconnected with `since=<last received seq>`.
- They missed 62 deliveries in total (5–7 each) and **recovered all 62**, in order, before any newer live ball. There were no duplicates.
- Time from reconnect to the last missed ball: average 776 ms, P50 663 ms, max 954 ms. After reconnecting the clients were split 26/23.

### Always-live simulator
- With all test clients closed and 0 WebSocket clients on either replica for 60 s, 23 balls were generated and persisted, at a median interval of 3,000 ms (max 3,014 ms). There was 1 leader throughout.
- 5 clients then reconnected from their last seq. Each received all 24 balls generated since, with 0 missing, in order.

### API contract (production)
| Endpoint | Verified |
| --- | --- |
| `GET /api/health` | 200, body exactly `{"status":"ok"}` |
| `POST /api/auth/signup` `{email,password,name}` | 201 `{token, user{id,name,email,role,createdAt}}`. A supplied `role: "admin"` is ignored (role is `fan`). Invalid input → 400, duplicate email → 409. There is no password or hash in the response, and the password is stored as bcrypt with cost 12. |
| `POST /api/auth/login` `{email,password}` | 200 `{token,user}`. A wrong password gets 401 with a generic message. |
| Bearer authentication | `/api/auth/me` returns 200 with a token and 401 without one. A tampered payload or an `alg=none` token gets 401. |
| `GET /api/matches` | 200, includes `demo` |
| `GET /api/matches/:id/balls?since=<seq>` | 200 `{balls:[…]}`. Balls are strictly after `since`, ascending and contiguous, with every required field. A future `since` returns `[]`. A missing or invalid `since` gets 400, an unknown match 404. |
| `POST /api/matches/:id/predictions` `{innings,over,bucket}` | 201 pending. Errors: no token → 401, invalid bucket → 400, wrong innings → 400, duplicate → 409, an over that has started → 400. |
| `GET /api/matches/:id/leaderboard` | 200 `{leaderboard[], currentUser}` with no email. It showed the settled prediction (3 points). |
| `POST /api/matches/:id/chat` `{text}` | 201, moderated by Groq and delivered over WebSocket. Errors: no token → 401, empty or over-long → 400. The built-in rules reject abuse with 422 (`abusive_language`); Groq rejects a threat with 422 (`threatening_content`). Rejected messages are neither stored nor broadcast. |
| `POST /api/matches/:id/ask` `{question}` | 200 `{answer, source, …}`. A score question is answered from match data. Prompt injection gets 400 with no AI call. A grounded Groq answer declined what the data does not establish. An off-topic question failed fact validation and got 503 ("could not safely answer"); nothing was invented. |
| `POST /api/matches/:id/simulate` | 401 without a token, 403 for a fan. It was not run as admin on production, to avoid advancing the live match; the admin path passes in the local distributed test (201 on the leader, 409 on a follower). |

**Predictions:**
- One real prediction (over 4, bucket 6–10) settled exactly once: `actualRuns` 15, so bucket 11+, adjacent, so 3 points, which is correct.
- The unique index `{userId, matchId, matchCycle, innings, over}` holds, with 0 duplicates in production.
- The 10/3/0 scoring scenarios and cross-instance consistency are also covered by the local suites and by Part 2 (3 concurrent submissions → 201, 409, 409).

**Chat rate limit:** 5 per 10 s, shared across replicas, verified in Part 2 (5 accepted, 3 limited out of 8 concurrent posts). When AI moderation is unavailable, chat returns 503 "Chat moderation is temporarily unavailable" (fail-closed). This is covered by the local tests and was not forced in production.

**AI use during verification:** 5 real Groq requests (2 chat moderations, 2 Ask, 1 earlier Ask). 18 of the 100 daily requests remained afterwards.

### Browser verification (Edge, headless)
- **Focused checks, 21 of 21 passed:**
  - PWA manifest (standalone, colours)
  - 192, 512 and maskable SVG icons served as `image/svg+xml`
  - service worker `activated`
  - Chromium installability errors: none
  - signup through the UI
  - live scoreboard and live Commentary tab with AI-assisted / Verified fallback labels
  - Ask the Match: editable question, answer from match data, read aloud passes the answer to `speechSynthesis` (a spy, no audio)
  - voice input paths
  - wicket-notification controls
  - offline: saved scorecard with an offline banner; prediction, chat and Ask controls disabled
  - back online: banner clears and live data resumes
  - no `http:`/`ws:` requests and no console errors
- **Voice input** used a mocked `SpeechRecognition`: a transcript reaches the editable field, permission denied shows "Voice input could not be completed. You can type your question instead.", and an unsupported browser shows "Voice input is not supported by this browser." **Real microphone input is not verified.**
- **Layout review, no problems:** landing, login, signup, dashboard, leaderboard and all 9 match tabs at 390, 768 and 1366 px in dark and light themes, plus admin at 390 and 1366 px. Checked for horizontal overflow, unnamed controls, unlabelled inputs, missing alt text and placeholder text. All 10 links work. No insecure requests and no console errors.
- **Defect found and fixed (`605a0ab`):** after the backend was briefly unavailable, or after a reload while offline, the match centre stayed in "Last known" offline mode with actions disabled, even once the socket was Live again. Clearing offline mode depended on a browser `online` event, which does not fire in those cases. The page now reloads the match once the socket is Live. In the diagnostic run the banner stayed for more than 80 s before the fix and cleared at +12 s after it (about 1 s after Live).
- **Wicket push:** genuine delivery was verified on 24 December (ball 413, shown by the service worker). In production there is 0 duplicate jobs per wicket, every job maps to a wicket ball, and no job lists the same endpoint twice. The unique `{matchId, matchCycle, seq}` index holds. Only the VAPID public key reaches the client.

### Security
- **Transport:** HTTP redirects to HTTPS (301), with HSTS and `nosniff`, and no `X-Powered-By` header.
- **CORS:** only the frontend origin is allowed. A preflight from a foreign origin gets no `Access-Control-Allow-Origin`.
- **WebSocket:** a foreign `Origin` is refused with 403.
- **Errors:** malformed JSON gets 400 and unknown routes 404, with no stack traces or internals. Stack traces appear only in server logs.
- **Roles:** fans get 403 from `/simulate` and `/admin/operations`.
- **Secrets:** no secrets in tracked files or in Git history (patterns: Groq keys, MongoDB/Redis URLs with passwords, private keys). The only tracked env files are the `.env.example` templates. The live JS bundle contains only the HTTPS backend URL and no secrets.
- **Redis:** it has no service domain and no TCP proxy, so it is reachable only from the project's private network.
- **Dependencies:** `npm audit --omit=dev` reports 4 moderate warnings, all in the build-time chain `vite-plugin-pwa` → `workbox-build` → `glob`/`minimatch`. None of this ships to browsers or the server. The suggested fix is a breaking `vite-plugin-pwa` change, so it was not applied. The full audit, which includes dev tools, reports 20 moderate warnings, all of them in build and test tooling.

### Tests (25 December 2026)
| Suite | Result |
| --- | --- |
| Server, serial (`jest --runInBand`) | 191 passed, 3 skipped, 0 failed |
| Server, parallel (default Jest workers) | 190 passed, 1 failed, 3 skipped. The MongoDB signup test exceeded the default 5 s timeout: it runs about 4 `bcryptjs` cost-12 operations (822 ms each when idle) plus Atlas round trips while 4 workers share 4 cores. It passes serially and on its own, so this is a timing issue in the test environment, not a production defect. The WebSocket load test that failed in an earlier parallel run passed this time. |
| Live Redis integration (`REDIS_INTEGRATION_TESTS=1`, isolated prefix) | 3 of 3 |
| Client (`node --test`) | 16 of 16 |
| Production build | passes |

### Hosting and credit (09:38 UTC)
- **Health:**
  - both replicas healthy: MongoDB connected, Redis ready
  - exactly one leader
  - Redis deployment: SUCCESS
  - Vercel: Ready (Production)
- **Railway credit:**
  - **Used:** $0.0965.
  - **Remaining:** $4.9035 of $5, with the account still on trial.
  - **Rate:** about $0.25 a day (measured over 28 minutes that included the load test; about $0.24 a day when idle). Most of it is backend memory, about 0.54 GB across both replicas.
  - **Credit runs out:** about **14 January 2027**, before the trial ends on about 23 January 2027.
- **Out-of-pocket spending:** $0.
- **Rollback:** the procedure in section 0a is unchanged. It was not used.

### Manual verification and final checks (25 December 2026)
| Item | Result |
| --- | --- |
| Real microphone, voice Ask the Match | **PASS**, by the project owner in desktop Chrome/Edge on the production site. **Speak** asked for microphone access. "Who is the top scorer in the current match?" appeared in the question box without being sent, the text could be edited, and **Ask** returned a "Verified match data" answer (no AI request). |
| Read aloud | Automated check passed: the answer text is passed to `speechSynthesis`. Spoken audio awaits the owner's confirmation. There is no separate Stop control: speech is cancelled when the tab is left, and pressing **Read aloud** again restarts it. |
| Old Redis Cloud database | **Removed** by the project owner in the Redis Cloud console. Nothing referenced it: production uses `redis.railway.internal`, the local tests use Upstash, and there are no Redis Cloud hosts in the repository, its history, the docs or the deployments. After the deletion, both replicas, Redis, MongoDB and the simulator were healthy, with no restarts. |
| Admin credentials | Saved by the owner in a password manager. The plaintext file on the operator's desktop is deleted only with the owner's authorization. The password did not appear in the repository, history, bundle, logs or test outputs, so it was not rotated. |
| Secret scan | The production Groq key, JWT secret, MongoDB URL and password, Redis URL and password, VAPID private key, the Railway CLI token and the admin password were checked by exact value, without printing them. Places checked: Git history, tracked files, docs, the live frontend bundle, public API responses, the last 500 lines of the Railway logs, and test outputs. **None found.** The only pattern matches were a password-less `127.0.0.1` development URL and a deliberately fake password in a test. |
| AI commentary coverage (M6a) | **PARTIAL:** 46 of 21,992 deliveries (about **0.2%**) have Groq commentary on the free quota (100 requests a day, commentary stops when 60 remain). Every other delivery carries clearly labelled deterministic commentary. |
| Hosting | Railway trial: $4.90 of $5 credit left on 25 December (about $0.24 a day), so it runs out around **14 January 2027**, before the trial ends on about 23 January. Keeping 2 replicas afterwards needs Hobby ($5 a month, owner approval). Otherwise use the single-instance rollback in section 0a. Vercel Hobby, Atlas M0 and Groq free cost $0. |
| Phone installation | Not tried. Chromium reports the app installable, with no installability errors. |

## 1. Architecture

```
Browser (HTTPS) ──REST──▶ https://<backend-host>/api/...
               └──WSS───▶ wss://<backend-host>/ws?matchId=...&since=...
Vercel (static SPA + service worker)     Always-on Node.js backend (Express + ws + simulator)
                                                 │            │             │
                                         MongoDB Atlas   Upstash Redis   Groq API / Web Push
                                                          (distributed mode only)
```

The backend serves REST and WebSocket on the same port. The match simulator runs inside the backend process and plays a delivery about every 3 seconds, which is about 20 a minute or 28,800 a day. It must therefore run as a persistent process, never as a serverless function, and the host must never sleep on inactivity.

## 2. Frontend on Vercel

| Setting | Value |
| --- | --- |
| Framework preset | Vite |
| Root Directory | `client` |
| Include files outside the root directory | Enabled (Vercel default). This is required because npm workspaces use the root `package-lock.json`. |
| Install Command | `npm ci` |
| Build Command | `npm run build` |
| Output Directory | `dist` |
| Node.js version | 22.x |
| Environment variable | `VITE_API_URL=https://<backend-host>/api` (Production, and Preview if used) |

These values are also in [client/vercel.json](client/vercel.json), so the dashboard defaults can stay as detected.

**`VITE_API_URL`**
- It is the only frontend variable. It is baked in at build time, so changing it needs a redeploy.
- The WebSocket URL is derived from it: `https://<backend-host>/api` becomes `wss://<backend-host>/ws`.
- On Vercel the build fails if `VITE_API_URL` is missing. It also fails if the value is not `https://`, unless it points at localhost. This stops an HTTPS page from making insecure HTTP or WS calls.
- Only `VITE_` variables reach the browser. Never put secrets in them.

**SPA routing (`client/vercel.json`)**
- Vercel serves real files first.
- Any other path except `assets/`, `icons/`, `sw.js`, `workbox-*`, `manifest.webmanifest` and `registerSW.js` is rewritten to `/index.html`.
- So direct navigation to `/`, `/login`, `/signup`, `/dashboard`, `/matches/demo`, `/leaderboard` and `/admin` works, and a missing asset returns 404 rather than HTML.

**Caching headers**
- `sw.js`: `no-cache, no-store, must-revalidate`, so service-worker updates reach users.
- `manifest.webmanifest` and `index.html`: `no-cache`.
- Hashed `assets/*`: cached for a year as immutable.

**PWA and push**
- These need HTTPS, which Vercel provides.
- The service worker precaches only the app shell. It never caches `/api/` responses.
- Clicking a notification opens `/matches/<matchId>` on the frontend's own origin.

## 3. Backend on an always-running host

| Setting | Value |
| --- | --- |
| Service type | Persistent web service with WebSocket support (not serverless, not scale-to-zero) |
| Root directory | Repository root (`.`) |
| Node.js version | 22.x |
| Install command | `npm ci --omit=dev --workspace=server` (installs only the backend's runtime dependencies; no Vite, Jest or nodemon) |
| Build command | None |
| Start command | `npm start` (runs `npm start --workspace=server`, which runs `node src/server.js`) |
| Health check path | `GET /api/health` returns `{"status":"ok"}` |
| Port | Uses the platform's `PORT` variable and listens on all interfaces |
| WebSocket path | `/ws` on the same host and port |
| Instances | Single-instance mode: exactly 1. Distributed mode: 1 or more (2 for a failover demonstration). |

**Suitable hosts**
- Any service that runs a long-lived Node.js process with WebSocket upgrades and no idle sleep. Examples:
  - a paid always-on Render web service
  - Railway with serverless sleeping turned off
  - Fly.io with automatic stopping turned off
  - a small VM
- Free tiers that spin down on inactivity are **not suitable**: the live match would stop and WebSocket clients would disconnect.
- Choosing and paying for a host is your decision.

**Minimum resources**
- 1 always-on instance.
- At startup the process used about 40 MB of heap and 88 MB of memory overall (RSS), measured locally in single-instance mode. Long-running memory has not been measured.
- 512 MB of RAM gives comfortable headroom.

**Startup sequence**
1. The environment is validated first. An invalid value exits with one clear line, for example `Server startup failed: Error CHECK_CONFIGURATION Invalid environment configuration: CLIENT_ORIGIN: '*' is not allowed in production`. Credentials in connection errors are masked.
2. MongoDB connects.
3. Redis connects, in distributed mode only.
4. The demo match is created only if it is missing; existing data is never reset.
5. Indexes are initialised.
6. Push and the event bus start.
7. The simulator starts.

The readiness log line shows the instance, MongoDB, runtime mode, Redis (TLS), Groq, WebSocket and leader status.

**Graceful shutdown**
- On `SIGTERM` or `SIGINT` the backend:
  - closes WebSockets with code 1001 (clients reconnect and replay)
  - stops the simulator and releases its Redis lease, so another instance takes over at once
  - closes Redis, HTTP and MongoDB
  - exits with code 0
- If anything hangs, exit is forced after 10 seconds.

### Backend environment variables

Use [server/.env.example](server/.env.example) as the template.

| Variable | Production value |
| --- | --- |
| `NODE_ENV` | `production` (required for production checks) |
| `MONGODB_URI` | **Required.** `mongodb+srv://<user>:<password>@<cluster>/<database>?retryWrites=true&w=majority` |
| `JWT_SECRET` | **Required.** At least 32 random characters. Generate with `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` |
| `JWT_EXPIRES_IN` | `7d` (or your choice) |
| `CLIENT_ORIGIN` | **Required.** `https://<frontend-host>`. Comma-separate several origins. No path, no trailing slash; `*` is rejected. |
| `RUNTIME_MODE` | `single-instance` or `distributed` (see section 5) |
| `REDIS_URL` | Distributed mode: `rediss://default:<password>@<database>.upstash.io:6379` |
| `REDIS_KEY_PREFIX` | Distributed mode: for example `krikbuzz-prod`. Keep it the same on every instance and different from development or test prefixes. |
| `INSTANCE_ID` | Optional and unique per instance (for example `api-1`). Empty means a random ID. |
| `SIMULATOR_LEASE_MS` / `SIMULATOR_LEADER_POLL_MS` | `10000` / `3000` (defaults) |
| `TRUST_PROXY` | Leave empty (defaults to 1 proxy hop in production). Set the real hop count if the host has more proxies. |
| `AI_ENABLED`, `AI_COMMENTARY_ENABLED`, `AI_CHAT_MODERATION_ENABLED` | `true` (see section 6) |
| `GROQ_API_KEY` | Your Groq key (backend only) |
| `GROQ_MODEL` | `openai/gpt-oss-120b` |
| `AI_REQUEST_TIMEOUT_MS`, `AI_MAX_CONCURRENCY`, `AI_MAX_QUEUE` | `8000`, `6`, `100` (defaults) |
| `AI_REQUESTS_PER_MINUTE`, `AI_DAILY_RESERVE` | Match your Groq account (section 6) |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Your VAPID pair and a `mailto:` or `https://` contact (section 7) |
| `PORT` | Do not set; the platform injects it |
| `SEED_ADMIN_*` | Do not set on the host; use them once locally (section 8) |

Do not set `GROQ_API_BASE_URL` in production; the default is the Groq API. It exists for local mock providers.

### Production security behaviour (NODE_ENV=production)

- **CORS** allows only the origins in `CLIENT_ORIGIN`, with the `Authorization` header. Any other origin gets `403 {"message":"Origin is not allowed"}`. Requests without an `Origin` header, such as health checks, are allowed.
- **WebSocket upgrades** that send a foreign `Origin` header are refused with 403.
- **Proxy handling:** Express trusts one proxy hop, so login and question rate limits apply per real client IP rather than per proxy.
- **Error responses never include stack traces.** Errors with status 500 or higher get a generic message. Raw MongoDB duplicate-key messages, which name collections and values, are replaced with a generic one.
- **Redis** must be `rediss://`, and TLS certificate verification stays on.
- **No secrets reach the browser.** The frontend receives only the VAPID public key, from an authenticated endpoint, and `VITE_API_URL`.

## 4. MongoDB Atlas

1. **Create a cluster.** The free M0 tier works to start with; see the storage note below.
2. **Create a database user** (Database Access).
   - Use password authentication with a long random password.
   - Give it the built-in `readWrite` role on the application database only, for example `krikbuzz`. That role includes creating the indexes the app needs at startup. Do not use `atlasAdmin`.
3. **Allow network access** (Network Access).
   - If your backend host offers static outbound IP addresses, add only those.
   - Most platform-as-a-service hosts use changing outbound IPs. In that case add `0.0.0.0/0` and rely on the strong user password and TLS. Atlas always uses TLS for `mongodb+srv`.
4. **Copy the `mongodb+srv://` connection string** into `MONGODB_URI`, and put the database name in the path.
   - If your password contains special characters, percent-encode it.

**Persistence**
- Match state, ball sequence, predictions, leaderboard, chat, commentary, summaries and push subscriptions are all stored in MongoDB.
- A restart continues from the stored `currentSeq`. Verified locally: replay resumed at the next ball, and the sequence stayed contiguous.
- An unreachable database stops startup with a masked error; the host's restart policy should then retry.

**Storage growth**
- Deliveries are kept permanently. Locally that was about 387 bytes per ball, so roughly 11 MB a day at 28,800 balls a day.
- The realtime event journal expires after 7 days. At about 500 bytes per event it levels off at roughly 100 MB.
- Indexes, commentary and chat come on top of that.
- So an M0 cluster (512 MB) fills in weeks of continuous running, not months. Watch Atlas storage, and approve a larger tier before it fills.

## 5. Runtime mode: single-instance or distributed

| | Single-instance (`RUNTIME_MODE=single-instance`) | Distributed (`RUNTIME_MODE=distributed`) |
| --- | --- | --- |
| Redis | Not used | Required, with startup checks. Use `rediss://` (TLS) for an external provider; plain `redis://` is accepted only for a `*.railway.internal` private-network host. Production uses Railway Redis (section 0a). |
| Backend instances | **Exactly one.** Never run two against the same database: each would run its own simulator. | 1 or more. One simulator leader, chosen by a Redis lease, with MongoDB fencing against stale leaders. |
| Live updates | WebSocket from the single process | Redis Pub/Sub carries events across instances |
| Rate limits, AI budget, match locks | In-process | Shared through Redis |
| Push deduplication | MongoDB unique job keys | MongoDB unique job keys |
| Failover | None. Restarting the process resumes from MongoDB. | About 12–16 s in local tests (leader killed, follower takes over without losing balls) |
| Redis commands | 0 | Measured: about 144K a day for 1 instance with AI commentary off; about 291K a day for 2 instances with AI commentary on (local); about 225K a day for 2 production replicas (section 0a) |

Everything else works the same in both modes: the always-live simulator, persistent scoring, WebSocket replay, predictions, leaderboard, chat, AI features, push and the admin page.

If Redis fails at startup in distributed mode, the backend exits with an error. It never quietly falls back to single-instance mode.

**Upstash free plan**
- The plan allows 500K commands a month.
- That lasts about 3.5 days with 1 distributed instance (AI off), or about 1.7 days with 2 instances (AI on).
- So continuous distributed mode needs a paid Upstash plan. Production therefore uses Railway Redis instead (section 0a). Upstash is still used for the isolated local tests.
- Single-instance mode on the free tiers is a valid production setup, but it does not demonstrate running two instances.

**Upstash settings for distributed mode**
- Use the existing TLS database and its `rediss://` URL.
- In the Upstash console, set eviction to off (`noeviction`).
- Use a dedicated `REDIS_KEY_PREFIX` such as `krikbuzz-prod`.
- Keep the old Redis Cloud database unused: delete it, or rotate its password.

## 6. Groq AI capacity

The AI design stays the same:
- AI output is grounded in match facts.
- Factual checks reject invented figures.
- Labels show "AI-assisted" only for real AI output.
- Clearly labelled deterministic fallbacks cover everything else.

Requests are prioritised in this order: **moderation, Ask the Match, innings summaries, commentary.**

**Budget rules (per instance pool in distributed mode)**
- Commentary and summaries use at most 2/3 of `AI_REQUESTS_PER_MINUTE`.
- They stop once Groq reports `AI_DAILY_RESERVE` or fewer requests left today.
- Chat moderation is mandatory and fails closed: when the provider is unavailable or the quota is exhausted, chat posts return `503` (with `Retry-After` when the provider gives one) and are never published unmoderated.

**Free account limits (reported)**
- 10 requests a minute and 100 a day for `openai/gpt-oss-120b`.
- That covers about 0.35% of a day's 28,800 deliveries. Continuous AI commentary for every ball is **not possible** on this quota.

**Minimum to give every delivery AI commentary**
- **Requests per minute:** at least 30, and `AI_REQUESTS_PER_MINUTE=30`. Commentary needs 20 a minute, and background work is capped at 2/3.
- **Requests per day:** at least 28,800 for commentary, plus 2 summaries per match cycle, plus 1 per chat message, plus 1 per question, plus the reserve.
- **Tokens per minute:** at least 30 × the real tokens per request. Read the provider's usage field for the real figure.
- Upgrading is your decision.

| Option (free account) | Settings | Effect |
| --- | --- | --- |
| A: AI commentary while the budget lasts (recommended on the free quota) | `AI_COMMENTARY_ENABLED=true`, `AI_REQUESTS_PER_MINUTE=10`, `AI_DAILY_RESERVE=60` | About 40 AI commentaries a day, then labelled fallbacks. About 60 requests a day kept for moderation, questions and summaries. |
| B: keep the whole quota for fan-facing AI | `AI_COMMENTARY_ENABLED=false`, `AI_REQUESTS_PER_MINUTE=10`, `AI_DAILY_RESERVE=30` | All commentary is a labelled deterministic fallback. The daily budget goes to moderation, questions and summaries. |
| C: paid capacity | Raise `AI_REQUESTS_PER_MINUTE` and the reserve to match the new limits | Needed for AI commentary on every ball. Requires your approval. |

The daily reserve depends on Groq's rate-limit headers. If you change model, confirm the new model's limits in the Groq console.

## 7. Web Push (VAPID)

- **Keep one key pair for production for good.** Generating a new one invalidates every existing subscription.
  - Reuse the pair already in your local `server/.env`: copy `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` into the backend host's secret settings.
  - If you have no pair, run `npm run generate:vapid --workspace=server` once locally. It refuses to overwrite an existing pair, writes only to the ignored `server/.env`, and does not print the private key.
- **Set `VAPID_SUBJECT`** to a contact you control, for example `mailto:<operator-address>` or `https://<your-site>`.
- **The private key stays on the backend.** The browser gets the public key from `GET /api/push/config`, which requires sign-in. Subscription endpoints require authentication.
- **Push needs a secure context:** HTTPS on Vercel, or `localhost` for local tests.
  - Subscriptions belong to the browser and origin, so production users subscribe again on the production site.
- **Notifications are deduplicated** by a unique match, cycle and ball key in MongoDB, in both runtime modes.

## 8. Admin account

Public signup creates fan accounts only. Create the first admin once, from your own machine, against the production database:

```sh
# Run from the repository root, in a shell, and do not save these values to a file
MONGODB_URI="<atlas-uri>" SEED_ADMIN_NAME="<name>" SEED_ADMIN_EMAIL="<email>" SEED_ADMIN_PASSWORD="<12+ characters>" npm run seed:admin --workspace=server
```

On Windows PowerShell, set them with `$env:MONGODB_URI="..."` and so on first.

The command refuses to overwrite an existing account. Do not leave the `SEED_ADMIN_*` values on the host.

## 9. Deployment order

1. **Prepare external services.**
   - Atlas: cluster, database user, network access and URI.
   - Upstash: needed only in distributed mode.
   - Groq: the API key.
   - VAPID: your existing pair.
   - A strong `JWT_SECRET`.
   - Decide on the runtime mode, and get approval for any paid plans.
2. **Deploy the backend.**
   - Use the settings in section 3 and the variables listed there.
   - For `CLIENT_ORIGIN`, use the frontend URL you expect: the Vercel production domain is `https://<vercel-project-name>.vercel.app` if that name is free. If you don't know it yet, use `https://<placeholder>.vercel.app`. The health check and startup do not depend on it.
3. **Get the backend URL** and confirm `https://<backend-host>/api/health` returns `{"status":"ok"}`. Check the logs for the readiness line and simulator leadership.
4. **Configure the frontend:** in the Vercel project, set `VITE_API_URL=https://<backend-host>/api`.
5. **Deploy the frontend** with the settings in section 2.
6. **Get the frontend URL**, the production domain or your custom domain.
7. **Update the backend's `CLIENT_ORIGIN`** to the exact frontend origin(s) and redeploy or restart the backend.
   - Until you do, the browser shows CORS errors and WebSocket 403s. That is expected and resolves once the origin matches.
   - Vercel preview URLs change with every deployment, so add a preview origin only when you need to test one.
8. **Seed the admin** (section 8), then run the final smoke test (section 10).

## 10. Production smoke test

- [ ] `GET https://<backend-host>/api/health` returns `{"status":"ok"}`.
- [ ] Direct navigation works for `/`, `/login`, `/signup`, `/dashboard`, `/matches/demo`, `/leaderboard` and `/admin`.
- [ ] Signup and login work. The browser's Network tab shows API calls to `https://<backend-host>/api` and a `wss://<backend-host>/ws` connection, with no mixed-content warnings.
- [ ] The match centre shows **Live**, and the score advances about every 3 s.
- [ ] Reconnection works: switch the network off and on, and the pill goes Catching up, then Live, with no missing balls.
- [ ] A prediction, a chat message (moderated) and an Ask the Match answer each work. The AI and fallback labels are correct.
- [ ] Admin login: `/admin` shows instance, MongoDB, Redis, AI and push status. A fan visiting `/admin` is redirected.
- [ ] The app can be installed. The service worker shows as active in DevTools > Application. Wicket notifications can be enabled, and clicking one opens `/matches/demo`.
- [ ] Distributed mode only: with 2 instances, exactly one log shows `leadership acquired`. Stopping it moves leadership to the other within about 15 s.

## 11. Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| `Server startup failed: ... CLIENT_ORIGIN ...` | The origin has a path or trailing slash, is `*`, or is `http://` in production. Use `https://host` exactly. |
| `REDIS_URL is required in distributed runtime mode` | Set `REDIS_URL`, or choose `RUNTIME_MODE=single-instance` deliberately. |
| `Redis connection failed: ...` | Wrong URL or password, or TLS is disabled on the Redis database. Never turn off certificate verification. |
| `MongooseServerSelectionError` | Atlas network access does not include the host, or the credentials or database name are wrong. |
| Browser `403 Origin is not allowed` or WebSocket closes immediately | `CLIENT_ORIGIN` does not exactly match the frontend origin. |
| Vercel build: `VITE_API_URL must be set` or `must use https://` | Set `VITE_API_URL=https://<backend-host>/api` in the Vercel project and redeploy. |
| Chat returns 503 | The Groq quota is exhausted or the provider is unavailable, and moderation fails closed. Wait for `Retry-After`, or add capacity. |
| Login 429 for everyone | The proxy hop count is wrong. Set `TRUST_PROXY` to the host's real hop count. |
