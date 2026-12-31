# The Tea House (TTH) — Billing, Loyalty & Campaigns · v1

A web app (installable as a phone app / PWA) for The Tea House with two personas:

- **Owner / Admin** (`/admin`): billing counter, customers, Chai Card loyalty, campaigns, rewards, WhatsApp messages, reports, settings.
- **Customer** (`/my`): digital Chai Card with stamps and QR, rewards wallet, offers & contests, visit history, profile.

## Quick start (Windows / PowerShell)

Requirements: Python 3.11+ and Node.js 20+. Everything runs on **one port**.

```powershell
cd v1
python -m pip install -r requirements.txt
python -m app.seed --reset          # demo shop, menu, Chai Card, campaigns, 40 customers, ~560 bills
python run.py                       # builds the web app if needed -> http://localhost:8000
```

`run.py` options: `--port 8100` · `--host 0.0.0.0` (reachable on the shop Wi-Fi) · `--rebuild` (after changing anything in `src/`) · `--reload` (restart on Python changes).

Optional, while editing the UI: `npm run dev` gives hot reload on http://localhost:5173 and forwards `/api` to `run.py` on port 8000 (or to `$env:TTH_API`).

## Deploy to Vercel (one project)

The repo is a single Vercel project. Vercel builds the web app (Vite) and serves it from its CDN, and `api/index.py` runs the FastAPI backend as a serverless function on the same domain. `vercel.json` routes `/api/*` to the function and every other path to the app.

1. Push the `v1` folder to GitHub (or run `npx vercel` inside `v1`).
2. In Vercel, click **Add New → Project** and import the repo. If `v1` isn't the repo root, set **Root Directory** to `v1`. The other settings come from `vercel.json`.
3. **Database:** go to **Storage → Create → Neon (Postgres)** and connect it to the project. This sets `POSTGRES_URL`, which the app picks up automatically. Tables are created on the first request. An empty database gets only the shop, the owner login, the menu and the Chai Card rules, with no customers. Set `SEED_DEMO=true` to add demo customers and sales.
   **Without a database the app still runs, but on a temporary SQLite file in `/tmp`. Vercel wipes it whenever it starts a new instance, so customers, stamps and bills disappear.** Use this only for a quick look.
4. **Environment variables** (Settings → Environment Variables):
   - `JWT_SECRET`: a long random string.
   - `DEMO_OTP`: `true` until an SMS/WhatsApp provider is connected.
   - `SEED_DEMO`: `false` for a real shop.
5. Deploy. Then open **Settings → Shop → Public app address** in the app and enter your Vercel URL (e.g. `https://tth.vercel.app`), so printed QR cards and invite links point to it. Vercel serves over https, so camera scanning works on phones and tablets.

### Marking a tea on the Chai Card (Scan & Stamp)

1. Open **Scan & Stamp**: the first item in the sidebar, or the gold button in the middle of the bottom bar on a phone.
2. Scan the customer's QR: their printed card, or the QR on the home screen of their app. Without a camera, type the card number (`TTH-000101`) or their mobile number.
3. Their card appears. The drink defaults to Tea, or to their favourite drink. Choose Cash or UPI and tap **Mark Tea taken**. If a reward is ready (e.g. Free Tea), tap it first, then **Give Free Tea**.
4. The bill is saved and the stamp is added. The customer's app shows the new stamp within about 8 seconds, without a reload.

5. Same customer having another tea? Tap **Another tea for …** to stamp again without rescanning. There is no daily limit: every tea of ₹12 or more earns a stamp.
6. Stamped by mistake? Tap **Remove this stamp** (or **Remove a stamp** after scanning). The removal is kept in the customer's loyalty history.

### Staying signed in

Owner and customer sessions are saved in the browser and renew automatically while in use: 60 days of inactivity for the owner, 365 days for customers. Only **Log out**, or clearing the browser's site data, signs a device out.

### QR cards and phones on the shop Wi-Fi

- **Scanning at the counter** (New sale → Scan) uses the device camera. Browsers only allow the camera on `https://` or on `localhost`, so it works on the computer running the app. On another device (a phone or tablet) open the app over **https**. Without a camera, type the card number (e.g. `TTH-000101`) or the mobile number into the box under the camera.
- **Customers scanning their printed card with their own phone** opens the card link. That link must be reachable from the phone, so:
  1. Run on the network: `python run.py --host 0.0.0.0`, or deploy to Vercel.
  2. In **Settings → Shop → Public app address**, enter the address phones can open, e.g. `http://192.168.1.20:8000`, or your https domain once hosted.
  3. Print or reprint cards after saving. The card page warns you while links still point to `localhost`.

Seed options: `python -m app.seed --reset` (wipe and recreate) · `--no-demo` (shop, menu and loyalty only, no demo customers or sales).

## Demo logins

| Who | Where | How |
|---|---|---|
| Owner | `/admin/login` | `owner@tth.in` / `TeaHouse@123` |
| Customer | `/my/login` | Mobile `9876543210` (Rahul Sharma, 4 visits). The OTP is shown on screen in demo mode. |
| New customer | `/my/login` or `/join?ref=CODE` | Any new 10-digit mobile starting with 6–9. You'll be asked to create a Chai Card. |

Try this: open **New sale**, type `9876543210`, add a Tea and a Bun Maska, and tap **Complete**. Rahul's 5th visit unlocks a **Free Tea**, which you can see in his customer app.

## Screens (from the PRD)

| PRD | Screen | Route |
|---|---|---|
| S01 | Login | `/admin/login` |
| S02 | Dashboard (today's sales, alerts, birthdays, live campaigns) | `/admin` |
| S03 | POS / New sale (offline capable) | `/admin/pos` |
| S04 | Customer selection: search, QR scan, walk-in | inside POS |
| S05 | Quick registration | POS → New customer, Customers → Add |
| S06 | Customer list with groups (Regular, VIP, At risk…) | `/admin/customers` |
| S07 | Customer profile: stamps, purchases, rewards, campaigns, loyalty history | `/admin/customers/:id` |
| S08 | Printable QR loyalty card | `/admin/customers/:id/card` |
| — | Shop QR poster: customers scan it to sign in or create a Chai Card | `/admin/shop-qr` |
| — | Scan & Stamp: scan a customer's QR and mark their tea in one tap | `/admin/stamp` |
| S09 | Menu & prices | `/admin/products` |
| S10 | Campaign builder (templates → details → audience → rules → reward → message → review) | `/admin/campaigns/new` |
| S11 | Campaign list | `/admin/campaigns` |
| S12 | Campaign details: metrics, participants, lucky draw, story wall, broadcast | `/admin/campaigns/:id` |
| S13 | Reward wallet (all customers) | `/admin/rewards` |
| S14 | Redemption | POS (select reward) or Rewards → "Use now" |
| S15 | Messages: WhatsApp queue, alerts, log | `/admin/notifications` |
| S16 | Sales reports + CSV export | `/admin/reports` |
| S17 | Customer, campaign and Chai Card analytics | `/admin/reports` tabs |
| S18 | Settings: shop, Chai Card rules, message templates, feedback, activity log, password | `/admin/settings` |
| — | Bills: receipt, print, cancel and refund | `/admin/sales` |
| — | Customer app: card, rewards, offers, visits, profile | `/my` |

## Key business rules

- **Chai Card:** 1 stamp per qualifying bill (₹12 minimum, no daily limit). Rewards: 5 visits = Free Tea, 10 = Free Bun Maska, 15 = any drink up to ₹30. Then a new card starts. All of these are editable in Settings.
- A bill paid fully with a free reward does not earn a stamp. Cancelling or refunding a bill removes its stamp, revokes unused rewards it unlocked, and returns any reward used on it.
- Billing is atomic and idempotent: a double-tap or an offline re-sync never creates a duplicate bill. Product names and prices are saved on each bill.
- **Offline:** without internet, bills are saved on the device and synced automatically when the connection returns. The server re-prices them, and rewards can't be redeemed offline.
- **Campaigns:**
  - Types: visit milestones, discounts (with happy hours), combos, bring-a-friend, birthday, lucky draw, win-back and engagement (story wall).
  - Each campaign can have an audience, limits, scheduling, pause/resume and versioned rule changes.
  - Lucky-draw winners are picked using a secure random source.
- **WhatsApp:** messages are queued and sent with one tap through WhatsApp click-to-chat (`wa.me`), and only to customers who opted in. "Prepare today's messages" queues birthday wishes, we-miss-you nudges and expiring-reward reminders.

## Project layout

```
v1/
  app/           FastAPI + SQLAlchemy backend (app/modules/<feature>/router.py, service.py)
  api/index.py   Vercel serverless entry point for the backend
  src/, public/  React + TypeScript + Vite + Tailwind web app (src/pages/admin, src/pages/portal)
  tests/         end-to-end flow tests: pip install -r requirements-dev.txt; python -m pytest -q
  run.py         one-port local server (API + built web app)
  vercel.json    build, routing and function settings for Vercel
```

## Notes for production

- Set `JWT_SECRET`, `APP_ENV=production` and `DEMO_OTP=false` in `.env` locally or in Vercel's environment variables (see `.env.example`). Connect an SMS/WhatsApp provider for OTP delivery.
- SQLite is the local default. Set `DATABASE_URL` (or `POSTGRES_URL`) to PostgreSQL for multi-device use. It's required on Vercel. Tables are created on startup; add Alembic migrations before changing the schema in production.
- WhatsApp Cloud API sending can replace click-to-chat later. Queued messages are already stored as `QUEUED` notifications.
