# Prep tracker

A reusable tracker for interview prep, or for any goal you study towards.

- **Dashboard:** the active plan's stats, a calendar of every day shaded by time logged against that day's target (custom days marked), track progress, a form to log any day, what's due soon and today's revision.
- **Plan board:** groups → topics → up to three levels of sub-items, with source links, due dates and progress. Ticking a topic ticks all its sub-items; a topic ticks itself when all sub-items are done.
- **Revision:** topics join on the first revision day after their due date, then return about 2, 4, 7 and 16 days later (5 passes, each shorter). The schedule is computed from the plan; you mark topics revised or start the next set early.
- **Plans:** your plans and templates. A four-step drawer creates or edits a plan: dates and daily time with custom days, tracks, board items, and revision weekdays with a live schedule preview.
- **Settings:** LLM configs (keys stored encrypted, only the last 4 shown), appearance (theme, density, week start, default plan, reminders) and profile.

| Layer | Stack |
|---|---|
| Frontend | Angular 20 (standalone components, signals, OnPush), Google Identity Services |
| Backend | FastAPI, fully async (SQLAlchemy 2.0 async ORM), JWT sessions, Fernet-encrypted keys |
| Database | Turso (libSQL). Local dev falls back to a SQLite file |
| Deploy | GitHub Actions CI, Render (API, Docker), Cloudflare Workers static assets (frontend) |

```
prep-tracker/
├── backend/app/
│   ├── main.py, config.py, db.py (engine + schema migration), models.py, security.py, deps.py
│   ├── schemas/     account, plans, revision, llm
│   ├── services/    calendar, revision (scheduler), board, plans, llm_catalog
│   ├── routers/     account, plans, progress, llm
│   └── templates/   JSON plan templates
├── frontend/src/app/
│   ├── core/        api, auth, session, models, dates, plan-wizard service
│   ├── shared/      side-drawer, data-table, template-strip, pass-label
│   ├── layout/      shell (nav + profile menu)
│   └── features/    login, dashboard, board, revision, plans (+ wizard), settings
├── render.yaml
└── .github/workflows/ci.yml
```

> Upgrading from the first version: the API migrates the database to schema v2 on start, which drops the old tables. Existing plans, logs and cards are reset.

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

## Tests

The same checks run in three places:

- **Before every push**, from a git hook. Turn it on once per clone with `git config core.hooksPath .githooks`. It needs [uv](https://docs.astral.sh/uv/) for the backend checks, and Node 22 for the frontend ones; without Node, the frontend checks are left to CI. In an emergency, `git push --no-verify` skips it.
- **In GitHub Actions** (`.github/workflows/ci.yml`) on every push and pull request.
- **Before every deploy.** Render deploys `main` only after CI passes (`autoDeployTrigger: checksPass`).

| Check | Run it yourself |
| --- | --- |
| Backend lint | `cd backend && uvx ruff check app tests` |
| Backend tests and coverage (fails below 90%) | `cd backend && pytest -q --cov` |
| The same tests through the libSQL driver that Turso uses | `cd backend && TEST_TURSO_URL=t.db pytest -q` |
| Every package the app imports is in `requirements.txt`, not just `requirements-dev.txt` | part of the backend tests |
| The production Docker image starts and answers `/api/health` | CI only (`backend-image` job) |
| Frontend unit tests (headless Chrome) | `cd frontend && npm run test:ci` |
| Frontend production build | `cd frontend && npx ng build --configuration production` |

The backend tests fake every LLM provider and web page, so they need no keys or network. They use a local SQLite file. Never point `TEST_TURSO_URL` at a real Turso database: the tests drop every table.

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

## Deploy: API on Render, frontend on Cloudflare Pages

**Backend (Render)**
1. Push this repo to GitHub. CI runs the tests and the frontend build on every push.
2. On Render, go to **New → Blueprint** and pick the repo. It reads `render.yaml` and creates `prep-tracker-api` (Docker).
3. Enter `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `GOOGLE_CLIENT_ID` and `CORS_ORIGINS`. `CORS_ORIGINS` is your Pages URL, e.g. `https://prep-tracker.pages.dev`. `JWT_SECRET` and `ENCRYPTION_KEY` are generated for you (keep `ENCRYPTION_KEY` stable, or saved LLM keys can't be read).
4. Check that `https://<your-api>.onrender.com/api/health` returns `{"status":"ok"}`.

**Frontend (Cloudflare Pages)**
1. Go to **Workers & Pages → Create → Pages → Connect to Git** and pick the repo.
2. Use these settings:
   - Root directory: `frontend`
   - Build command: `npm run build:cf`
   - Output directory: `dist/frontend/browser`
3. Add these environment variables: `API_URL` = your Render URL, and `NODE_VERSION` = `22`.
4. Deploy. `wrangler.jsonc` serves `index.html` for every route (single-page app), so links like `/board` work on refresh.

Finally, add the Pages URL to the **Authorized JavaScript origins** of your Google OAuth client.

Render's free plan sleeps after 15 minutes idle, so the first request after a break takes about 30–50 seconds.

## API

The interactive docs are at `/docs`. Everything except `/api/auth/*` and `/api/health` needs `Authorization: Bearer <jwt>`. Routes that depend on the date take the browser's `today`.

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/auth/google` · `/api/auth/dev` · GET `/api/auth/config` | Sign in |
| GET/DELETE | `/api/account` · PUT `/api/account/profile` · `/api/account/preferences` | Account, profile, settings |
| GET | `/api/templates` · `/api/templates/{key}?start=` | Templates and a template as a draft |
| POST | `/api/revision/preview` | Revision schedule for a draft |
| GET/POST | `/api/plans` · GET `/api/plans/{id}/draft` · PUT/DELETE `/api/plans/{id}` | Plans |
| POST | `/api/plans/{id}/activate` · `/api/plans/{id}/duplicate` | Switch or copy a plan |
| GET | `/api/plans/{id}/dashboard` · `/board` · `/revision?early=` | Using a plan |
| PATCH | `/api/items/{id}` · `/api/revision/{entry_id}` | Tick an item, mark a topic revised |
| GET/PUT | `/api/plans/{id}/logs/{day}` | Minutes per track and a note |
| GET | `/api/llm/providers` · GET/POST `/api/llm/configs` · PUT/DELETE `/api/llm/configs/{id}` | LLM configs |
