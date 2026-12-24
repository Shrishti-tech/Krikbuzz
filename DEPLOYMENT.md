# Krikbuzz Live — Production Deployment Guide

This guide covers deploying the frontend to Vercel and the backend to an always-running Node.js host, using MongoDB Atlas, Upstash Redis, Groq and Web Push (VAPID). Every setting below comes from this repository. Values in `<angle brackets>` are placeholders: replace them with your real values, and never commit them.

- Repository: `https://github.com/Shrishti-tech/Krikbuzz`
- Branch: `main`
- Node.js: `22.x` (pinned in `engines` in `package.json`, `client/package.json` and `server/package.json`)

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
| Redis | Not used | Required: Upstash over TLS, with startup checks |
| Backend instances | **Exactly one.** Never run two against the same database: each would run its own simulator. | 1 or more. One simulator leader, chosen by a Redis lease, with MongoDB fencing against stale leaders. |
| Live updates | WebSocket from the single process | Redis Pub/Sub carries events across instances |
| Rate limits, AI budget, match locks | In-process | Shared through Redis |
| Push deduplication | MongoDB unique job keys | MongoDB unique job keys |
| Failover | None. Restarting the process resumes from MongoDB. | About 12–16 s in local tests (leader killed, follower takes over without losing balls) |
| Redis commands | 0 | Measured: about 144K a day for 1 instance with AI commentary off; about 291K a day for 2 instances with AI commentary on |

Everything else works the same in both modes: the always-live simulator, persistent scoring, WebSocket replay, predictions, leaderboard, chat, AI features, push and the admin page.

If Redis fails at startup in distributed mode, the backend exits with an error. It never quietly falls back to single-instance mode.

**Upstash free plan**
- The plan allows 500K commands a month.
- That lasts about 3.5 days with 1 distributed instance (AI off), or about 1.7 days with 2 instances (AI on).
- So continuous distributed mode needs a paid Upstash plan, which is your decision.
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
