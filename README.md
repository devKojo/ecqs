# ECQS Platform

Monorepo for the ECQS platform: `frontend` (Nuxt/Vue 3) and `backend` (Node.js + Express modular monolith).

## Getting started

```bash
cp .env.example .env
npm install
docker compose up -d postgres redis
npm run dev:backend
npm run dev:frontend
```

See `docs/ECQS_Initial_Codebase_Setup.md` (Phase 1 setup guide) for details.
