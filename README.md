# ECQS Platform

Monorepo with a Nuxt 3 frontend (`frontend`) and a Node.js + Express backend (`backend`). Data lives in PostgreSQL (via Prisma) and Redis.

## Prerequisites

- [Node.js](https://nodejs.org) 22 and npm
- [PostgreSQL](https://www.postgresql.org/download/) 16 or newer, running locally on port 5432
- [Docker](https://www.docker.com/products/docker-desktop/) (runs Redis, and the sandbox for dynamic analysis)

## Setup

### 1. Clone and install

```bash
git clone https://github.com/devKojo/ecqs.git
cd ecqs
npm install
```

This one command, run from the repo root, installs the dependencies for the frontend and the backend (they are npm workspaces) and generates the Prisma client. There is no need to run `npm install` inside `frontend` or `backend`.

### 2. Create a local database

Create an empty PostgreSQL database for the project, using any tool you like (`psql`, pgAdmin, etc.). For example:

```sql
CREATE DATABASE ecqs;
```

Note the database name and the username and password you connect with. The app only needs these credentials, so use your own existing Postgres user or create a dedicated one.

### 3. Configure the environment

```bash
cp .env.example .env
cp .env.example backend/.env
```

In both files, set `DATABASE_URL` to your database credentials from step 2: `postgresql://USER:PASSWORD@localhost:5432/DB_NAME`. This is the only database setting the app reads. Redis works with the defaults. Keep the two files identical.

| Variable | Needed for |
| --- | --- |
| `JWT_SECRET` | Login tokens. Set any long random string. |
| `LLM_API_KEY` | AI features (code review). Optional. |
| `S3_BUCKET`, `AWS_*` | File and ZIP uploads. Optional. |

### 4. Create the tables

```bash
cd backend
npx prisma migrate deploy
cd ..
```

### 5. Seed the demo account

```bash
npm run db:seed
```

This creates a demo account you can log in with straight away. It is safe to run again; it resets the demo account's password.

| Field | Value |
| --- | --- |
| Email | `demo@ecqs.dev` |
| Password | `Demo!Pass123` |

### 6. Start everything

```bash
npm run dev
```

This starts Redis in Docker, then the API, the queue worker and the frontend.

| Service | URL |
| --- | --- |
| Frontend | http://127.0.0.1:3002 |
| API | http://localhost:3000/api |

Open the frontend and log in with the demo account above, or register your own.

## Everyday commands

| Command | What it does |
| --- | --- |
| `npm run db:seed` | Create or reset the demo account |
| `npm run dev` | Start Redis, API, worker and frontend |
| `npm run docker:down` | Stop the Redis container |
| `npm test` | Run the backend tests |
| `npm run lint` | Lint backend and frontend |
| `npm run e2e` | End-to-end checks against a running backend |

## Troubleshooting

- **`Authentication failed` from Prisma:** the username, password or database name in `DATABASE_URL` doesn't match your local Postgres. Check them against step 2.
- **Redis connection errors:** Docker isn't running. Start Docker Desktop and run `npm run dev` again.
- **Port 5432 in use or Postgres not running:** start your PostgreSQL service (on Windows, `Restart-Service postgresql-x64-<version>` in an admin PowerShell).

More detail is in the `docs/` folder.
