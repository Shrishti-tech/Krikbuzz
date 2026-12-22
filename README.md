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

- Live dashboard: `GET /api/matches`
- Match snapshot: `GET /api/matches/:id`
- Replay: `GET /api/matches/:id/balls?since=<seq>`
- Scorecard: `GET /api/matches/:id/scorecard`
- Analytics: `GET /api/matches/:id/analytics`
- Cursor commentary: `GET /api/matches/:id/commentary?limit=20&cursor=<seq>&filter=all`
- Protected admin trigger: `POST /api/matches/:id/simulate`
- WebSocket: `/ws?matchId=<id>&since=<seq>`

Frontend routes include `/dashboard` and `/matches/:matchId`. Set `VITE_API_URL` in the client environment for an external API origin; the WebSocket URL is derived from that origin and uses `wss:` when the API uses `https:`. Set `CLIENT_ORIGIN` to one browser origin or a comma-separated origin list.
