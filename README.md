# loopnovas

A small Fortnite-gifting shop with order tracking, live customer chat, and an admin dashboard — real backend, no more browser-only storage.

## What's inside

- `server.js` — Express backend. Orders and chat messages are stored as JSON files under `data/` (created automatically on first run).
- `public/index.html` — the shop, the track/chat page, and the admin dashboard, all in one file. Talks to the backend over `fetch`.
- `data/` — created automatically. `orders.json` and `messages.json` live here. **Back this folder up** if you care about not losing orders.

## Run it locally

You need [Node.js](https://nodejs.org) 18 or newer.

```bash
npm install
npm start
```

Then open `http://localhost:3000`.

By default the admin PIN is `novavault26`. Set your own before you show this to anyone else:

```bash
ADMIN_PIN=yourpin npm start
```

## Hosting it for real

This is a normal Node app — any host that runs Node works. Two easy options:

### Option A — Render or Railway (free tier friendly)

1. Push this folder to a GitHub repo.
2. On Render: New → Web Service → connect the repo. Build command `npm install`, start command `npm start`.
3. Add an environment variable `ADMIN_PIN` set to something only you know.
4. **Important:** the free tier's disk is wiped on redeploy/restart. Add a persistent disk (Render has a small paid add-on for this, a few dollars/month) mounted at `/data`, or your orders will disappear periodically. If you add a persistent disk, update `DATA_DIR` in `server.js` to point at the mounted path.
5. Deploy. You'll get a `*.onrender.com` URL — put that behind your own domain if you want (Render/Railway both support custom domains).

### Option B — a small VPS (DigitalOcean, Hetzner, etc.)

More control, and the filesystem is actually persistent by default.

```bash
git clone <your repo>
cd loopnovas
npm install
npm install -g pm2
ADMIN_PIN=yourpin pm2 start server.js --name loopnovas
pm2 save
pm2 startup   # follow the printed instructions so it survives reboots
```

Put nginx or Caddy in front for HTTPS and your domain. Caddy is the easiest — a two-line Caddyfile gets you automatic HTTPS:

```
yourdomain.com {
    reverse_proxy localhost:3000
}
```

## Notes on how it works

- **Orders** are created by `POST /api/orders` and stored server-side. No payment is collected on the site — you contact the customer to sort that out, same as before.
- **Tracking** verifies the contact info matches what was given at checkout before showing the order or its chat — that's the only access control for customers, so don't treat it as strong security.
- **Chat** is plain polling (checks for new messages every few seconds), not WebSockets — simpler to host and good enough at small scale. If you outgrow it, swapping in `ws` for real-time push is a reasonable next step.
- **Admin** logs in with the PIN and gets a bearer token (kept in `localStorage`, valid 12 hours). This is basic gating, not bank-grade auth — fine for keeping casual visitors out, not something to rely on if the data is sensitive.
- At real scale (hundreds of orders, multiple staff), swap the JSON-file store for a real database (SQLite via `better-sqlite3` is the easiest upgrade, same shape of code).
