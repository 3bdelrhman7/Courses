# 🎓 MyCourses — Courses website with protected video, EGP wallet & InstaPay / Vodafone Cash

A self-hosted courses platform. Students top up a **wallet balance in Egyptian
Pounds** via **InstaPay** or **Vodafone Cash**, then spend that balance to add
individual **lectures** to their account. Lecture videos are streamed through a
**token-protected proxy** so the files are never publicly reachable.

## Features

- **Catalog** — courses contain individually priced lectures.
- **Accounts** — register / login (bcrypt password hashing, JWT in an httpOnly cookie).
- **Wallet (EGP)** — top-up requests with a transfer reference; an admin verifies
  the InstaPay / Vodafone Cash transfer and credits the balance. Full ledger of
  every transaction.
- **Buy lectures with balance** — atomic balance deduction + enrollment, so you
  can never lose money on a double-click.
- **Protected video** — videos live in a private folder, never served statically.
  Playback goes through `/api/stream/:id?token=…` which requires **both** a valid
  stream token **and** the matching login session, supports HTTP Range seeking,
  and expires. Plus disabled download controls, an on-screen watermark of the
  viewer's email, and no exposed file paths.
- **Admin panel** at `/admin` — approve/reject top-ups, manage courses & lectures
  (with video upload), adjust user balances, edit payment methods and settings.
- **Extensible payments** — payment methods are data, not code. Add new ones from
  the admin Settings tab later.

## Quick start

```bash
cd courses-site
npm install
cp .env.example .env      # then edit the secrets
npm start
```

- Site: http://localhost:4000
- Admin: http://localhost:4000/admin

On first run it seeds an **admin account** from `.env`
(default `admin@example.com` / `admin123`) and default payment methods.

## ⚠️ Change before going live

In `.env`:

- `JWT_SECRET` and `STREAM_SECRET` — long random strings.
- `ADMIN_EMAIL` / `ADMIN_PASSWORD` — your real admin login.

## How the money flow works

1. Student registers → opens **Wallet**.
2. Chooses **InstaPay** or **Vodafone Cash**, enters the amount + the transfer
   reference, and submits a **top-up request** (status `pending`).
3. Admin → **Top-ups** tab → **Approve**. The amount is credited to the student's
   balance and recorded in the ledger.
4. Student opens a course and clicks **Add for X EGP** on a lecture. The price is
   deducted from the balance and the lecture appears under **My Lectures**.
5. Student can now watch it. Non-buyers get a "locked" screen.

## How video protection works

```
Browser ──GET /api/lectures/:id/access──► server checks: logged in? owns lecture?
        ◄── short-lived streamToken ────
Browser ──GET /api/stream/:id?token=…──► server checks: valid token + SAME session
        ◄── video bytes (Range supported) ──
```

- The real file path is never sent to the browser; only an opaque token.
- The token is bound to **user + lecture** and to a **2-hour** expiry.
- The stream endpoint also requires the login cookie, so a copied URL is useless
  to anyone not signed in as that user.
- Client-side: native download button removed, right-click/drag disabled,
  Picture-in-Picture off, and the viewer's email is watermarked on the video.

**Be realistic:** no browser-based system can stop screen recording. This setup
makes casual downloading and link-sharing impractical; for maximum protection,
serve HLS segments or use a streaming provider (Bunny Stream / Cloudflare Stream)
with DRM. The stream layer is isolated in `src/routes/stream.js`, so it can be
swapped for HLS without touching the rest of the app.

## Project layout

```
courses-site/
  server.js                 Express app, mounts routes, static front-end
  src/
    db.js                   SQLite schema + seed (better-sqlite3)
    auth.js                 sessions (JWT cookie), guards, stream-token signing
    money.js                EGP <-> piastres helpers (integer money)
    serialize.js            DB row -> API shape (converts piastres -> EGP)
    routes/
      auth.js               register / login / logout / me
      catalog.js            courses, lectures, purchase-with-balance, /access
      wallet.js             wallet dashboard, top-up requests, payment methods
      stream.js             token + session gated video streaming with Range
      admin.js              admin APIs (+ multer video upload)
  public/                   static front-end (HTML/CSS/JS, no build step)
    index.html  course.html  watch.html  login.html  register.html
    wallet.html account.html admin.html
    css/style.css  js/api.js
  storage/videos/           PRIVATE video files (gitignored)
  data/app.db               SQLite database (gitignored)
```

## Data model

- `users` — name, email, phone, password hash, role, `balance_minor`.
- `courses` / `lectures` — lectures hold `price_minor` and `video_file`.
- `enrollments` — which user owns which lecture.
- `transactions` — the money ledger (`topup` / `purchase` / `adjustment`),
  always with a status (`pending` / `approved` / `rejected`).
- `settings` — site name, minimum top-up, and the payment-methods list.

All money is stored as an **integer number of piastres** (1 EGP = 100 piastres)
to avoid floating-point rounding errors in balances.

## Adding a new payment method later

Admin → **Settings** → **Payment methods** → add a row (id, label, number,
holder, instructions) → Save. It shows up on the wallet page immediately. No code
changes needed.

## Notes on hosting

- Best on a normal server / VPS with disk (videos need real storage).
- If you deploy serverless (e.g. Vercel), the local disk is ephemeral — move the
  DB to a hosted Postgres and videos to object storage first.
- `MAX_UPLOAD_MB` in `.env` caps upload size (default 2048 MB). If you put Nginx
  in front, raise its `client_max_body_size` too.
