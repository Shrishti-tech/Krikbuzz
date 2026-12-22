# Krikbuzz Live

Phase 1 foundation for a cricket-first match centre. The match scoreboard is static demo content; this phase does not include live match data, ball scoring, chat, predictions, leaderboards, or AI commentary.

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
