'use strict';
// API smoke tests: run with `npm test` (uses a throw-away database).
const os = require('node:os'), path = require('node:path'), fs = require('node:fs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'employ-test-'));
process.env.DATA_DIR = dir; process.env.DB_FILE = path.join(dir, 't.db'); process.env.TRUST_PROXY = '1';
const { server, db, maintenance } = require('./server.js');
const mailer = require('./lib/mail'), totp = require('./lib/totp');
const assert = require('node:assert/strict');

let base, passed = 0, failed = 0, xff = '10.0.0.1', ipn = 0;
const fresh = () => { ipn++; xff = `10.1.${ipn >> 8}.${ipn & 255}`; };  // each test group gets its own client IP so rate limits do not interfere
async function call(method, url, body, token) {
  const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': xff, ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, body: ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) };
}
async function t(name, fn) { try { await fn(); passed++; console.log('  ok  ', name); } catch (e) { failed++; console.log('  FAIL', name, '\n      ', e.message); } }
const login = async (email, password) => (await call('POST', '/api/auth/login', { email, password })).body.token;

server.listen(0, async () => {
  base = 'http://127.0.0.1:' + server.address().port;
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF').toString('base64');
  let seeker, employer, admin, jobId, appId;

  await t('serves the web app', async () => { const r = await fetch(base + '/'); assert.equal(r.status, 200); assert.match(r.headers.get('content-security-policy'), /default-src 'self'/); });
  await t('static files revalidate: matching ETag gets a bodyless 304, a stale one gets the file', async () => {
    const r = await fetch(base + '/app.js'); const tag = r.headers.get('etag');
    assert.equal(r.status, 200); assert.ok(tag); assert.equal(r.headers.get('cache-control'), 'no-cache');
    const hit = await fetch(base + '/app.js', { headers: { 'If-None-Match': tag } });
    assert.equal(hit.status, 304); assert.equal((await hit.arrayBuffer()).byteLength, 0); assert.equal(hit.headers.get('etag'), tag);
    assert.equal((await fetch(base + '/app.js', { headers: { 'If-None-Match': tag.replace(/^W\//, '') } })).status, 304);
    assert.equal((await fetch(base + '/app.js', { headers: { 'If-None-Match': '"stale"' } })).status, 200);
  });
  await t('public job search by radius returns seeded jobs sorted by distance', async () => {
    const r = await call('GET', '/api/jobs?radius=15'); assert.equal(r.status, 200);
    assert.ok(r.body.jobs.length >= 5); const d = r.body.jobs.map((j) => j.distanceKm);
    assert.deepEqual(d, [...d].sort((a, b) => a - b)); assert.ok(d.every((x) => x <= 15));
  });
  await t('small radius filters out far jobs', async () => { const r = await call('GET', '/api/jobs?radius=5'); assert.ok(r.body.jobs.every((j) => j.distanceKm <= 5)); assert.ok(r.body.jobs.length < 6); });
  await t('registration validates input', async () => {
    assert.equal((await call('POST', '/api/auth/register', { role: 'admin', name: 'x', email: 'a@b.co', password: 'Passw0rd1' })).status, 400);
    assert.equal((await call('POST', '/api/auth/register', { role: 'seeker', name: 'x', email: 'bad', password: 'Passw0rd1' })).status, 400);
    assert.equal((await call('POST', '/api/auth/register', { role: 'seeker', name: 'x', email: 'a@b.co', password: 'short' })).status, 400);
  });
  await t('register seeker + employer, reject duplicate email', async () => {
    const s = await call('POST', '/api/auth/register', { role: 'seeker', name: 'Asha', email: 'asha@test.com', password: 'Passw0rd1' }); assert.equal(s.status, 201); seeker = s.body.token;
    const e = await call('POST', '/api/auth/register', { role: 'employer', name: 'Ravi', email: 'ravi@test.com', password: 'Passw0rd1' }); assert.equal(e.status, 201); employer = e.body.token;
    assert.equal((await call('POST', '/api/auth/register', { role: 'seeker', name: 'Asha', email: 'ASHA@test.com', password: 'Passw0rd1' })).status, 409);
  });
  await t('login: wrong password rejected, admin works', async () => {
    assert.equal((await call('POST', '/api/auth/login', { email: 'asha@test.com', password: 'wrong' })).status, 401);
    admin = await login('admin@employ.local', 'Admin@12345'); assert.ok(admin);
  });
  await t('tampered token is rejected', async () => { assert.equal((await call('GET', '/api/me', null, seeker.slice(0, -3) + 'abc')).status, 401); });
  await t('role checks: seeker cannot use employer/admin APIs', async () => {
    assert.equal((await call('GET', '/api/employer/jobs', null, seeker)).status, 403);
    assert.equal((await call('GET', '/api/admin/users', null, seeker)).status, 403);
    assert.equal((await call('GET', '/api/admin/users')).status, 401);
    assert.equal((await call('GET', '/api/seeker/profile', null, employer)).status, 403);
  });
  await t('seeker saves profile and uploads a PDF resume (non-PDF rejected)', async () => {
    const p = await call('PUT', '/api/seeker/profile', { headline: 'Dev', skills: 'JavaScript, React, HTML', experience: 3, pref_industries: 'IT', city: 'Bettiah', emp_type: 'Full-time' }, seeker); assert.equal(p.status, 200);
    assert.equal((await call('POST', '/api/seeker/resume', { name: 'cv.pdf', data: pdf }, seeker)).status, 200);
    assert.equal((await call('POST', '/api/seeker/resume', { name: 'evil.pdf', data: Buffer.from('MZ not a pdf').toString('base64') }, seeker)).status, 400);
    const g = await call('GET', '/api/seeker/profile', null, seeker); assert.equal(g.body.profile.hasResume, true); assert.ok(g.body.profile.completion > 30);
  });
  await t('unverified employer: published job goes to Pending, fee scam is flagged', async () => {
    assert.equal((await call('PUT', '/api/employer/company', { name: 'Ravi Tech', industry: 'IT', city: 'Bettiah', lat: 26.81, lng: 84.51 }, employer)).status, 200);
    const j = await call('POST', '/api/employer/jobs', { title: 'React Developer', skills: 'React, JavaScript', salary_min: 20000, salary_max: 30000, emp_type: 'Full-time', publish: true, description: 'Build UIs' }, employer);
    assert.equal(j.status, 201); assert.equal(j.body.status, 'Pending'); jobId = j.body.id;
    const scam = await call('POST', '/api/employer/jobs', { title: 'Easy job', publish: true, description: 'Pay registration fee to apply' }, employer); assert.equal(scam.body.flagged, true);
    assert.equal((await call('GET', '/api/jobs/' + jobId)).status, 404);
    assert.equal((await call('GET', '/api/jobs/' + jobId, null, seeker)).status, 404);
    assert.equal((await call('GET', '/api/jobs/' + jobId, null, employer)).status, 200);
    assert.equal((await call('GET', '/api/jobs/' + jobId, null, admin)).status, 200);
  });
  await t('validation: salary min > max rejected', async () => { assert.equal((await call('POST', '/api/employer/jobs', { title: 'X', salary_min: 9, salary_max: 1 }, employer)).status, 400); });
  await t('verification flow: employer submits, admin approves, pending jobs publish', async () => {
    assert.equal((await call('POST', '/api/employer/verification', { regNumber: 'REG123', name: 'doc.pdf', data: pdf }, employer)).status, 200);
    const q = await call('GET', '/api/admin/verifications', null, admin); assert.equal(q.body.items.length, 1);
    assert.equal((await call('POST', '/api/admin/verifications/' + q.body.items[0].id, { decision: 'approve' }, admin)).status, 200);
    const j = await call('GET', '/api/jobs/' + jobId, null, seeker); assert.equal(j.status, 200); assert.ok(j.body.job.match.score > 50); assert.ok(j.body.job.match.why.length);
  });
  await t('seeker applies once; duplicate blocked; employer notified', async () => {
    const a = await call('POST', `/api/jobs/${jobId}/apply`, null, seeker); assert.equal(a.status, 201);
    assert.equal((await call('POST', `/api/jobs/${jobId}/apply`, null, seeker)).status, 409);
    const n = await call('GET', '/api/notifications', null, employer); assert.ok(n.body.notifications.some((x) => /New applicant/.test(x.text)));
  });
  await t('employer sees applicant, changes status, seeker is notified, resume downloads', async () => {
    const l = await call('GET', '/api/employer/applicants', null, employer); assert.equal(l.body.applicants.length, 1); appId = l.body.applicants[0].id;
    assert.equal((await call('PATCH', '/api/employer/applications/' + appId, { status: 'Hired' }, employer)).status, 400);
    assert.equal((await call('PATCH', '/api/employer/applications/' + appId, { status: 'Shortlisted' }, employer)).status, 200);
    const n = await call('GET', '/api/notifications', null, seeker); assert.ok(n.body.notifications.some((x) => /Shortlisted/.test(x.text)));
    const r = await call('GET', `/api/employer/applications/${appId}/resume`, null, employer); assert.equal(r.status, 200); assert.equal(r.body.subarray(0, 5).toString(), '%PDF-');
  });
  await t("another employer cannot touch this employer's applicants", async () => {
    const o = (await call('POST', '/api/auth/register', { role: 'employer', name: 'Eve', email: 'eve@test.com', password: 'Passw0rd1' })).body.token;
    assert.equal((await call('PATCH', '/api/employer/applications/' + appId, { status: 'Rejected' }, o)).status, 404);
    assert.equal((await call('GET', `/api/employer/applications/${appId}/resume`, null, o)).status, 404);
    assert.equal((await call('PUT', '/api/employer/jobs/' + jobId, { title: 'hijack' }, o)).status, 404);
  });
  await t('save / unsave job, withdraw application', async () => {
    assert.equal((await call('POST', `/api/jobs/${jobId}/save`, null, seeker)).status, 200);
    assert.equal((await call('GET', '/api/seeker/saved', null, seeker)).body.jobs.length, 1);
    assert.equal((await call('DELETE', `/api/jobs/${jobId}/save`, null, seeker)).status, 200);
    const apps = (await call('GET', '/api/seeker/applications', null, seeker)).body.applications;
    assert.equal((await call('POST', `/api/seeker/applications/${apps[0].id}/withdraw`, null, seeker)).status, 200);
  });
  await t('pause / resume / close job lifecycle', async () => {
    assert.equal((await call('POST', `/api/employer/jobs/${jobId}/pause`, null, employer)).body.status, 'Paused');
    assert.equal((await call('GET', '/api/jobs/' + jobId)).status, 404);
    assert.equal((await call('POST', `/api/employer/jobs/${jobId}/resume`, null, employer)).body.status, 'Published');
    assert.equal((await call('POST', `/api/employer/jobs/${jobId}/close`, null, employer)).body.status, 'Closed');
    assert.equal((await call('POST', `/api/jobs/${jobId}/apply`, null, seeker)).status, 404);
  });
  await t('admin: suspend user blocks login immediately; cannot suspend admin', async () => {
    const users = (await call('GET', '/api/admin/users', null, admin)).body.users;
    const asha = users.find((u) => u.email === 'asha@test.com'), adm = users.find((u) => u.role === 'admin');
    assert.equal((await call('PATCH', '/api/admin/users/' + adm.id, { status: 'Suspended' }, admin)).status, 403);
    assert.equal((await call('PATCH', '/api/admin/users/' + asha.id, { status: 'Suspended' }, admin)).status, 200);
    assert.equal((await call('GET', '/api/me', null, seeker)).status, 401);
    assert.equal((await call('POST', '/api/auth/login', { email: 'asha@test.com', password: 'Passw0rd1' })).status, 403);
  });
  await t('admin: reports, audit log, settings, stats', async () => {
    assert.ok((await call('GET', '/api/admin/reports', null, admin)).body.reports.length >= 1);
    assert.ok((await call('GET', '/api/admin/audit', null, admin)).body.logs.length > 3);
    assert.equal((await call('PUT', '/api/admin/settings', { skills: 50 }, admin)).status, 200);
    assert.ok((await call('GET', '/api/admin/dashboard', null, admin)).body.stats.users >= 9);
    const ig0 = await call('GET', '/api/admin/integrations', null, admin); assert.equal(ig0.status, 200);
    const ig1 = await call('PUT', '/api/admin/integrations', { googleMapsKey: 'AIzaTestKey1234', resendApiKey: 're_test_5678', mailFrom: 'EMPLOY <hi@test.com>' }, admin);
    assert.equal(ig1.status, 200); assert.equal(ig1.body.googleMapsSet, true); assert.equal(ig1.body.resendSet, true);
    assert.equal((await call('GET', '/api/config')).body.googleMapsKey, 'AIzaTestKey1234');
    assert.equal((await call('GET', '/api/admin/integrations', null, employer)).status, 403);
    assert.equal((await call('PUT', '/api/admin/integrations', { clearGoogleMaps: true, clearResend: true }, admin)).status, 200);
    assert.equal((await call('GET', '/api/config')).body.googleMapsKey, '');
  });
  await t('assistant only returns real published jobs', async () => {
    const r = await call('POST', '/api/ai/search', { query: 'Restaurant jobs within 5 km' }); assert.equal(r.status, 200);
    assert.ok(r.body.results.every((x) => x.id && x.title)); assert.ok(r.body.results.some((x) => /Server/.test(x.title)));
    assert.equal((await call('POST', '/api/ai/search', { query: 'astronaut jobs' })).body.results.length, 0);
  });
  await t('ai chat answers platform questions and grounded job queries', async () => {
    const html = await (await fetch(base + '/')).text();
    assert.ok(html.includes('id="notif-bar"') && html.includes('id="nav-bell"') && html.includes('id="ai-drawer"'));
    const appJs = await (await fetch(base + '/app.js')).text();
    assert.ok(appJs.includes('id="home-ai"') && appJs.includes('id="home-ac"'));
    assert.equal((await call('POST', '/api/ai/chat', { message: '   ' })).status, 400);
    const hi = await call('POST', '/api/ai/chat', { message: 'Hello, what can you do?' });
    assert.equal(hi.status, 200); assert.ok(hi.body.reply.includes('EMPLOY AI')); assert.equal(hi.body.jobs.length, 0);
    const help = await call('POST', '/api/ai/chat', { message: 'How do I upload my resume?' });
    assert.equal(help.status, 200); assert.ok(/PDF resume/i.test(help.body.reply));
    const jobs = await call('POST', '/api/ai/chat', { message: 'Find frontend developer jobs within 15 km' });
    assert.equal(jobs.status, 200); assert.ok(jobs.body.jobs.some((x) => /Frontend Developer/i.test(x.title)));
    const pay = await call('POST', '/api/ai/chat', { message: 'Highest paying jobs' });
    assert.equal(pay.status, 200); assert.ok(pay.body.jobs.length >= 1);
    const none = await call('POST', '/api/ai/chat', { message: 'astronaut jobs' });
    assert.equal(none.status, 200); assert.equal(none.body.jobs.length, 0);
  });
  await t('password change + reset token flow', async () => {
    const tk = await login('seeker@employ.local', 'Demo@1234');
    assert.equal((await call('POST', '/api/auth/change-password', { current: 'nope', password: 'NewPass123' }, tk)).status, 403);
    assert.equal((await call('POST', '/api/auth/change-password', { current: 'Demo@1234', password: 'NewPass123' }, tk)).status, 200);
    assert.ok(await login('seeker@employ.local', 'NewPass123'));
  });
  await t('malformed JSON and unknown routes are handled', async () => {
    const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{oops' }); assert.equal(r.status, 400);
    assert.equal((await call('GET', '/api/nope')).status, 404);
  });
  await t('path traversal is blocked for static files', async () => { const r = await fetch(base + '/..%2f..%2fserver.js'); assert.ok([404].includes(r.status)); });
  await t('login rate limiting kicks in', async () => {
    let last; for (let i = 0; i < 10; i++) last = (await call('POST', '/api/auth/login', { email: 'victim@test.com', password: 'x' })).status;
    assert.equal(last, 429);
  });

  /* ================= v2 features ================= */
  const reg = async (role, name, email) => { const r = await call('POST', '/api/auth/register', { role, name, email, password: 'Passw0rd1' }); assert.equal(r.status, 201); return r.body.token; };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);

  await t('health endpoint reports ok', async () => { const r = await call('GET', '/api/health'); assert.equal(r.status, 200); assert.equal(r.body.ok, true); const cfg = await call('GET', '/api/config'); assert.equal(cfg.status, 200); assert.ok(cfg.body.defaultCenter && typeof cfg.body.googleMapsKey === 'string'); const docs = await call('GET', '/api/docs'); assert.equal(docs.status, 200); assert.ok(docs.body.endpoints.length >= 40); });
  await t('geo search and reverse geocode work with fallback', async () => {
    const g = await call('GET', '/api/geo/search?q=Patna'); assert.equal(g.status, 200); assert.ok(g.body.result && g.body.result.lat);
    const rv = await call('GET', '/api/geo/reverse?lat=26.801&lng=84.5037'); assert.equal(rv.status, 200); assert.ok(rv.body.result && /Bettiah/i.test(rv.body.result.label));
  });
  await t('resume skill extraction and employer job drafting work without altering saved data', async () => {
    const sk = await reg('seeker', 'Skill Seeker', 'skills@test.com');
    const skillPdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\nstream\nBT (Experienced in JavaScript, React, HTML and SQL) Tj ET\nendstream\ntrailer<<>>\n%%EOF').toString('base64');
    assert.equal((await call('POST', '/api/seeker/resume', { name: 'skills.pdf', data: skillPdf }, sk)).status, 200);
    const ex = await call('POST', '/api/seeker/resume/extract', {}, sk); assert.equal(ex.status, 200);
    assert.ok(ex.body.suggestions.some((x) => x.skill === 'JavaScript'));
    const dr = await call('POST', '/api/employer/jobs/draft', { brief: 'Hiring a React developer with 2 years experience, remote, 25000-40000' }, employer);
    assert.equal(dr.status, 200); assert.equal(dr.body.draft.work_mode, 'Remote'); assert.equal(dr.body.draft.experience, 2);
  });
  await t('search: mode/salary/location filters, sorting and pagination', async () => {
    const all = (await call('GET', '/api/jobs?all=1')).body;
    assert.ok(all.total >= 6 && all.jobs.length === all.total);
    assert.equal((await call('GET', '/api/jobs?all=1&mode=Remote')).body.total, 0);
    assert.equal((await call('GET', '/api/jobs?all=1&mode=Hybrid2')).status, 400);
    const hi = (await call('GET', '/api/jobs?all=1&minSalary=24000')).body.jobs; assert.ok(hi.length >= 1 && hi.every((j) => j.salaryMax >= 24000));
    const lo = (await call('GET', '/api/jobs?all=1&maxSalary=10000')).body.jobs; assert.ok(lo.length >= 1 && lo.every((j) => j.salaryMin <= 10000));
    const bySal = (await call('GET', '/api/jobs?all=1&sort=salary')).body.jobs.map((j) => j.salaryMax); assert.deepEqual(bySal, [...bySal].sort((a, b) => b - a));
    assert.equal((await call('GET', '/api/jobs?sort=banana')).status, 400);
    const p1 = (await call('GET', '/api/jobs?all=1&pageSize=2&page=1')).body, p2 = (await call('GET', '/api/jobs?all=1&pageSize=2&page=2')).body;
    assert.equal(p1.jobs.length, 2); assert.equal(p1.total, all.total); assert.ok(p1.jobs[0].id !== p2.jobs[0].id);
    assert.ok((await call('GET', '/api/jobs?location=Bettiah&radius=1')).body.total >= 6, 'a place name ignores the radius');
    assert.equal((await call('GET', '/api/jobs?location=Atlantis')).body.total, 0);
    assert.ok((await call('GET', '/api/jobs?q=nurse&all=1')).body.jobs.every((j) => /nurse/i.test(j.title + j.skills.join())));
  });

  await t('sessions: password change signs out other sessions and returns a fresh token', async () => {
    fresh(); const old = await reg('seeker', 'Sam', 'sam@test.com');
    const c = await call('POST', '/api/auth/change-password', { current: 'Passw0rd1', password: 'Better2pass' }, old);
    assert.equal(c.status, 200); assert.ok(c.body.token);
    assert.equal((await call('GET', '/api/me', null, old)).status, 401, 'old token must stop working');
    assert.equal((await call('GET', '/api/me', null, c.body.token)).status, 200);
  });
  await t('password reset: email is sent, link works once, old sessions die', async () => {
    fresh(); const old = await login('sam@test.com', 'Better2pass');
    let sent = null; mailer.transport = async (m) => { sent = m; return { status: 'test' }; };
    const f = await call('POST', '/api/auth/forgot', { email: 'sam@test.com' }); assert.equal(f.status, 200);
    assert.equal((await call('POST', '/api/auth/forgot', { email: 'nobody@test.com' })).body.message, f.body.message, 'no account enumeration');
    for (let i = 0; i < 20 && !sent; i++) await sleep(10);
    assert.ok(sent && sent.to === 'sam@test.com'); const tok = sent.text.match(/#reset-(\w+)/)[1];
    assert.equal((await call('POST', '/api/auth/reset', { token: tok, password: 'short' })).status, 400);
    assert.equal((await call('POST', '/api/auth/reset', { token: tok, password: 'Reset1234x' })).status, 200);
    assert.equal((await call('POST', '/api/auth/reset', { token: tok, password: 'Reset1234y' })).status, 400, 'token is single-use');
    assert.equal((await call('GET', '/api/me', null, old)).status, 401);
    assert.ok(await login('sam@test.com', 'Reset1234x'));
    const row = db.prepare("SELECT status FROM outbox WHERE subject LIKE 'Reset%' ORDER BY id DESC").get(); assert.equal(row.status, 'test');
    assert.equal(db.prepare("SELECT COUNT(*) n FROM outbox WHERE subject LIKE 'Reset%' AND to_addr='nobody@test.com'").get().n, 0);
    mailer.transport = null;
  });

  await t('admin MFA: enforced when required, setup, login needs code, replay blocked', async () => {
    fresh();
    process.env.REQUIRE_ADMIN_MFA = '1';
    const blocked = await call('GET', '/api/admin/users', null, admin); assert.equal(blocked.status, 403); assert.equal(blocked.body.mfaSetupRequired, true);
    assert.equal((await call('GET', '/api/auth/mfa', null, admin)).body.required, true, 'setup endpoints stay reachable');
    assert.equal((await call('GET', '/api/auth/mfa', null, employer)).status, 403, 'MFA endpoints are admin-only');
    const setup = await call('POST', '/api/auth/mfa/setup', null, admin); assert.match(setup.body.otpauth, /^otpauth:\/\/totp\//);
    const stored = db.prepare("SELECT mfa_secret FROM users WHERE role='admin'").get().mfa_secret; assert.ok(!stored.includes(setup.body.secret), 'secret is encrypted at rest');
    assert.equal((await call('POST', '/api/auth/mfa/enable', { code: '000000' }, admin)).status, 400);
    const step = Math.floor(Date.now() / 30000);
    assert.equal((await call('POST', '/api/auth/mfa/enable', { code: totp.hotp(setup.body.secret, step) }, admin)).status, 200);
    assert.equal((await call('GET', '/api/admin/users', null, admin)).status, 200, 'MFA admins pass the requirement');
    assert.equal((await call('POST', '/api/auth/mfa/disable', { password: 'Admin@12345', code: '123456' }, admin)).status, 403, 'cannot be disabled while mandatory');
    process.env.REQUIRE_ADMIN_MFA = '0';
    const noCode = await call('POST', '/api/auth/login', { email: 'admin@employ.local', password: 'Admin@12345' });
    assert.equal(noCode.status, 401); assert.equal(noCode.body.mfaRequired, true);
    assert.equal((await call('POST', '/api/auth/login', { email: 'admin@employ.local', password: 'Admin@12345', code: '111111' })).status, 401);
    const good = totp.hotp(setup.body.secret, step + 1);
    const ok = await call('POST', '/api/auth/login', { email: 'admin@employ.local', password: 'Admin@12345', code: good }); assert.equal(ok.status, 200);
    assert.equal((await call('POST', '/api/auth/login', { email: 'admin@employ.local', password: 'Admin@12345', code: good })).status, 401, 'a used code cannot be replayed');
    assert.equal((await call('POST', '/api/auth/login', { email: 'admin@employ.local', password: 'wrong', code: good })).status, 401);
    delete process.env.REQUIRE_ADMIN_MFA;
  });

  /* people for the next groups */
  fresh();
  const mia = await reg('seeker', 'Mia', 'mia@test.com'), leo = await reg('seeker', 'Leo', 'leo@test.com'), zoe = await reg('seeker', 'Zoe', 'zoe@test.com');
  const emp1 = await login('employer1@employ.local', 'Demo@1234');
  await call('PUT', '/api/seeker/profile', { headline: 'Receptionist', skills: 'Communication, Hindi, English', experience: 1, pref_industries: 'Hospitality', city: 'Bettiah', emp_type: 'Full-time' }, mia);
  const mine = (await call('GET', '/api/employer/jobs', null, emp1)).body.jobs; const hotelJob = mine.find((j) => j.title === 'Front Desk Receptionist').id;

  await t('automation: alert goes to a nearby matching seeker when a job goes live, once', async () => {
    const j = await call('POST', '/api/employer/jobs', { title: 'Night Receptionist', industry: 'Hospitality', emp_type: 'Full-time', skills: 'Communication, Hindi', salary_min: 15000, salary_max: 20000, publish: true, description: 'Evening desk' }, emp1);
    assert.equal(j.body.status, 'Published');
    const n = (await call('GET', '/api/notifications', null, mia)).body.notifications.filter((x) => /New job near you: Night Receptionist/.test(x.text)); assert.equal(n.length, 1);
    const u = await call('PUT', '/api/employer/jobs/' + j.body.id, { title: 'Night Receptionist', skills: 'Communication, Hindi', publish: true }, emp1); assert.equal(u.status, 200);
    assert.equal((await call('GET', '/api/notifications', null, mia)).body.notifications.filter((x) => /Night Receptionist/.test(x.text)).length, 1, 'no repeat alert');
    await call('PUT', '/api/automations', { key: 'alerts', enabled: false }, leo);
    assert.equal((await call('GET', '/api/notifications', null, leo)).body.notifications.length, 0);
  });
  await t('automation: duplicate listing is flagged for review', async () => {
    const j = await call('POST', '/api/employer/jobs', { title: 'front desk RECEPTIONIST', industry: 'Hospitality', publish: true }, emp1); assert.equal(j.status, 201);
    const rep = (await call('GET', '/api/admin/reports', null, admin)).body.reports; assert.ok(rep.some((r) => r.jobId === j.body.id && /possible duplicate/.test(r.reason)));
  });
  await t('automation: three different reporters hide a live listing; repeats do not count', async () => {
    const sales = (await call('GET', '/api/jobs?all=1&q=Sales Associate')).body.jobs[0].id;
    assert.equal((await call('POST', `/api/jobs/${sales}/report`, { reason: 'Asks for fees' }, mia)).status, 200);
    await call('POST', `/api/jobs/${sales}/report`, { reason: 'Asks for fees' }, mia);
    await call('POST', `/api/jobs/${sales}/report`, { reason: 'Misleading information' }, leo);
    assert.equal((await call('GET', '/api/jobs/' + sales)).status, 200, 'two people are not enough');
    await call('POST', `/api/jobs/${sales}/report`, { reason: 'Other' }, zoe);
    assert.equal((await call('GET', '/api/jobs/' + sales)).status, 404, 'hidden after the third reporter');
    assert.ok((await call('GET', '/api/notifications', null, admin)).body.notifications.some((x) => /hidden after 3 reports/.test(x.text)));
  });
  await t('automation: expired listings follow auto-close / platform expire', async () => {
    const j = await call('POST', '/api/employer/jobs', { title: 'Old Vacancy', industry: 'Hospitality', publish: true, deadline: '2020-01-01' }, emp1);
    await call('PUT', '/api/automations', { key: 'auto_close', enabled: false }, emp1); maintenance();
    assert.equal((await call('GET', '/api/employer/jobs/' + j.body.id, null, emp1)).body.job.status, 'Expired');
    const k = await call('POST', '/api/employer/jobs', { title: 'Old Vacancy 2', industry: 'Hospitality', publish: true, deadline: '2020-01-01' }, emp1);
    await call('PUT', '/api/automations', { key: 'auto_close', enabled: true }, emp1); maintenance();
    assert.equal((await call('GET', '/api/employer/jobs/' + k.body.id, null, emp1)).body.job.status, 'Closed');
    assert.equal((await call('PUT', '/api/employer/jobs/' + j.body.id, { title: 'Old Vacancy', deadline: '2030-01-01', publish: true }, emp1)).body.status, 'Published', 'expired jobs can be reposted');
  });

  await t('messaging: only the two parties see a thread; unread counts and read receipts work', async () => {
    assert.equal((await call('POST', `/api/jobs/${hotelJob}/apply`, null, mia)).status, 201);
    const appId = (await call('GET', '/api/employer/applicants', null, emp1)).body.applicants.find((a) => a.name === 'Mia').id;
    assert.equal((await call('GET', '/api/messages/threads', null, mia)).body.threads.length, 0, 'no thread until someone writes');
    assert.equal((await call('POST', '/api/messages/threads/' + appId, { body: '   ' }, emp1)).status, 400);
    assert.equal((await call('POST', '/api/messages/threads/' + appId, { body: 'Can you come for an interview on Monday?' }, emp1)).status, 201);
    const th = (await call('GET', '/api/messages/threads', null, mia)).body.threads; assert.equal(th.length, 1); assert.equal(th[0].unread, 1); assert.equal(th[0].other, 'Sample Grand Hotel');
    assert.equal((await call('GET', '/api/messages/unread', null, mia)).body.unread, 1);
    const conv = await call('GET', '/api/messages/threads/' + appId, null, mia); assert.equal(conv.body.messages.length, 1); assert.equal(conv.body.messages[0].mine, 0);
    assert.equal((await call('GET', '/api/messages/unread', null, mia)).body.unread, 0, 'opening marks as read');
    assert.equal((await call('POST', '/api/messages/threads/' + appId, { body: 'Yes, 11am works.' }, mia)).status, 201);
    assert.equal((await call('GET', '/api/messages/threads/' + appId, null, emp1)).body.messages.length, 2);
    assert.ok((await call('GET', '/api/notifications', null, emp1)).body.notifications.some((x) => /New message from Mia/.test(x.text)));
    assert.equal((await call('GET', '/api/messages/threads/' + appId, null, leo)).status, 404, 'another seeker');
    const eve = await reg('employer', 'Eve2', 'eve2@test.com'); assert.equal((await call('POST', '/api/messages/threads/' + appId, { body: 'hi' }, eve)).status, 404, 'another employer');
    assert.equal((await call('GET', '/api/messages/threads/' + appId, null, admin)).status, 403);
    assert.equal((await call('GET', '/api/messages/threads/' + appId)).status, 401);
    const mine2 = (await call('GET', '/api/seeker/applications', null, mia)).body.applications.find((a) => a.jobId === hotelJob).id;
    assert.equal((await call('POST', `/api/seeker/applications/${mine2}/withdraw`, null, mia)).status, 200);
    assert.equal((await call('POST', '/api/messages/threads/' + appId, { body: 'still there?' }, emp1)).status, 400, 'closed after withdrawal');
  });

  await t('candidates: privacy opt-out, filters, shortlist list', async () => {
    const find = async () => (await call('GET', '/api/employer/candidates?q=Hindi', null, emp1)).body.candidates;
    const row = (await find()).find((c) => c.name === 'Mia'); assert.ok(row);
    assert.equal((await call('POST', `/api/employer/candidates/${row.id}/shortlist`, null, emp1)).status, 200);
    assert.deepEqual((await call('GET', '/api/employer/shortlist', null, emp1)).body.candidates.map((c) => c.name), ['Mia']);
    assert.equal((await call('GET', '/api/employer/candidates?q=Hindi&minExperience=5', null, emp1)).body.candidates.length, 0);
    assert.equal((await call('POST', '/api/employer/candidates/999999/shortlist', null, emp1)).status, 404);
    const empUserId = db.prepare("SELECT id FROM users WHERE email='employer1@employ.local'").get().id;
    assert.equal((await call('POST', `/api/employer/candidates/${empUserId}/shortlist`, null, emp1)).status, 404, 'only seekers can be shortlisted');
    await call('PUT', '/api/seeker/profile', { skills: 'Communication, Hindi, English', discoverable: '0' }, mia);
    assert.ok(!(await find()).some((c) => c.name === 'Mia'), 'hidden profiles are not searchable');
    assert.equal((await call('GET', '/api/seeker/profile', null, mia)).body.profile.discoverable, 0);
    await call('PUT', '/api/seeker/profile', { skills: 'Communication, Hindi, English' }, mia);
    assert.equal((await call('GET', '/api/seeker/profile', null, mia)).body.profile.discoverable, 0, 'omitting the field keeps the choice');
    assert.equal((await call('DELETE', `/api/employer/candidates/${row.id}/shortlist`, null, emp1)).status, 200);
    assert.equal((await call('GET', '/api/employer/shortlist', null, emp1)).body.candidates.length, 0);
  });

  await t('contact inbox: message reaches admins, can be marked handled', async () => {
    assert.equal((await call('POST', '/api/contact', { name: 'Pat', email: 'pat@x.com', message: 'Hello team' })).status, 201);
    const l = (await call('GET', '/api/admin/contacts', null, admin)).body.contacts; assert.equal(l[0].status, 'New'); assert.equal(l[0].name, 'Pat');
    assert.equal((await call('GET', '/api/admin/contacts', null, mia)).status, 403);
    assert.equal((await call('POST', `/api/admin/contacts/${l[0].id}/resolve`, null, admin)).status, 200);
    assert.equal((await call('GET', '/api/admin/contacts', null, admin)).body.contacts[0].status, 'Handled');
    assert.equal((await call('POST', '/api/admin/contacts/99999/resolve', null, admin)).status, 404);
    assert.ok((await call('GET', '/api/notifications', null, admin)).body.notifications.some((x) => /contact message from Pat/.test(x.text)));
  });

  await t('company logo: PNG/JPEG only, size limit, served publicly and sandboxed', async () => {
    assert.equal((await call('PUT', '/api/employer/logo', { data: Buffer.from('<svg onload=alert(1)>').toString('base64') }, emp1)).status, 400);
    assert.equal((await call('PUT', '/api/employer/logo', { data: Buffer.concat([png, Buffer.alloc(310 * 1024)]).toString('base64') }, emp1)).status, 400);
    assert.equal((await call('PUT', '/api/employer/logo', { data: png.toString('base64') }, mia)).status, 403);
    assert.equal((await call('PUT', '/api/employer/logo', { data: png.toString('base64') }, emp1)).status, 200);
    const cid = (await call('GET', '/api/employer/company', null, emp1)).body.company.id;
    assert.equal((await call('GET', '/api/companies/' + cid)).body.company.hasLogo, 1);
    const r = await fetch(`${base}/api/companies/${cid}/logo`); assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'image/png'); assert.match(r.headers.get('content-security-policy'), /sandbox/);
    assert.equal((await call('DELETE', '/api/employer/logo', null, emp1)).status, 200);
    assert.equal((await fetch(`${base}/api/companies/${cid}/logo`)).status, 404);
  });

  await t('admin users: search, role filter and pagination', async () => {
    const all = (await call('GET', '/api/admin/users', null, admin)).body;
    assert.equal((await call('GET', '/api/admin/users?q=mia@test', null, admin)).body.users.length, 1);
    assert.ok((await call('GET', '/api/admin/users?role=employer', null, admin)).body.users.every((u) => u.role === 'employer'));
    const pg = (await call('GET', '/api/admin/users?pageSize=2&page=2', null, admin)).body; assert.equal(pg.users.length, 2); assert.equal(pg.total, all.total);
    assert.equal((await call('GET', '/api/admin/users?role=king', null, admin)).status, 400);
  });

  await t('proxy awareness: a spoofed X-Forwarded-For prefix cannot dodge the login limiter', async () => {
    const hit = async (spoof) => (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `${spoof}, 10.250.0.1` }, body: JSON.stringify({ email: `nobody${spoof.replace(/\W/g, '')}@x.com`, password: 'x' }) })).status;
    let last; for (let i = 0; i < 22; i++) last = await hit('1.2.3.' + i);
    assert.equal(last, 429);
  });

  await t('an older database is migrated in place without losing data', async () => {
    const { execFileSync } = require('node:child_process'), { DatabaseSync } = require('node:sqlite');
    const f = path.join(dir, 'old.db'), o = new DatabaseSync(f);
    o.exec(`CREATE TABLE users(id INTEGER PRIMARY KEY, role TEXT NOT NULL CHECK(role IN('seeker','employer','admin')), name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, pass_hash TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'Active', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE seeker_profiles(user_id INTEGER PRIMARY KEY REFERENCES users(id), headline TEXT, city TEXT, state TEXT, phone TEXT, education TEXT, skills TEXT, languages TEXT, pref_industries TEXT, expected_salary TEXT, emp_type TEXT, work_mode TEXT, bio TEXT, experience REAL DEFAULT 0, lat REAL, lng REAL, resume_name TEXT, resume_blob BLOB, resume_at TEXT, updated_at TEXT);
      CREATE TABLE companies(id INTEGER PRIMARY KEY, owner_id INTEGER UNIQUE, name TEXT NOT NULL, industry TEXT, website TEXT, phone TEXT, email TEXT, address TEXT, city TEXT, description TEXT, lat REAL, lng REAL, verification TEXT NOT NULL DEFAULT 'Unverified', reg_number TEXT, verification_notes TEXT, verification_doc_name TEXT, verification_doc BLOB, verification_submitted_at TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE contacts(id INTEGER PRIMARY KEY, name TEXT, email TEXT, message TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
      INSERT INTO users(role,name,email,pass_hash) VALUES('seeker','Old Timer','old@x.com','scrypt$aa$bb'); INSERT INTO contacts(name,email,message) VALUES('a','a@b.co','hi');`); o.close();
    const env = { ...process.env, DB_FILE: f, DATA_DIR: dir, ADMIN_PASSWORD: 'Admin@12345' };
    execFileSync(process.execPath, ['--no-warnings', path.join(__dirname, 'server.js'), '--seed-only'], { env, stdio: 'pipe' });
    execFileSync(process.execPath, ['--no-warnings', path.join(__dirname, 'server.js'), '--seed-only'], { env, stdio: 'pipe' }); // second run must be a no-op
    const n = new DatabaseSync(f), cols = (tb) => n.prepare(`PRAGMA table_info(${tb})`).all().map((c) => c.name);
    assert.ok(['token_ver', 'mfa_secret', 'mfa_enabled', 'mfa_last_step'].every((c) => cols('users').includes(c)));
    assert.ok(cols('companies').includes('logo') && cols('seeker_profiles').includes('discoverable') && cols('contacts').includes('status'));
    assert.equal(n.prepare("SELECT token_ver FROM users WHERE email='old@x.com'").get().token_ver, 0);
    assert.equal(n.prepare('SELECT status FROM contacts').get().status, 'New'); n.close();
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  server.close(); fs.rmSync(dir, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
});
