# ECQS Platform

Monorepo for the ECQS platform: `frontend` (Nuxt/Vue 3) and `backend` (Node.js + Express modular monolith).

## Getting started

```bash
cp .env.example .env
cp .env.example backend/.env
npm install
npm run dev
```

`npm run dev` starts the Redis container (Postgres runs locally, see below) and runs the backend API, the queue worker, and the frontend together. Run `npm run docker:down` to stop the containers when you're done.

### Local Postgres

The app expects a local PostgreSQL (16+) on port 5432. One-time setup, as the `postgres` superuser:

```sql
CREATE ROLE ecqs LOGIN PASSWORD 'ecqs' CREATEDB;
CREATE DATABASE ecqs OWNER ecqs;
```

Then run `npx prisma migrate deploy` from `backend/`. (The compose `backend` service would need `DATABASE_URL` to use `host.docker.internal` instead of `localhost`.)

The backend loads its env from `backend/.env` (Prisma also expects it there); the root `.env` is only used by the `backend` service in `docker-compose.yml`. Keep both in sync if you change one.

See `docs/ECQS_Initial_Codebase_Setup.md` (Phase 1 setup guide) for details.
