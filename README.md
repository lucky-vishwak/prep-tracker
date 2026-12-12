# Prep tracker

A reusable tracker for interview prep, or for any goal you study towards. It has:

- **Dashboard:** a heatmap of every day in the plan, shaded by time logged against that day's target, plus progress for each track and a form to log a day.
- **Plan board:** topics, courses and tasks grouped by phase, with due dates and overdue flags.
- **Morning revision:** a spaced-repetition queue. Cards come back after 1, 3, 7, 14 and 30 days (you can change the gaps).
- **Plans:** several plans per user, with tracks, daily targets and special periods such as leave, JSON import/export and starter templates.

| Layer | Stack |
|---|---|
| Frontend | Angular 20 (standalone components, signals), Google Identity Services |
| Backend | FastAPI, fully async (SQLAlchemy 2.0 async ORM), JWT sessions |
| Database | Turso (libSQL). Local dev falls back to a SQLite file |
| Deploy | GitHub Actions CI, Render Blueprint (API on Docker plus static site), Docker Compose |

```
prep-tracker/
├── backend/            FastAPI app
│   ├── app/
│   │   ├── main.py         app, CORS, health
│   │   ├── db.py           async engine (Turso via libSQL + aiosqlite)
│   │   ├── models.py       users, plans, tracks, special_periods, items, day_logs, cards
│   │   ├── auth.py         Google ID-token check + JWT
│   │   ├── routers/        auth, plans (+summary/import/export), work (items, logs, cards)
│   │   └── starter_plans/  JSON templates (GenAI interview prep)
│   └── tests/
├── frontend/           Angular app (login, dashboard, board, revision, plans)
├── render.yaml         one-click deploy
├── docker-compose.yml
└── .github/workflows/ci.yml
```

## Run locally

You need Python 3.12 or newer and Node 20 or newer.

```bash
# 1. Backend
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
cp .env.example .env            # dev login is on; SQLite file is used until you add Turso
uvicorn app.main:app --reload   # http://localhost:8000/docs

# 2. Frontend (new terminal)
cd frontend
npm install
npx ng serve                    # http://localhost:4200
```

Open http://localhost:4200 and click **Continue without Google**, then **Use this plan** to load the GenAI starter plan.

Tests: `cd backend && pytest -q`. To run them through the libSQL driver that Turso uses, run `TEST_TURSO_URL=t.db pytest -q`.

## Connect Turso

```bash
brew install tursodatabase/tap/turso
turso auth signup                      # or: turso auth login
turso db create prep-tracker
turso db show prep-tracker --url       # -> TURSO_DATABASE_URL (libsql://...)
turso db tokens create prep-tracker    # -> TURSO_AUTH_TOKEN
```

Put both values in `backend/.env` and restart the API. The tables are created on startup.

## Google sign-in

1. Go to Google Cloud Console, then **APIs & Services → Credentials → Create credentials → OAuth client ID → Web application**.
2. Under **Authorized JavaScript origins**, add `http://localhost:4200`, `http://localhost` and, once deployed, `https://prep-tracker-web.onrender.com`. No redirect URIs are needed.
3. Put the client ID in `GOOGLE_CLIENT_ID` in `backend/.env`. The frontend reads it from `/api/auth/config`.
4. Set `ALLOW_DEV_LOGIN=false` when you deploy.

The browser gets a Google ID token, and the API verifies it (in a worker thread, so the event loop isn't blocked). The API then issues its own JWT, which the Angular interceptor sends on every request.

## Deploy (GitHub → Render)

1. Push this repo to GitHub. CI runs the backend tests and the production frontend build on every push and pull request.
2. On Render, go to **New → Blueprint**, pick the repo, and it reads `render.yaml`. It creates `prep-tracker-api` (Docker) and `prep-tracker-web` (static).
3. Fill in the secrets Render asks for: `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` and `GOOGLE_CLIENT_ID`. `JWT_SECRET` is generated for you.
4. If Render gives your services different URLs, update `frontend/src/environments/environment.prod.ts` (`apiUrl`) and `CORS_ORIGINS` in `render.yaml`.

After that, every push to `main` redeploys both services.

To run everything in containers instead: `docker compose up --build`. The frontend is then at http://localhost:8080. Note that the container build uses the production `apiUrl`, so point it at `http://localhost:8000` for a fully local stack.

## API

The interactive docs are at `/docs`. All routes need `Authorization: Bearer <jwt>` except the auth routes and `/api/health`.

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/auth/google` | Exchange a Google credential for a JWT |
| GET | `/api/plans` · POST `/api/plans` | List or create plans |
| GET/PUT/DELETE | `/api/plans/{id}` | Read, update (tracks keep their ids) or delete a plan |
| GET | `/api/plans/{id}/summary?today=` | Heatmap, streak, hours, items, cards due |
| POST | `/api/plans/starters/{key}?start=` | Create a plan from a template, shifted to a start date |
| GET/POST | `/api/plans/{id}/export` · `/api/plans/import` | Export or import plan JSON |
| GET/POST | `/api/plans/{id}/items` · PATCH/DELETE `/api/items/{id}` | Board items |
| GET/PUT | `/api/plans/{id}/logs/{day}` | Minutes per track and a note for a day |
| GET/POST | `/api/plans/{id}/cards` · POST `/api/cards/{id}/review` | Revision queue |

Endpoints that depend on the date take the client's `today`, so "due today" follows your time zone and not the server's.
