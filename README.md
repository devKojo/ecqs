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

### 2. Create the database

Open `psql` as the `postgres` superuser and run:

```sql
CREATE ROLE ecqs LOGIN PASSWORD 'ecqs' CREATEDB;
CREATE DATABASE ecqs OWNER ecqs;
```

### 3. Configure the environment

```bash
cp .env.example .env
cp .env.example backend/.env
```

The defaults work for the database and Redis. Edit both files if you need to change anything, and keep them identical.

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

### 5. Start everything

```bash
npm run dev
```

This starts Redis in Docker, then the API, the queue worker and the frontend.

| Service | URL |
| --- | --- |
| Frontend | http://127.0.0.1:3002 |
| API | http://localhost:3000/api |

Open the frontend, register an account and log in.

## Everyday commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Start Redis, API, worker and frontend |
| `npm run docker:down` | Stop the Redis container |
| `npm test` | Run the backend tests |
| `npm run lint` | Lint backend and frontend |
| `npm run e2e` | End-to-end checks against a running backend |

## Troubleshooting

- **`Authentication failed` from Prisma:** the `ecqs` role doesn't exist yet or its password differs from `DATABASE_URL`. Redo step 2.
- **Redis connection errors:** Docker isn't running. Start Docker Desktop and run `npm run dev` again.
- **Port 5432 in use or Postgres not running:** start your PostgreSQL service (on Windows, `Restart-Service postgresql-x64-<version>` in an admin PowerShell).

More detail is in the `docs/` folder.
