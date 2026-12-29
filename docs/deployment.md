# Deploying Passlingo Outside AI Studio

This guide deploys the full stack using **GitHub + Vercel (frontend) + Render/Railway/Fly.io (Node + WebSocket API) + Supabase (PostgreSQL)**.

> **Why a separate Node host alongside Vercel?**
> Vercel serverless functions cannot keep the persistent WebSocket bridge open for `/live-translate` or store a writable local SQLite file. Hosting the Express + WebSocket server on Render, Railway, or Fly.io keeps live two-way voice translation working seamlessly while Vercel serves the global React frontend.

## 1. Export to GitHub
Use the **GitHub** button in AI Studio to push this repository to your GitHub account.

## 2. Set up Supabase (PostgreSQL)
1. Create a new project in [Supabase](https://supabase.com/dashboard).
2. Open **SQL Editor → New query**, paste and run `supabase/schema.sql`.
3. Run `supabase/seed.sql` to load the 4 sample international events and whole-cent ticket tiers.
4. Copy your pooled connection string from **Project Settings → Database → Connection string** (`DATABASE_URL`).

*Note: The repo includes both the local `node:sqlite` store (`server/db.ts`, used by default in preview and single-instance Render disk deploys) and the complete Supabase PostgreSQL adapter (`server/pgDb.ts`, powered by `pg` and `DATABASE_URL` with atomic conditional seat updates, row locking, and FIFO waitlist promotion).*

## 3. Deploy the Backend (API + WebSocket Bridge)
### Option A — Render (Blueprint included)
1. In Render, choose **New → Blueprint** and select your GitHub repository. Render reads `render.yaml`.
2. Fill in the prompted environment variables:
   - `GEMINI_API_KEY` — your Gemini API key (server-side only).
   - `CORS_ORIGINS` — your Vercel frontend URL once created (e.g. `https://passlingo.vercel.app`).
   - `DATABASE_URL` — your Supabase PostgreSQL URL (optional until migrating `server/db.ts` to `pg`).
3. Confirm health at `https://<your-render-url>/api/health`.

### Option B — Railway or Fly.io (Dockerfile included)
1. Deploy from the same GitHub repo using the included `Dockerfile` (Node 22 slim, port `3000`).
2. Set `NODE_ENV=production`, `GEMINI_API_KEY`, `SESSION_SECRET`, `QR_SIGNING_SECRET`, and `CORS_ORIGINS`.

## 4. Deploy the Frontend on Vercel
1. In Vercel, choose **Add New → Project** and import your GitHub repository. Vercel automatically picks up `vercel.json` (`vite build` → `dist`).
2. Under **Settings → Environment Variables**, add:
   - `VITE_API_BASE_URL` = `https://<your-render-or-railway-url>` (no trailing slash).
   - *(Optional)* `VITE_WS_BASE_URL` = `wss://<your-render-or-railway-url>` (derived automatically from `VITE_API_BASE_URL` if omitted).
3. Click **Deploy**.
4. Copy your final Vercel URL back into the backend's `CORS_ORIGINS` variable and redeploy the backend if needed.

## Security Checklist Before Going Live
- Keep `GEMINI_API_KEY`, `SESSION_SECRET`, `QR_SIGNING_SECRET`, and `DATABASE_URL` strictly server-side (never prefix them with `VITE_`).
- Do not commit `.env` files to GitHub.
- Verify `CORS_ORIGINS` lists only your exact production frontend domain(s).
