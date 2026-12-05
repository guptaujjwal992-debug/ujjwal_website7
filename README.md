# EMPLOY: backend + web app

Location-based jobs marketplace. **Zero npm dependencies**: Node.js ≥ 22.5 (uses the built-in `node:sqlite`).
One process serves the REST API (`/api/*`) and the glass-design web app (`public/`).

```bash
npm start            # http://localhost:3000  (creates ./data/employ.db and demo data on first run)
npm test             # 40 API tests on a throw-away database
```

Local demo logins (not created in production): `seeker@employ.local`, `employer1..6@employ.local` → `Demo@1234`; admin → `admin@employ.local` / `Admin@12345`.

## Project layout
| Path | What |
|---|---|
| `server.js` | database schema + migrations, auth, all API routes, matching engine, automations, static server |
| `lib/totp.js` | RFC 6238 authenticator codes (admin two-step verification) |
| `lib/mail.js` | outgoing email: Resend API when `RESEND_API_KEY` is set, otherwise printed to the log |
| `public/` | `index.html` (design), `app.js` (design prototype), `api.js` (replaces sample data with live API calls) |
| `test.js` | API test-suite |
| `.env.example`, `Dockerfile` | deployment |

## What is implemented
**Accounts & security** register / login / signed tokens with per-user versioning · scrypt password hashing · HMAC-signed tokens · password change & **email password-reset** (single-use, 1 h) · sessions are invalidated on password change/reset · **admin two-step verification (TOTP)**, secrets AES-GCM encrypted, replay-proof, mandatory in production · role checks on every route · rate limiting (login, signup, contact, messages, MFA) · proxy-aware client IPs · CSP / HSTS / nosniff headers · PDF/PNG/JPEG magic-byte checks · account deletion.

**Job seekers** profile with completion score and *visibility opt-out* · PDF resume (private) · map/radius search with filters (keyword, industry, type, work mode, min salary, posted-within, city/area), sorting (nearest / newest / salary / best match) and pagination · explainable 0-100 match score (weights editable by admin) · apply / withdraw · save jobs · recommendations · notifications · **messaging** with employers.

**Employers** company profile + **logo** · verification (PDF + admin review) · create / edit / pause / resume / close / repost jobs · unverified companies go through approval; verified publish instantly · applicants ranked by match, status pipeline (notifies the candidate), resume download · candidate search (only visible profiles) + **shortlist** · **messaging** · analytics.

**Admins** dashboard · users (search / filter / paginate / suspend) · verification queue · job moderation · reports · **contact-message inbox** · categories · audit log · match weights · **MFA setup**.

**Automations that really run** (toggles are saved per user)
| Automation | Behaviour |
|---|---|
| Job alerts (seeker) | when a job goes live, seekers within 25 km with match ≥ 60 get a notification (once per job) |
| Notify on status change (seeker + employer toggles) | candidate notified when the employer moves them in the pipeline |
| Auto-close after deadline (employer) | closes the job; otherwise the platform *expire* automation marks it `Expired` (can be reposted) |
| Duplicate-listing check (employer) | same title from the same company → flagged for admin review |
| Flag suspicious listings (admin) | listings that ask applicants for fees are held for review |
| Escalate repeated reports (admin) | 3 different reporters hide a live listing until a moderator decides |
| Auto-expire stale listings (admin) | listings without a deadline untouched for 90 days → `Expired` |

Platform-wide automations follow the admins' toggles (on unless every admin switches them off).

## Configuration
See `.env.example`. Minimum for production: `NODE_ENV=production`, `JWT_SECRET`, `DATA_DIR` on a persistent disk, `APP_URL`, `TRUST_PROXY`, and `RESEND_API_KEY` + `MAIL_FROM` for real password-reset emails.
First production start prints a random admin password once (or set `ADMIN_EMAIL` / `ADMIN_PASSWORD`). The admin must then open **Admin → Settings** to turn on two-step verification before the admin tools unlock.

**Docker:** `docker build -t employ . && docker run -p 3000:3000 -v employ-data:/data -e JWT_SECRET=... -e APP_URL=https://... -e TRUST_PROXY=1 employ`
**Backups:** the whole state is one SQLite file. Safe online copy: `sqlite3 data/employ.db "VACUUM INTO 'backup.db'"`.
**Upgrades:** the schema migrates itself on start (idempotent `ALTER TABLE`), so a database from the previous version just works.

## API overview
Auth `POST /api/auth/{register,login,forgot,reset,change-password}` · `GET|DELETE /api/me` · MFA `GET|POST /api/auth/mfa[/setup|/enable|/disable]`
Public `GET /api/jobs` (`q, location, industry, type, mode, minSalary, maxSalary, maxExperience, posted, radius, lat, lng, sort, page, pageSize, all`) · `/api/jobs/:id` · `/api/companies[/:id[/logo]]` · `/api/categories` · `/api/stats` · `/api/health` · `POST /api/contact` · `POST /api/ai/search`
Seeker `/api/seeker/{profile,resume,applications,saved,recommendations,dashboard}` · `POST /api/jobs/:id/{apply,save,report}`
Employer `/api/employer/{company,logo,verification,jobs,applicants,candidates,shortlist,dashboard}` · `PATCH /api/employer/applications/:id`
Messaging `/api/messages/{threads,threads/:applicationId,unread}`
Shared `/api/notifications` · `/api/automations`
Admin `/api/admin/{dashboard,users,employers,verifications,jobs,reports,contacts,categories,audit,analytics,settings}`

## Not built yet (needs a decision, key or provider)
* **AI-powered features**: resume → skills extraction and job-description drafting need an AI provider key. The assistant is deterministic search over real jobs by design.
* **Google Maps / geocoding**: the map is a radius view; "city or area" matches the listing's location text. Real geocoding needs a Maps/Places key.
* **Email other than password reset** (status updates, daily digests) · **file storage outside SQLite** (resumes/logos live in the DB, fine to a few thousand users).
* Employer ↔ seeker video/interview scheduling, subscriptions, multi-language (Version 2/3 roadmap).
