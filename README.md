# Qirāʾa — learn to read Arabic

A calm, mobile-first PWA that takes an English-speaking learner from the Arabic letters to
reading Al-Fatiha word by word, with a mentor who follows their progress.

- Design: [`docs/design.md`](docs/design.md) · Builder choices: [`docs/decisions.md`](docs/decisions.md)
- Scope of this build: **Milestones 1 and 2** (foundation + Level 0). Milestones 3–5 are not started.

## Stack

Cloudflare **Pages** (static app) + **Pages Functions** (`/api/*`) + **D1** (SQLite) + **R2** (audio).
Vanilla JS + Vite on the client, Vitest for tests. No server framework; Web Push and password
hashing use Web Crypto directly.

```
functions/api/[[path]].js   Pages Function → src/server/app.js
src/server/                 router, auth, progress, notes, push (VAPID), TTS providers
src/client/                 app shell, home, lesson player (7 steps), tracing canvas, mentor screens
content/level0/             lesson data (JSON) — letters, 6 units, 32 lessons
content/sources/quran/      Uthmani text snapshot imported from the Quran.com API
scripts/                    content build + validation, Quran import, VAPID keys, icons, dev launcher
migrations/                 D1 schema
public/                     service worker, manifest, icons
tests/                      Vitest suites (auth/linking, progress, notifications, audio, content)
```

## Setup

Requirements: **Node 22.5+** (Node's built-in `node:sqlite` is used by the tests) and npm.

```powershell
npm install
npm run vapid        # writes VAPID keys into .dev.vars (gitignored)
npm test             # 45 tests
npm run dev          # build, apply D1 migrations locally, start wrangler pages dev on :8788
```

Open http://localhost:8788 and sign in with Google or email (Firebase Authentication; `localhost` is
an authorized domain by default). Choose **mentor** in one browser profile and **learner** in another,
generate an invite code as the mentor and enter it on the learner's home screen.

`npm run dev` keeps local D1/R2 state in `.wrangler/state`. When the project lives in a very deep
Windows folder, wrangler's state path goes over the 260-character limit and local D1 fails with
"internal error"; the launcher then moves state to `%TEMP%\arabic-pwa-wrangler-state`
(override with `LOCAL_STATE_DIR`).

### Scripts

| Command | What it does |
|---|---|
| `npm run build` | Expands content → validates it → `vite build` into `dist/`. Fails if content is invalid. |
| `npm run validate` | Content validation only (Arabic text, English meaning, audio source, vowelling, draft status, Qur'an text matches source). |
| `npm test` | Rebuilds the content catalog, then runs all Vitest suites. |
| `npm run dev` | Local Pages + Functions + D1 + R2 via wrangler. |
| `npm run fetch:quran [surah…]` | Re-imports Qur'anic text from the Quran.com API into `content/sources/quran/`. |
| `npm run vapid` | Generates a VAPID key pair into `.dev.vars`. |
| `npm run deploy` | Builds and runs `wrangler pages deploy dist`. |

## Environment variables and secrets

Local values live in **`.dev.vars`** (gitignored; template in `.dev.vars.example`). In production,
set non-secret values in `wrangler.toml [vars]` and secrets with `wrangler pages secret put`.

| Name | Secret? | Required | Purpose |
|---|---|---|---|
| `FIREBASE_PROJECT_ID` | no | yes | Firebase project whose ID tokens are accepted (`arabiclearning-48ab0`, set in `wrangler.toml`). |
| `VAPID_PUBLIC_KEY` | no (public) | for real push | Web Push application server key (base64url, uncompressed P-256). |
| `VAPID_PRIVATE_KEY` | **yes** | for real push | Matching private key (`d`, base64url). |
| `VAPID_SUBJECT` | no | recommended | `mailto:` or `https:` contact for push services. |
| `TTS_PROVIDER` | no | no | `mock` (default) or `google`. |
| `GOOGLE_TTS_API_KEY` | **yes** | for real TTS | Google Cloud Text-to-Speech API key (enable the API on the key's project). |
| `GOOGLE_TTS_VOICE` | no | no | Default `ar-XA-Wavenet-B`. |

Bindings (in `wrangler.toml`): `DB` → D1 database `arabic-db`; `AUDIO` → R2 bucket `arabic-audio`.

**Without credentials:** with no VAPID keys every notification is still recorded in
`notification_log` with `delivery = logged:no-vapid-keys` (see `GET /api/notifications`).
With no TTS key the **mock provider** returns a soft tone so the whole audio path (synthesis →
R2 cache → playback at 1× / 0.75×) works end to end.

## Languages and motivation

- The whole app is available in **English, Arabic (right-to-left) and Japanese**, switchable on the
  sign-in screen and in Settings. Nothing mixes: UI text, lesson content, numbers, dates, errors and
  push notifications all follow the chosen language. Japanese shows pronunciation in katakana.
- Qur'an: word meanings in English (Quran.com); each verse also has Ryoichi Mita's Japanese
  translation and Tafsir al-Muyassar in Arabic, imported by `npm run fetch:quran`.
- Motivation: XP, levels, a daily streak with streak freezes, a daily goal, 15 badges and a
  celebration after every lesson. Mentors see each learner's level, XP and streak.

## Sign-in and security

- **Firebase Authentication** (Google, or email + password with a verified email). The server
  verifies the Firebase ID token itself and issues its own HttpOnly session cookie; no passwords
  are stored in D1. Roles (learner/mentor) are chosen once on first sign-in.
- **Rate limits** on sign-in, invite-code linking and invite creation; **CSP**, HSTS,
  anti-framing and other headers in `public/_headers`.

### Firebase setup

1. **Authorized domains** include `arabic-learning-ep9.pages.dev`; add any custom domain later
   (Authentication → Settings → Authorized domains).
2. Google and email/password sign-in are already enabled.
3. The browser API key is **restricted** to `arabic-learning-ep9.pages.dev` (and its preview
   subdomains), `arabiclearning-48ab0.firebaseapp.com`, and `localhost:8788` / `localhost:5173`.
   Add any new domain there (Google Cloud → APIs & Services → Credentials) before using it.
4. Optional, recommended: **Authentication → Settings → User account linking**: keep "one account
   per email"; and turn on **email enumeration protection**.

## Production

- **Live:** https://arabic-learning-ep9.pages.dev (Cloudflare Pages project `arabic-learning`)
- **D1:** `arabic-db` created and migrated; bound in `[env.production]` in `wrangler.toml`.
- **Web Push:** production VAPID keys are stored as Pages secrets (not in the repo).
- **R2:** bucket `arabic-audio`, bound as `AUDIO` (mentor recordings and the TTS cache).
- **Automatic deploys:** `.github/workflows/deploy.yml` tests every push and PR, and deploys
  `main`. It uses the repository secret `CLOUDFLARE_API_TOKEN` (Pages: Edit, D1: Edit) and the repo
  variable `CLOUDFLARE_ACCOUNT_ID`, both set.

## Deploy to Cloudflare from scratch

For a fresh account (the production setup above already did these):

```powershell
npx wrangler login
npx wrangler d1 create arabic-db            # copy the database_id into wrangler.toml
npx wrangler r2 bucket create arabic-audio
npx wrangler pages project create arabic-reading-pwa --production-branch main
npm run db:migrate:remote
npx wrangler pages secret put VAPID_PUBLIC_KEY  --project-name arabic-reading-pwa
npx wrangler pages secret put VAPID_PRIVATE_KEY --project-name arabic-reading-pwa
npx wrangler pages secret put GOOGLE_TTS_API_KEY --project-name arabic-reading-pwa   # optional
npm run deploy
```

Set `VAPID_SUBJECT` (and `TTS_PROVIDER=google` if you added a key) under `[vars]` in
`wrangler.toml`, or as environment variables in the Pages dashboard. Use a **separate** VAPID key
pair for production; existing push subscriptions are tied to the key they were made with.

### Still needed from a human

- A Cloudflare account; the real D1 `database_id`.
- Production VAPID keys and a real contact for `VAPID_SUBJECT`.
- Optionally, a Google Cloud TTS key (or recordings from the mentor, which take precedence anyway).
- **Content review:** every Level 0 lesson is `"status": "draft"`. A qualified teacher should
  check the authored Arabic (letters, examples, drills) and the English glosses before release.

## How it fits the design

- **Roles and linking:** sign-up chooses learner or mentor; a mentor's 8-character invite code
  (single use, 7 days) links one learner. Covered by `tests/auth.test.js`.
- **Notifications:** first lesson completion → mentor; a mentor note → learner. Real
  VAPID + aes128gcm requests are built and **decrypted in the tests** (`tests/notifications.test.js`).
- **Home (§7):** breadcrumb `Level · Unit · Lesson` with a progress bar, one Continue card,
  Review (N), unread notes. Driven by `GET /api/home` from D1 progress.
- **Lesson player (§5.2):** Meet → Listen & repeat → Trace (canvas) → Recognise → Distinguish →
  Read → Wrap up, generated from lesson data (`src/client/steps.js`). The step is saved as you go
  and resumed later.
- **Audio (§6.1):** mentor recording (R2) → content URL → TTS cached in R2; slow 0.75× playback;
  "Find audio online" on every item.
- **Qur'anic text** is imported, never typed: `content/sources/quran/001.json` from the Quran.com
  API (Uthmani). The validator fails the build if any Qur'anic word differs from that snapshot.

## Known limitations

- The Claude desktop app's built-in browser pane refuses service-worker registration, so
  installing and push can't be tried there; in Edge/Chrome the worker registers and activates.
  On iOS, Web Push works only after "Add to Home Screen".
- Review scheduling is a simple interval ladder; full spaced repetition is Milestone 3.
