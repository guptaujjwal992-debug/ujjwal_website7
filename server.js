'use strict';
/**
 * EMPLOY backend - zero dependencies. Needs Node >= 22.5 (built-in node:sqlite).
 * REST API under /api, serves the web app from ./public.
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { totpSecret, totpVerify, otpauthUri } = require('./lib/totp');
const mail = require('./lib/mail');
const geoLib = require('./lib/geo');
const aiLib = require('./lib/ai');

/* ------------------------------ config ------------------------------ */
function loadEnvFile(file) {
  if (!fs.existsSync(file)) return;
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    const k = line.slice(0, eq).trim();
    let v = line.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (k && !(k in process.env)) process.env[k] = v;
  }
}
loadEnvFile(path.join(__dirname, '.env'));

const PORT = +process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_FILE = process.env.DB_FILE || path.join(DATA_DIR, 'employ.db');
const PROD = process.env.NODE_ENV === 'production';
const CENTER = { lat: +process.env.DEFAULT_LAT || 26.8010, lng: +process.env.DEFAULT_LNG || 84.5037 }; // Bettiah
const ENV_GMAPS_KEY = String(process.env.GOOGLE_MAPS_API_KEY || '').trim();
const ENV_RESEND_KEY = String(process.env.RESEND_API_KEY || '').trim();
const ENV_MAIL_FROM = String(process.env.MAIL_FROM || '').trim();
const APP_URL = (process.env.APP_URL || `http://localhost:${PORT}`).replace(/\/$/, '');
const TRUST_PROXY = +process.env.TRUST_PROXY || 0; // number of reverse proxies in front of the app (0 = none)
// Admin accounts must use two-step verification. Defaults to on in production; override with REQUIRE_ADMIN_MFA=0/1.
const requireMfa = () => (process.env.REQUIRE_ADMIN_MFA ? process.env.REQUIRE_ADMIN_MFA === '1' : PROD);
const MAX_BODY = 3 * 1024 * 1024;
const TOKEN_TTL = 7 * 24 * 3600;
fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });

function loadSecret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  if (PROD) throw new Error('JWT_SECRET must be set in production');
  const f = path.join(DATA_DIR, '.secret');
  if (fs.existsSync(f)) return fs.readFileSync(f, 'utf8');
  const s = crypto.randomBytes(48).toString('hex');
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(f, s, { mode: 0o600 });
  return s;
}
const SECRET = loadSecret();

/* ------------------------------ database ------------------------------ */
const db = new DatabaseSync(DB_FILE);
db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');
db.exec(`
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY, role TEXT NOT NULL CHECK(role IN('seeker','employer','admin')),
  name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, pass_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Active', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS seeker_profiles(
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  headline TEXT, city TEXT, state TEXT, phone TEXT, education TEXT, skills TEXT, languages TEXT,
  pref_industries TEXT, expected_salary TEXT, emp_type TEXT, work_mode TEXT, bio TEXT,
  experience REAL DEFAULT 0, lat REAL, lng REAL,
  resume_name TEXT, resume_blob BLOB, resume_at TEXT, updated_at TEXT);
CREATE TABLE IF NOT EXISTS companies(
  id INTEGER PRIMARY KEY, owner_id INTEGER UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL, industry TEXT, website TEXT, phone TEXT, email TEXT, address TEXT, city TEXT,
  description TEXT, lat REAL, lng REAL,
  verification TEXT NOT NULL DEFAULT 'Unverified', reg_number TEXT, verification_notes TEXT,
  verification_doc_name TEXT, verification_doc BLOB, verification_submitted_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS jobs(
  id INTEGER PRIMARY KEY, company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  title TEXT NOT NULL, industry TEXT, emp_type TEXT, work_mode TEXT, salary_min INTEGER, salary_max INTEGER,
  vacancies INTEGER DEFAULT 1, experience REAL DEFAULT 0, location TEXT, lat REAL, lng REAL, deadline TEXT,
  skills TEXT, description TEXT, responsibilities TEXT, requirements TEXT,
  status TEXT NOT NULL DEFAULT 'Draft', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT);
CREATE INDEX IF NOT EXISTS jobs_status ON jobs(status);
CREATE TABLE IF NOT EXISTS applications(
  id INTEGER PRIMARY KEY, job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  seeker_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'Submitted', score INTEGER, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT, UNIQUE(job_id, seeker_id));
CREATE TABLE IF NOT EXISTS saved_jobs(
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(user_id, job_id));
CREATE TABLE IF NOT EXISTS shortlist(
  employer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seeker_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY(employer_id, seeker_id));
CREATE TABLE IF NOT EXISTS notifications(
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text TEXT NOT NULL, is_read INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS reports(
  id INTEGER PRIMARY KEY, job_id INTEGER REFERENCES jobs(id) ON DELETE CASCADE, reporter_id INTEGER,
  reason TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'Open', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS categories(name TEXT PRIMARY KEY, icon TEXT, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS audit_logs(
  id INTEGER PRIMARY KEY, actor_id INTEGER, actor TEXT, action TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS automations(
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, key TEXT NOT NULL, enabled INTEGER NOT NULL,
  PRIMARY KEY(user_id, key));
CREATE TABLE IF NOT EXISTS contacts(
  id INTEGER PRIMARY KEY, name TEXT, email TEXT, message TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS reset_tokens(
  token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
`);
db.exec(`
CREATE TABLE IF NOT EXISTS messages(
  id INTEGER PRIMARY KEY, application_id INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, read_at TEXT);
CREATE INDEX IF NOT EXISTS messages_app ON messages(application_id, id);
CREATE TABLE IF NOT EXISTS job_alerts(
  job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY(job_id, user_id));
CREATE TABLE IF NOT EXISTS outbox(
  id INTEGER PRIMARY KEY, to_addr TEXT, subject TEXT, status TEXT, error TEXT, created_at TEXT);
`);
/* Idempotent column migrations: safe on a brand-new database and on one created by an earlier version. */
function addCol(table, col, ddl) {
  if (!db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
}
addCol('users', 'token_ver', 'INTEGER NOT NULL DEFAULT 0');       // bump to sign a user out everywhere
addCol('users', 'mfa_secret', 'TEXT');
addCol('users', 'mfa_enabled', 'INTEGER NOT NULL DEFAULT 0');
addCol('users', 'mfa_last_step', 'INTEGER NOT NULL DEFAULT 0');   // blocks re-use of a TOTP code
addCol('companies', 'logo', 'BLOB');
addCol('companies', 'logo_type', 'TEXT');
addCol('seeker_profiles', 'discoverable', 'INTEGER NOT NULL DEFAULT 1');
addCol('contacts', 'status', "TEXT NOT NULL DEFAULT 'New'");
db.exec('CREATE INDEX IF NOT EXISTS apps_seeker ON applications(seeker_id); CREATE INDEX IF NOT EXISTS jobs_company ON jobs(company_id); CREATE INDEX IF NOT EXISTS notif_user ON notifications(user_id, is_read)');
const q = {
  get: (s, ...a) => db.prepare(s).get(...a),
  all: (s, ...a) => db.prepare(s).all(...a),
  run: (s, ...a) => db.prepare(s).run(...a),
};
function tx(fn) {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}
const now = () => new Date().toISOString().slice(0, 19).replace('T', ' ');

/* ------------------------------ helpers ------------------------------ */
class HttpError extends Error { constructor(status, msg, extra) { super(msg); this.status = status; this.extra = extra; } }
const bad = (m) => new HttpError(400, m);
const b64u = (b) => Buffer.from(b).toString('base64url');
function clientIp(req) {
  if (TRUST_PROXY > 0) { // the rightmost entries are added by our own proxies; anything further left is client-controlled
    const parts = String(req.headers['x-forwarded-for'] || '').split(',').map((x) => x.trim()).filter(Boolean);
    if (parts.length) return parts[Math.max(0, parts.length - TRUST_PROXY)];
  }
  return req.socket.remoteAddress || '?';
}
const MFA_KEY = crypto.createHash('sha256').update('employ-mfa|' + SECRET).digest();
function encSecret(plain) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', MFA_KEY, iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), ct].map((b) => b.toString('base64url')).join('.');
}
function decSecret(stored) {
  const [iv, tag, ct] = String(stored).split('.').map((x) => Buffer.from(x, 'base64url'));
  const d = crypto.createDecipheriv('aes-256-gcm', MFA_KEY, iv); d.setAuthTag(tag);
  return Buffer.concat([d.update(ct), d.final()]).toString('utf8');
}
function getIntegrations() {
  const r = q.get("SELECT value FROM settings WHERE key='integrations'");
  const saved = r ? JSON.parse(r.value) : {};
  let resendKey = ENV_RESEND_KEY;
  if (saved.resendEnc) { try { resendKey = decSecret(saved.resendEnc); } catch {} }
  return {
    googleMapsKey: saved.googleMapsKey !== undefined ? saved.googleMapsKey : ENV_GMAPS_KEY,
    resendApiKey: resendKey,
    mailFrom: saved.mailFrom || ENV_MAIL_FROM || 'EMPLOY <onboarding@resend.dev>',
  };
}
function syncIntegrations() {
  const cfg = getIntegrations();
  if (cfg.resendApiKey) process.env.RESEND_API_KEY = cfg.resendApiKey;
  else if (!ENV_RESEND_KEY) delete process.env.RESEND_API_KEY;
  if (cfg.mailFrom) process.env.MAIL_FROM = cfg.mailFrom;
  return cfg;
}
const getGoogleMapsKey = () => getIntegrations().googleMapsKey;
const maskKey = (k) => !k ? '' : k.length <= 8 ? '••••' : k.slice(0, 4) + '••••' + k.slice(-4);
syncIntegrations();

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  return 'scrypt$' + salt.toString('hex') + '$' + crypto.scryptSync(pw, salt, 64).toString('hex');
}
function verifyPassword(pw, stored) {
  const [alg, salt, hash] = String(stored).split('$');
  if (alg !== 'scrypt') return false;
  const h = crypto.scryptSync(pw, Buffer.from(salt, 'hex'), 64);
  const s = Buffer.from(hash, 'hex');
  return s.length === h.length && crypto.timingSafeEqual(h, s);
}
const DUMMY_HASH = hashPassword('dummy-password-for-timing');
function sign(payload) {
  const h = b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT' })), p = b64u(JSON.stringify(payload));
  const s = crypto.createHmac('sha256', SECRET).update(h + '.' + p).digest('base64url');
  return `${h}.${p}.${s}`;
}
function verify(token) {
  const parts = String(token).split('.');
  if (parts.length !== 3) return null;
  const exp = crypto.createHmac('sha256', SECRET).update(parts[0] + '.' + parts[1]).digest();
  const got = Buffer.from(parts[2], 'base64url');
  if (got.length !== exp.length || !crypto.timingSafeEqual(got, exp)) return null;
  try {
    const p = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
    return p.exp > Date.now() / 1000 ? p : null;
  } catch { return null; }
}
function str(v, max = 200, { required = false, name = 'field' } = {}) {
  if (v === undefined || v === null || v === '') { if (required) throw bad(`${name} is required`); return null; }
  if (typeof v !== 'string' && typeof v !== 'number') throw bad(`${name} is invalid`);
  const s = String(v).trim();
  if (required && !s) throw bad(`${name} is required`);
  if (s.length > max) throw bad(`${name} is too long (max ${max})`);
  return s || null;
}
function num(v, { min = -1e12, max = 1e12, name = 'number', int = false } = {}) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw bad(`${name} is invalid`);
  return int ? Math.round(n) : n;
}
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;
function oneOf(v, list, name) { if (v == null || v === '') return null; if (!list.includes(v)) throw bad(`${name} must be one of: ${list.join(', ')}`); return v; }
const EMP_TYPES = ['Full-time', 'Part-time', 'Contract', 'Internship'];
const WORK_MODES = ['On-site', 'Hybrid', 'Remote'];
const APP_STATUSES = ['Submitted', 'Under Review', 'Shortlisted', 'Interview', 'Selected', 'Rejected'];

function haversine(lat1, lng1, lat2, lng2) {
  if ([lat1, lng1, lat2, lng2].some((v) => v == null)) return null;
  const R = 6371, rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad, dLng = (lng2 - lng1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
const tokens = (s) => String(s || '').toLowerCase().split(/[,;/]+/).map((x) => x.trim()).filter(Boolean);
const money = (n) => '₹' + Number(n).toLocaleString('en-IN');
const salaryText = (a, b) => a && b ? `${money(a)}–${Number(b).toLocaleString('en-IN')} / month` : a ? `From ${money(a)} / month` : b ? `Up to ${money(b)} / month` : 'Not disclosed';
function audit(user, action) { q.run('INSERT INTO audit_logs(actor_id,actor,action,created_at) VALUES(?,?,?,?)', user ? user.id : null, user ? `${user.role}:${user.name}` : 'system', action, now()); }
function notify(userId, text, emailSubject) {
  q.run('INSERT INTO notifications(user_id,text,created_at) VALUES(?,?,?)', userId, text, now());
  if (emailSubject && process.env.RESEND_API_KEY) {
    const u = q.get('SELECT email,status FROM users WHERE id=?', userId);
    if (u && u.email && u.status === 'Active') sendMail(u.email, emailSubject, `${text}\n\nOpen EMPLOY: ${APP_URL}`);
  }
}
function autoOn(userId, key, dflt = 1) { const r = q.get('SELECT enabled FROM automations WHERE user_id=? AND key=?', userId, key); return r ? !!r.enabled : !!dflt; }
/** Platform-wide automations follow the admins' toggles: on unless every active admin has switched it off. */
function adminAuto(key) {
  const admins = q.all("SELECT id FROM users WHERE role='admin' AND status='Active'");
  return !admins.length || admins.some((a) => autoOn(a.id, key));
}
function notifyAdmins(text) { for (const a of q.all("SELECT id FROM users WHERE role='admin' AND status='Active'")) notify(a.id, text); }
/** Fire-and-forget email. Only metadata is stored: bodies can contain secrets such as password-reset links. */
function sendMail(to, subject, text) {
  const id = Number(q.run('INSERT INTO outbox(to_addr,subject,status,created_at) VALUES(?,?,?,?)', to, subject, 'queued', now()).lastInsertRowid);
  Promise.resolve().then(() => mail.send({ to, subject, text }))
    .then((r) => q.run('UPDATE outbox SET status=? WHERE id=?', (r && r.status) || 'sent', id))
    .catch((e) => { console.error('[mail] failed:', e.message); try { q.run('UPDATE outbox SET status=?, error=? WHERE id=?', 'failed', String(e.message).slice(0, 300), id); } catch {} });
}

/* ------------------------------ matching engine ------------------------------ */
function weights() {
  const r = q.get("SELECT value FROM settings WHERE key='weights'");
  return Object.assign({ skills: 35, experience: 20, distance: 25, industry: 10, type: 10 }, r ? JSON.parse(r.value) : {});
}
function matchScore(job, sp, distKm) {
  const w = weights(), total = Object.values(w).reduce((a, b) => a + b, 0) || 100, why = [];
  let pts = 0;
  const js = tokens(job.skills), ss = tokens(sp && sp.skills);
  if (js.length) {
    const hit = js.filter((x) => ss.some((y) => y === x || y.includes(x) || x.includes(y)));
    pts += w.skills * (hit.length / js.length);
    why.push(hit.length ? `${hit.length}/${js.length} required skills match (${hit.join(', ')})` : 'no listed skills match your profile yet');
  } else pts += w.skills * 0.5;
  const need = job.experience || 0, have = sp && sp.experience != null ? sp.experience : 0;
  const exp = need <= 0 ? 1 : Math.min(1, have / need);
  pts += w.experience * exp;
  why.push(need > 0 ? `experience ${have}/${need} yrs` : 'no experience required');
  if (distKm != null) { pts += w.distance * Math.max(0, 1 - distKm / 50); why.push(`${distKm.toFixed(1)} km away`); }
  const pi = tokens(sp && sp.pref_industries);
  if (pi.includes(String(job.industry || '').toLowerCase())) { pts += w.industry; why.push('in a preferred industry'); }
  if (sp && sp.emp_type && sp.emp_type === job.emp_type) { pts += w.type; why.push(`${job.emp_type} as you prefer`); }
  return { score: Math.max(0, Math.min(100, Math.round((pts / total) * 100))), why };
}

/** 'Daily job alerts' automation: when a job goes live, tell nearby seekers it fits. One alert per job per seeker, ever. */
function alertSeekers(jobId) {
  try {
    const j = q.get(`${JOB_SELECT} WHERE j.id=?`, jobId);
    if (!j || j.status !== 'Published') return;
    const rows = q.all("SELECT sp.* FROM seeker_profiles sp JOIN users u ON u.id=sp.user_id WHERE u.status='Active' AND sp.skills IS NOT NULL LIMIT 5000");
    for (const sp of rows) {
      if (!autoOn(sp.user_id, 'alerts')) continue;
      const d = haversine(sp.lat ?? CENTER.lat, sp.lng ?? CENTER.lng, j.lat, j.lng);
      if (d == null || d > 25) continue;
      const m = matchScore(j, sp, d);
      if (m.score < 60) continue;
      if (q.run('INSERT OR IGNORE INTO job_alerts(job_id,user_id) VALUES(?,?)', jobId, sp.user_id).changes) notify(sp.user_id, `New job near you: ${j.title} at ${j.company_name} (${d.toFixed(1)} km, match ${m.score}/100)`);
    }
  } catch (e) { console.error('[alerts]', e.message); }
}

/* ------------------------------ serializers ------------------------------ */
function jobOut(j, extra = {}) {
  return {
    id: j.id, title: j.title, companyId: j.company_id, company: j.company_name, companyVerified: j.verification === 'Verified',
    industry: j.industry, type: j.emp_type, mode: j.work_mode, salary: salaryText(j.salary_min, j.salary_max),
    salaryMin: j.salary_min, salaryMax: j.salary_max, vacancies: j.vacancies, experience: j.experience,
    location: j.location, lat: j.lat, lng: j.lng, deadline: j.deadline, skills: tokens(j.skills),
    description: j.description, responsibilities: j.responsibilities, requirements: j.requirements,
    status: j.status, createdAt: j.created_at, ...extra,
  };
}
const JOB_SELECT = `SELECT j.*, c.name AS company_name, c.verification, c.owner_id FROM jobs j JOIN companies c ON c.id=j.company_id`;
const PUBLIC_WHERE = `j.status='Published' AND (j.deadline IS NULL OR j.deadline='' OR j.deadline>=date('now'))
  AND EXISTS(SELECT 1 FROM users u WHERE u.id=c.owner_id AND u.status='Active')`;
function seekerLocation(userId, qs) {
  const lat = num(qs.lat, { min: -90, max: 90 }), lng = num(qs.lng, { min: -180, max: 180 });
  if (lat != null && lng != null) return { lat, lng };
  if (userId) { const p = q.get('SELECT lat,lng FROM seeker_profiles WHERE user_id=?', userId); if (p && p.lat != null) return { lat: p.lat, lng: p.lng }; }
  return CENTER;
}

/* ------------------------------ rate limit ------------------------------ */
const hits = new Map();
function limited(key, max, windowMs) {
  const t = Date.now(), r = hits.get(key);
  if (!r || r.reset < t) { hits.set(key, { n: 1, reset: t + windowMs }); return false; }
  return ++r.n > max;
}
setInterval(() => { const t = Date.now(); for (const [k, v] of hits) if (v.reset < t) hits.delete(k); }, 60000).unref();

/* ------------------------------ router ------------------------------ */
const routes = [];
function route(method, pattern, role, handler) {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ method, pattern, re, keys, role, handler });
}
const need = (u, ...roles) => { if (!u) throw new HttpError(401, 'Please log in'); if (!roles.includes(u.role)) throw new HttpError(403, 'Not allowed for your role'); };
const idParam = (v) => { const n = Number(v); if (!Number.isInteger(n) || n < 1) throw new HttpError(404, 'Not found'); return n; };

/* ======================================================================
   AUTH
   ====================================================================== */
function issue(user) { return sign({ sub: user.id, role: user.role, tv: user.token_ver || 0, exp: Math.floor(Date.now() / 1000) + TOKEN_TTL }); }
const userOut = (u) => ({ id: u.id, name: u.name, email: u.email, role: u.role, status: u.status });
function checkPassword(pw) {
  if (typeof pw !== 'string' || pw.length < 8 || pw.length > 100) throw bad('Password must be 8-100 characters');
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) throw bad('Password needs at least one letter and one number');
}
route('POST', '/api/auth/register', null, ({ body, ip }) => {
  if (limited('reg:' + ip, 10, 3600e3)) throw new HttpError(429, 'Too many sign-ups, try later');
  const role = oneOf(body.role, ['seeker', 'employer'], 'role');
  if (!role) throw bad('role must be seeker or employer');
  const name = str(body.name, 80, { required: true, name: 'name' });
  const email = String(body.email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email)) throw bad('A valid email is required');
  checkPassword(body.password);
  if (q.get('SELECT id FROM users WHERE email=?', email)) throw new HttpError(409, 'An account with this email already exists');
  const u = tx(() => {
    const r = q.run('INSERT INTO users(role,name,email,pass_hash,created_at) VALUES(?,?,?,?,?)', role, name, email, hashPassword(body.password), now());
    const id = Number(r.lastInsertRowid);
    if (role === 'seeker') q.run('INSERT INTO seeker_profiles(user_id,updated_at) VALUES(?,?)', id, now());
    else q.run('INSERT INTO companies(owner_id,name,email,lat,lng) VALUES(?,?,?,?,?)', id, name + "'s company", email, CENTER.lat, CENTER.lng);
    return q.get('SELECT * FROM users WHERE id=?', id);
  });
  audit(u, 'registered');
  return { status: 201, data: { token: issue(u), user: userOut(u) } };
});
route('POST', '/api/auth/login', null, ({ body, ip }) => {
  const email = String(body.email || '').trim().toLowerCase();
  if (limited('login:' + ip, 20, 600e3) || limited('loginE:' + email, 8, 600e3)) throw new HttpError(429, 'Too many attempts. Wait a few minutes.');
  const u = q.get('SELECT * FROM users WHERE email=?', email);
  const ok = verifyPassword(String(body.password || ''), u ? u.pass_hash : DUMMY_HASH);
  if (!u || !ok) throw new HttpError(401, 'Incorrect email or password');
  if (u.status !== 'Active') throw new HttpError(403, 'This account is suspended');
  if (u.mfa_enabled) { // password was correct: now ask for the authenticator code
    if (!String(body.code || '').trim()) throw new HttpError(401, 'Enter the 6-digit code from your authenticator app', { mfaRequired: true });
    if (limited('mfa:' + u.id, 6, 600e3)) throw new HttpError(429, 'Too many code attempts. Wait a few minutes.');
    const step = totpVerify(decSecret(u.mfa_secret), body.code, { lastStep: u.mfa_last_step });
    if (!step) throw new HttpError(401, 'That code is incorrect or already used', { mfaRequired: true });
    q.run('UPDATE users SET mfa_last_step=? WHERE id=?', step, u.id);
  }
  audit(u, 'logged in');
  return { token: issue(u), user: userOut(u) };
});
route('GET', '/api/me', 'any', ({ user }) => ({ user: userOut(user) }));
route('POST', '/api/auth/change-password', 'any', ({ user, body }) => {
  const full = q.get('SELECT * FROM users WHERE id=?', user.id);
  if (!verifyPassword(String(body.current || ''), full.pass_hash)) throw new HttpError(403, 'Current password is incorrect');
  checkPassword(body.password);
  q.run('UPDATE users SET pass_hash=?, token_ver=token_ver+1 WHERE id=?', hashPassword(body.password), user.id);
  audit(user, 'changed password');
  // every other session is now signed out; this one continues with a fresh token
  return { ok: true, token: issue(q.get('SELECT * FROM users WHERE id=?', user.id)) };
});
route('POST', '/api/auth/forgot', null, ({ body, ip }) => {
  if (limited('forgot:' + ip, 5, 3600e3)) throw new HttpError(429, 'Too many requests');
  const email = String(body.email || '').trim().toLowerCase();
  const u = q.get('SELECT id FROM users WHERE email=?', email);
  if (u) {
    const t = crypto.randomBytes(24).toString('hex');
    q.run('INSERT INTO reset_tokens(token_hash,user_id,expires) VALUES(?,?,?)', crypto.createHash('sha256').update(t).digest('hex'), u.id, Date.now() + 3600e3);
    sendMail(email, 'Reset your EMPLOY password',
      `Hello,\n\nUse this link within one hour to choose a new password:\n${APP_URL}/#reset-${t}\n\nIf you did not ask for this, you can ignore this email.`);
  }
  return { ok: true, message: 'If that email exists, a reset link has been sent.' };
});
route('POST', '/api/auth/reset', null, ({ body }) => {
  checkPassword(body.password);
  const h = crypto.createHash('sha256').update(String(body.token || '')).digest('hex');
  const r = q.get('SELECT * FROM reset_tokens WHERE token_hash=? AND expires>?', h, Date.now());
  if (!r) throw bad('Reset link is invalid or expired');
  q.run('UPDATE users SET pass_hash=?, token_ver=token_ver+1 WHERE id=?', hashPassword(body.password), r.user_id);
  q.run('DELETE FROM reset_tokens WHERE user_id=?', r.user_id);
  return { ok: true };
});
route('DELETE', '/api/me', 'any', ({ user }) => {
  if (user.role === 'admin') throw new HttpError(403, 'Admin accounts cannot be self-deleted');
  q.run('DELETE FROM users WHERE id=?', user.id);
  audit(user, 'deleted own account');
  return { ok: true };
});

/* ---------- two-step verification (TOTP) for admins ---------- */
const mfaRow = (id) => q.get('SELECT mfa_secret,mfa_enabled,mfa_last_step,pass_hash FROM users WHERE id=?', id);
route('GET', '/api/auth/mfa', 'admin', ({ user }) => ({ enabled: !!mfaRow(user.id).mfa_enabled, required: requireMfa() }));
route('POST', '/api/auth/mfa/setup', 'admin', ({ user }) => {
  if (mfaRow(user.id).mfa_enabled) throw bad('Two-step verification is already on');
  const secret = totpSecret();
  q.run('UPDATE users SET mfa_secret=?, mfa_enabled=0, mfa_last_step=0 WHERE id=?', encSecret(secret), user.id);
  return { secret, otpauth: otpauthUri(secret, user.email, 'EMPLOY') };
});
route('POST', '/api/auth/mfa/enable', 'admin', ({ user, body }) => {
  const r = mfaRow(user.id);
  if (r.mfa_enabled) throw bad('Two-step verification is already on');
  if (!r.mfa_secret) throw bad('Start the setup first');
  if (limited('mfa:' + user.id, 6, 600e3)) throw new HttpError(429, 'Too many code attempts. Wait a few minutes.');
  const step = totpVerify(decSecret(r.mfa_secret), body.code, { lastStep: 0 });
  if (!step) throw bad('That code is incorrect. Check your authenticator app and the time on your phone.');
  q.run('UPDATE users SET mfa_enabled=1, mfa_last_step=? WHERE id=?', step, user.id);
  audit(user, 'enabled two-step verification');
  return { ok: true };
});
route('POST', '/api/auth/mfa/disable', 'admin', ({ user, body }) => {
  const r = mfaRow(user.id);
  if (!r.mfa_enabled) throw bad('Two-step verification is not on');
  if (requireMfa()) throw new HttpError(403, 'Two-step verification is mandatory for admins on this deployment');
  if (!verifyPassword(String(body.password || ''), r.pass_hash)) throw new HttpError(403, 'Password is incorrect');
  if (limited('mfa:' + user.id, 6, 600e3)) throw new HttpError(429, 'Too many code attempts. Wait a few minutes.');
  if (!totpVerify(decSecret(r.mfa_secret), body.code, { lastStep: r.mfa_last_step })) throw bad('That code is incorrect');
  q.run('UPDATE users SET mfa_enabled=0, mfa_secret=NULL, mfa_last_step=0 WHERE id=?', user.id);
  audit(user, 'disabled two-step verification');
  return { ok: true };
});

/* ======================================================================
   PUBLIC
   ====================================================================== */
route('GET', '/api/health', null, () => { q.get('SELECT 1 x'); return { ok: true, uptime: Math.round(process.uptime()) }; });
route('GET', '/api/config', null, () => ({ googleMapsKey: getGoogleMapsKey(), defaultCenter: CENTER }));
route('GET', '/api/docs', null, () => ({
  service: 'EMPLOY Backend API',
  version: '1.2.0',
  database: 'SQLite (node:sqlite)',
  endpoints: routes.map((r) => ({ method: r.method, path: r.pattern, auth: r.role || 'public' })),
}));
route('GET', '/api/geo/search', null, async ({ query }) => {
  const qstr = str(query.q, 120, { required: true, name: 'q' });
  const hit = await geoLib.geocode(qstr, getGoogleMapsKey());
  return { result: hit };
});
route('GET', '/api/geo/reverse', null, async ({ query }) => {
  const lat = num(query.lat, { min: -90, max: 90, name: 'lat' });
  const lng = num(query.lng, { min: -180, max: 180, name: 'lng' });
  if (lat == null || lng == null) throw bad('lat and lng are required');
  const hit = await geoLib.reverseGeocode(lat, lng, getGoogleMapsKey());
  return { result: hit };
});
route('GET', '/api/categories', null, () => ({ categories: q.all('SELECT name,icon FROM categories WHERE active=1 ORDER BY name') }));
route('GET', '/api/stats', null, () => ({
  vacancies: q.get(`SELECT COUNT(*) n FROM jobs j JOIN companies c ON c.id=j.company_id WHERE ${PUBLIC_WHERE}`).n,
  employers: q.get("SELECT COUNT(*) n FROM companies WHERE verification='Verified'").n,
  radius: 15,
}));
route('GET', '/api/jobs', 'optional', ({ query, user }) => {
  const isSeeker = user && user.role === 'seeker';
  const loc = seekerLocation(isSeeker ? user.id : null, query);
  const radius = num(query.radius, { min: 1, max: 500, name: 'radius' }) || 15;
  const where = [PUBLIC_WHERE], args = [];
  const place = query.location ? String(query.location).trim().slice(0, 80) : '';
  if (query.industry) { where.push('j.industry=?'); args.push(String(query.industry)); }
  if (query.type) { where.push('j.emp_type=?'); args.push(oneOf(query.type, EMP_TYPES, 'type')); }
  if (query.mode) { where.push('j.work_mode=?'); args.push(oneOf(query.mode, WORK_MODES, 'mode')); }
  if (query.q) { where.push('(j.title LIKE ? OR j.skills LIKE ? OR c.name LIKE ?)'); const l = `%${String(query.q).slice(0, 60)}%`; args.push(l, l, l); }
  if (place) { where.push('(j.location LIKE ? OR c.city LIKE ?)'); args.push(`%${place}%`, `%${place}%`); }
  const minSalary = num(query.minSalary, { min: 0, max: 1e8, name: 'minSalary' });
  if (minSalary != null) { where.push('COALESCE(j.salary_max, j.salary_min, 0) >= ?'); args.push(minSalary); }
  const maxSalary = num(query.maxSalary, { min: 0, max: 1e8, name: 'maxSalary' });
  if (maxSalary != null) { where.push('COALESCE(j.salary_min, j.salary_max) IS NOT NULL AND COALESCE(j.salary_min, j.salary_max) <= ?'); args.push(maxSalary); }
  const maxExp = num(query.maxExperience, { min: 0, max: 60, name: 'maxExperience' });
  if (maxExp != null) { where.push('COALESCE(j.experience, 0) <= ?'); args.push(maxExp); }
  const posted = num(query.posted, { min: 1, max: 365, int: true, name: 'posted' });
  if (posted != null) { where.push("j.created_at >= datetime('now', ?)"); args.push(`-${posted} days`); }
  const rows = q.all(`${JOB_SELECT} WHERE ${where.join(' AND ')} LIMIT 1000`, ...args);
  const sp = isSeeker ? q.get('SELECT * FROM seeker_profiles WHERE user_id=?', user.id) : null;
  // A place name means "search that city/area", so the radius only applies to pure nearby searches.
  const everywhere = query.all === '1' || !!place;
  let list = rows.map((j) => ({ j, d: haversine(loc.lat, loc.lng, j.lat, j.lng) }))
    .filter((x) => everywhere || (x.d != null && x.d <= radius));
  if (sp) for (const x of list) x.m = matchScore(x.j, sp, x.d).score;
  const sort = oneOf(query.sort, ['distance', 'newest', 'salary', 'match'], 'sort') || 'distance';
  const by = {
    distance: (a, b) => (a.d ?? 1e9) - (b.d ?? 1e9),
    newest: (a, b) => b.j.id - a.j.id,
    salary: (a, b) => (b.j.salary_max || b.j.salary_min || 0) - (a.j.salary_max || a.j.salary_min || 0),
    match: (a, b) => (b.m ?? -1) - (a.m ?? -1) || (a.d ?? 1e9) - (b.d ?? 1e9),
  }[sort];
  list.sort(by);
  const total = list.length;
  const pageSize = num(query.pageSize, { min: 1, max: 100, int: true, name: 'pageSize' }) || 100;
  const page = num(query.page, { min: 1, max: 1000, int: true, name: 'page' }) || 1;
  const out = list.slice((page - 1) * pageSize, page * pageSize).map(({ j, d, m }) => {
    const dx = j.lng == null ? null : haversine(loc.lat, loc.lng, loc.lat, j.lng) * Math.sign(j.lng - loc.lng);
    const dy = j.lat == null ? null : haversine(loc.lat, loc.lng, j.lat, loc.lng) * Math.sign(j.lat - loc.lat);
    const o = jobOut(j, { distanceKm: d == null ? null : Math.round(d * 10) / 10, dxKm: dx, dyKm: dy });
    delete o.description; delete o.responsibilities; delete o.requirements;
    if (m != null) o.match = m;
    return o;
  });
  return { center: loc, radius, total, page, pageSize, jobs: out };
});
route('GET', '/api/jobs/:id', 'optional', ({ params, query, user }) => {
  const j = q.get(`${JOB_SELECT} WHERE j.id=?`, idParam(params.id));
  const isPublic = j && q.get(`SELECT 1 x FROM jobs j JOIN companies c ON c.id=j.company_id WHERE j.id=? AND ${PUBLIC_WHERE}`, j.id);
  const canInspect = j && user && (user.role === 'admin' || j.owner_id === user.id);
  if (!j || (!isPublic && !canInspect)) throw new HttpError(404, 'Job not found');
  const loc = seekerLocation(user && user.role === 'seeker' ? user.id : null, query);
  const d = haversine(loc.lat, loc.lng, j.lat, j.lng);
  const out = jobOut(j, { distanceKm: d == null ? null : Math.round(d * 10) / 10 });
  if (user && user.role === 'seeker') {
    const sp = q.get('SELECT * FROM seeker_profiles WHERE user_id=?', user.id);
    out.match = matchScore(j, sp, d);
    out.saved = !!q.get('SELECT 1 x FROM saved_jobs WHERE user_id=? AND job_id=?', user.id, j.id);
    const a = q.get('SELECT status FROM applications WHERE job_id=? AND seeker_id=?', j.id, user.id);
    out.applied = a ? a.status : null;
  }
  return { job: out };
});
route('POST', '/api/jobs/:id/report', 'any', ({ params, user, body }) => {
  const id = idParam(params.id);
  const j = q.get(`${JOB_SELECT} WHERE j.id=?`, id);
  if (!j) throw new HttpError(404, 'Job not found');
  if (q.get("SELECT 1 x FROM reports WHERE job_id=? AND reporter_id=? AND status='Open'", id, user.id)) return { ok: true }; // already reported
  q.run('INSERT INTO reports(job_id,reporter_id,reason,created_at) VALUES(?,?,?,?)', id, user.id, str(body.reason || 'Reported by user', 300), now());
  // Escalate: several different people reporting the same live listing hides it until a moderator looks.
  const people = q.get("SELECT COUNT(DISTINCT reporter_id) n FROM reports WHERE job_id=? AND status='Open' AND reporter_id IS NOT NULL", id).n;
  if (people >= 3 && j.status === 'Published' && adminAuto('escalate')) {
    q.run("UPDATE jobs SET status='Pending', updated_at=? WHERE id=?", now(), id);
    notifyAdmins(`Listing hidden after ${people} reports: ${j.title}`);
    notify(j.owner_id, `Your job "${j.title}" was hidden for review after several reports.`);
    audit(null, `auto-hid job #${id} after ${people} reports`);
  }
  return { ok: true };
});
route('GET', '/api/companies', null, () => ({
  companies: q.all(`SELECT c.id,c.name,c.industry,c.verification,c.city,(c.logo_type IS NOT NULL) AS hasLogo,
    (SELECT COUNT(*) FROM jobs j WHERE j.company_id=c.id AND j.status='Published') AS openings
    FROM companies c JOIN users u ON u.id=c.owner_id WHERE u.status='Active' AND c.name IS NOT NULL ORDER BY c.verification='Verified' DESC, c.name LIMIT 200`),
}));
route('GET', '/api/companies/:id', 'optional', ({ params, user }) => {
  const c = q.get('SELECT c.id,c.name,c.industry,c.website,c.city,c.description,c.verification,c.lat,c.lng,(c.logo_type IS NOT NULL) AS hasLogo,u.status AS ownerStatus FROM companies c JOIN users u ON u.id=c.owner_id WHERE c.id=?', idParam(params.id));
  if (!c || (c.ownerStatus !== 'Active' && !(user && user.role === 'admin'))) throw new HttpError(404, 'Company not found');
  delete c.ownerStatus;
  const jobs = q.all(`${JOB_SELECT} WHERE j.company_id=? AND ${PUBLIC_WHERE}`, c.id).map((j) => { const o = jobOut(j); delete o.description; return o; });
  return { company: c, jobs };
});
route('POST', '/api/contact', null, ({ body, ip }) => {
  if (limited('contact:' + ip, 5, 3600e3)) throw new HttpError(429, 'Too many messages');
  const email = String(body.email || '').trim();
  if (!EMAIL_RE.test(email)) throw bad('A valid email is required');
  const cname = str(body.name, 80, { required: true, name: 'name' });
  q.run('INSERT INTO contacts(name,email,message,created_at) VALUES(?,?,?,?)', cname, email, str(body.message, 2000, { required: true, name: 'message' }), now());
  notifyAdmins(`New contact message from ${cname}`);
  return { status: 201, data: { ok: true } };
});
/* Assistant: deterministic search over real published jobs; it never invents vacancies. */
route('POST', '/api/ai/search', 'optional', ({ body, user }) => {
  const text = String(body.query || '').slice(0, 300).toLowerCase();
  const km = text.match(/(\d{1,3})\s*km/), radius = km ? Math.min(+km[1], 200) : 15;
  const stop = new Set(['find', 'jobs', 'job', 'within', 'near', 'show', 'for', 'and', 'the', 'with', 'please', 'vacancies', 'vacancy', 'help', 'looking', 'need', 'want', 'you', 'can', 'any', 'km', 'me']);
  const words = text.replace(/[^a-z ]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !stop.has(w));
  const loc = seekerLocation(user && user.role === 'seeker' ? user.id : null, body);
  const rows = q.all(`${JOB_SELECT} WHERE ${PUBLIC_WHERE} LIMIT 500`).map((j) => {
    const hay = `${j.title} ${j.skills} ${j.industry} ${j.emp_type} ${j.company_name}`.toLowerCase();
    return { j, d: haversine(loc.lat, loc.lng, j.lat, j.lng), m: words.filter((w) => hay.includes(w)) };
  }).filter((x) => x.d != null && x.d <= radius && (!words.length || x.m.length))
    .sort((a, b) => b.m.length - a.m.length || a.d - b.d).slice(0, 3);
  return {
    radius,
    results: rows.map((x) => ({ id: x.j.id, title: x.j.title, company: x.j.company_name, distanceKm: Math.round(x.d * 10) / 10, salary: salaryText(x.j.salary_min, x.j.salary_max), matched: x.m })),
  };
});
route('POST', '/api/ai/chat', 'optional', async ({ body, user }) => {
  const raw = str(body.message !== undefined ? body.message : body.query, 400, { required: true, name: 'message' });
  const text = raw.toLowerCase();
  const loc = seekerLocation(user && user.role === 'seeker' ? user.id : null, body);
  const km = text.match(/(\d{1,3})\s*km/), radius = km ? Math.min(Math.max(+km[1], 1), 200) : 15;
  const stats = {
    vacancies: q.get(`SELECT COUNT(*) n FROM jobs j JOIN companies c ON c.id=j.company_id WHERE ${PUBLIC_WHERE}`).n,
    employers: q.get("SELECT COUNT(*) n FROM companies WHERE verification='Verified'").n,
  };

  // Detect conversational / platform help queries
  const isGreeting = /^(hi+|hello+|hey+|good\s+(morning|afternoon|evening)|namaste|yo|help|what can you do)\b/.test(text.trim()) || /\b(who are you|what can you do|capabilities)\b/.test(text);
  const wantsCompanies = /\b(compan(y|ies)|employers?)\b/.test(text) && !/\bjobs?\b/.test(text);
  const wantsResumeHelp = /\b(resume|cv|upload\s+pdf|extract\s+skills)\b/.test(text) && !/\bjobs?\b/.test(text);
  const wantsVerifyHelp = /\b(verif(y|ied|ication)|scam|fake|trust)\b/.test(text) && !/\bjobs?\b/.test(text);
  const wantsApplyHelp = /\b(how\s+(to|do\s+i)\s+(apply|use|start|post|hire)|how\s+(does\s+)?employ\s+work|notification|alerts?)\b/.test(text);

  if (isGreeting) {
    return {
      reply: `Hi${user ? ' ' + user.name.split(' ')[0] : ''}! I am EMPLOY AI. Right now there ${stats.vacancies === 1 ? 'is' : 'are'} ${stats.vacancies} published vacanc${stats.vacancies === 1 ? 'y' : 'ies'} across ${stats.employers} verified employers. Ask me for jobs by skill, salary, work mode, or distance (e.g. "frontend jobs within 15 km" or "highest paying jobs").`,
      jobs: [],
      actions: [{ label: 'Explore job map', hash: 'jobs' }, { label: 'Verified companies', hash: 'companies' }],
      radius,
      source: 'grounded',
    };
  }
  if (wantsResumeHelp) {
    return {
      reply: 'Upload a PDF resume (up to 2 MB) in Seeker → Resume. Your file stays private and is shared only with employers you apply to. You can click "Suggest skills from resume" to extract skills and review them before saving.',
      jobs: [],
      actions: [user && user.role === 'seeker' ? { label: 'Open my resume', hash: 'seeker-resume' } : { label: 'Log in as seeker', hash: 'login' }],
      radius,
      source: 'grounded',
    };
  }
  if (wantsVerifyHelp) {
    return {
      reply: 'Employers submit registration documents under Employer → Verification, and only administrators can grant Verified status. Any listing asking job seekers for fees is flagged automatically and unverified leads never appear.',
      jobs: [],
      actions: [{ label: 'Browse verified companies', hash: 'companies' }, { label: 'Employer verification', hash: user && user.role === 'employer' ? 'employer-verification' : 'register' }],
      radius,
      source: 'grounded',
    };
  }
  if (wantsApplyHelp) {
    return {
      reply: 'Browse nearby openings on the map or ask me for matching roles, open any job card to inspect match explanations, and click Apply as a job seeker. You can follow live status updates right in the top Notification Bar and bell icon.',
      jobs: [],
      actions: [{ label: 'Find jobs near me', hash: 'jobs' }, { label: 'Track notifications', hash: user ? `${user.role}-notifications` : 'login' }],
      radius,
      source: 'grounded',
    };
  }
  if (wantsCompanies) {
    const cos = q.all("SELECT c.id, c.name, c.industry, c.verification, (SELECT COUNT(*) FROM jobs j WHERE j.company_id=c.id AND j.status='Published') AS openings FROM companies c ORDER BY (c.verification='Verified') DESC, openings DESC LIMIT 5");
    const summary = cos.length
      ? 'Registered employers on EMPLOY:\n' + cos.map((c) => `• ${c.name} (${c.industry || 'General'} · ${c.verification} · ${c.openings} open)`).join('\n')
      : 'No companies are registered yet.';
    return {
      reply: summary,
      jobs: [],
      actions: cos.slice(0, 3).map((c) => ({ label: c.name, hash: `company-${c.id}` })).concat([{ label: 'All companies', hash: 'companies' }]),
      radius,
      source: 'grounded',
    };
  }

  // Job search & recommendation intent over real published vacancies
  const wantMode = /\bremote\b/.test(text) ? 'Remote' : /\bhybrid\b/.test(text) ? 'Hybrid' : /\bon[\s-]?site\b/.test(text) ? 'On-site' : null;
  const wantType = /\bpart[\s-]?time\b/.test(text) ? 'Part-time' : /\bfull[\s-]?time\b/.test(text) ? 'Full-time' : /\bcontract\b/.test(text) ? 'Contract' : /\bintern(ship)?\b/.test(text) ? 'Internship' : null;
  const highPaySort = /\b(highest|top|best\s+pay|high\s+salary|max\s+salary|most\s+paying)\b/.test(text);
  const kMatch = text.match(/(?:above|over|min(?:imum)?|salary|>|₹|rs\.?)\s*(\d{1,3})\s*k\b/) || text.match(/(?:above|over|min(?:imum)?|salary|>|₹|rs\.?)\s*(\d{4,6})\b/);
  const minSalary = kMatch ? (text.includes(kMatch[1] + 'k') ? +kMatch[1] * 1000 : +kMatch[1]) : null;
  const wantRecommend = /\b(recommend|match(es)?|for me|my profile|suggest)\b/.test(text);
  const showAllAreas = !km && (wantMode || wantType || highPaySort || minSalary != null || wantRecommend || /\b(all|every|latest|recent|open|available)\b/.test(text));

  const stop = new Set([
    'find', 'jobs', 'job', 'within', 'near', 'nearby', 'around', 'show', 'give', 'list', 'for', 'and', 'the', 'with',
    'please', 'vacancies', 'vacancy', 'opening', 'openings', 'open', 'role', 'roles', 'position', 'positions', 'work',
    'help', 'looking', 'need', 'want', 'you', 'can', 'any', 'km', 'me', 'all', 'every', 'latest', 'recent', 'new',
    'available', 'best', 'top', 'good', 'highest', 'paying', 'pay', 'salary', 'high', 'above', 'over', 'min', 'minimum',
    'remote', 'hybrid', 'onsite', 'site', 'full', 'part', 'time', 'contract', 'internship', 'intern', 'recommend',
    'matches', 'match', 'profile', 'suggest', 'verified', 'local', 'today', 'are', 'there', 'what', 'which', 'where',
  ]);
  const words = text.replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !stop.has(w) && !/^\d+$/.test(w));

  const isSeeker = user && user.role === 'seeker';
  const sp = isSeeker ? q.get('SELECT * FROM seeker_profiles WHERE user_id=?', user.id) : null;
  const allRows = q.all(`${JOB_SELECT} WHERE ${PUBLIC_WHERE} LIMIT 500`);

  let ranked = allRows.map((j) => {
    const hay = `${j.title} ${j.skills} ${j.industry} ${j.emp_type} ${j.work_mode} ${j.location || ''} ${j.company_city || ''} ${j.company_name}`.toLowerCase();
    const d = haversine(loc.lat, loc.lng, j.lat, j.lng);
    const matched = words.filter((w) => hay.includes(w));
    const ms = sp ? matchScore(j, sp, d) : null;
    return { j, d, matched, ms };
  }).filter((x) => {
    if (wantMode && x.j.work_mode !== wantMode) return false;
    if (wantType && x.j.emp_type !== wantType) return false;
    if (minSalary != null && (x.j.salary_max || x.j.salary_min || 0) < minSalary) return false;
    if (!showAllAreas && (x.d == null || x.d > radius)) return false;
    if (words.length && !x.matched.length) return false;
    return true;
  });

  if (highPaySort) ranked.sort((a, b) => (b.j.salary_max || b.j.salary_min || 0) - (a.j.salary_max || a.j.salary_min || 0));
  else if (wantRecommend && sp) ranked.sort((a, b) => (b.ms.score - a.ms.score) || ((a.d ?? 1e9) - (b.d ?? 1e9)));
  else ranked.sort((a, b) => (b.matched.length - a.matched.length) || ((a.d ?? 1e9) - (b.d ?? 1e9)));

  const top = ranked.slice(0, 4).map((x) => ({
    id: x.j.id,
    title: x.j.title,
    company: x.j.company_name,
    companyVerified: x.j.company_verification === 'Verified',
    distanceKm: x.d == null ? null : Math.round(x.d * 10) / 10,
    salary: salaryText(x.j.salary_min, x.j.salary_max),
    industry: x.j.industry,
    type: x.j.emp_type,
    mode: x.j.work_mode,
    matched: x.matched,
    match: x.ms ? x.ms.score : null,
    why: x.ms ? x.ms.why : [],
  }));

  if (!top.length) {
    return {
      reply: `No published vacancies matched your query${showAllAreas ? '' : ` within ${radius} km`}. I only return real employer-published listings — try broadening your keywords or opening the full map.`,
      jobs: [],
      actions: [{ label: 'Explore all jobs on map', hash: 'jobs' }],
      radius,
      source: 'grounded',
    };
  }

  const scopeNote = showAllAreas ? 'across published listings' : `within ${radius} km`;
  let reply = `I found ${ranked.length} published vacanc${ranked.length === 1 ? 'y' : 'ies'} ${scopeNote}${top.length < ranked.length ? ` (showing top ${top.length})` : ''}:`;
  let source = 'grounded';
  const polished = await aiLib.polishChatReply(raw, {
    totalMatches: ranked.length,
    scope: scopeNote,
    jobs: top.map((j) => ({ title: j.title, company: j.company, salary: j.salary, distanceKm: j.distanceKm, type: j.type, mode: j.mode, match: j.match })),
  });
  if (polished) { reply = polished; source = 'ai'; }

  return {
    reply,
    jobs: top,
    actions: [{ label: 'Open job map', hash: 'jobs' }],
    radius,
    source,
  };
});

/* ======================================================================
   SEEKER
   ====================================================================== */
const PROFILE_FIELDS = ['headline', 'city', 'state', 'phone', 'education', 'skills', 'languages', 'pref_industries', 'expected_salary', 'bio'];
route('GET', '/api/seeker/profile', 'seeker', ({ user }) => {
  const p = q.get('SELECT * FROM seeker_profiles WHERE user_id=?', user.id);
  const out = { name: user.name, email: user.email, hasResume: !!p.resume_name, resumeName: p.resume_name };
  for (const f of [...PROFILE_FIELDS, 'emp_type', 'work_mode', 'experience', 'lat', 'lng', 'discoverable']) out[f] = p[f];
  const filled = ['name', 'headline', 'city', 'skills', 'education', 'pref_industries', 'phone', 'bio'].filter((k) => (k === 'name' ? user.name : p[k])).length + (p.resume_name ? 1 : 0);
  out.completion = Math.round((filled / 9) * 100);
  return { profile: out };
});
route('PUT', '/api/seeker/profile', 'seeker', ({ user, body }) => {
  const vals = {
    headline: str(body.headline, 120), city: str(body.city, 80), state: str(body.state, 80), phone: str(body.phone, 20),
    education: str(body.education, 200), skills: str(body.skills, 400), languages: str(body.languages, 200),
    pref_industries: str(body.pref_industries, 300), expected_salary: str(body.expected_salary, 40),
    emp_type: oneOf(body.emp_type, EMP_TYPES, 'employment type'), work_mode: oneOf(body.work_mode, WORK_MODES, 'work mode'),
    bio: str(body.bio, 1500), experience: num(body.experience, { min: 0, max: 60, name: 'experience' }) ?? 0,
    lat: num(body.lat, { min: -90, max: 90, name: 'latitude' }), lng: num(body.lng, { min: -180, max: 180, name: 'longitude' }),
  };
  if (body.phone && !/^[+\d][\d\s-]{6,18}$/.test(String(body.phone))) throw bad('Phone number looks invalid');
  const curVis = q.get('SELECT discoverable FROM seeker_profiles WHERE user_id=?', user.id).discoverable;
  vals.discoverable = body.discoverable === undefined ? curVis : (['1', 1, true, 'true'].includes(body.discoverable) ? 1 : 0);
  const cols = Object.keys(vals);
  q.run(`UPDATE seeker_profiles SET ${cols.map((c) => c + '=?').join(',')}, updated_at=? WHERE user_id=?`, ...cols.map((c) => vals[c]), now(), user.id);
  if (body.name) q.run('UPDATE users SET name=? WHERE id=?', str(body.name, 80, { required: true, name: 'name' }), user.id);
  return { ok: true };
});
route('POST', '/api/seeker/resume', 'seeker', ({ user, body }) => {
  const buf = Buffer.from(String(body.data || ''), 'base64');
  if (!buf.length) throw bad('No file received');
  if (buf.length > 2 * 1024 * 1024) throw bad('Resume must be 2 MB or smaller');
  if (buf.subarray(0, 5).toString() !== '%PDF-') throw bad('Only PDF files are accepted');
  const name = (str(body.name, 120) || 'resume.pdf').replace(/[^\w.\- ]/g, '_');
  q.run('UPDATE seeker_profiles SET resume_name=?, resume_blob=?, resume_at=? WHERE user_id=?', name, buf, now(), user.id);
  return { ok: true, name };
});
route('GET', '/api/seeker/resume', 'seeker', ({ user }) => {
  const p = q.get('SELECT resume_name,resume_blob FROM seeker_profiles WHERE user_id=?', user.id);
  if (!p || !p.resume_blob) throw new HttpError(404, 'No resume uploaded');
  return { file: Buffer.from(p.resume_blob), name: p.resume_name, type: 'application/pdf' };
});
route('DELETE', '/api/seeker/resume', 'seeker', ({ user }) => {
  q.run('UPDATE seeker_profiles SET resume_name=NULL, resume_blob=NULL, resume_at=NULL WHERE user_id=?', user.id);
  return { ok: true };
});
route('POST', '/api/seeker/resume/extract', 'seeker', async ({ user }) => {
  const p = q.get('SELECT resume_blob,skills FROM seeker_profiles WHERE user_id=?', user.id);
  if (!p || !p.resume_blob) throw new HttpError(404, 'Upload a PDF resume first');
  return await aiLib.extractSkillsFromPdf(Buffer.from(p.resume_blob), p.skills || '');
});
route('POST', '/api/jobs/:id/apply', 'seeker', ({ user, params }) => {
  const j = q.get(`${JOB_SELECT} WHERE j.id=? AND ${PUBLIC_WHERE}`, idParam(params.id));
  if (!j) throw new HttpError(404, 'This job is not open for applications');
  if (q.get('SELECT 1 x FROM applications WHERE job_id=? AND seeker_id=?', j.id, user.id)) throw new HttpError(409, 'You have already applied to this job');
  const sp = q.get('SELECT * FROM seeker_profiles WHERE user_id=?', user.id);
  const m = matchScore(j, sp, haversine(sp.lat ?? CENTER.lat, sp.lng ?? CENTER.lng, j.lat, j.lng));
  q.run('INSERT INTO applications(job_id,seeker_id,score,created_at,updated_at) VALUES(?,?,?,?,?)', j.id, user.id, m.score, now(), now());
  notify(j.owner_id, `New applicant for ${j.title}: ${user.name}`);
  return { status: 201, data: { ok: true, match: m } };
});
route('GET', '/api/seeker/applications', 'seeker', ({ user }) => ({
  applications: q.all(`SELECT a.id,a.status,a.score,a.created_at AS appliedAt,j.id AS jobId,j.title,c.name AS company
    FROM applications a JOIN jobs j ON j.id=a.job_id JOIN companies c ON c.id=j.company_id WHERE a.seeker_id=? ORDER BY a.created_at DESC`, user.id),
}));
route('POST', '/api/seeker/applications/:id/withdraw', 'seeker', ({ user, params }) => {
  const a = q.get('SELECT * FROM applications WHERE id=? AND seeker_id=?', idParam(params.id), user.id);
  if (!a) throw new HttpError(404, 'Application not found');
  if (['Selected', 'Rejected', 'Withdrawn'].includes(a.status)) throw bad(`Cannot withdraw an application that is ${a.status}`);
  q.run("UPDATE applications SET status='Withdrawn', updated_at=? WHERE id=?", now(), a.id);
  return { ok: true };
});
route('POST', '/api/jobs/:id/save', 'seeker', ({ user, params }) => {
  const id = idParam(params.id);
  if (!q.get('SELECT id FROM jobs WHERE id=?', id)) throw new HttpError(404, 'Job not found');
  q.run('INSERT OR IGNORE INTO saved_jobs(user_id,job_id,created_at) VALUES(?,?,?)', user.id, id, now());
  return { ok: true };
});
route('DELETE', '/api/jobs/:id/save', 'seeker', ({ user, params }) => { q.run('DELETE FROM saved_jobs WHERE user_id=? AND job_id=?', user.id, idParam(params.id)); return { ok: true }; });
route('GET', '/api/seeker/saved', 'seeker', ({ user }) => ({
  jobs: q.all(`${JOB_SELECT} JOIN saved_jobs s ON s.job_id=j.id WHERE s.user_id=? AND ${PUBLIC_WHERE}`, user.id).map((j) => { const o = jobOut(j); delete o.description; return o; }),
}));
route('GET', '/api/seeker/recommendations', 'seeker', ({ user, query }) => {
  const sp = q.get('SELECT * FROM seeker_profiles WHERE user_id=?', user.id), loc = seekerLocation(user.id, query);
  const rows = q.all(`${JOB_SELECT} WHERE ${PUBLIC_WHERE} AND j.id NOT IN(SELECT job_id FROM applications WHERE seeker_id=?) LIMIT 500`, user.id);
  const jobs = rows.map((j) => { const d = haversine(loc.lat, loc.lng, j.lat, j.lng); const m = matchScore(j, sp, d);
    const o = jobOut(j, { distanceKm: d == null ? null : Math.round(d * 10) / 10, match: m.score, why: m.why }); delete o.description; return o; })
    .sort((a, b) => b.match - a.match).slice(0, 20);
  return { jobs };
});
route('GET', '/api/seeker/dashboard', 'seeker', ({ user, query }) => {
  const sp = q.get('SELECT * FROM seeker_profiles WHERE user_id=?', user.id);
  const rec = routes.find((r) => r.re.test('/api/seeker/recommendations')).handler({ user, query: query || {} });
  const apps = q.all(`SELECT a.status,a.created_at AS appliedAt,j.title,c.name AS company FROM applications a JOIN jobs j ON j.id=a.job_id
    JOIN companies c ON c.id=j.company_id WHERE a.seeker_id=? ORDER BY a.created_at DESC LIMIT 5`, user.id);
  const filled = ['headline', 'city', 'skills', 'education', 'pref_industries', 'phone', 'bio'].filter((k) => sp[k]).length + 1 + (sp.resume_name ? 1 : 0);
  return {
    stats: { applications: q.get('SELECT COUNT(*) n FROM applications WHERE seeker_id=?', user.id).n, saved: q.get('SELECT COUNT(*) n FROM saved_jobs WHERE user_id=?', user.id).n, matches: rec.jobs.filter((j) => j.match >= 50).length },
    completion: Math.round((filled / 9) * 100), recommended: rec.jobs.slice(0, 2), applications: apps,
  };
});

/** Real open vacancies grouped by employer, matched against this seeker's profile — "who's hiring for you". */
route('GET', '/api/seeker/employers-hiring', 'seeker', ({ user, query }) => {
  const rec = routes.find((r) => r.re.test('/api/seeker/recommendations')).handler({ user, query: query || {} });
  const byCompany = new Map();
  for (const j of rec.jobs) {
    if (j.match < 30) continue;
    let cur = byCompany.get(j.companyId);
    if (!cur) { cur = { companyId: j.companyId, company: j.company, verified: j.companyVerified, industry: j.industry, distanceKm: j.distanceKm, bestMatch: j.match, bestJobId: j.id, bestJobTitle: j.title, openRoles: 0 }; byCompany.set(j.companyId, cur); }
    cur.openRoles++;
    if (j.match > cur.bestMatch) { cur.bestMatch = j.match; cur.bestJobId = j.id; cur.bestJobTitle = j.title; }
    if (j.distanceKm != null && (cur.distanceKm == null || j.distanceKm < cur.distanceKm)) cur.distanceKm = j.distanceKm;
  }
  const employers = Array.from(byCompany.values()).sort((a, b) => b.bestMatch - a.bestMatch || (a.distanceKm ?? 1e9) - (b.distanceKm ?? 1e9)).slice(0, 6);
  return { employers };
});

/* ---------- shared: notifications + automations + feed ---------- */
route('GET', '/api/notifications', 'any', ({ user }) => ({
  notifications: q.all('SELECT id,text,is_read AS isRead,created_at AS createdAt FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 50', user.id),
  unread: q.get('SELECT COUNT(*) n FROM notifications WHERE user_id=? AND is_read=0', user.id).n,
}));
route('POST', '/api/notifications/read', 'any', ({ user }) => { q.run('UPDATE notifications SET is_read=1 WHERE user_id=?', user.id); return { ok: true }; });
const AUTO_KEYS = {
  seeker: ['alerts', 'extract', 'refresh', 'notify_status', 'auto_apply'],
  employer: ['draft', 'rank', 'notify_applicants', 'auto_close', 'dup_check'],
  admin: ['flag', 'prioritise', 'expire', 'escalate', 'mfa'],
};
route('GET', '/api/automations', 'any', ({ user }) => {
  const m = {}; for (const k of AUTO_KEYS[user.role]) m[k] = k === 'auto_apply' ? false : autoOn(user.id, k);
  return { automations: m };
});
route('PUT', '/api/automations', 'any', ({ user, body }) => {
  if (!AUTO_KEYS[user.role].includes(body.key)) throw bad('Unknown automation');
  if (body.key === 'auto_apply' && body.enabled) throw bad('Auto-apply is not offered. You always confirm applications.');
  q.run('INSERT INTO automations(user_id,key,enabled) VALUES(?,?,?) ON CONFLICT(user_id,key) DO UPDATE SET enabled=excluded.enabled', user.id, body.key, body.enabled ? 1 : 0);
  return { ok: true };
});

/* ======================================================================
   EMPLOYER
   ====================================================================== */
function myCompany(user) { const c = q.get('SELECT * FROM companies WHERE owner_id=?', user.id); if (!c) throw new HttpError(404, 'Company profile missing'); return c; }
const companyOut = (c) => ({ id: c.id, hasLogo: !!c.logo_type, name: c.name, industry: c.industry, website: c.website, phone: c.phone, email: c.email, address: c.address, city: c.city, description: c.description, lat: c.lat, lng: c.lng, verification: c.verification, regNumber: c.reg_number, verificationNotes: c.verification_notes });
route('GET', '/api/employer/company', 'employer', ({ user }) => ({ company: companyOut(myCompany(user)) }));
route('PUT', '/api/employer/company', 'employer', ({ user, body }) => {
  const c = myCompany(user);
  let website = str(body.website, 200);
  if (website && !/^https?:\/\//i.test(website)) throw bad('Website must start with http:// or https://');
  const email = str(body.email, 120);
  if (email && !EMAIL_RE.test(email)) throw bad('Business email looks invalid');
  q.run(`UPDATE companies SET name=?,industry=?,website=?,phone=?,email=?,address=?,city=?,description=?,lat=?,lng=? WHERE id=?`,
    str(body.name, 120, { required: true, name: 'company name' }), str(body.industry, 60), website, str(body.phone, 20), email,
    str(body.address, 200), str(body.city, 80), str(body.description, 2000),
    num(body.lat, { min: -90, max: 90, name: 'latitude' }) ?? c.lat, num(body.lng, { min: -180, max: 180, name: 'longitude' }) ?? c.lng, c.id);
  return { ok: true };
});
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
route('PUT', '/api/employer/logo', 'employer', ({ user, body }) => {
  const c = myCompany(user), buf = Buffer.from(String(body.data || ''), 'base64');
  if (!buf.length) throw bad('No image received');
  if (buf.length > 300 * 1024) throw bad('Logo must be 300 KB or smaller');
  const type = buf.subarray(0, 8).equals(PNG_SIG) ? 'image/png' : (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) ? 'image/jpeg' : null;
  if (!type) throw bad('Logo must be a PNG or JPEG image');
  q.run('UPDATE companies SET logo=?, logo_type=? WHERE id=?', buf, type, c.id);
  return { ok: true };
});
route('DELETE', '/api/employer/logo', 'employer', ({ user }) => { q.run('UPDATE companies SET logo=NULL, logo_type=NULL WHERE owner_id=?', user.id); return { ok: true }; });
route('GET', '/api/companies/:id/logo', null, ({ params }) => {
  const c = q.get('SELECT logo,logo_type FROM companies WHERE id=?', idParam(params.id));
  if (!c || !c.logo) throw new HttpError(404, 'No logo');
  return { file: Buffer.from(c.logo), type: c.logo_type, inline: true };
});
route('POST', '/api/employer/verification', 'employer', ({ user, body }) => {
  const c = myCompany(user);
  if (c.verification === 'Verified') throw bad('Your company is already verified');
  const reg = str(body.regNumber, 60, { required: true, name: 'registration number' });
  let name = null, buf = null;
  if (body.data) {
    buf = Buffer.from(String(body.data), 'base64');
    if (buf.length > 2 * 1024 * 1024) throw bad('Document must be 2 MB or smaller');
    if (buf.subarray(0, 5).toString() !== '%PDF-') throw bad('Only PDF documents are accepted');
    name = (str(body.name, 120) || 'document.pdf').replace(/[^\w.\- ]/g, '_');
  } else if (!c.verification_doc) throw bad('Please attach a PDF document');
  q.run(`UPDATE companies SET verification='Pending', reg_number=?, verification_notes=?, verification_submitted_at=?,
    verification_doc_name=COALESCE(?,verification_doc_name), verification_doc=COALESCE(?,verification_doc) WHERE id=?`,
    reg, str(body.notes, 1000), now(), name, buf, c.id);
  for (const a of q.all("SELECT id FROM users WHERE role='admin'")) notify(a.id, `Verification submitted: ${c.name}`);
  return { ok: true };
});
const FEE_WORDS = /(registration fee|security deposit|pay (?:to|before) (?:apply|joining)|processing fee|send money|training fee|refundable deposit)/i;
function jobFields(body, company) {
  const locStr = str(body.location, 160) || company.city;
  const geoLoc = (body.lat == null && body.lng == null && locStr && locStr !== company.city) ? geoLib.geocodeLocal(locStr) : null;
  const f = {
    title: str(body.title, 120, { required: true, name: 'title' }), industry: str(body.industry, 60),
    emp_type: oneOf(body.emp_type, EMP_TYPES, 'employment type'), work_mode: oneOf(body.work_mode, WORK_MODES, 'work mode'),
    salary_min: num(body.salary_min, { min: 0, max: 1e8, int: true, name: 'salary min' }), salary_max: num(body.salary_max, { min: 0, max: 1e8, int: true, name: 'salary max' }),
    vacancies: num(body.vacancies, { min: 1, max: 10000, int: true, name: 'vacancies' }) ?? 1,
    experience: num(body.experience, { min: 0, max: 60, name: 'experience' }) ?? 0,
    location: locStr, deadline: str(body.deadline, 10),
    skills: str(body.skills, 400), description: str(body.description, 4000), responsibilities: str(body.responsibilities, 3000), requirements: str(body.requirements, 3000),
    lat: num(body.lat, { min: -90, max: 90 }) ?? (geoLoc ? geoLoc.lat : company.lat), lng: num(body.lng, { min: -180, max: 180 }) ?? (geoLoc ? geoLoc.lng : company.lng),
  };
  if (f.salary_min != null && f.salary_max != null && f.salary_min > f.salary_max) throw bad('Salary min cannot exceed max');
  if (f.deadline && !/^\d{4}-\d{2}-\d{2}$/.test(f.deadline)) throw bad('Deadline must be a date');
  return f;
}
function decideStatus(user, company, f, wantPublish) {
  if (!wantPublish) return 'Draft';
  const text = [f.title, f.description, f.responsibilities, f.requirements].join(' ');
  if (FEE_WORDS.test(text) && adminAuto('flag')) return 'Pending:flag';
  return company.verification === 'Verified' ? 'Published' : 'Pending';
}
function saveJob(user, id, body) {
  const c = myCompany(user), f = jobFields(body, c);
  let status = decideStatus(user, c, f, body.publish === true || body.publish === 'true');
  let flagged = false;
  if (status === 'Pending:flag') { status = 'Pending'; flagged = true; }
  let jid = id;
  if (id) {
    const cur = q.get('SELECT * FROM jobs WHERE id=? AND company_id=?', id, c.id);
    if (!cur) throw new HttpError(404, 'Job not found');
    if (cur.status === 'Closed' || cur.status === 'Removed') throw bad(`A ${cur.status.toLowerCase()} job cannot be edited`);
    if (!(body.publish === true || body.publish === 'true')) status = cur.status === 'Draft' ? 'Draft' : cur.status;
    const cols = Object.keys(f);
    q.run(`UPDATE jobs SET ${cols.map((k) => k + '=?').join(',')}, status=?, updated_at=? WHERE id=?`, ...cols.map((k) => f[k]), status, now(), id);
  } else {
    const cols = Object.keys(f);
    const r = q.run(`INSERT INTO jobs(company_id,${cols.join(',')},status,created_at,updated_at) VALUES(?,${cols.map(() => '?').join(',')},?,?,?)`, c.id, ...cols.map((k) => f[k]), status, now(), now());
    jid = Number(r.lastInsertRowid);
  }
  if (flagged) q.run('INSERT INTO reports(job_id,reporter_id,reason,created_at) VALUES(?,?,?,?)', jid, null, 'Auto-flag: possible fee request in listing', now());
  if (status !== 'Draft' && autoOn(user.id, 'dup_check')) {
    const dup = q.get("SELECT id FROM jobs WHERE company_id=? AND id!=? AND lower(title)=lower(?) AND status IN('Published','Pending','Paused')", c.id, jid, f.title);
    if (dup && !q.get("SELECT 1 x FROM reports WHERE job_id=? AND reporter_id IS NULL AND status='Open' AND reason LIKE 'Auto-flag: possible duplicate%'", jid))
      q.run('INSERT INTO reports(job_id,reporter_id,reason,created_at) VALUES(?,?,?,?)', jid, null, `Auto-flag: possible duplicate of job #${dup.id}`, now());
  }
  if (status === 'Published') alertSeekers(jid);
  audit(user, `${id ? 'updated' : 'created'} job #${jid} (${status})`);
  return { id: jid, status, flagged, message: status === 'Pending' ? (flagged ? 'Sent for admin review (listing mentions a fee).' : 'Sent for admin approval; verified companies publish instantly.') : undefined };
}
route('POST', '/api/employer/jobs/draft', 'employer', async ({ user, body }) => {
  const brief = str(body.brief, 1000, { required: true, name: 'brief' });
  const c = myCompany(user);
  return { draft: await aiLib.draftJobFromBrief(brief, c) };
});
route('POST', '/api/employer/jobs', 'employer', ({ user, body }) => ({ status: 201, data: saveJob(user, null, body) }));
route('PUT', '/api/employer/jobs/:id', 'employer', ({ user, params, body }) => saveJob(user, idParam(params.id), body));
route('GET', '/api/employer/jobs', 'employer', ({ user }) => {
  const c = myCompany(user);
  return { jobs: q.all(`SELECT j.id,j.title,j.status,j.created_at AS createdAt,(SELECT COUNT(*) FROM applications a WHERE a.job_id=j.id) AS applicants FROM jobs j WHERE j.company_id=? ORDER BY j.id DESC`, c.id) };
});
route('GET', '/api/employer/jobs/:id', 'employer', ({ user, params }) => {
  const c = myCompany(user);
  const j = q.get(`${JOB_SELECT} WHERE j.id=? AND j.company_id=?`, idParam(params.id), c.id);
  if (!j) throw new HttpError(404, 'Job not found');
  return { job: jobOut(j) };
});
route('POST', '/api/employer/jobs/:id/:action', 'employer', ({ user, params }) => {
  const c = myCompany(user), id = idParam(params.id);
  const j = q.get('SELECT * FROM jobs WHERE id=? AND company_id=?', id, c.id);
  if (!j) throw new HttpError(404, 'Job not found');
  const to = { pause: ['Published', 'Paused'], resume: ['Paused', 'Published'], close: [null, 'Closed'] }[params.action];
  if (!to) throw new HttpError(404, 'Unknown action');
  if (to[0] && j.status !== to[0]) throw bad(`Only ${to[0].toLowerCase()} jobs can be ${params.action}d`);
  if (j.status === 'Closed' || j.status === 'Removed') throw bad(`This job is ${j.status.toLowerCase()}`);
  q.run('UPDATE jobs SET status=?, updated_at=? WHERE id=?', to[1], now(), id);
  audit(user, `${params.action} job #${id}`);
  return { ok: true, status: to[1] };
});
route('GET', '/api/employer/applicants', 'employer', ({ user }) => {
  const c = myCompany(user);
  return { applicants: q.all(`SELECT a.id,a.status,a.score,a.created_at AS appliedAt,u.id AS seekerId,u.name,j.id AS jobId,j.title AS job,
      sp.headline,sp.skills,sp.experience,sp.city,(sp.resume_name IS NOT NULL) AS hasResume
    FROM applications a JOIN jobs j ON j.id=a.job_id JOIN users u ON u.id=a.seeker_id JOIN seeker_profiles sp ON sp.user_id=u.id
    WHERE j.company_id=? AND a.status!='Withdrawn' ORDER BY a.score DESC, a.created_at DESC`, c.id) };
});
route('PATCH', '/api/employer/applications/:id', 'employer', ({ user, params, body }) => {
  const c = myCompany(user);
  const a = q.get('SELECT a.*,j.title FROM applications a JOIN jobs j ON j.id=a.job_id WHERE a.id=? AND j.company_id=?', idParam(params.id), c.id);
  if (!a) throw new HttpError(404, 'Application not found');
  const st = oneOf(body.status, APP_STATUSES, 'status');
  if (!st) throw bad('status is required');
  if (a.status === 'Withdrawn') throw bad('Applicant withdrew this application');
  q.run('UPDATE applications SET status=?, updated_at=? WHERE id=?', st, now(), a.id);
  if (autoOn(user.id, 'notify_applicants') && autoOn(a.seeker_id, 'notify_status')) notify(a.seeker_id, `Your application for ${a.title} is now: ${st}`, `EMPLOY: Application status updated (${a.title})`);
  audit(user, `application #${a.id} -> ${st}`);
  return { ok: true };
});
route('GET', '/api/employer/applications/:id/resume', 'employer', ({ user, params }) => {
  const c = myCompany(user);
  const r = q.get(`SELECT sp.resume_name,sp.resume_blob FROM applications a JOIN jobs j ON j.id=a.job_id JOIN seeker_profiles sp ON sp.user_id=a.seeker_id WHERE a.id=? AND j.company_id=?`, idParam(params.id), c.id);
  if (!r || !r.resume_blob) throw new HttpError(404, 'No resume');
  return { file: Buffer.from(r.resume_blob), name: r.resume_name, type: 'application/pdf' };
});
route('GET', '/api/employer/candidates', 'employer', ({ user, query }) => {
  const like = query.q ? `%${String(query.q).slice(0, 60)}%` : '%';
  const where = ["u.status='Active'", 'sp.discoverable=1', 'sp.skills IS NOT NULL', '(sp.skills LIKE ? OR sp.headline LIKE ? OR u.name LIKE ?)'], args = [user.id, like, like, like];
  if (query.city) { where.push('sp.city LIKE ?'); args.push(`%${String(query.city).slice(0, 60)}%`); }
  const minExp = num(query.minExperience, { min: 0, max: 60, name: 'minExperience' });
  if (minExp != null) { where.push('COALESCE(sp.experience,0) >= ?'); args.push(minExp); }
  return { candidates: q.all(`SELECT u.id,u.name,sp.headline,sp.skills,sp.experience,sp.city,
      EXISTS(SELECT 1 FROM shortlist s WHERE s.employer_id=? AND s.seeker_id=u.id) AS shortlisted
    FROM seeker_profiles sp JOIN users u ON u.id=sp.user_id WHERE ${where.join(' AND ')} ORDER BY sp.experience DESC, u.id LIMIT 60`, ...args) };
});
route('GET', '/api/employer/shortlist', 'employer', ({ user }) => ({
  candidates: q.all(`SELECT u.id,u.name,sp.headline,sp.skills,sp.experience,sp.city,1 AS shortlisted FROM shortlist s
    JOIN users u ON u.id=s.seeker_id JOIN seeker_profiles sp ON sp.user_id=u.id WHERE s.employer_id=? AND u.status='Active' ORDER BY u.name`, user.id),
}));
route('POST', '/api/employer/candidates/:id/shortlist', 'employer', ({ user, params }) => {
  const sid = idParam(params.id);
  if (!q.get("SELECT 1 x FROM users WHERE id=? AND role='seeker'", sid)) throw new HttpError(404, 'Candidate not found');
  q.run('INSERT OR IGNORE INTO shortlist VALUES(?,?)', user.id, sid); return { ok: true };
});
route('DELETE', '/api/employer/candidates/:id/shortlist', 'employer', ({ user, params }) => { q.run('DELETE FROM shortlist WHERE employer_id=? AND seeker_id=?', user.id, idParam(params.id)); return { ok: true }; });
function perDay(whereSql, ...args) {
  const out = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400e3).toISOString().slice(0, 10);
    out.push({ day: d, count: q.get(`SELECT COUNT(*) n FROM applications a JOIN jobs j ON j.id=a.job_id WHERE date(a.created_at)=? ${whereSql}`, d, ...args).n });
  }
  return out;
}
route('GET', '/api/employer/dashboard', 'employer', ({ user }) => {
  const c = myCompany(user);
  const n = (s, ...a) => q.get(s, ...a).n;
  return {
    verification: c.verification,
    stats: {
      total: n('SELECT COUNT(*) n FROM jobs WHERE company_id=?', c.id),
      active: n("SELECT COUNT(*) n FROM jobs WHERE company_id=? AND status='Published'", c.id),
      applicants: n('SELECT COUNT(*) n FROM applications a JOIN jobs j ON j.id=a.job_id WHERE j.company_id=?', c.id),
      shortlisted: n("SELECT COUNT(*) n FROM applications a JOIN jobs j ON j.id=a.job_id WHERE j.company_id=? AND a.status='Shortlisted'", c.id),
    },
    activity: q.all('SELECT text,created_at AS createdAt FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 6', user.id),
    perDay: perDay('AND j.company_id=?', c.id),
  };
});

/** Real candidate demand by industry (from seeker_profiles.pref_industries), weighed against how many
 * vacancies this employer already has open in that industry — surfaced as "where to post next". */
route('GET', '/api/employer/suggestions', 'employer', ({ user }) => {
  const c = myCompany(user);
  const nearbyRadiusKm = 50, hasCoords = c.lat != null && c.lng != null;
  const cats = q.all('SELECT name,icon FROM categories WHERE active=1 ORDER BY name');
  const seekers = q.all(`SELECT sp.pref_industries, sp.lat, sp.lng FROM seeker_profiles sp
    JOIN users u ON u.id=sp.user_id WHERE u.status='Active' AND sp.pref_industries IS NOT NULL AND sp.pref_industries!=''`);
  const suggestions = cats.map((cat) => {
    const key = cat.name.toLowerCase();
    let seekerCount = 0;
    for (const sp of seekers) {
      if (!tokens(sp.pref_industries).some((t) => key.includes(t) || t.includes(key))) continue;
      if (hasCoords && sp.lat != null && sp.lng != null) {
        const d = haversine(c.lat, c.lng, sp.lat, sp.lng);
        if (d != null && d > nearbyRadiusKm) continue;
      }
      seekerCount++;
    }
    return {
      industry: cat.name, icon: cat.icon, seekerCount,
      openJobsMine: q.get("SELECT COUNT(*) n FROM jobs WHERE company_id=? AND industry=? AND status='Published'", c.id, cat.name).n,
      openJobsPlatform: q.get("SELECT COUNT(*) n FROM jobs WHERE industry=? AND status='Published'", cat.name).n,
    };
  }).filter((r) => r.seekerCount > 0).sort((a, b) => (b.seekerCount - b.openJobsMine * 2) - (a.seekerCount - a.openJobsMine * 2)).slice(0, 6);
  return { suggestions, radiusKm: hasCoords ? nearbyRadiusKm : null };
});

/* ======================================================================
   MESSAGING (a conversation belongs to one application: only its seeker and the job's company owner can see it)
   ====================================================================== */
function threadFor(user, appId) {
  need(user, 'seeker', 'employer');
  const a = q.get(`SELECT a.id,a.status,a.seeker_id,j.title,c.owner_id,c.name AS company_name,u.name AS seeker_name
    FROM applications a JOIN jobs j ON j.id=a.job_id JOIN companies c ON c.id=j.company_id JOIN users u ON u.id=a.seeker_id WHERE a.id=?`, appId);
  const mine = a && (user.role === 'seeker' ? a.seeker_id === user.id : a.owner_id === user.id);
  if (!mine) throw new HttpError(404, 'Conversation not found');
  return { a, otherId: user.role === 'seeker' ? a.owner_id : a.seeker_id, other: user.role === 'seeker' ? a.company_name : a.seeker_name };
}
route('GET', '/api/messages/threads', 'any', ({ user }) => {
  need(user, 'seeker', 'employer');
  const own = user.role === 'seeker' ? 'a.seeker_id=?' : 'c.owner_id=?';
  const rows = q.all(`SELECT a.id AS applicationId, j.title AS job, a.status,
      ${user.role === 'seeker' ? 'c.name' : 'u.name'} AS other,
      (SELECT body FROM messages m WHERE m.application_id=a.id ORDER BY m.id DESC LIMIT 1) AS last,
      (SELECT created_at FROM messages m WHERE m.application_id=a.id ORDER BY m.id DESC LIMIT 1) AS lastAt,
      (SELECT COUNT(*) FROM messages m WHERE m.application_id=a.id AND m.sender_id!=? AND m.read_at IS NULL) AS unread
    FROM applications a JOIN jobs j ON j.id=a.job_id JOIN companies c ON c.id=j.company_id JOIN users u ON u.id=a.seeker_id
    WHERE ${own} AND EXISTS(SELECT 1 FROM messages m WHERE m.application_id=a.id) ORDER BY lastAt DESC LIMIT 100`, user.id, user.id);
  return { threads: rows };
});
route('GET', '/api/messages/unread', 'any', ({ user }) => {
  need(user, 'seeker', 'employer');
  const own = user.role === 'seeker' ? 'a.seeker_id=?' : 'c.owner_id=?';
  return { unread: q.get(`SELECT COUNT(*) n FROM messages m JOIN applications a ON a.id=m.application_id JOIN jobs j ON j.id=a.job_id
    JOIN companies c ON c.id=j.company_id WHERE ${own} AND m.sender_id!=? AND m.read_at IS NULL`, user.id, user.id).n };
});
route('GET', '/api/messages/threads/:id', 'any', ({ user, params }) => {
  const t = threadFor(user, idParam(params.id));
  q.run('UPDATE messages SET read_at=? WHERE application_id=? AND sender_id!=? AND read_at IS NULL', now(), t.a.id, user.id);
  const messages = q.all('SELECT id, sender_id=? AS mine, body, created_at AS createdAt FROM messages WHERE application_id=? ORDER BY id LIMIT 500', user.id, t.a.id);
  return { thread: { applicationId: t.a.id, job: t.a.title, other: t.other, status: t.a.status }, messages };
});
route('POST', '/api/messages/threads/:id', 'any', ({ user, params, body }) => {
  const t = threadFor(user, idParam(params.id));
  if (t.a.status === 'Withdrawn') throw bad('This application was withdrawn, so the conversation is closed');
  const text = str(body.body, 2000, { required: true, name: 'message' });
  if (limited('msg:' + user.id, 30, 60e3)) throw new HttpError(429, 'You are sending messages too fast');
  const r = q.run('INSERT INTO messages(application_id,sender_id,body,created_at) VALUES(?,?,?,?)', t.a.id, user.id, text, now());
  notify(t.otherId, `New message from ${user.name} about ${t.a.title}`);
  return { status: 201, data: { ok: true, id: Number(r.lastInsertRowid) } };
});

/* ======================================================================
   ADMIN
   ====================================================================== */
route('GET', '/api/admin/dashboard', 'admin', () => {
  const n = (s) => q.get(s).n;
  return { stats: {
    users: n('SELECT COUNT(*) n FROM users'), seekers: n("SELECT COUNT(*) n FROM users WHERE role='seeker' AND status='Active'"),
    employers: n("SELECT COUNT(*) n FROM users WHERE role='employer'"), verified: n("SELECT COUNT(*) n FROM companies WHERE verification='Verified'"),
    published: n("SELECT COUNT(*) n FROM jobs WHERE status='Published'"), applications: n('SELECT COUNT(*) n FROM applications'),
    pendingVerifications: n("SELECT COUNT(*) n FROM companies WHERE verification='Pending'"), pendingJobs: n("SELECT COUNT(*) n FROM jobs WHERE status='Pending'"),
    reports: n("SELECT COUNT(*) n FROM reports WHERE status='Open'") } };
});
route('GET', '/api/admin/users', 'admin', ({ query }) => {
  const where = ['1=1'], args = [];
  if (query.role) { where.push('role=?'); args.push(oneOf(query.role, ['seeker', 'employer', 'admin'], 'role')); }
  if (query.q) { where.push('(name LIKE ? OR email LIKE ?)'); const l = `%${String(query.q).slice(0, 60)}%`; args.push(l, l); }
  const total = q.get(`SELECT COUNT(*) n FROM users WHERE ${where.join(' AND ')}`, ...args).n;
  const pageSize = num(query.pageSize, { min: 1, max: 300, int: true, name: 'pageSize' }) || 300;
  const page = num(query.page, { min: 1, max: 10000, int: true, name: 'page' }) || 1;
  return { total, page, pageSize, users: q.all(`SELECT id,name,email,role,status,created_at AS createdAt FROM users WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT ? OFFSET ?`, ...args, pageSize, (page - 1) * pageSize) };
});
route('PATCH', '/api/admin/users/:id', 'admin', ({ user, params, body }) => {
  const id = idParam(params.id), st = oneOf(body.status, ['Active', 'Suspended'], 'status');
  const t = q.get('SELECT * FROM users WHERE id=?', id);
  if (!t) throw new HttpError(404, 'User not found');
  if (t.role === 'admin' || t.id === user.id) throw new HttpError(403, 'Admin accounts cannot be suspended here');
  q.run('UPDATE users SET status=? WHERE id=?', st, id);
  audit(user, `${st === 'Suspended' ? 'suspended' : 'restored'} user ${t.email}`);
  return { ok: true };
});
route('GET', '/api/admin/employers', 'admin', () => ({ employers: q.all(`SELECT c.id,c.name,c.industry,c.verification,u.email,u.status FROM companies c JOIN users u ON u.id=c.owner_id ORDER BY c.id DESC LIMIT 300`) }));
route('GET', '/api/admin/verifications', 'admin', () => ({ items: q.all(`SELECT id,name,reg_number AS regNumber,verification_notes AS notes,verification_submitted_at AS submittedAt,(verification_doc IS NOT NULL) AS hasDoc FROM companies WHERE verification='Pending' ORDER BY verification_submitted_at`) }));
route('GET', '/api/admin/verifications/:id/document', 'admin', ({ params }) => {
  const c = q.get('SELECT verification_doc,verification_doc_name FROM companies WHERE id=?', idParam(params.id));
  if (!c || !c.verification_doc) throw new HttpError(404, 'No document');
  return { file: Buffer.from(c.verification_doc), name: c.verification_doc_name, type: 'application/pdf' };
});
route('POST', '/api/admin/verifications/:id', 'admin', ({ user, params, body }) => {
  const c = q.get('SELECT c.*,u.id AS uid FROM companies c JOIN users u ON u.id=c.owner_id WHERE c.id=?', idParam(params.id));
  if (!c) throw new HttpError(404, 'Company not found');
  const d = oneOf(body.decision, ['approve', 'reject'], 'decision');
  if (!d) throw bad('decision is required');
  const st = d === 'approve' ? 'Verified' : 'Rejected';
  let released = [];
  tx(() => {
    q.run('UPDATE companies SET verification=? WHERE id=?', st, c.id);
    if (d === 'approve') {
      released = q.all("SELECT id FROM jobs WHERE company_id=? AND status='Pending' AND id NOT IN(SELECT job_id FROM reports WHERE status='Open' AND job_id IS NOT NULL)", c.id).map((r) => r.id);
      for (const id of released) q.run("UPDATE jobs SET status='Published', updated_at=? WHERE id=?", now(), id);
    }
  });
  released.forEach(alertSeekers);
  notify(c.uid, `Your company verification was ${d === 'approve' ? 'approved' : 'rejected'}.`, `EMPLOY: Company verification ${d === 'approve' ? 'approved' : 'rejected'}`);
  audit(user, `${d}d verification: ${c.name}`);
  return { ok: true, status: st };
});
route('GET', '/api/admin/jobs', 'admin', () => ({
  jobs: q.all(`SELECT j.id,j.title,j.status,c.name AS company FROM jobs j JOIN companies c ON c.id=j.company_id WHERE j.status!='Draft'
    ORDER BY (j.status='Pending') DESC, j.id DESC LIMIT 300`),
}));
route('POST', '/api/admin/jobs/:id', 'admin', ({ user, params, body }) => {
  const id = idParam(params.id), j = q.get('SELECT j.*,c.owner_id FROM jobs j JOIN companies c ON c.id=j.company_id WHERE j.id=?', id);
  if (!j) throw new HttpError(404, 'Job not found');
  const a = oneOf(body.action, ['approve', 'remove'], 'action');
  if (!a) throw bad('action is required');
  q.run('UPDATE jobs SET status=?, updated_at=? WHERE id=?', a === 'approve' ? 'Published' : 'Removed', now(), id);
  if (a === 'approve') { q.run("UPDATE reports SET status='Resolved' WHERE job_id=? AND reporter_id IS NULL", id); alertSeekers(id); }
  notify(j.owner_id, `Your job "${j.title}" was ${a === 'approve' ? 'approved and published' : 'removed by moderators'}.`);
  audit(user, `${a} job #${id}`);
  return { ok: true };
});
route('GET', '/api/admin/reports', 'admin', () => ({
  reports: q.all(`SELECT r.id,r.reason,r.status,r.created_at AS createdAt,j.id AS jobId,j.title FROM reports r LEFT JOIN jobs j ON j.id=r.job_id ORDER BY (r.status='Open') DESC, r.id DESC LIMIT 200`),
}));
route('POST', '/api/admin/reports/:id/resolve', 'admin', ({ user, params }) => { q.run("UPDATE reports SET status='Resolved' WHERE id=?", idParam(params.id)); audit(user, `resolved report #${params.id}`); return { ok: true }; });
route('POST', '/api/admin/categories', 'admin', ({ user, body }) => {
  const name = str(body.name, 60, { required: true, name: 'name' });
  q.run('INSERT INTO categories(name,icon,active) VALUES(?,?,1) ON CONFLICT(name) DO UPDATE SET active=1', name, str(body.icon, 8) || '💼');
  audit(user, `added category ${name}`);
  return { status: 201, data: { ok: true } };
});
route('PATCH', '/api/admin/categories', 'admin', ({ user, body }) => {
  q.run('UPDATE categories SET active=? WHERE name=?', body.active ? 1 : 0, str(body.name, 60, { required: true, name: 'name' }));
  audit(user, `${body.active ? 'enabled' : 'disabled'} category ${body.name}`);
  return { ok: true };
});
route('GET', '/api/admin/categories', 'admin', () => ({ categories: q.all('SELECT name,icon,active FROM categories ORDER BY name') }));
route('GET', '/api/admin/contacts', 'admin', () => ({ contacts: q.all('SELECT id,name,email,message,status,created_at AS createdAt FROM contacts ORDER BY (status=\'New\') DESC, id DESC LIMIT 200') }));
route('POST', '/api/admin/contacts/:id/resolve', 'admin', ({ user, params }) => {
  const r = q.run("UPDATE contacts SET status='Handled' WHERE id=?", idParam(params.id));
  if (!r.changes) throw new HttpError(404, 'Message not found');
  audit(user, `handled contact message #${params.id}`); return { ok: true };
});
route('GET', '/api/admin/audit', 'admin', () => ({ logs: q.all('SELECT actor,action,created_at AS createdAt FROM audit_logs ORDER BY id DESC LIMIT 200') }));
route('GET', '/api/admin/analytics', 'admin', () => ({ perDay: perDay('') }));
route('GET', '/api/admin/settings', 'admin', () => ({ weights: weights() }));
route('PUT', '/api/admin/settings', 'admin', ({ user, body }) => {
  const w = {};
  for (const k of ['skills', 'experience', 'distance', 'industry', 'type']) w[k] = num(body[k], { min: 0, max: 100, name: k + ' weight' }) ?? weights()[k];
  if (Object.values(w).reduce((a, b) => a + b, 0) <= 0) throw bad('At least one weight must be above zero');
  q.run("INSERT INTO settings(key,value) VALUES('weights',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", JSON.stringify(w));
  audit(user, 'updated matching weights');
  return { ok: true, weights: w };
});
route('GET', '/api/admin/integrations', 'admin', () => {
  const cfg = getIntegrations();
  return {
    googleMapsSet: !!cfg.googleMapsKey,
    googleMapsHint: maskKey(cfg.googleMapsKey),
    resendSet: !!cfg.resendApiKey,
    resendHint: maskKey(cfg.resendApiKey),
    mailFrom: cfg.mailFrom,
  };
});
route('PUT', '/api/admin/integrations', 'admin', ({ user, body }) => {
  const r = q.get("SELECT value FROM settings WHERE key='integrations'");
  const cur = r ? JSON.parse(r.value) : {};
  if (body.clearGoogleMaps) delete cur.googleMapsKey;
  else if (typeof body.googleMapsKey === 'string' && body.googleMapsKey.trim()) cur.googleMapsKey = str(body.googleMapsKey, 200, { name: 'Google Maps API key' });
  if (body.clearResend) delete cur.resendEnc;
  else if (typeof body.resendApiKey === 'string' && body.resendApiKey.trim()) cur.resendEnc = encSecret(str(body.resendApiKey, 200, { name: 'Resend API key' }));
  if (typeof body.mailFrom === 'string' && body.mailFrom.trim()) cur.mailFrom = str(body.mailFrom, 160, { name: 'MAIL_FROM' });
  q.run("INSERT INTO settings(key,value) VALUES('integrations',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", JSON.stringify(cur));
  const cfg = syncIntegrations();
  audit(user, 'updated API integrations');
  return {
    ok: true,
    googleMapsSet: !!cfg.googleMapsKey,
    googleMapsHint: maskKey(cfg.googleMapsKey),
    resendSet: !!cfg.resendApiKey,
    resendHint: maskKey(cfg.resendApiKey),
    mailFrom: cfg.mailFrom,
  };
});
route('POST', '/api/admin/integrations/test-email', 'admin', async ({ user, body }) => {
  const to = String((body && body.to) || user.email).trim();
  if (!EMAIL_RE.test(to)) throw bad('A valid recipient email is required');
  const r = await mail.send({ to, subject: 'EMPLOY test email', text: `Hello ${user.name},\n\nYour EMPLOY email integration is working.\n\nTime: ${now()}` });
  audit(user, `sent test email to ${to} (${r && r.status})`);
  return { ok: true, status: (r && r.status) || 'sent', to };
});

/* ------------------------------ maintenance ------------------------------ */
function maintenance() {
  // Past the application deadline: the employer's 'auto-close' wins, otherwise the platform 'expire' automation applies.
  const late = q.all("SELECT j.id,c.owner_id FROM jobs j JOIN companies c ON c.id=j.company_id WHERE j.status IN('Published','Paused') AND j.deadline IS NOT NULL AND j.deadline!='' AND j.deadline<date('now')");
  for (const r of late) {
    if (autoOn(r.owner_id, 'auto_close')) q.run("UPDATE jobs SET status='Closed', updated_at=? WHERE id=?", now(), r.id);
    else if (adminAuto('expire')) q.run("UPDATE jobs SET status='Expired', updated_at=? WHERE id=?", now(), r.id);
  }
  // Listings with no deadline that nobody has touched for 90 days are stale.
  if (adminAuto('expire')) q.run("UPDATE jobs SET status='Expired', updated_at=? WHERE status='Published' AND (deadline IS NULL OR deadline='') AND COALESCE(updated_at,created_at) < datetime('now','-90 days')", now());
  q.run('DELETE FROM reset_tokens WHERE expires < ?', Date.now());
}

/* ------------------------------ seed ------------------------------ */
function offset(km, bearingDeg) {
  const b = bearingDeg * Math.PI / 180;
  return { lat: CENTER.lat + (km * Math.cos(b)) / 111, lng: CENTER.lng + (km * Math.sin(b)) / (111 * Math.cos(CENTER.lat * Math.PI / 180)) };
}
function seed() {
  if (!q.get('SELECT COUNT(*) n FROM categories').n) {
    const cats = { IT: '💻', Hospitality: '🏨', 'Food Services': '🍽️', Retail: '🛍️', Healthcare: '🩺', Logistics: '🚚', 'Customer Support': '🎧', Construction: '🏗️', Education: '🎓', 'Banking and Finance': '🏦' };
    for (const [n, i] of Object.entries(cats)) q.run('INSERT INTO categories(name,icon) VALUES(?,?)', n, i);
  }
  if (q.get('SELECT COUNT(*) n FROM users').n) return;
  const adminEmail = (process.env.ADMIN_EMAIL || 'admin@employ.local').toLowerCase();
  const adminPw = process.env.ADMIN_PASSWORD || (PROD ? crypto.randomBytes(9).toString('base64url') + '1a' : 'Admin@12345');
  q.run("INSERT INTO users(role,name,email,pass_hash,created_at) VALUES('admin','Platform Admin',?,?,?)", adminEmail, hashPassword(adminPw), now());
  console.log(`[seed] admin account: ${adminEmail} / ${process.env.ADMIN_PASSWORD ? '(from ADMIN_PASSWORD)' : adminPw}`);
  if (PROD && !process.env.SEED_DEMO) return;
  const demoPw = hashPassword('Demo@1234');
  const COS = [
    ['Grand Hotel', 'Hospitality', 'Verified', 2.1, 70], ['Tech Labs', 'IT', 'Verified', 4.8, 300], ['Spice Kitchen', 'Food Services', 'Verified', 1.4, 200],
    ['Mart', 'Retail', 'Verified', 7.3, 120], ['Logistics', 'Logistics', 'Verified', 11.6, 250], ['Care Clinic', 'Healthcare', 'Verified', 13.2, 40]];
  const JOBS = [
    ['Front Desk Receptionist', 0, 'Full-time', 16000, 22000, 'Communication, Hindi, English', 0, 'Greet guests, manage check-ins and handle phone enquiries.'],
    ['Frontend Developer', 1, 'Full-time', 25000, 45000, 'HTML, CSS, JavaScript, React', 2, 'Build and maintain responsive web interfaces for client projects.'],
    ['Restaurant Server', 2, 'Part-time', 9000, 12000, 'Customer service', 0, 'Take orders and serve guests in a busy family restaurant.'],
    ['Sales Associate', 3, 'Full-time', 12000, 16000, 'Sales, billing', 0, 'Assist customers on the floor and handle billing.'],
    ['Delivery Executive', 4, 'Contract', 14000, 20000, 'Two-wheeler licence', 0, 'Deliver parcels within the city. Own two-wheeler preferred.'],
    ['Staff Nurse', 5, 'Full-time', 18000, 26000, 'GNM or BSc Nursing', 1, 'Provide patient care in a small clinic. Registered nurses only.']];
  tx(() => {
    COS.forEach((c, i) => {
      const u = Number(q.run("INSERT INTO users(role,name,email,pass_hash,created_at) VALUES('employer',?,?,?,?)", 'Sample ' + c[0] + ' HR', `employer${i + 1}@employ.local`, demoPw, now()).lastInsertRowid);
      const pos = offset(c[3], [58, 310, 190, 120, 250, 40][i]);
      q.run('INSERT INTO companies(owner_id,name,industry,city,description,lat,lng,verification,email) VALUES(?,?,?,?,?,?,?,?,?)', u, 'Sample ' + c[0], c[1], 'Bettiah', 'Sample company used to demonstrate EMPLOY.', pos.lat, pos.lng, c[2], `employer${i + 1}@employ.local`);
    });
    JOBS.forEach((j) => {
      const c = q.get('SELECT * FROM companies WHERE id=?', j[1] + 1);
      q.run(`INSERT INTO jobs(company_id,title,industry,emp_type,work_mode,salary_min,salary_max,experience,skills,description,location,lat,lng,status,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'Published',?,?)`, c.id, j[0], c.industry, j[2], 'On-site', j[3], j[4], j[6], j[5], j[7], c.city, c.lat, c.lng, now(), now());
    });
    const sid = Number(q.run("INSERT INTO users(role,name,email,pass_hash,created_at) VALUES('seeker','Demo Seeker','seeker@employ.local',?,?)", demoPw, now()).lastInsertRowid);
    q.run(`INSERT INTO seeker_profiles(user_id,headline,city,state,skills,education,pref_industries,emp_type,work_mode,experience,lat,lng,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`, sid, 'Frontend developer', 'Bettiah', 'Bihar', 'HTML, CSS, JavaScript, React', 'B.Tech', 'IT, Hospitality', 'Full-time', 'On-site', 2, CENTER.lat, CENTER.lng, now());
    const j2 = q.get("SELECT id FROM jobs WHERE title='Frontend Developer'");
    q.run("INSERT INTO applications(job_id,seeker_id,status,score,created_at,updated_at) VALUES(?,?,'Shortlisted',92,?,?)", j2.id, sid, now(), now());
  });
  console.log('[seed] demo data created (all demo passwords: Demo@1234; seeker@employ.local, employer1..6@employ.local)');
}

/* ------------------------------ HTTP server ------------------------------ */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json; charset=utf-8' };
const PUBLIC = path.join(__dirname, 'public');
const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin',
  'Permissions-Policy': 'geolocation=(self), camera=(), microphone=()',
  'Content-Security-Policy': "default-src 'self'; script-src 'self' https://maps.googleapis.com https://maps.gstatic.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://fonts.gstatic.com; font-src https://fonts.gstatic.com; img-src 'self' data: blob: https://*.googleapis.com https://*.gstatic.com https://server.arcgisonline.com; connect-src 'self' https://maps.googleapis.com https://maps.gstatic.com; frame-src https://maps.google.com https://www.google.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};
if (PROD) SEC_HEADERS['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
function send(res, status, body, headers = {}) {
  const isBuf = Buffer.isBuffer(body);
  const data = isBuf ? body : JSON.stringify(body);
  res.writeHead(status, { ...SEC_HEADERS, 'Content-Type': isBuf ? headers['Content-Type'] : 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(data), 'Cache-Control': 'no-store', ...headers });
  res.end(data);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []; let n = 0;
    req.on('data', (c) => { n += c.length; if (n > MAX_BODY) { reject(new HttpError(413, 'Request too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (!n) return resolve({});
      try { const b = JSON.parse(Buffer.concat(chunks).toString('utf8')); resolve(b && typeof b === 'object' ? b : {}); } catch { reject(bad('Body must be valid JSON')); }
    });
    req.on('error', reject);
  });
}
function authenticate(req) {
  const h = req.headers.authorization || '';
  if (!h.startsWith('Bearer ')) return null;
  const p = verify(h.slice(7));
  if (!p) return null;
  const u = q.get('SELECT id,role,name,email,status,token_ver,mfa_enabled FROM users WHERE id=?', p.sub);
  return u && u.status === 'Active' && u.role === p.role && u.token_ver === (p.tv || 0) ? u : null;
}
async function handleApi(req, res, url) {
  const ip = clientIp(req);
  if (limited('api:' + ip, 600, 60000)) throw new HttpError(429, 'Too many requests');
  const r = routes.find((x) => x.method === req.method && x.re.test(url.pathname));
  if (!r) {
    if (routes.some((x) => x.re.test(url.pathname))) throw new HttpError(405, 'Method not allowed');
    throw new HttpError(404, 'Unknown API endpoint');
  }
  const m = url.pathname.match(r.re), params = {};
  r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
  const user = authenticate(req);
  if (r.role === 'any' || (r.role && !['optional'].includes(r.role))) need(user, ...(r.role === 'any' ? ['seeker', 'employer', 'admin'] : [r.role]));
  if (user && user.role === 'admin' && url.pathname.startsWith('/api/admin/') && requireMfa() && !user.mfa_enabled)
    throw new HttpError(403, 'Admins must turn on two-step verification first: open Admin > Settings.', { mfaSetupRequired: true });
  const body = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) ? await readBody(req) : {};
  const query = Object.fromEntries(url.searchParams);
  const out = await r.handler({ req, user, params, query, body, ip });
  if (out && out.file) {
    const h = { 'Content-Type': out.type };
    if (out.inline) { h['Cache-Control'] = 'public, max-age=300'; h['Content-Security-Policy'] = "default-src 'none'; sandbox"; }
    else h['Content-Disposition'] = `attachment; filename="${String(out.name).replace(/"/g, '')}"`;
    return send(res, 200, out.file, h);
  }
  if (out && out.status && out.data) return send(res, out.status, out.data);
  send(res, 200, out);
}
const ETAGS = new Map();   // file path -> { m: mtimeMs, s: size, tag }, re-hashed when the file changes
function staticEtag(f) {
  const st = fs.statSync(f), c = ETAGS.get(f);
  if (c && c.m === st.mtimeMs && c.s === st.size) return c.tag;
  const tag = 'W/"' + crypto.createHash('sha1').update(fs.readFileSync(f)).digest('base64url').slice(0, 22) + '"';
  ETAGS.set(f, { m: st.mtimeMs, s: st.size, tag });
  return tag;
}
function serveStatic(req, res, url) {
  let p;
  try { p = decodeURIComponent(url.pathname); } catch { return send(res, 400, { error: 'Bad request' }); }
  if (p === '/' || !path.extname(p)) p = '/index.html';
  const f = path.normalize(path.join(PUBLIC, p));
  if (!f.startsWith(PUBLIC + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) return send(res, 404, { error: 'Not found' });
  // Browsers still check on every visit (no-cache), but an unchanged file costs a bodyless 304 instead of a
  // full download. The tag is a content hash; weak, because the proxy in front may compress the body.
  const etag = staticEtag(f);
  const inm = req.headers['if-none-match'];
  if (inm && inm.split(',').some((t) => t.trim().replace(/^W\//, '') === etag.slice(2))) {
    res.writeHead(304, { ...SEC_HEADERS, 'Cache-Control': 'no-cache', ETag: etag });
    return res.end();
  }
  const buf = fs.readFileSync(f);
  send(res, 200, buf, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache', ETag: etag });
}
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
    else if (req.method === 'GET' || req.method === 'HEAD') serveStatic(req, res, url);
    else send(res, 405, { error: 'Method not allowed' });
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.status, { error: e.message, ...(e.extra || {}) });
    if (e && /UNIQUE|constraint/i.test(e.message || '')) return send(res, 409, { error: 'That record already exists' });
    console.error(e);
    send(res, 500, { error: 'Something went wrong on the server' });
  }
});

seed();
maintenance();
setInterval(maintenance, 3600e3).unref();
if (process.argv.includes('--seed-only')) { console.log('seed complete'); process.exit(0); }
if (require.main === module) {
  const HOST = process.env.HOST || '0.0.0.0';
  server.listen(PORT, HOST, () => console.log(`EMPLOY running on http://127.0.0.1:${PORT} (bound ${HOST}:${PORT})`));
  const stop = (sig) => { console.log(`${sig} received, shutting down`); server.close(() => { try { db.close(); } catch {} process.exit(0); }); setTimeout(() => process.exit(1), 8000).unref(); };
  process.on('SIGTERM', () => stop('SIGTERM')); process.on('SIGINT', () => stop('SIGINT'));
}
module.exports = { server, db, maintenance };
