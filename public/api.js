/* EMPLOY web app - API layer. Replaces the prototype's sample data with live calls to /api. */
(function () {
'use strict';
var LS = window.localStorage, SS = window.sessionStorage;
var A = { tok: null, user: null }, LOC = null, CFG = { googleMapsKey: '', defaultCenter: { lat: 26.8010, lng: 84.5037 } }, GEO_STATE = 'prompt';
try { A.tok = LS.getItem('employ_tok'); A.user = JSON.parse(LS.getItem('employ_usr') || 'null'); LOC = JSON.parse(SS.getItem('employ_loc') || 'null'); if (LOC) GEO_STATE = 'granted'; } catch (e) {}
var DASH = { seeker: '#seeker-dashboard', employer: '#employer-dashboard', admin: '#admin-dashboard' };
var ROLE = { Seeker: 'seeker', Employer: 'employer', Admin: 'admin' };
var EMP = ['Full-time', 'Part-time', 'Contract', 'Internship'], MODES = ['On-site', 'Hybrid', 'Remote'];
ST.Removed = 'e'; ST.Withdrawn = ''; ST.Unverified = ''; ST.Expired = ''; ST.Handled = 'ok'; ST.New = 'i';

function save() { try { if (A.tok) { LS.setItem('employ_tok', A.tok); LS.setItem('employ_usr', JSON.stringify(A.user)); } else { LS.removeItem('employ_tok'); LS.removeItem('employ_usr'); } } catch (e) {} }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function ago(t) { var d = new Date(String(t).replace(' ', 'T') + 'Z'), s = (Date.now() - d) / 1000; if (!(s >= 0)) return ''; if (s < 60) return 'just now'; if (s < 3600) return Math.floor(s / 60) + ' min ago'; if (s < 86400) return Math.floor(s / 3600) + ' h ago'; return Math.floor(s / 86400) + ' d ago'; }
function resetState() { EDIT = null; THREAD = null; MFA_NEW = null; CAND_F = { q: '', city: '', minExperience: '' }; USR_F = { q: '', role: '' }; }
async function loadCategories() {
  try {
    var c = (await api('GET', '/api/categories')).categories;
    if (c.length) {
      Object.keys(IC).forEach(function (k) { delete IC[k]; });
      c.forEach(function (x) { IC[x.name] = x.icon || '💼'; });
    }
  } catch (e) {}
}
async function api(method, url, body) {
  var r = await fetch(url, { method: method, headers: Object.assign({ 'Content-Type': 'application/json' }, A.tok ? { Authorization: 'Bearer ' + A.tok } : {}), body: body ? JSON.stringify(body) : undefined });
  var d = null; if ((r.headers.get('content-type') || '').indexOf('json') > -1) d = await r.json();
  if (!r.ok) { if (r.status === 401 && A.tok) { A.tok = null; A.user = null; resetState(); save(); updateAuth(); } var e = new Error((d && d.error) || 'Request failed (' + r.status + ')'); e.status = r.status; e.data = d; throw e; }
  return d;
}
async function download(url, fallback) {
  var r = await fetch(url, { headers: { Authorization: 'Bearer ' + A.tok } });
  if (!r.ok) { var d = null; try { d = await r.json(); } catch (e) {} throw new Error((d && d.error) || 'Download failed'); }
  var b = await r.blob(), a = document.createElement('a'), cd = r.headers.get('content-disposition') || '', m = cd.match(/filename="([^"]+)"/);
  a.href = URL.createObjectURL(b); a.download = m ? m[1] : fallback; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
}
function readB64(file) { return new Promise(function (ok, no) { var r = new FileReader(); r.onload = function () { ok(String(r.result).split(',')[1]); }; r.onerror = function () { no(new Error('Could not read the file')); }; r.readAsDataURL(file); }); }
function setSession(r) { resetState(); A.tok = r.token; A.user = r.user; save(); updateAuth(); startNotifPoll(); }
function updateAuth() {
  var el = $('auth'); if (!el) return;
  el.innerHTML = A.user ? '<a class="btn sm" href="' + DASH[A.user.role] + '">Dashboard</a> <button class="btn sm pri" data-act="logout">Log out</button>' : '<a class="btn sm" href="#login" data-i18n="navLogin">' + tt('navLogin') + '</a> <a class="btn sm pri" href="#register" data-i18n="navRegister">' + tt('navRegister') + '</a>';
}
function locQS(first) { return LOC ? (first ? '?' : '&') + 'lat=' + LOC.lat + '&lng=' + LOC.lng : ''; }

/* ---------- guards ---------- */
window.guard = function (group) {
  if (A.user && A.user.role === ROLE[group]) return true;
  toast(A.user ? 'That area is for ' + group.toLowerCase() + ' accounts.' : 'Please log in to continue.');
  setTimeout(function () { location.hash = A.user ? DASH[A.user.role].slice(1) : 'login'; }, 0);
  return false;
};

/* ---------- render helpers ---------- */
var seq = 0;
function AS(fn) {
  var id = 'aw' + (++seq);
  setTimeout(function () {
    if (!$(id)) return;
    fn().then(function (h) { if ($(id)) $(id).innerHTML = h; }).catch(function (e) { if ($(id)) $(id).innerHTML = '<div class="gl c"><b>Could not load this page</b><p class="mu">' + esc(e.message) + '</p></div>'; });
  }, 0);
  return '<div id="' + id + '"><div class="skel-wrap" aria-label="Loading"><div class="skel"></div><div class="skel" style="height:120px"></div><div class="skel"></div></div></div>';
}
function STAT(a) { return '<div class="g3" style="margin-bottom:14px">' + a.map(function (x) { return '<div class="gl c st"><span>' + x[0] + '</span><b>' + esc(x[1]) + '</b></div>'; }).join('') + '</div>'; }
function LIST(a, empty) { return a.length ? '<div class="g2">' + a.map(function (x) { return '<div class="gl c"><p>' + x + '</p></div>'; }).join('') + '</div>' : '<div class="gl c"><p class="mu">' + (empty || 'Nothing here yet.') + '</p></div>'; }
function HIRING(list) {
  if (!list.length) return '';
  return '<h3 style="margin:16px 0 8px">Employers hiring for your skills</h3><p class="mu" style="margin-bottom:10px">Real open vacancies matched against your profile, ranked by fit.</p><div class="g3" style="margin-bottom:16px">' +
    list.map(function (e) {
      return '<a class="gl c" href="#job-' + e.bestJobId + '"><h3>' + esc(e.company) + (e.verified ? ' ' + B('Verified') : '') + '</h3><p class="mu">' + esc(e.industry || '') + (e.distanceKm != null ? ' · ' + e.distanceKm + ' km' : '') + '</p><p style="margin:6px 0 10px"><span class="bd ok">Match ' + e.bestMatch + '/100</span> <span class="bd">' + e.openRoles + ' open role' + (e.openRoles === 1 ? '' : 's') + '</span></p><p style="font-size:13px">' + esc(e.bestJobTitle) + '</p></a>';
    }).join('') + '</div>';
}
function SUGG(list, radiusKm) {
  if (!list.length) return '';
  return '<h3 style="margin:16px 0 8px">Where to post next</h3><p class="mu" style="margin-bottom:10px">Real candidate profiles' + (radiusKm ? ' within ' + radiusKm + ' km of your company' : ' on the platform') + ' looking for work, weighed against what you already have open.</p><div class="g3" style="margin-bottom:16px">' +
    list.map(function (s) {
      return '<div class="gl c ind-card" style="align-items:flex-start"><div class="ind-ic">' + (s.icon || '💼') + '</div><div><h3>' + esc(s.industry) + '</h3><p class="mu">' + s.seekerCount + ' candidate' + (s.seekerCount === 1 ? '' : 's') + ' seeking ' + esc(s.industry) + ' roles' + (radiusKm ? ' nearby' : '') + '</p><p style="margin:6px 0 10px"><span class="bd ' + (s.openJobsMine ? 'ok' : 'w') + '">' + (s.openJobsMine ? s.openJobsMine + ' open with you' : 'None open with you') + '</span> <span class="bd">' + s.openJobsPlatform + ' open platform-wide</span></p><a class="btn sm pri" href="#employer-jobs-new">Post a ' + esc(s.industry) + ' job</a></div></div>';
    }).join('') + '</div>';
}
function BARS(d, title) {
  var mx = Math.max.apply(null, d.map(function (x) { return x.count; }).concat([1]));
  return '<div class="gl c"><h3>' + title + '</h3><div class="bars" style="margin:14px 0 26px">' + d.map(function (x, i) { return '<div style="--i:' + i + ';height:' + Math.max(4, Math.round(x.count / mx * 100)) + '%" title="' + x.count + '"><span>' + esc(x.day.slice(5)) + '</span></div>'; }).join('') + '</div><p class="mu">Total this week: ' + d.reduce(function (a, x) { return a + x.count; }, 0) + '</p></div>';
}
function btn(label, act, id, cls, extra) { return '<button class="btn sm ' + (cls || '') + '" data-act="' + act + '" data-id="' + esc(id) + '"' + (extra || '') + '>' + label + '</button>'; }
function JC2(j, extra) {
  return '<div class="gl c jc">' + AV(j.company || 'Sample X') + '<div style="min-width:0"><h3><a href="#job-' + j.id + '">' + esc(j.title) + '</a></h3><p>' + esc(j.company) + (j.distanceKm != null ? ' · ' + j.distanceKm + ' km' : '') + '</p><p class="sal">' + esc(j.salary) + '</p><p style="margin-top:8px"><span class="bd">' + esc(catName(j.industry || '')) + '</span> <span class="bd">' + esc(TL(j.type || '')) + '</span> ' + (j.match != null ? '<span class="bd ok">' + TL('Match') + ' ' + j.match + '/100</span> ' : '') + (extra || '') + '</p></div></div>';
}
var FORMS = {};
function FM(id, fields, vals, btns) {
  vals = vals || {};
  return '<form class="gl c f" data-form="' + id + '" novalidate>' + fields.map(function (f) {
    var n = f[0], name = f[1], ty = f[2], x = f[3], v = vals[name], inp;
    if (ty === 'select') inp = '<select name="' + name + '">' + x.map(function (o) { var ov = Array.isArray(o) ? o[0] : o, ol = Array.isArray(o) ? o[1] : o; return '<option value="' + esc(ov) + '"' + (String(v == null ? '' : v) === String(ov) ? ' selected' : '') + '>' + esc(ol) + '</option>'; }).join('') + '</select>';
    else if (ty === 'area') inp = '<textarea name="' + name + '" rows="4" placeholder="' + esc(x || '') + '">' + esc(v) + '</textarea>';
    else if (ty === 'file') inp = '<input name="' + name + '" type="file" accept="application/pdf">';
    else inp = '<input name="' + name + '" type="' + ty + '" placeholder="' + esc(x || '') + '" value="' + esc(ty === 'password' ? '' : v) + '"' + (f[4] ? ' autocomplete="' + f[4] + '"' : '') + (ty === 'number' ? ' step="any"' : '') + '>';
    return '<div' + (ty === 'area' ? ' class="full"' : '') + '><label>' + n + '</label>' + inp + '</div>';
  }).join('') + '<div class="full" style="display:flex;gap:10px;flex-wrap:wrap">' + btns.map(function (b) { return '<button class="btn ' + (b[2] || 'pri') + '" type="submit"' + (b[1] != null ? ' name="_pub" value="' + b[1] + '"' : '') + '>' + b[0] + '</button>'; }).join('') + '</div></form>';
}
document.addEventListener('submit', function (e) {
  var f = e.target.closest && e.target.closest('form[data-form]'); if (!f) return;
  e.preventDefault();
  var fn = FORMS[f.getAttribute('data-form')]; if (!fn) return;
  var data = {}; new FormData(f, e.submitter || undefined).forEach(function (v, k) { data[k] = v; });
  var bs = f.querySelectorAll('button'); [].forEach.call(bs, function (b) { b.disabled = true; });
  Promise.resolve().then(function () { return fn(data, f); }).catch(function (er) { toast(er.message, 'err'); }).then(function () { [].forEach.call(bs, function (b) { b.disabled = false; }); });
}, true);

/* ---------- actions ---------- */
var ACT = {};
document.addEventListener('click', function (e) {
  var el = e.target.closest && e.target.closest('[data-act]'); if (!el) return;
  var fn = ACT[el.getAttribute('data-act')]; if (!fn) return;
  e.preventDefault();
  if (el.hasAttribute('data-confirm') && !el.dataset.armed) {
    el.dataset.armed = '1'; el.dataset.label = el.textContent; el.textContent = 'Confirm?';
    setTimeout(function () { if (el.dataset.armed) { delete el.dataset.armed; el.textContent = el.dataset.label; } }, 4000); return;
  }
  Promise.resolve().then(function () { return fn(el); }).catch(function (er) { toast(er.message, 'err'); });
});
document.addEventListener('change', function (e) {
  var el = e.target;
  if (el.matches && el.matches('select[data-status]')) api('PATCH', '/api/employer/applications/' + el.getAttribute('data-id'), { status: el.value }).then(function () { toast('Status updated and the applicant was notified.'); }).catch(function (er) { toast(er.message, 'err'); render(); });
  else if (el.matches && el.matches('input[data-auto]')) api('PUT', '/api/automations', { key: el.getAttribute('data-auto'), enabled: el.checked }).then(function () { toast('Automation setting saved.'); }).catch(function (er) { el.checked = !el.checked; toast(er.message, 'err'); });
  else if (el.matches && el.matches('input[data-resume]') && el.files[0]) {
    var file = el.files[0]; if (file.size > 2 * 1024 * 1024) { toast('Resume must be 2 MB or smaller.'); el.value = ''; return; }
    readB64(file).then(function (b) { return api('POST', '/api/seeker/resume', { name: file.name, data: b }); }).then(function () { toast('Resume uploaded.'); render(); }).catch(function (er) { toast(er.message, 'err'); });
  }
});
function act(name, fn) { ACT[name] = fn; }
function ok(msg) { return function () { if (msg) toast(msg); render(); }; }
function id(el) { return el.getAttribute('data-id'); }
act('logout', function () { A.tok = null; A.user = null; resetState(); save(); updateAuth(); stopNotifPoll(); if (window.refreshNotifications) refreshNotifications(); toast('You have been logged out.'); if (location.hash === '#home' || !location.hash) render(); else location.hash = 'home'; });
act('bell', function () { if (!A.user) return; location.hash = A.user.role + '-notifications'; });
act('navbell', function () {
  var pop = $('notif-pop'), bell = $('nav-bell'); if (!pop) return;
  var open = pop.hidden;
  if ($('ai-drawer')) $('ai-drawer').hidden = true;
  pop.hidden = !open;
  if (bell) bell.setAttribute('aria-expanded', open ? 'true' : 'false');
  if (open) refreshNotifications();
});
act('nbprev', function () { stepNotifBar(-1); });
act('nbnext', function () { stepNotifBar(1); });
act('nbhide', function () { NB_HIDDEN = true; if ($('notif-bar')) $('notif-bar').hidden = true; });
act('apply', function (el) { if (!A.user) { toast('Log in as a job seeker to apply.'); location.hash = 'login'; return; } return api('POST', '/api/jobs/' + id(el) + '/apply').then(ok('Application sent. Good luck!')); });
act('save', function (el) { if (!A.user) { toast('Log in to save jobs.'); location.hash = 'login'; return; } return api('POST', '/api/jobs/' + id(el) + '/save').then(ok('Job saved.')); });
act('unsave', function (el) { return api('DELETE', '/api/jobs/' + id(el) + '/save').then(ok('Removed from saved jobs.')); });
act('withdraw', function (el) { return api('POST', '/api/seeker/applications/' + id(el) + '/withdraw').then(ok('Application withdrawn.')); });
act('dlresume', function () { return download('/api/seeker/resume', 'resume.pdf'); });
act('delresume', function () { return api('DELETE', '/api/seeker/resume').then(ok('Resume deleted.')); });
act('dlapp', function (el) { return download('/api/employer/applications/' + id(el) + '/resume', 'resume.pdf'); });
act('jobact', function (el) { return api('POST', '/api/employer/jobs/' + id(el) + '/' + el.getAttribute('data-v')).then(ok('Job updated.')); });
var EDIT = null;
act('editjob', function (el) { EDIT = id(el); location.hash = 'employer-jobs-edit'; });
act('shortlist', function (el) { return api(el.getAttribute('data-v') === '1' ? 'POST' : 'DELETE', '/api/employer/candidates/' + id(el) + '/shortlist').then(ok()); });
act('verdecision', function (el) { return api('POST', '/api/admin/verifications/' + id(el), { decision: el.getAttribute('data-v') }).then(ok('Decision saved.')); });
act('verdoc', function (el) { return download('/api/admin/verifications/' + id(el) + '/document', 'document.pdf'); });
act('userstatus', function (el) { return api('PATCH', '/api/admin/users/' + id(el), { status: el.getAttribute('data-v') }).then(ok('User updated.')); });
act('jobdecision', function (el) { return api('POST', '/api/admin/jobs/' + id(el), { action: el.getAttribute('data-v') }).then(ok('Job updated.')); });
act('resolve', function (el) { return api('POST', '/api/admin/reports/' + id(el) + '/resolve').then(ok('Report resolved.')); });
act('cat', function (el) { return api('PATCH', '/api/admin/categories', { name: id(el), active: el.getAttribute('data-v') === '1' }).then(loadCategories).then(ok()); });
act('readall', function () {
  return api('POST', '/api/notifications/read').then(function () {
    toast('All notifications marked as read.');
    refreshNotifications();
    if (/-notifications$/.test(location.hash)) render();
  });
});
act('delacct', function () { return api('DELETE', '/api/me').then(function () { A.tok = null; A.user = null; resetState(); save(); updateAuth(); toast('Your account was deleted.'); location.hash = 'home'; }); });
function geo(cb, opts) {
  opts = opts || {};
  if (!navigator.geolocation) { GEO_STATE = 'error'; if (!opts.silent) toast('Location is not available in this browser.'); return; }
  navigator.geolocation.getCurrentPosition(function (p) {
    LOC = { lat: +p.coords.latitude.toFixed(5), lng: +p.coords.longitude.toFixed(5) };
    GEO_STATE = 'granted';
    try { SS.setItem('employ_loc', JSON.stringify(LOC)); } catch (e) {}
    cb(LOC);
  }, function (err) {
    GEO_STATE = err && err.code === 1 ? 'denied' : 'error';
    if (P.jobs.updateBar) P.jobs.updateBar();
    if (!opts.silent) toast(TL(GEO_STATE === 'denied' ? 'Location access was blocked. Allow it in your browser or search by city.' : 'Could not determine your location. Using the default area.'));
  }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 });
}
act('geo', function () { geo(function () { toast(TL('Map centred on your current location.')); if (P.jobs.reload) P.jobs.reload(); }); });
act('clearloc', function () { LOC = null; try { SS.removeItem('employ_loc'); } catch (e) {} toast(TL('Switched to default area.')); if (P.jobs.reload) P.jobs.reload(); });
act('nearme', function () {
  if (LOC) { location.hash = 'jobs'; return; }
  geo(function () { toast(TL('Centred on your current location.')); location.hash = 'jobs'; });
});
act('quicksearch', function (el) {
  SEARCH = { q: el.getAttribute('data-q') || '', location: '', industry: '' };
  location.hash = 'jobs';
});
act('aichat', function (el) {
  var q = el.getAttribute('data-q') || '', logId = el.getAttribute('data-log') || 'home-ac';
  sendAiChat(q, logId);
});
act('aiclear', function (el) {
  var c = $(el.getAttribute('data-target') || 'home-ac');
  if (c) c.innerHTML = '<div class="m">Hi! I am <b>EMPLOY AI</b>. Ask me anything about nearby openings, salary ranges, verified employers, or how EMPLOY works.</div>';
});
act('aifab', function () {
  var d = $('ai-drawer'); if (!d) return;
  if ($('notif-pop')) { $('notif-pop').hidden = true; if ($('nav-bell')) $('nav-bell').setAttribute('aria-expanded', 'false'); }
  d.hidden = !d.hidden;
  if (!d.hidden && $('float-aq')) setTimeout(function () { $('float-aq').focus(); }, 20);
});
act('focusai', function () {
  var sec = $('home-ai'), inp = $('home-aq');
  if (sec) {
    sec.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth', block: 'center' });
    if (inp) setTimeout(function () { inp.focus(); }, 260);
  } else {
    var d = $('ai-drawer');
    if (d) { d.hidden = false; if ($('float-aq')) $('float-aq').focus(); }
  }
});
var ROLE_SPOTLIGHT = {
  seeker: { icon: ICON('search'), tag: 'For job seekers', title: 'Find verified work near you with zero guesswork', desc: 'Upload a PDF resume, extract skills with one click, see explainable 0–100 match scores, and track every application stage.', chips: ['Verified employers', '0–100 match score', 'Free for seekers'], cta1: ['#jobs', 'Find nearby jobs'], cta2: ['#seeker-dashboard', 'Open seeker workspace'] },
  employer: { icon: ICON('office'), tag: 'For employers', title: 'Hire local talent with transparent ranking', desc: 'Draft listings from a brief, get verified to publish instantly, review ranked applicants, download resumes, and message candidates directly.', chips: ['Verified badge', 'Ranked applicants', 'Direct messaging'], cta1: ['#employer-jobs-new', 'Post a job'], cta2: ['#employer-dashboard', 'Open employer workspace'] },
  admin: { icon: ICON('shield'), tag: 'For administrators', title: 'Keep every listing and company trustworthy', desc: 'Review verification documents, moderate flagged listings, resolve reports and contact messages, tune match weights, and manage API keys.', chips: ['Verification queue', 'Moderation tools', 'Audit logs'], cta1: ['#admin-verifications', 'Verification queue'], cta2: ['#admin-dashboard', 'Open admin console'] },
};
function positionRoleThumb(btn) {
  var thumb = document.querySelector('.role-thumb');
  if (!thumb || !btn) return;
  thumb.style.width = btn.offsetWidth + 'px';
  thumb.style.transform = 'translateX(' + btn.offsetLeft + 'px)';
}
window.addEventListener('resize', function () {
  var activeRoleBtn = document.querySelector('.role-tabs button.pri');
  if (activeRoleBtn) positionRoleThumb(activeRoleBtn);
});
function renderRolePane(r) {
  var d = ROLE_SPOTLIGHT[r], pane = $('role-pane');
  if (!d || !pane) return;
  pane.setAttribute('data-role', r);
  pane.innerHTML = '<div class="role-pane-main"><div class="role-pane-ic" aria-hidden="true">' + d.icon + '</div><div><span class="tag">' + TL(d.tag) + '</span><h3>' + TL(d.title) + '</h3><p class="mu">' + TL(d.desc) + '</p><div class="chips" style="margin-top:10px">' + d.chips.map(function (c) { return '<span class="bd">' + TL(c) + '</span>'; }).join('') + '</div></div></div><div style="display:flex;gap:10px;flex-wrap:wrap"><a class="btn pri" href="' + d.cta1[0] + '">' + TL(d.cta1[1]) + '</a><a class="btn" href="' + d.cta2[0] + '">' + TL(d.cta2[1]) + '</a></div>';
}
act('rolepick', function (el) {
  var r = el.getAttribute('data-v'), pane = $('role-pane');
  if (!ROLE_SPOTLIGHT[r] || !pane) return;
  if (!el.classList.contains('pri')) sfxClick();
  [].forEach.call(document.querySelectorAll('.role-tabs button'), function (b) { b.classList.toggle('pri', b === el); });
  positionRoleThumb(el);
  if (RM) { renderRolePane(r); return; }
  pane.style.opacity = '0';
  setTimeout(function () { renderRolePane(r); pane.style.opacity = '1'; }, 160);
});
act('sharejob', function () {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(location.href).then(function () { toast('Job link copied to clipboard.'); }).catch(function () { toast('Copy the address bar URL to share this job.'); });
  } else { toast('Copy the address bar URL to share this job.'); }
});
act('demofill', function (el) {
  var f = document.querySelector('form[data-form="login"]'); if (!f) return;
  f.querySelector('[name="email"]').value = el.getAttribute('data-email') || '';
  f.querySelector('[name="password"]').value = el.getAttribute('data-pw') || '';
  toast('Demo credentials filled. Click Log in.');
});
act('showall', function () { if ($('allloc')) { $('allloc').checked = true; if (P.jobs.reload) P.jobs.reload(); } });
act('geofill', function () { geo(function (l) { var f = document.querySelector('form[data-form] [name=lat]'), g = document.querySelector('form[data-form] [name=lng]'); if (f) f.value = l.lat; if (g) g.value = l.lng; toast('Coordinates filled in. Save to keep them.'); }); });
act('geolookup', function () {
  var cEl = document.querySelector('form[data-form] [name=city]');
  var q = cEl && cEl.value.trim();
  if (!q) { toast('Enter a city name first.'); return; }
  return api('GET', '/api/geo/search?q=' + encodeURIComponent(q)).then(function (r) {
    if (!r.result) { toast('City coordinates not found. Try a larger nearby city or use your current location.'); return; }
    var f = document.querySelector('form[data-form] [name=lat]'), g = document.querySelector('form[data-form] [name=lng]');
    if (f) f.value = +r.result.lat.toFixed(5);
    if (g) g.value = +r.result.lng.toFixed(5);
    toast('Coordinates set for ' + r.result.label + '. Save to keep them.');
  });
});

/* ---------- public pages ---------- */
var SEARCH = { q: '', location: '', industry: '' };
document.addEventListener('submit', function (e) { // the home-page search box hands its text to the jobs page
  var f = e.target.closest && e.target.closest('form.sf'); if (!f) return;
  var i = f.querySelectorAll('input'); SEARCH = { q: ((i[0] && i[0].value) || '').trim(), location: ((i[1] && i[1].value) || '').trim(), industry: '' };
}, true);
document.addEventListener('click', function (e) {
  var a = e.target.closest && e.target.closest('section.s a[href="#jobs"]');
  if (!a) return;
  var h3 = a.querySelector('h3');
  if (h3) SEARCH = { q: '', location: '', industry: h3.textContent.trim() };
});
function FILTERS_HTML() { return '<label class="mu" style="margin-top:10px">'+TL('Keyword')+'</label><input id="kw" placeholder="'+TL('Title, skill or company')+'" maxlength="60">' +
  '<label class="mu" style="margin-top:10px">'+TL('City or area')+'</label><input id="loc" placeholder="'+TL('Anywhere near me')+'" maxlength="80">' +
  '<label class="mu" style="margin-top:10px">'+TL('Work mode')+'</label><select id="mod"><option value="">'+TL('Any')+'</option>'+['On-site','Hybrid','Remote'].map(function(o){return '<option value="'+o+'">'+TL(o)+'</option>'}).join('')+'</select>' +
  '<label class="mu" style="margin-top:10px">'+TL('Minimum salary (₹ / month)')+'</label><input id="msal" type="number" min="0" step="1000" placeholder="'+TL('e.g. 15000')+'">' +
  '<label class="mu" style="margin-top:10px">'+TL('Posted')+'</label><select id="pst"><option value="">'+TL('Any time')+'</option><option value="1">'+TL('Last 24 hours')+'</option><option value="7">'+TL('Last 7 days')+'</option><option value="30">'+TL('Last 30 days')+'</option></select>' +
  '<label class="mu" style="margin-top:10px">'+TL('Sort by')+'</label><select id="srt"><option value="distance">'+TL('Nearest')+'</option><option value="newest">'+TL('Newest')+'</option><option value="salary">'+TL('Highest salary')+'</option><option value="match">'+TL('Best match')+'</option></select>' +
  '<label class="mu" style="margin-top:10px;display:flex;align-items:center;gap:8px;cursor:pointer"><input type="checkbox" id="allloc"> '+TL('Show all areas')+'</label>' +
  '<button class="btn sm" id="geo" data-act="geo" style="margin:10px 0 4px">' + ICON('map') + ' '+TL('Enable my location')+'</button><p class="mu" id="cn" style="font-size:12px"></p>'; }
var GM_PROMISE = null, GM_DARK = [
  { elementType: 'geometry', stylers: [{ color: '#0f172a' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#0f172a' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#94a3b8' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#1e293b' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#091124' }] },
  { featureType: 'poi', elementType: 'labels.text.fill', stylers: [{ color: '#64748b' }] },
];
function loadGoogleMaps(key) {
  if (!key) return Promise.resolve(null);
  if (window.google && window.google.maps) return Promise.resolve(window.google.maps);
  if (GM_PROMISE) return GM_PROMISE;
  GM_PROMISE = new Promise(function (resolve, reject) {
    window.__employGMapInit = function () { resolve(window.google.maps); };
    var s = document.createElement('script');
    s.src = 'https://maps.googleapis.com/maps/api/js?key=' + encodeURIComponent(key) + '&callback=__employGMapInit';
    s.async = true; s.onerror = function () { GM_PROMISE = null; reject(new Error('Could not load Google Maps')); };
    document.head.appendChild(s);
  });
  return GM_PROMISE;
}
function zoomForRadius(km) { return km <= 5 ? 13 : km <= 15 ? 12 : km <= 30 ? 11 : 10; }
function latLngToWorld(lat, lng, z) {
  var s = 256 * Math.pow(2, z), sin = Math.max(-0.9999, Math.min(0.9999, Math.sin(lat * Math.PI / 180)));
  return { x: ((lng + 180) / 360) * s, y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * s };
}
function worldToLatLng(wx, wy, z) {
  var s = 256 * Math.pow(2, z), n = Math.PI - 2 * Math.PI * (wy / s);
  return { lat: (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))), lng: (wx / s) * 360 - 180 };
}
function kmToPx(km, lat, z) {
  var s = 256 * Math.pow(2, z), mpp = (Math.cos(lat * Math.PI / 180) * 2 * Math.PI * 6378137) / s;
  return (km * 1000) / Math.max(0.01, mpp);
}
function renderTileLayer(container, cls, cLat, cLng, z, W, H) {
  var layer = container.querySelector('.' + cls);
  if (!layer) { layer = document.createElement('div'); layer.className = cls; container.prepend(layer); }
  layer.innerHTML = '';
  if (!W || !H) return;
  var ctr = latLngToWorld(cLat, cLng, z), ox = ctr.x - W / 2, oy = ctr.y - H / 2;
  var n = Math.pow(2, z), x0 = Math.floor(ox / 256), x1 = Math.floor((ox + W) / 256), y0 = Math.floor(oy / 256), y1 = Math.floor((oy + H) / 256);
  for (var ty = y0; ty <= y1; ty++) {
    if (ty < 0 || ty >= n) continue;
    for (var tx = x0; tx <= x1; tx++) {
      var wx = ((tx % n) + n) % n;
      var img = document.createElement('img');
      img.className = 'map-tile'; img.alt = ''; img.draggable = false;
      img.style.left = Math.round(tx * 256 - ox) + 'px';
      img.style.top = Math.round(ty * 256 - oy) + 'px';
      // CARTO's anonymous basemaps.cartocdn.com tiles now require an API key
      // (200 OK "API KEY REQUIRED" watermark, no onerror). tile.openstreetmap.org
      // is the OSM.org production server, which the OSM Tile Usage Policy forbids
      // hotlinking from third-party apps at any real scale, and it starts serving
      // a blocking "Access blocked" tile once flagged. Esri's World_Street_Map
      // service is free, keyless, and its terms explicitly permit this kind of
      // embedding; .map-tile applies a CSS filter to match the dark theme. A
      // single host (no a/b/c sharding) matches the CSP img-src allowlist in
      // server.js. For production, set GOOGLE_MAPS_API_KEY to use interactive
      // Google Maps instead (see renderGoogleJsMap above).
      img.src = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/' + z + '/' + ty + '/' + wx;
      img.onerror = function () { img.style.display = 'none'; };
      layer.appendChild(img);
    }
  }
}
P.jobs.init = function () {
  var sel = 0, data = { jobs: [], total: 0 }, page = 1, timer = null, fp = document.querySelector('.fp'), disc = $('disc');
  var gmap = null, gmCircle = null, gmUser = null, gmInfo = null, gmPins = [], locLabel = '';
  var viewCenter = null, viewZoom = null, pannedAway = false;
  function resolveLocLabel() {
    if (!LOC) { locLabel = ''; return; }
    var k = LOC.lat + ',' + LOC.lng;
    if (P.jobs._lk === k) { locLabel = P.jobs._ll || ''; return; }
    P.jobs._lk = k; P.jobs._ll = '';
    api('GET', '/api/geo/reverse?lat=' + LOC.lat + '&lng=' + LOC.lng).then(function (r) {
      if (P.jobs._lk === k && r && r.result && r.result.label) {
        P.jobs._ll = r.result.label; locLabel = r.result.label; updateBar();
      }
    }).catch(function () {});
  }
  if (disc && !$('locbar')) disc.insertAdjacentHTML('beforebegin', '<div class="gl loc-bar" id="locbar"></div>');
  if (fp && !$('geo')) {
    var note = fp.querySelector('p.mu');
    if (note) note.insertAdjacentHTML('beforebegin', FILTERS_HTML());
    else fp.insertAdjacentHTML('beforeend', FILTERS_HTML());
  }
  if ($('kw')) { $('kw').value = SEARCH.q; $('loc').value = SEARCH.location; }
  if ($('ind') && SEARCH.industry) { $('ind').value = SEARCH.industry; }
  SEARCH = { q: '', location: '', industry: '' };

  function currentCenter() { return LOC || CFG.defaultCenter || { lat: 26.8010, lng: 84.5037 }; }
  function updateBar() {
    var bar = $('locbar'); if (!bar) return;
    resolveLocLabel();
    var j = data.jobs.filter(function (x) { return x.id === sel; })[0];
    var c = (j && j.lat != null && j.lng != null) ? { lat: j.lat, lng: j.lng } : (viewCenter || currentCenter());
    var gmHref = 'https://www.google.com/maps/search/?api=1&query=' + c.lat + ',' + c.lng;
    var msg = LOC ? '<i class="loc-dot ok"></i><b>'+TL('Your current location is active')+'</b>' + (locLabel ? ' · ' + esc(locLabel) : '') + ' <span class="mu">(' + LOC.lat + ', ' + LOC.lng + ')</span>'
      : GEO_STATE === 'denied' ? '<i class="loc-dot warn"></i><b>'+TL('Location access is blocked')+'</b> — '+TL('allow location in your browser bar or search by city.')+''
      : '<i class="loc-dot"></i><b>'+TL('Enable your current location')+'</b> '+TL('to center the map on jobs near you.')+'';
    var locBtns = LOC ? '<button class="btn sm" data-act="geo">'+TL('↻ Update location')+'</button><button class="btn sm" data-act="clearloc">'+TL('Use demo area')+'</button>'
      : '<button class="btn pri sm" data-act="geo">'+TL('Enable current location')+'</button>';
    // Without a Google Maps API key there is only one real map view: the interactive
    // OSM-tile map with live job pins. The old keyless "maps.google.com/...&output=embed"
    // fallback never plotted job data (just a bare map) and now also returns a blank
    // frame, so it is no longer offered as a dead-end second tab.
    var modeBtns = '';
    bar.innerHTML = '<p>' + msg + '</p><div class="loc-acts">' + locBtns + modeBtns + '<a class="btn sm" href="' + gmHref + '" target="_blank" rel="noopener">'+TL('Open in Google Maps ↗')+'</a></div>';
  }
  function renderGoogleJsMap(m, rd) {
    var c = currentCenter();
    if (!$('gmap')) {
      var div = document.createElement('div'); div.id = 'gmap'; div.className = 'gmap-canvas';
      m.appendChild(div);
    }
    loadGoogleMaps(CFG.googleMapsKey).then(function (gm) {
      if (!gm || !$('gmap')) return;
      if (!gmap) {
        gmap = new gm.Map($('gmap'), { center: c, zoom: zoomForRadius(rd), styles: GM_DARK, mapTypeControl: false, streetViewControl: false });
        gmInfo = new gm.InfoWindow();
      } else {
        gmap.setCenter(c);
        gmap.setZoom(zoomForRadius(rd));
      }
      if (gmUser) gmUser.setMap(null);
      gmUser = new gm.Marker({ position: c, map: gmap, title: LOC ? 'Your location' : 'Search centre', icon: { path: gm.SymbolPath.CIRCLE, scale: 8, fillColor: '#22d3ee', fillOpacity: 1, strokeColor: '#ffffff', strokeWeight: 2 } });
      if (gmCircle) gmCircle.setMap(null);
      gmCircle = new gm.Circle({ map: gmap, center: c, radius: rd * 1000, strokeColor: '#60a5fa', strokeOpacity: 0.75, strokeWeight: 1.5, fillColor: '#3b82f6', fillOpacity: 0.1 });
      gmPins.forEach(function (mk) { mk.setMap(null); }); gmPins = [];
      data.jobs.forEach(function (j) {
        if (j.lat == null || j.lng == null) return;
        var mk = new gm.Marker({
          position: { lat: j.lat, lng: j.lng }, map: gmap, title: j.title,
          icon: { path: gm.SymbolPath.CIRCLE, scale: sel === j.id ? 10 : 8, fillColor: sel === j.id ? '#34d399' : '#8b5cf6', fillOpacity: 1, strokeColor: '#ffffff', strokeWeight: 2 },
        });
        mk.addListener('click', function () {
          sel = j.id;
          gmInfo.setContent('<div style="color:#0f172a"><b>' + esc(j.title) + '</b><br>' + esc(j.company) + '<br>' + esc(j.salary) + '</div>');
          gmInfo.open(gmap, mk);
          draw();
        });
        gmPins.push(mk);
      });
    }).catch(function (e) { toast(e.message, 'err'); });
  }
  function draw() {
    var m = $('map'); if (!m) return;
    var W = m.clientWidth, H = m.clientHeight, rd = +$('rad').value, sc = currentCenter();
    if (!viewCenter) viewCenter = { lat: sc.lat, lng: sc.lng };
    if (viewZoom == null) viewZoom = zoomForRadius(rd);
    updateBar();
    [].forEach.call(m.querySelectorAll('.pin, .map-embed, .map-ext, .map-ctrl, .map-attr, .map-search-area'), function (p) { p.remove(); });
    var tl = m.querySelector('.map-tiles');
    if (CFG.googleMapsKey) {
      if (tl) tl.remove();
      renderGoogleJsMap(m, rd);
    } else {
      $('ring').hidden = false;
      var meEl2 = m.querySelector('.me'); if (meEl2) meEl2.hidden = false;
      renderTileLayer(m, 'map-tiles', viewCenter.lat, viewCenter.lng, viewZoom, W, H);
      var cw = latLngToWorld(viewCenter.lat, viewCenter.lng, viewZoom), sw = latLngToWorld(sc.lat, sc.lng, viewZoom);
      var sx = W / 2 + (sw.x - cw.x), sy = H / 2 + (sw.y - cw.y);
      if (meEl2) { meEl2.style.left = sx + 'px'; meEl2.style.top = sy + 'px'; }
      var rPx = kmToPx(rd, sc.lat, viewZoom);
      $('ring').style.left = sx + 'px'; $('ring').style.top = sy + 'px';
      $('ring').style.width = (2 * rPx) + 'px'; $('ring').style.height = (2 * rPx) + 'px';
      var ctrl = document.createElement('div'); ctrl.className = 'map-ctrl';
      ctrl.innerHTML = '<button class="btn sm" type="button" id="zm-in" aria-label="Zoom in">+</button><button class="btn sm" type="button" id="zm-out" aria-label="Zoom out">−</button><button class="btn sm" type="button" id="zm-me" aria-label="Center map">⌖</button>';
      m.appendChild(ctrl);
      $('zm-in').onclick = function (e) { e.stopPropagation(); viewZoom = Math.min(17, viewZoom + 1); draw(); };
      $('zm-out').onclick = function (e) { e.stopPropagation(); viewZoom = Math.max(4, viewZoom - 1); draw(); };
      $('zm-me').onclick = function (e) { e.stopPropagation(); pannedAway = false; viewCenter = { lat: sc.lat, lng: sc.lng }; viewZoom = zoomForRadius(rd); draw(); };
      if (pannedAway) {
        var sa = document.createElement('button'); sa.className = 'btn pri sm map-search-area'; sa.type = 'button';
        sa.textContent = TL('Search this area');
        sa.onclick = function (e) {
          e.stopPropagation();
          LOC = { lat: +viewCenter.lat.toFixed(5), lng: +viewCenter.lng.toFixed(5) };
          try { SS.setItem('employ_loc', JSON.stringify(LOC)); } catch (er) {}
          pannedAway = false; load(false);
        };
        m.appendChild(sa);
      }
      var attr = document.createElement('div'); attr.className = 'map-attr'; attr.textContent = '© Esri · Esri Community Maps Contributors';
      m.appendChild(attr);
    }
    if (!data.jobs.length) {
      $('jl').innerHTML = '<p class="mu">' + TL('No vacancies match within {n} km.').replace('{n}', rd) + '</p>' +
        ($('allloc') && !$('allloc').checked ? '<button class="btn pri sm" data-act="showall" style="margin-top:8px">'+TL('Show all jobs (sorted by distance)')+'</button>' : '');
    } else {
      $('jl').innerHTML = '';
    }
    var cw2 = latLngToWorld((viewCenter || sc).lat, (viewCenter || sc).lng, viewZoom || 12);
    data.jobs.forEach(function (j) {
      if (!CFG.googleMapsKey) {
        var jw = (j.lat != null && j.lng != null) ? latLngToWorld(j.lat, j.lng, viewZoom) : null;
        var px = jw ? W / 2 + (jw.x - cw2.x) : W / 2 + (j.dxKm || 0) * 4;
        var py = jw ? H / 2 + (jw.y - cw2.y) : H / 2 - (j.dyKm || 0) * 4;
        var p = document.createElement('button'); p.className = 'pin' + (sel === j.id ? ' on' : '');
        p.style.left = px + 'px'; p.style.top = py + 'px'; p.setAttribute('aria-label', j.title);
        p.onclick = function (e) { e.stopPropagation(); sel = j.id; draw(); }; m.appendChild(p);
      }
      var b = document.createElement('button'); b.className = 'jb' + (sel === j.id ? ' on' : '');
      b.innerHTML = '<b>' + esc(j.title) + '</b><br><small>' + esc(j.company) + ' · ' + j.distanceKm + ' km</small><br>' + (j.companyVerified ? '<span class="bd ok">'+TL('Verified employer')+'</span> ' : '<span class="bd">'+TL('Unverified employer')+'</span> ') + (j.match != null ? '<span class="bd i">' + TL('Match') + ' ' + j.match + '/100</span>' : '');
      b.onclick = function () {
        sel = j.id;
        if (j.lat != null && j.lng != null && !CFG.googleMapsKey) { viewCenter = { lat: j.lat, lng: j.lng }; pannedAway = false; }
        draw();
      };
      $('jl').appendChild(b);
    });
    if (data.jobs.length < data.total) $('jl').insertAdjacentHTML('beforeend', '<button class="btn sm" id="more" style="margin:4px 0 8px">' + TL('Show more ({a} of {b})').replace('{a}', data.jobs.length).replace('{b}', data.total) + '</button>');
    if ($('more')) $('more').onclick = function () { page++; load(true); };
    var j = data.jobs.filter(function (x) { return x.id === sel; })[0];
    $('jd').innerHTML = j ? '<div class="c gl" style="margin-top:8px"><b>' + esc(j.title) + '</b><p>' + esc(j.salary) + '</p><div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px"><a class="btn pri sm" href="#job-' + j.id + '">'+TL('View details')+'</a>' + (j.lat != null && j.lng != null ? '<a class="btn sm" href="https://www.google.com/maps/search/?api=1&query=' + j.lat + ',' + j.lng + '" target="_blank" rel="noopener">Google Maps ↗</a>' : '') + '</div></div>' : '';
  }
  function bindMapInteractions() {
    var m = $('map'); if (!m || m.dataset.bound) return; m.dataset.bound = '1';
    var drag = null;
    m.addEventListener('pointerdown', function (e) {
      if (CFG.googleMapsKey || e.target.closest('button, a')) return;
      drag = { x: e.clientX, y: e.clientY, start: latLngToWorld(viewCenter.lat, viewCenter.lng, viewZoom) };
      m.classList.add('dragging');
      try { m.setPointerCapture(e.pointerId); } catch (er) {}
    });
    m.addEventListener('pointermove', function (e) {
      if (!drag) return;
      var nx = drag.start.x - (e.clientX - drag.x), ny = drag.start.y - (e.clientY - drag.y);
      viewCenter = worldToLatLng(nx, ny, viewZoom);
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 12) pannedAway = true;
      draw();
    });
    var endDrag = function () { if (drag) { drag = null; m.classList.remove('dragging'); } };
    m.addEventListener('pointerup', endDrag);
    m.addEventListener('pointercancel', endDrag);
    m.addEventListener('wheel', function (e) {
      if (CFG.googleMapsKey) return;
      e.preventDefault();
      var next = e.deltaY < 0 ? Math.min(17, viewZoom + 1) : Math.max(4, viewZoom - 1);
      if (next !== viewZoom) { viewZoom = next; draw(); }
    }, { passive: false });
  }
  bindMapInteractions();
  function load(append) {
    if (!$('rv') || !$('rad')) return;
    $('rv').textContent = $('rad').value;
    if (!append) page = 1;
    var c0 = currentCenter();
    viewCenter = { lat: c0.lat, lng: c0.lng };
    viewZoom = zoomForRadius(+$('rad').value);
    pannedAway = false;
    var qs = ['radius=' + $('rad').value, 'page=' + page, 'pageSize=50'];
    if ($('allloc') && $('allloc').checked) qs.push('all=1');
    [['industry', 'ind'], ['type', 'typ'], ['mode', 'mod'], ['minSalary', 'msal'], ['posted', 'pst'], ['sort', 'srt'], ['q', 'kw'], ['location', 'loc']].forEach(function (k) { var v = ($(k[1]).value || '').trim(); if (v) qs.push(k[0] + '=' + encodeURIComponent(v)); });
    api('GET', '/api/jobs?' + qs.join('&') + locQS()).then(function (d) {
      if (!$('loc')) return;
      data = append ? { jobs: data.jobs.concat(d.jobs), total: d.total } : d;
      var where = ($('loc').value || '').trim();
      if ($('cn')) $('cn').textContent = (where ? TL('Searching "{w}" (radius ignored). ').replace('{w}', where) : '') + TL(LOC ? 'Centred on your location.' : 'Centred on the default area (Bettiah).');
      draw();
    }).catch(function (e) { toast(e.message, 'err'); });
  }
  P.jobs.reload = function () { load(false); };
  P.jobs.redraw = draw;
  P.jobs.updateBar = updateBar;
  ['rad', 'ind', 'typ', 'mod', 'pst', 'srt', 'allloc'].forEach(function (i) { if ($(i)) $(i).oninput = function () { load(false); }; });
  ['kw', 'loc', 'msal'].forEach(function (i) { $(i).oninput = function () { clearTimeout(timer); timer = setTimeout(function () { load(false); }, 350); }; });
  if (P.jobs._rsz) window.removeEventListener('resize', P.jobs._rsz);
  P.jobs._rsz = draw; window.addEventListener('resize', draw);
  load(false);
  if (!LOC) {
    if (navigator.permissions && navigator.permissions.query) {
      navigator.permissions.query({ name: 'geolocation' }).then(function (st) {
        GEO_STATE = st.state;
        updateBar();
        if (st.state === 'granted' || (st.state === 'prompt' && !SS.getItem('employ_loc_asked'))) {
          SS.setItem('employ_loc_asked', '1');
          geo(function () { if (P.jobs.reload) P.jobs.reload(); }, { silent: st.state === 'granted' });
        }
      }).catch(function () {
        if (!SS.getItem('employ_loc_asked')) { SS.setItem('employ_loc_asked', '1'); geo(function () { if (P.jobs.reload) P.jobs.reload(); }); }
      });
    } else if (!SS.getItem('employ_loc_asked')) {
      SS.setItem('employ_loc_asked', '1');
      geo(function () { if (P.jobs.reload) P.jobs.reload(); });
    }
  }
};
P.job = function (n) {
  return '<div class="w pg"><a class="mu" href="#jobs">← All jobs</a>' + AS(async function () {
    var j = (await api('GET', '/api/jobs/' + n + locQS(true))).job, ms = j.match;
    var chips = (j.skills || []).map(function (s) { return '<span class="bd">' + esc(s) + '</span>'; }).join(' ');
    var acts = A.user && A.user.role !== 'seeker' ? '<p class="mu" style="margin-top:12px">Applying is available to job seeker accounts.</p>' :
      (j.applied ? '<p style="margin-top:12px">Your application: ' + B(j.applied) + '</p>' : '<button class="btn pri" style="margin-top:12px" data-act="apply" data-id="' + j.id + '">Apply</button>') +
      (j.saved ? ' <button class="btn" data-act="unsave" data-id="' + j.id + '" style="margin-top:12px">Unsave</button>' : ' <button class="btn" data-act="save" data-id="' + j.id + '" style="margin-top:12px">Save</button>');
    var gmapBtn = (j.lat != null && j.lng != null) ? ' <a class="btn" style="margin-top:12px" href="https://www.google.com/maps/search/?api=1&query=' + j.lat + ',' + j.lng + '" target="_blank" rel="noopener">'+TL('Open in Google Maps ↗')+'</a>' : '';
    var shareBtn = ' <button class="btn" style="margin-top:12px" data-act="sharejob">Share link</button>';
    var sec = function (t, x) { return x ? '<h3 style="margin-top:14px">' + t + '</h3><p style="white-space:pre-wrap">' + esc(x) + '</p>' : ''; };
    return '<h2 style="margin-top:10px">' + esc(j.title) + '</h2><p class="mu"><a href="#company-' + j.companyId + '">' + esc(j.company) + '</a>' + (j.distanceKm != null ? ' · ' + j.distanceKm + ' km' : '') + ' · ' + esc(j.salary) + '</p><p>' + (j.status !== 'Published' ? B(j.status) + ' ' : '') + (j.companyVerified ? '<span class="bd ok">'+TL('Verified employer')+'</span> ' : '') + '<span class="bd">' + esc(j.industry || '') + '</span> <span class="bd">' + esc(j.type || '') + '</span> <span class="bd">' + esc(j.mode || '') + '</span></p>' +
      '<div class="g2" style="margin-top:16px"><div class="gl c"><h3>Description</h3><p style="white-space:pre-wrap">' + esc(j.description || 'The employer has not added a description.') + '</p>' + sec('Responsibilities', j.responsibilities) + sec('Requirements', j.requirements) + '<h3 style="margin-top:14px">Skills</h3><div class="chips">' + (chips || '<span class="mu">None listed</span>') + '</div>' + (j.deadline ? '<p class="mu" style="margin-top:12px">Apply by ' + esc(j.deadline) + '</p>' : '') + '</div>' +
      '<div class="gl c">' + (ms ? '<h3>Why it may fit you</h3><span class="bd ok">Match ' + ms.score + '/100</span><ul class="ul">' + ms.why.map(function (w) { return '<li>' + esc(w) + '</li>'; }).join('') + '</ul>' : '<h3>Interested?</h3><p>Log in as a job seeker to see how well this job matches your profile.</p>') + acts + gmapBtn + shareBtn +
      (A.user ? '<div style="margin-top:18px">' + FM('report', [['Report this listing', 'reason', 'select', ['Asks for fees', 'Duplicate listing', 'Misleading information', 'Other']]], {}, [['Send report', null, '']]).replace('class="gl c f"', 'class="f"') + '</div>' : '') + '</div></div>';
  }) + '</div>';
};
FORMS.report = function (d) { var m = location.hash.match(/job-(\d+)/); return api('POST', '/api/jobs/' + m[1] + '/report', { reason: d.reason }).then(function () { toast('Thanks. Our moderators will review this listing.'); }); };
var CO_ICON = { IT: 'laptop', Hospitality: 'bed', 'Food Services': 'utensils', Retail: 'bag', Healthcare: 'pulse', Logistics: 'truck', 'Customer Support': 'headset', Construction: 'hardhat', Education: 'cap', 'Banking and Finance': 'bank' };
P.companies = function () { return '<div class="w pg">' + H('Companies', 'Employers on EMPLOY. Verified status is granted only by an admin.') + AS(async function () { var cs = (await api('GET', '/api/companies')).companies; return '<div class="g3 co-grid">' + cs.map(function (c, i) { return '<a class="gl c co-card" href="#company-' + c.id + '" style="animation-delay:' + (i * .05) + 's"><div class="co-ic">' + ICON(CO_ICON[c.industry] || 'office') + '</div><h3>' + esc(c.name) + '</h3><p>' + esc(c.industry || '') + '</p><p style="margin-top:6px">' + B(c.verification) + ' <span class="bd">' + c.openings + ' open</span></p></a>'; }).join('') + '</div>'; }) + '</div>'; };
P.company = function (n) {
  return '<div class="w pg"><a class="mu" href="#companies">← Companies</a>' + AS(async function () {
    var d = await api('GET', '/api/companies/' + n), c = d.company;
    return (c.hasLogo ? '<img src="/api/companies/' + c.id + '/logo" alt="" style="width:72px;height:72px;border-radius:16px;object-fit:cover;margin-top:10px">' : '') + '<h2 style="margin-top:10px">' + esc(c.name) + ' ' + B(c.verification) + '</h2><p class="mu">' + esc(c.industry || '') + (c.city ? ' · ' + esc(c.city) : '') + '</p>' + (c.description ? '<p style="margin-top:8px">' + esc(c.description) + '</p>' : '') + '<h3 style="margin:20px 0 10px">Open vacancies</h3>' + (d.jobs.length ? '<div class="g3">' + d.jobs.map(function (j) { return JC2(j); }).join('') + '</div>' : '<p class="mu">No open vacancies right now.</p>');
  }) + '</div>';
};
P.contact = function () { return '<div class="w pg" style="max-width:980px">' + H('Contact', 'We usually reply within one business day.') + '<div class="g2 contact-grid" style="align-items:start">'
  + '<div class="gl c contact-info"><div class="bento-ic" aria-hidden="true">' + ICON('chat') + '</div><h3>Let’s talk</h3><p class="mu">Questions about EMPLOY, partnerships, or a bug to report — reach out any time.</p>'
  + '<div class="ci-row"><span class="ci-ic">' + ICON('note') + '</span><div><b>Email</b><p class="mu" style="margin:0">hello@employ.in</p></div></div>'
  + '<div class="ci-row ci-c"><span class="ci-ic">' + ICON('map') + '</span><div><b>Based in</b><p class="mu" style="margin:0">India · remote-friendly team</p></div></div>'
  + '<div class="ci-row ci-g"><span class="ci-ic">' + ICON('check') + '</span><div><b>Response time</b><p class="mu" style="margin:0">Within 1 business day</p></div></div>'
  + '</div>'
  + FM('contact', [['Name', 'name', 'text'], ['Email', 'email', 'email'], ['Message', 'message', 'area', 'How can we help?']], {}, [['Send message']])
  + '</div></div>'; };
FORMS.contact = function (d, f) { return api('POST', '/api/contact', d).then(function () { f.reset(); toast('Message sent. We will reply by email.'); }); };
var DEMO = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? '<div class="gl c" style="margin-top:16px"><p class="mu" style="margin-bottom:8px;font-size:13px"><b>One-click demo sign-in (local):</b></p><div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn sm" type="button" data-act="demofill" data-email="seeker@employ.local" data-pw="Demo@1234">Demo Seeker</button><button class="btn sm" type="button" data-act="demofill" data-email="employer1@employ.local" data-pw="Demo@1234">Demo Employer</button><button class="btn sm" type="button" data-act="demofill" data-email="admin@employ.local" data-pw="Admin@12345">Demo Admin</button></div></div>' : '';
P.login = function () { return '<div class="w pg" style="max-width:440px">' + H('Log in') + FM('login', [['Email', 'email', 'email', '', 'email'], ['Password', 'password', 'password', '', 'current-password']], {}, [['Log in']]) + '<p class="mu" style="margin-top:12px"><a href="#forgot-password">Forgot password?</a> · <a href="#register">Create account</a></p>' + DEMO + '</div>'; };
FORMS.login = function (d, f) {
  return api('POST', '/api/auth/login', d).then(function (r) { setSession(r); toast('Welcome back, ' + r.user.name + '.'); location.hash = DASH[r.user.role].slice(1); }).catch(function (e) {
    if (e.data && e.data.mfaRequired && !f.querySelector('[name=code]')) { // password was right: ask for the authenticator code
      f.querySelector('div.full').insertAdjacentHTML('beforebegin', '<div><label>Authenticator code</label><input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="6-digit code"></div>');
      f.querySelector('[name=code]').focus(); toast(e.message, 'err'); return;
    }
    throw e;
  });
};
P.register = function () { return '<div class="w pg" style="max-width:520px">' + H('Create your account', 'Only job seeker and employer accounts can be created here. Admins are provisioned securely.') + FM('register', [['I am', 'role', 'select', [['seeker', 'Looking for a job'], ['employer', 'Hiring employees']]], ['Full name', 'name', 'text', '', 'name'], ['Email', 'email', 'email', '', 'email'], ['Password (8+ characters, letters and numbers)', 'password', 'password', '', 'new-password']], {}, [['Register']]) + '</div>'; };
FORMS.register = function (d) { return api('POST', '/api/auth/register', d).then(function (r) { setSession(r); toast('Account created. Welcome, ' + r.user.name + '!'); location.hash = DASH[r.user.role].slice(1); }); };
P['forgot-password'] = function () { return '<div class="w pg" style="max-width:440px">' + H('Reset password') + FM('forgot', [['Email', 'email', 'email']], {}, [['Send reset link']]) + '</div>'; };
FORMS.forgot = function (d) { return api('POST', '/api/auth/forgot', d).then(function (r) { toast(r.message); }); };
P.reset = function (t) { return '<div class="w pg" style="max-width:440px">' + H('Choose a new password') + FM('reset', [['New password', 'password', 'password', '', 'new-password']], { _t: t }, [['Save password']]) + '</div>'; };
FORMS.reset = function (d) { var m = location.hash.match(/^#reset-(\w+)/); return api('POST', '/api/auth/reset', { token: m && m[1], password: d.password }).then(function () { toast('Password updated. You can log in now.'); location.hash = 'login'; }); };

/* assistant & notification bar */
function renderAiReply(d) {
  var html = '<p style="margin:0">' + esc(d.reply || '').replace(/\n/g, '<br>') + '</p>';
  if (d.jobs && d.jobs.length) {
    html += '<div class="ai-jobs">' + d.jobs.map(function (j) {
      return '<a class="ai-job-card" href="#job-' + j.id + '"><b>' + esc(j.title) + (j.match != null ? ' · <span style="color:#6ee7b7">Match ' + j.match + '/100</span>' : '') + '</b><small>' + esc(j.company) + (j.companyVerified ? ' ✓' : '') + (j.distanceKm != null ? ' · ' + j.distanceKm + ' km' : '') + ' · ' + esc(j.salary) + '</small></a>';
    }).join('') + '</div>';
  }
  if (d.actions && d.actions.length) {
    html += '<div class="ai-acts">' + d.actions.map(function (a) {
      return '<a class="btn sm" href="#' + esc(a.hash) + '">' + esc(a.label) + ' →</a>';
    }).join('') + '</div>';
  }
  return html;
}
function sendAiChat(qs, logId, inpId) {
  var i = inpId ? $(inpId) : null;
  qs = String(qs || (i ? i.value : '') || '').trim();
  if (!qs) return Promise.resolve();
  if (i) i.value = '';
  var c = $(logId || 'home-ac'); if (!c) return Promise.resolve();
  var u = document.createElement('div'); u.className = 'm u'; u.textContent = qs; c.appendChild(u);
  var r = document.createElement('div'); r.className = 'm'; r.textContent = 'Checking live database…'; c.appendChild(r); c.scrollTop = c.scrollHeight;
  return api('POST', '/api/ai/chat', { message: qs, lat: LOC && LOC.lat, lng: LOC && LOC.lng }).then(function (d) {
    r.innerHTML = renderAiReply(d);
    c.scrollTop = c.scrollHeight;
    sfxChime();
    if (VOICE.on) speak(d.reply);
  }).catch(function (e) { r.textContent = e.message; c.scrollTop = c.scrollHeight; sfxErr(); });
}
FORMS['home-chat'] = function (d) { return sendAiChat(d.q, 'home-ac', 'home-aq'); };
FORMS['float-chat'] = function (d) { return sendAiChat(d.q, 'float-ac', 'float-aq'); };
window.ai = function (qs) { return sendAiChat(qs || ($('aq') ? $('aq').value : ''), 'ac', 'aq'); };

/* ---------- voice assistant (speech synthesis + recognition, browser-native, no API key) ---------- */
/* A warm, female-sounding presenter voice, switchable between English and Hindi for local (India-first) users. */
var VOICE = { on: false, lang: 'en', voices: {} };
try { VOICE.on = LS.getItem('employ_voice') === '1'; } catch (e) {}
try { VOICE.lang = LS.getItem('employ_voice_lang') === 'hi' ? 'hi' : 'en'; } catch (e) {}
var SPEECH_OK = 'speechSynthesis' in window;
var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
var FEMALE_HINTS = ['female', 'woman', 'zira', 'samantha', 'susan', 'victoria', 'karen', 'moira', 'tessa', 'fiona', 'veena', 'heera', 'kalpana', 'lekha', 'swara', 'ava', 'allison', 'kathy', 'kendra', 'kimberly', 'joanna', 'ivy', 'salli', 'aditi', 'raveena', 'priya', 'neerja'];
var MALE_HINTS = ['male', 'david', 'mark', 'alex', 'daniel', 'james', 'fred', 'madhur', 'hemant', 'ravi', 'prabhat', 'rishi', 'george', 'guy', 'matthew', 'arnav'];
function scoreVoiceFor(lang) {
  return function (v) {
    var n = (v.name || '').toLowerCase(), isIndia = /-IN$/i.test(v.lang), isTarget = new RegExp('^' + lang, 'i').test(v.lang);
    if (!isTarget) return -1;
    var s = 10;
    if (isIndia) s += 5;
    if (FEMALE_HINTS.some(function (h) { return n.indexOf(h) > -1; })) s += 20;
    if (MALE_HINTS.some(function (h) { return n.indexOf(h) > -1; })) s -= 20;
    return s;
  };
}
function pickVoice(lang) {
  if (!SPEECH_OK) return null;
  if (VOICE.voices[lang] !== undefined) return VOICE.voices[lang];
  var vs = speechSynthesis.getVoices(); if (!vs.length) return null;
  var score = scoreVoiceFor(lang === 'hi' ? 'hi' : 'en');
  var best = vs.map(function (v) { return { v: v, s: score(v) }; }).filter(function (x) { return x.s > -1; }).sort(function (a, b) { return b.s - a.s; })[0];
  VOICE.voices[lang] = (best && best.v) || null;
  return VOICE.voices[lang];
}
if (SPEECH_OK) speechSynthesis.addEventListener('voiceschanged', function () { VOICE.voices = {}; });
function speakText(text, lang) {
  if (!SPEECH_OK || !text) return;
  lang = lang || VOICE.lang;
  speechSynthesis.cancel();
  var u = new SpeechSynthesisUtterance(String(text).replace(/[*_#]/g, '').replace(/\n+/g, '. ').replace(/•/g, ''));
  var v = pickVoice(lang);
  if (v) { u.voice = v; u.lang = v.lang; } else { u.lang = lang === 'hi' ? 'hi-IN' : 'en-IN'; }
  u.rate = 0.96; u.pitch = 1.12; u.volume = 1;
  speechSynthesis.speak(u);
}
function speak(text) { speakText(text, 'en'); } /* live chat replies are always English text, so always read in an English voice */
var VS = {
  en: {
    pitch: "Hi there! Welcome to EMPLOY, a location based employment marketplace built to connect job seekers with verified local employers. Here's how it works. On the jobs page you can discover real published vacancies on an interactive map, search within a radius of your location, and filter by industry or job type. Every match comes with an explainable zero to one hundred score, so you always know why a role fits your skills and distance, nothing is a black box. Employers register, get verified by administrators, and publish vacancies, while an automated trust and screening layer flags duplicate or suspicious listings so fake jobs and fee scams never reach you. Job seekers can upload a resume, track every application from submitted to selected, and chat with EMPLOY AI in plain language to find roles by skill, salary, or distance. The motive behind EMPLOY is simple: make local hiring transparent, fast and fair, from the first search to a signed offer.",
    toggleOn: 'EMPLOY AI will read replies aloud.', toggleOff: 'Spoken replies turned off.',
    notSupported: 'Voice playback is not supported in this browser.',
    micNotSupported: 'Voice input is not supported in this browser. Try Chrome or Edge.',
    micError: 'Could not hear that. Please try again or type your question.',
    langSet: 'Voice switched to English.',
  },
  hi: {
    pitch: "नमस्ते! EMPLOY में आपका स्वागत है — यह एक लोकेशन-आधारित नौकरी मार्केटप्लेस है, जो नौकरी खोजने वालों को सत्यापित स्थानीय नियोक्ताओं से जोड़ता है। यह कैसे काम करता है: जॉब्स पेज पर आप एक इंटरैक्टिव नक्शे पर असली और प्रकाशित नौकरियाँ देख सकते हैं, अपनी लोकेशन के दायरे में खोज सकते हैं, और उद्योग या नौकरी के प्रकार के अनुसार फ़िल्टर कर सकते हैं। हर मैच के साथ शून्य से सौ तक का समझाया गया स्कोर मिलता है, जिससे आपको हमेशा पता रहेगा कि कोई नौकरी आपके कौशल और दूरी से क्यों मेल खाती है। नियोक्ता रजिस्टर करते हैं, एडमिन द्वारा सत्यापित होते हैं, और नौकरियाँ प्रकाशित करते हैं, जबकि एक स्वचालित सुरक्षा परत संदिग्ध या नकली लिस्टिंग को चिन्हित करती है, ताकि फ़र्ज़ी नौकरियाँ और फीस घोटाले आप तक कभी न पहुँचें। नौकरी खोजने वाले अपना रिज़्यूमे अपलोड कर सकते हैं, हर आवेदन को ट्रैक कर सकते हैं, और कौशल, वेतन या दूरी के आधार पर नौकरी खोजने के लिए EMPLOY AI से बात कर सकते हैं। EMPLOY के पीछे मक़सद सीधा है: पहली खोज से लेकर नियुक्ति पत्र तक, स्थानीय नौकरी की प्रक्रिया को पारदर्शी, तेज़ और निष्पक्ष बनाना।",
    toggleOn: 'अब EMPLOY AI जवाब ज़ोर से पढ़कर सुनाएगा।', toggleOff: 'आवाज़ में जवाब बंद कर दिए गए हैं।',
    notSupported: 'इस ब्राउज़र में आवाज़ चलाना समर्थित नहीं है।',
    micNotSupported: 'इस ब्राउज़र में आवाज़ से पूछना समर्थित नहीं है। कृपया Chrome या Edge आज़माएँ।',
    micError: 'सुनाई नहीं दिया। कृपया दोबारा बोलें या टाइप करें।',
    langSet: 'आवाज़ हिंदी में बदल दी गई है।',
  },
};
function vs(key) { return (VS[VOICE.lang] || VS.en)[key]; }
var PITCH_PLAYING = false;
function setPitchIcon(on) {
  [].forEach.call(document.querySelectorAll('[data-act="voiceintro"]'), function (b) {
    if (!b.dataset.origLabel) b.dataset.origLabel = b.getAttribute('aria-label') || b.textContent.trim();
    var spk = b.querySelector('.ico-speaker'), stp = b.querySelector('.ico-stop');
    function setHidden(el, h) { if (h) el.setAttribute('hidden', ''); else el.removeAttribute('hidden'); }
    if (spk && stp) { setHidden(spk, on); setHidden(stp, !on); }
    else b.textContent = b.textContent.replace(/^(🔊|⏹)/, on ? '⏹' : '🔊');
    b.classList.toggle('speaking', on);
    b.setAttribute('aria-label', on ? 'Stop playback' : b.dataset.origLabel);
  });
}
act('voiceintro', function (el) {
  if (!SPEECH_OK) { toast(vs('notSupported')); return; }
  if (PITCH_PLAYING) { speechSynthesis.cancel(); PITCH_PLAYING = false; setPitchIcon(false); return; }
  var text = vs('pitch');
  speechSynthesis.cancel();
  var u = new SpeechSynthesisUtterance(text);
  var v = pickVoice(VOICE.lang);
  if (v) { u.voice = v; u.lang = v.lang; } else { u.lang = VOICE.lang === 'hi' ? 'hi-IN' : 'en-IN'; }
  u.rate = 0.96; u.pitch = 1.12; u.volume = 1;
  PITCH_PLAYING = true; setPitchIcon(true);
  u.onend = u.onerror = function () { PITCH_PLAYING = false; setPitchIcon(false); };
  speechSynthesis.speak(u);
  var c = $(el.getAttribute('data-log') || '');
  if (c) { var m = document.createElement('div'); m.className = 'm'; m.textContent = text; c.appendChild(m); c.scrollTop = c.scrollHeight; }
});
function applyThemeIcon() {
  var t = document.documentElement.getAttribute('data-theme') || 'dark';
  [].forEach.call(document.querySelectorAll('#theme-toggle, [data-act="toggletheme"]'), function (b) {
    b.innerHTML = ICON(t === 'light' ? 'sun' : 'moon');
    b.setAttribute('aria-pressed', t === 'light' ? 'true' : 'false');
    b.setAttribute('aria-label', t === 'light' ? 'Switch to dim theme' : 'Switch to light theme');
  });
}
applyThemeIcon();
act('toggletheme', function () {
  var cur = document.documentElement.getAttribute('data-theme') || 'dark';
  var next = cur === 'light' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', next);
  try { localStorage.setItem('employ_theme', next); } catch (e) {}
  applyThemeIcon();
});
act('voicetoggle', function (el) {
  if (!SPEECH_OK) { toast(vs('notSupported')); return; }
  VOICE.on = !VOICE.on;
  try { LS.setItem('employ_voice', VOICE.on ? '1' : '0'); } catch (e) {}
  if (!VOICE.on) speechSynthesis.cancel();
  [].forEach.call(document.querySelectorAll('[data-act="voicetoggle"]'), function (b) {
    b.setAttribute('aria-pressed', VOICE.on ? 'true' : 'false');
    b.innerHTML = ICON(VOICE.on ? 'volume' : 'mute');
    b.setAttribute('aria-label', VOICE.on ? 'Turn spoken replies off' : 'Turn spoken replies on');
  });
  toast(vs(VOICE.on ? 'toggleOn' : 'toggleOff'));
});
act('setlang', function (el) {
  var v = el.getAttribute('data-v') === 'hi' ? 'hi' : 'en';
  VOICE.lang = v;
  try { LS.setItem('employ_voice_lang', v); } catch (e) {}
  [].forEach.call(document.querySelectorAll('.lg-opt'), function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-v') === v ? 'true' : 'false'); });
  toast(vs('langSet'));
});
var RECOG = null, listeningBtn = null;
act('micstart', function (el) {
  if (!SR) { toast(vs('micNotSupported')); return; }
  if (RECOG && listeningBtn === el) { RECOG.stop(); return; }
  if (RECOG) RECOG.stop();
  var inp = $(el.getAttribute('data-target') || ''), logId = el.getAttribute('data-log') || 'home-ac';
  RECOG = new SR(); RECOG.lang = VOICE.lang === 'hi' ? 'hi-IN' : 'en-IN'; RECOG.interimResults = false; RECOG.maxAlternatives = 1;
  listeningBtn = el; el.classList.add('listening'); el.setAttribute('aria-pressed', 'true');
  RECOG.onresult = function (ev) {
    var text = ev.results[0][0].transcript;
    if (inp) inp.value = text;
    sendAiChat(text, logId, inp ? inp.id : null);
  };
  RECOG.onerror = function () { toast(vs('micError')); };
  RECOG.onend = function () { el.classList.remove('listening'); el.setAttribute('aria-pressed', 'false'); if (listeningBtn === el) { RECOG = null; listeningBtn = null; } };
  try { RECOG.start(); } catch (e) {}
});
function hideUnsupportedVoiceUi() {
  if (!SR) [].forEach.call(document.querySelectorAll('.mic-btn'), function (b) { b.hidden = true; });
  if (!SPEECH_OK) [].forEach.call(document.querySelectorAll('[data-act="voicetoggle"], [data-act="voiceintro"]'), function (b) { b.hidden = true; });
}
hideUnsupportedVoiceUi();

var NB_ITEMS = [], NB_IDX = 0, NB_UNREAD = 0, NB_HIDDEN = false, NB_TIMER = null, NB_PROG_PLAYED = false;
var NB_LAST_UNREAD = -1, NB_POLL = null;
function playNotifSound() { sfxPop(); }
function startNotifPoll() {
  if (NB_POLL) return;
  NB_POLL = setInterval(function () { if (A.user) refreshNotifications(); }, 25000);
}
function stopNotifPoll() { if (NB_POLL) { clearInterval(NB_POLL); NB_POLL = null; } NB_LAST_UNREAD = -1; }
function nbTagClass(t) {
  t = (t || '').toUpperCase();
  if (t.indexOf('VERIFIED') > -1) return 'nt-verified';
  if (t.indexOf('NEW') > -1) return 'nt-new';
  if (t.indexOf('ALERT') > -1) return 'nt-alert';
  return '';
}
function nbPlayFx() {
  var msg = $('notif-bar-msg'), prog = $('notif-prog');
  if (msg) { msg.classList.remove('nb-in'); void msg.offsetWidth; msg.classList.add('nb-in'); }
  if (prog && !NB_PROG_PLAYED) {
    NB_PROG_PLAYED = true;
    prog.classList.add('run');
  }
}
function renderNotifBar() {
  var bar = $('notif-bar'); if (!bar) return;
  if (NB_HIDDEN) { bar.hidden = true; return; }
  bar.hidden = false;
  var tag = $('notif-bar-tag'), msg = $('notif-bar-msg'), lnk = $('notif-bar-link');
  var prev = $('notif-bar-prev'), next = $('notif-bar-next'), rd = $('notif-bar-read');
  if (!NB_ITEMS.length) {
    if (tag) { tag.textContent = 'LIVE'; tag.className = 'notif-tag'; }
    if (msg) msg.textContent = A.user ? 'All caught up — no new notifications right now.' : 'Verified local jobs marketplace · Enable your location to discover nearby roles.';
    if (lnk) { lnk.href = A.user ? '#' + A.user.role + '-dashboard' : '#jobs'; lnk.textContent = A.user ? 'Dashboard' : 'Browse jobs'; }
    if (prev) prev.hidden = true;
    if (next) next.hidden = true;
    if (rd) rd.hidden = true;
    nbPlayFx();
    return;
  }
  if (NB_IDX >= NB_ITEMS.length) NB_IDX = 0;
  var cur = NB_ITEMS[NB_IDX];
  if (tag) { tag.textContent = cur.tag || 'LIVE'; tag.className = 'notif-tag ' + nbTagClass(cur.tag); }
  if (msg) msg.textContent = cur.text + (cur.time ? ' · ' + cur.time : '');
  if (lnk) { lnk.href = cur.href || '#jobs'; lnk.textContent = cur.cta || 'View'; }
  if (prev) prev.hidden = NB_ITEMS.length < 2;
  if (next) next.hidden = NB_ITEMS.length < 2;
  if (rd) rd.hidden = !(A.user && NB_UNREAD > 0);
  nbPlayFx();
}
function stepNotifBar(dir) {
  if (!NB_ITEMS.length) return;
  NB_IDX = (NB_IDX + dir + NB_ITEMS.length) % NB_ITEMS.length;
  renderNotifBar();
}
function renderNotifPop(items, isAuth) {
  var pop = $('notif-pop'); if (!pop) return;
  var head = '<div class="notif-pop-h"><b>' + (isAuth ? 'Notifications' : 'Live Job Alerts') + (NB_UNREAD ? ' <span class="bd i">' + NB_UNREAD + ' new</span>' : '') + '</b>' +
    (isAuth && NB_UNREAD ? '<button class="btn sm" type="button" data-act="readall">Mark all read</button>' : '<button class="notif-x" type="button" data-act="navbell" aria-label="Close">×</button>') + '</div>';
  var body = items.length ? '<div class="notif-pop-list">' + items.slice(0, 6).map(function (it) {
    return '<div class="notif-item' + (it.unread ? ' unread' : '') + '">' + (it.href ? '<a href="' + esc(it.href) + '">' + esc(it.text) + '</a>' : esc(it.text)) + (it.time ? '<div class="mu" style="font-size:11.5px;margin-top:3px">' + esc(it.time) + '</div>' : '') + '</div>';
  }).join('') + '</div>' : '<div class="notif-pop-list"><p class="mu" style="margin:8px 0">No notifications yet.</p></div>';
  var foot = '<div class="notif-pop-f">' + (isAuth
    ? '<a href="#' + A.user.role + '-notifications">All notifications →</a><a href="#' + A.user.role + '-automations">Alert settings</a>'
    : '<a href="#login">Log in for personal alerts →</a><a href="#jobs">Explore jobs</a>') + '</div>';
  pop.innerHTML = head + body + foot;
}
function updateBellBadges() {
  var c = $('nav-bell-cnt');
  if (c) { c.textContent = NB_UNREAD > 99 ? '99+' : String(NB_UNREAD); c.hidden = !(A.user && NB_UNREAD > 0); }
  var ibDot = document.querySelector('.ib i');
  if (ibDot) ibDot.hidden = !(A.user && NB_UNREAD > 0);
}
window.refreshNotifications = function () {
  if (NB_TIMER) { clearInterval(NB_TIMER); NB_TIMER = null; }
  if (A.user) {
    return api('GET', '/api/notifications').then(function (d) {
      NB_UNREAD = d.unread || 0;
      if (NB_LAST_UNREAD > -1 && NB_UNREAD > NB_LAST_UNREAD) playNotifSound();
      NB_LAST_UNREAD = NB_UNREAD;
      NB_ITEMS = (d.notifications || []).map(function (n) {
        return {
          tag: n.isRead ? 'ALERT' : 'NEW (' + NB_UNREAD + ')',
          text: n.text,
          time: ago(n.createdAt),
          unread: !n.isRead,
          href: '#' + A.user.role + '-notifications',
          cta: 'Open',
        };
      });
      NB_IDX = 0;
      updateBellBadges();
      renderNotifBar();
      renderNotifPop(NB_ITEMS, true);
      if (NB_ITEMS.length > 1) NB_TIMER = setInterval(function () { stepNotifBar(1); }, 7000);
    }).catch(function () {});
  }
  NB_UNREAD = 0;
  updateBellBadges();
  return api('GET', '/api/jobs?pageSize=4&sort=newest&all=1').then(function (d) {
    NB_ITEMS = (d.jobs || []).map(function (j) {
      return {
        tag: j.companyVerified ? 'VERIFIED' : 'NEW JOB',
        text: j.title + ' at ' + j.company + ' · ' + j.salary,
        time: j.distanceKm != null ? j.distanceKm + ' km' : '',
        unread: false,
        href: '#job-' + j.id,
        cta: 'View job',
      };
    });
    NB_IDX = 0;
    renderNotifBar();
    renderNotifPop(NB_ITEMS, false);
    if (NB_ITEMS.length > 1) NB_TIMER = setInterval(function () { stepNotifBar(1); }, 7000);
  }).catch(function () { renderNotifBar(); renderNotifPop([], false); });
};
document.addEventListener('click', function (e) {
  var pop = $('notif-pop'), bell = $('nav-bell');
  if (pop && !pop.hidden) {
    if (e.target.closest('#notif-pop a')) { pop.hidden = true; if (bell) bell.setAttribute('aria-expanded', 'false'); }
    else if (!e.target.closest('.notif-wrap') && !e.target.closest('#notif-bar-all')) { pop.hidden = true; if (bell) bell.setAttribute('aria-expanded', 'false'); }
  }
  var dr = $('ai-drawer');
  if (dr && !dr.hidden && e.target.closest('#ai-drawer a')) dr.hidden = true;
});
document.addEventListener('keydown', function (e) {
  if (e.key === 'Escape') {
    if ($('notif-pop')) { $('notif-pop').hidden = true; if ($('nav-bell')) $('nav-bell').setAttribute('aria-expanded', 'false'); }
    if ($('ai-drawer')) $('ai-drawer').hidden = true;
  }
});

/* ---------- dashboards ---------- */
var LIVE = {
  seeker: 'Running today: job alerts (sent the moment a matching job within 25 km goes live) and notifications when an application changes. The AI-assisted options are saved as preferences for upcoming features.',
  employer: 'Running today: notify applicants on status change, auto-close after the deadline and duplicate-listing checks. The AI-assisted options are saved as preferences for upcoming features.',
  admin: 'Running today (platform-wide, on unless every admin turns it off): flag suspicious listings, auto-expire stale listings and escalate repeated reports. Two-step verification is set up under Settings.' };
function autoPage(role, defs) {
  return AS(async function () {
    var m = (await api('GET', '/api/automations')).automations;
    return '<div class="gl c">' + defs.map(function (r) { var dis = r[0] === 'auto_apply'; return '<div class="rule"><div><b>' + r[1] + '</b><p class="mu">' + r[2] + '</p></div><label class="sw"><input type="checkbox"' + (m[r[0]] ? ' checked' : '') + (dis ? ' disabled' : '') + ' data-auto="' + r[0] + '" aria-label="' + r[1] + '"><i></i></label></div>'; }).join('') + '<p class="mu" style="margin-top:12px">' + (LIVE[role] || '') + '</p></div>';
  });
}
function notePage() { return AS(async function () { var d = await api('GET', '/api/notifications'); return (d.unread ? '<p style="margin-bottom:12px"><button class="btn sm" data-act="readall">Mark all as read</button></p>' : '') + LIST(d.notifications.map(function (n) { return (n.isRead ? '' : '<span class="bd i">New</span> ') + esc(n.text) + ' <span class="mu">· ' + ago(n.createdAt) + '</span>'; }), 'No notifications yet.'); }); }
function passwordForm() { return FM('pw', [['Current password', 'current', 'password', '', 'current-password'], ['New password', 'password', 'password', '', 'new-password']], {}, [['Change password']]) + '<button class="btn d" style="margin-top:14px" data-act="delacct" data-confirm="1">Delete account</button>'; }
FORMS.pw = function (d, f) { return api('POST', '/api/auth/change-password', d).then(function (r) { if (r.token) { A.tok = r.token; save(); } f.reset(); toast('Password changed. Other devices were signed out.'); }); };

// seeker
R['seeker-dashboard'][2] = function () { return AS(async function () {
  var d = await api('GET', '/api/seeker/dashboard' + locQS(true));
  var hi = await api('GET', '/api/seeker/employers-hiring' + locQS(true)).catch(function () { return { employers: [] }; });
  return STAT([['Applications', d.stats.applications], ['Saved jobs', d.stats.saved], ['Good matches', d.stats.matches]]) +
    '<div class="gl c" style="margin:14px 0"><h3>Profile completion: ' + d.completion + '%</h3><div class="pb"><i style="width:' + d.completion + '%"></i></div>' + (d.completion < 100 ? '<p class="mu" style="margin-top:8px"><a href="#seeker-profile">Complete your profile</a> to improve match scores.</p>' : '') + '</div>' +
    '<h3>Recommended</h3><div class="g2" style="margin:8px 0 16px">' + (d.recommended.length ? d.recommended.map(function (j) { return JC2(j); }).join('') : '<p class="mu">No recommendations yet. Add skills to your profile.</p>') + '</div>' + HIRING(hi.employers) + '<h3>Recent applications</h3>' +
    (d.applications.length ? T(['Job', 'Company', 'Status'], d.applications.map(function (a) { return [esc(a.title), esc(a.company), B(a.status)]; })) : '<p class="mu">You have not applied to any jobs yet.</p>');
}); };
R['seeker-profile'][2] = function () { return AS(async function () {
  var p = (await api('GET', '/api/seeker/profile')).profile;
  return '<p class="mu" style="margin-bottom:10px">Profile completion: ' + p.completion + '%</p>' + FM('profile', [['Full name', 'name', 'text'], ['Headline', 'headline', 'text', 'e.g. Frontend developer'], ['City', 'city', 'text'], ['State', 'state', 'text'], ['Phone', 'phone', 'tel'], ['Education', 'education', 'text'], ['Skills (comma separated)', 'skills', 'text'], ['Languages', 'languages', 'text'], ['Preferred industries (comma separated)', 'pref_industries', 'text'], ['Experience (years)', 'experience', 'number'], ['Expected salary (₹ / month)', 'expected_salary', 'text'], ['Employment type', 'emp_type', 'select', [''].concat(EMP)], ['Work mode', 'work_mode', 'select', [''].concat(MODES)], ['Latitude (for nearby jobs)', 'lat', 'number'], ['Longitude', 'lng', 'number'], ['Visible in employer candidate search', 'discoverable', 'select', [['1', 'Yes: employers can find my profile'], ['0', 'No: only employers I apply to see it']]], ['Bio', 'bio', 'area', 'Tell employers about yourself']], p, [['Save profile']]) + '<p style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap"><button class="btn sm" data-act="geofill">' + ICON('map') + ' Fill coordinates from my location</button><button class="btn sm" data-act="geolookup">' + ICON('search') + ' Lookup city coordinates</button></p>';
}); };
FORMS.profile = function (d) { return api('PUT', '/api/seeker/profile', d).then(function () { toast('Profile saved. Your match scores were refreshed.'); }); };
R['seeker-resume'][2] = function () { return AS(async function () {
  var p = (await api('GET', '/api/seeker/profile')).profile;
  return '<div class="gl c"><h3>Upload resume (PDF only, up to 2 MB)</h3><p style="margin:8px 0 12px">Your resume is stored privately and shared only with employers you apply to. Skill suggestions require your review before saving.</p>' +
    (p.hasResume ? '<p style="margin-bottom:12px">Current file: <b>' + esc(p.resumeName) + '</b> <button class="btn sm" data-act="dlresume">Download</button> <button class="btn sm pri" data-act="extractskills">' + ICON('sparkle') + ' Suggest skills from resume</button> <button class="btn sm d" data-act="delresume" data-confirm="1">Delete</button></p>' : '<p class="mu" style="margin-bottom:12px">No resume uploaded yet.</p>') +
    '<input type="file" accept="application/pdf" data-resume></div><div id="skill-suggestions" style="margin-top:14px"></div>';
}); };
act('extractskills', function () {
  return api('POST', '/api/seeker/resume/extract').then(function (r) {
    var box = $('skill-suggestions'); if (!box) return;
    if (!r.suggestions.length) { box.innerHTML = '<div class="gl c"><p class="mu">No matching skills detected automatically in this PDF. You can still add skills directly in your Profile.</p></div>'; return; }
    box.innerHTML = '<form class="gl c" data-form="addskills"><h3>Review suggested skills</h3><p class="mu" style="margin-bottom:10px">Select the skills you want to add to your profile:</p><div class="chips">' +
      r.suggestions.map(function (s) { return '<label class="bd' + (s.alreadyAdded ? ' ok' : '') + '" style="cursor:pointer"><input type="checkbox" name="sk" value="' + esc(s.skill) + '"' + (s.alreadyAdded ? ' checked disabled' : ' checked') + '> ' + esc(s.skill) + (s.alreadyAdded ? ' (saved)' : '') + '</label>'; }).join('') +
      '</div><div style="margin-top:14px"><button class="btn pri sm" type="submit">Approve &amp; add to profile</button></div></form>';
  });
});
FORMS.addskills = async function (_d, f) {
  var picked = [].slice.call(f.querySelectorAll('input[name="sk"]:checked:not(:disabled)')).map(function (i) { return i.value; });
  if (!picked.length) { toast('No new skills selected.'); return; }
  var p = (await api('GET', '/api/seeker/profile')).profile;
  var cur = String(p.skills || '').split(/[,;/]+/).map(function (x) { return x.trim(); }).filter(Boolean);
  var seen = new Set(cur.map(function (x) { return x.toLowerCase(); }));
  picked.forEach(function (s) { if (!seen.has(s.toLowerCase())) { cur.push(s); seen.add(s.toLowerCase()); } });
  await api('PUT', '/api/seeker/profile', Object.assign({}, p, { skills: cur.join(', ') }));
  toast('Approved skills added to your profile.');
  render();
};
R['seeker-recommendations'][2] = function () { return AS(async function () {
  var js = (await api('GET', '/api/seeker/recommendations' + locQS(true))).jobs;
  return js.length ? '<div class="g2">' + js.map(function (j) { return '<div class="gl c"><h3><a href="#job-' + j.id + '">' + esc(j.title) + '</a></h3><p>' + esc(j.company) + ' · ' + j.distanceKm + ' km</p><div style="margin-top:8px"><span class="bd ok">Match ' + j.match + '/100</span><p style="margin-top:6px;font-size:13px">Why: ' + j.why.map(esc).join('; ') + '.</p></div></div>'; }).join('') + '</div>' : '<p class="mu">No open jobs to recommend right now.</p>';
}); };
R['seeker-applications'][2] = function () { return AS(async function () {
  var a = (await api('GET', '/api/seeker/applications')).applications;
  return a.length ? T(['Job', 'Company', 'Status', 'Applied', ''], a.map(function (x) { return ['<a href="#job-' + x.jobId + '">' + esc(x.title) + '</a>', esc(x.company), B(x.status), ago(x.appliedAt), ['Selected', 'Rejected', 'Withdrawn'].indexOf(x.status) < 0 ? btn('Withdraw', 'withdraw', x.id, '', ' data-confirm="1"') : '']; })) : '<p class="mu">You have not applied to any jobs yet. <a href="#jobs">Browse jobs</a>.</p>';
}); };
R['seeker-saved-jobs'][2] = function () { return AS(async function () {
  var js = (await api('GET', '/api/seeker/saved')).jobs;
  return js.length ? '<div class="g2">' + js.map(function (j) { return JC2(j, btn('Remove', 'unsave', j.id)); }).join('') + '</div>' : '<p class="mu">No saved jobs yet.</p>';
}); };
var THREAD = null;
function openMessages(appId) { THREAD = appId; var target = A.user.role + '-messages'; if (location.hash === '#' + target) render(); else location.hash = target; }
act('msg', function (el) { openMessages(id(el)); });
act('openthread', function (el) { openMessages(id(el)); });
function msgPage() { return AS(async function () {
  var ts = (await api('GET', '/api/messages/threads')).threads, emp = A.user.role === 'employer';
  var list = ts.length ? ts.map(function (t) {
    return '<a href="#" class="opt" data-act="openthread" data-id="' + t.applicationId + '"><span><b>' + esc(t.other) + '</b> <small class="mu">· ' + esc(t.job) + '</small>' + (t.unread ? ' <span class="bd i">' + t.unread + ' new</span>' : '') + '<br><small class="mu">' + esc(String(t.last || '').slice(0, 70)) + '</small></span><span>›</span></a>';
  }).join('') : '<p class="mu">No conversations yet. ' + (emp ? 'Open Applicants and choose Message to start one.' : 'Employers can message you once you have applied to their jobs.') + '</p>';
  var conv = '<div class="gl c"><p class="mu">Select a conversation.</p></div>';
  if (THREAD) {
    try {
      var d = await api('GET', '/api/messages/threads/' + THREAD);
      var closed = d.thread.status === 'Withdrawn';
      conv = '<div class="gl c"><h3>' + esc(d.thread.other) + ' <small class="mu">· ' + esc(d.thread.job) + '</small></h3><div style="max-height:380px;overflow:auto;margin:10px 0">' + (d.messages.length ? d.messages.map(function (m) {
        return '<div style="display:flex;justify-content:' + (m.mine ? 'flex-end' : 'flex-start') + '"><div style="max-width:85%;margin:4px 0;padding:8px 12px;border-radius:12px;border:1px solid var(--border-strong);background:' + (m.mine ? 'rgba(139,92,246,.28)' : 'rgba(255,255,255,.08)') + '"><div style="white-space:pre-wrap">' + esc(m.body) + '</div><small class="mu">' + ago(m.createdAt) + '</small></div></div>';
      }).join('') : '<p class="mu">No messages yet. Say hello.</p>') + '</div>' + (closed ? '<p class="mu">This application was withdrawn, so the conversation is closed.</p>' : FM('message', [['Message', 'body', 'area', 'Write a message']], {}, [['Send']]).replace('class="gl c f"', 'class="f"')) + '</div>';
    } catch (e) { THREAD = null; }
  }
  return '<div class="g2"><div class="gl c"><h3>Conversations</h3>' + list + '</div><div>' + conv + '</div></div>';
}); }
FORMS.message = function (d, f) { return api('POST', '/api/messages/threads/' + THREAD, { body: d.body }).then(function () { render(); }); };
R['seeker-messages'][2] = msgPage;
R['seeker-notifications'][2] = notePage;
R['seeker-automations'][2] = function () { return autoPage('seeker', [['alerts', 'Daily job alerts for new matches', 'Sent when a published job fits your profile'], ['extract', 'Extract skills from my resume', 'AI suggests, you approve every change'], ['refresh', 'Refresh match scores after profile edits', 'Deterministic and explained'], ['notify_status', 'Notify me when an application changes', 'Status updates for every stage'], ['auto_apply', 'Auto-apply to jobs', 'Not offered. You always confirm applications']]); };
R['seeker-settings'][2] = function () { return '<p class="mu" style="margin-bottom:10px">Signed in as ' + esc(A.user.email) + '</p>' + passwordForm(); };

// employer
function jobTable(jobs) {
  return jobs.length ? T(['Title', 'Status', 'Applicants', 'Actions'], jobs.map(function (j) {
    var a = '';
    if (j.status !== 'Closed' && j.status !== 'Removed') a += btn(j.status === 'Expired' ? 'Repost' : 'Edit', 'editjob', j.id) + ' ';
    if (j.status === 'Published') a += btn('Pause', 'jobact', j.id, '', ' data-v="pause"') + ' ';
    if (j.status === 'Paused') a += btn('Resume', 'jobact', j.id, '', ' data-v="resume"') + ' ';
    if (j.status !== 'Closed' && j.status !== 'Removed') a += btn('Close', 'jobact', j.id, 'd', ' data-v="close" data-confirm="1"');
    return [esc(j.title), B(j.status), j.applicants, a];
  })) : '<p class="mu">You have not created any jobs yet.</p>';
}
R['employer-dashboard'][2] = function () { return AS(async function () {
  var d = await api('GET', '/api/employer/dashboard');
  var sg = await api('GET', '/api/employer/suggestions').catch(function () { return { suggestions: [], radiusKm: null }; });
  return STAT([['Total vacancies', d.stats.total], ['Active jobs', d.stats.active], ['Applicants', d.stats.applicants], ['Shortlisted', d.stats.shortlisted]]) +
    '<p style="margin-bottom:12px">Company verification: ' + B(d.verification) + (d.verification !== 'Verified' ? ' <a href="#employer-verification">Get verified</a> so your jobs publish instantly.' : '') + '</p>' + BARS(d.perDay, 'Applications per day') + SUGG(sg.suggestions, sg.radiusKm) + '<h3 style="margin:16px 0 8px">Recent activity</h3>' + LIST(d.activity.map(function (a) { return esc(a.text) + ' <span class="mu">· ' + ago(a.createdAt) + '</span>'; }), 'No activity yet.');
}); };
R['employer-company'][2] = function () { return AS(async function () {
  var c = (await api('GET', '/api/employer/company')).company;
  return '<p style="margin-bottom:12px">Verification: ' + B(c.verification) + '</p>' + logoBlock(c) + FM('company', [['Company name', 'name', 'text'], ['Industry', 'industry', 'select', Object.keys(IC)], ['Website', 'website', 'url', 'https://'], ['Phone', 'phone', 'tel'], ['Business email', 'email', 'email'], ['Address', 'address', 'text'], ['City', 'city', 'text'], ['Latitude (map position)', 'lat', 'number'], ['Longitude', 'lng', 'number'], ['Description', 'description', 'area', 'About your company']], c, [['Save company']]) + '<p style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap"><button class="btn sm" data-act="geofill">' + ICON('map') + ' Use my current location for the map</button><button class="btn sm" data-act="geolookup">' + ICON('search') + ' Lookup city coordinates</button></p>';
}); };
function logoBlock(c) {
  return '<div class="gl c" style="margin-bottom:14px;display:flex;gap:14px;align-items:center;flex-wrap:wrap">' + (c.hasLogo ? '<img src="/api/companies/' + c.id + '/logo?v=' + Date.now() + '" alt="Company logo" style="width:64px;height:64px;border-radius:14px;object-fit:cover">' : AV(c.name || 'Co')) +
    '<div><b>Company logo</b><p class="mu" style="margin:2px 0 8px">PNG or JPEG, up to 300 KB. Shown on your company page.</p><input type="file" accept="image/png,image/jpeg" data-logo> ' + (c.hasLogo ? btn('Remove', 'dellogo', '0', 'd') : '') + '</div></div>';
}
document.addEventListener('change', function (e) {
  var el = e.target; if (!(el.matches && el.matches('input[data-logo]') && el.files[0])) return;
  var file = el.files[0]; if (file.size > 300 * 1024) { toast('Logo must be 300 KB or smaller.'); el.value = ''; return; }
  readB64(file).then(function (b) { return api('PUT', '/api/employer/logo', { data: b }); }).then(function () { toast('Logo saved.'); render(); }).catch(function (er) { toast(er.message, 'err'); });
});
act('dellogo', function () { return api('DELETE', '/api/employer/logo').then(ok('Logo removed.')); });
FORMS.company = function (d) { return api('PUT', '/api/employer/company', d).then(function () { toast('Company saved.'); }); };
R['employer-jobs'][2] = function () { return '<a class="btn pri" href="#employer-jobs-new" style="margin-bottom:12px">New job</a>' + AS(async function () { return jobTable((await api('GET', '/api/employer/jobs')).jobs); }); };
var JF_FIELDS = function () { return [['Job title', 'title', 'text'], ['Industry', 'industry', 'select', Object.keys(IC)], ['Employment type', 'emp_type', 'select', EMP], ['Work mode', 'work_mode', 'select', MODES], ['Salary min (₹ / month)', 'salary_min', 'number'], ['Salary max (₹ / month)', 'salary_max', 'number'], ['Vacancies', 'vacancies', 'number'], ['Experience (years)', 'experience', 'number'], ['Location', 'location', 'text'], ['Deadline', 'deadline', 'date'], ['Skills (comma separated)', 'skills', 'text'], ['Description', 'description', 'area'], ['Responsibilities', 'responsibilities', 'area'], ['Requirements', 'requirements', 'area']]; };
var JBTNS = [['Submit for publishing', '1'], ['Save draft', '0', '']];
R['employer-jobs-new'][2] = function () {
  EDIT = null;
  return '<div style="margin-bottom:16px">' + FM('jobdraft', [[ICON('sparkle') + ' Draft job post from a short brief (review before submitting)', 'brief', 'area', 'e.g. Hiring a full-time React frontend developer with 2 years experience, hybrid in Patna, salary 25000-40000']], {}, [['Generate draft', null, '']]) + '</div>' +
    FM('job', JF_FIELDS(), { vacancies: 1, experience: 0 }, JBTNS);
};
FORMS.jobdraft = function (d) {
  return api('POST', '/api/employer/jobs/draft', { brief: d.brief }).then(function (r) {
    var f = document.querySelector('form[data-form="job"]'); if (!f || !r.draft) return;
    Object.keys(r.draft).forEach(function (k) {
      var el = f.querySelector('[name="' + k + '"]');
      if (el && r.draft[k] != null && r.draft[k] !== '') el.value = r.draft[k];
    });
    toast('Draft generated. Review and edit any fields before submitting.');
  });
};
R['employer-jobs-edit'][2] = function () {
  if (!EDIT) { setTimeout(function () { location.hash = 'employer-jobs'; }, 0); return '<p class="mu">Choose a job to edit first.</p>'; }
  return AS(async function () { var j = (await api('GET', '/api/employer/jobs/' + EDIT)).job; j.emp_type = j.type; j.work_mode = j.mode; j.salary_min = j.salaryMin; j.salary_max = j.salaryMax; j.skills = (j.skills || []).join(', ');
    return '<p style="margin-bottom:12px">Status: ' + B(j.status) + '</p>' + FM('job', JF_FIELDS(), j, JBTNS); });
};
FORMS.job = function (d) {
  var body = Object.assign({}, d, { publish: d._pub === '1' }); delete body._pub;
  return (EDIT ? api('PUT', '/api/employer/jobs/' + EDIT, body) : api('POST', '/api/employer/jobs', body)).then(function (r) { toast(r.message || (r.status === 'Published' ? 'Job published.' : 'Job saved as ' + r.status.toLowerCase() + '.')); EDIT = null; location.hash = 'employer-jobs'; });
};
R['employer-applicants'][2] = function () { return AS(async function () {
  var a = (await api('GET', '/api/employer/applicants')).applicants;
  if (!a.length) return '<p class="mu">No applicants yet.</p>';
  var opts = ['Submitted', 'Under Review', 'Shortlisted', 'Interview', 'Selected', 'Rejected'];
  return T(['Candidate', 'Job', 'Match', 'Status', 'Resume / contact'], a.map(function (x) { return ['<b>' + esc(x.name) + '</b><br><small class="mu">' + esc(x.headline || '') + '</small>', esc(x.job), x.score, '<select data-status data-id="' + x.id + '">' + opts.map(function (o) { return '<option' + (o === x.status ? ' selected' : '') + '>' + o + '</option>'; }).join('') + '</select>', (x.hasResume ? btn('Download', 'dlapp', x.id) : '<span class="mu">No resume</span>') + ' ' + btn('Message', 'msg', x.id)]; })) + '<p class="mu" style="margin-top:10px">Scores assist decisions; they never auto-reject candidates. Applicants are notified when you change their status.</p>';
}); };
var CAND_F = { q: '', city: '', minExperience: '' };
function renderCandidates(cs) {
  return cs.length ? '<div class="g3">' + cs.map(function (c) { return '<div class="gl c"><h3>' + esc(c.name) + '</h3><p>' + esc(c.headline || '') + '</p><p>Skills: ' + esc(c.skills) + (c.experience ? ' · ' + c.experience + ' yrs' : '') + (c.city ? ' · ' + esc(c.city) : '') + '</p><div style="margin-top:8px">' + (c.shortlisted ? btn('Remove from shortlist', 'shortlist', c.id, '', ' data-v="0"') : btn('Shortlist', 'shortlist', c.id, '', ' data-v="1"')) + '</div></div>'; }).join('') + '</div>' : '<p class="mu">No matching candidate profiles found.</p>';
}
function candQS() {
  var qs = [];
  if (CAND_F.q) qs.push('q=' + encodeURIComponent(CAND_F.q));
  if (CAND_F.city) qs.push('city=' + encodeURIComponent(CAND_F.city));
  if (CAND_F.minExperience !== '') qs.push('minExperience=' + encodeURIComponent(CAND_F.minExperience));
  return qs.length ? '?' + qs.join('&') : '';
}
R['employer-candidates'][2] = function () {
  return '<div style="margin-bottom:14px">' + FM('candfilter', [['Skill, headline or name', 'q', 'text', 'e.g. React'], ['City', 'city', 'text', 'Any city'], ['Min experience (years)', 'minExperience', 'number', '0']], CAND_F, [['Filter']]) + '</div>' +
    '<div id="cand-list">' + AS(async function () { return renderCandidates((await api('GET', '/api/employer/candidates' + candQS())).candidates); }) + '</div>';
};
FORMS.candfilter = function (d) {
  CAND_F = { q: (d.q || '').trim(), city: (d.city || '').trim(), minExperience: (d.minExperience || '').trim() };
  return api('GET', '/api/employer/candidates' + candQS()).then(function (r) { if ($('cand-list')) $('cand-list').innerHTML = renderCandidates(r.candidates); });
};
R['employer-messages'][2] = msgPage;
R['employer-shortlisted'] = ['Employer', 'Shortlisted', function () { return AS(async function () {
  var cs = (await api('GET', '/api/employer/shortlist')).candidates;
  return cs.length ? '<div class="g3">' + cs.map(function (c) { return '<div class="gl c"><h3>' + esc(c.name) + '</h3><p>' + esc(c.headline || '') + '</p><p>Skills: ' + esc(c.skills || '') + (c.experience ? ' · ' + c.experience + ' yrs' : '') + (c.city ? ' · ' + esc(c.city) : '') + '</p><div style="margin-top:8px">' + btn('Remove from shortlist', 'shortlist', c.id, '', ' data-v="0"') + '</div></div>'; }).join('') + '</div>' : '<p class="mu">Nobody is shortlisted yet. Use Shortlist on the Candidates page.</p>';
}); }];
R['employer-analytics'][2] = function () { return AS(async function () {
  var d = await api('GET', '/api/employer/dashboard');
  var sg = await api('GET', '/api/employer/suggestions').catch(function () { return { suggestions: [], radiusKm: null }; });
  return BARS(d.perDay, 'Applications per day') + SUGG(sg.suggestions, sg.radiusKm);
}); };
R['employer-verification'][2] = function () { return AS(async function () {
  var c = (await api('GET', '/api/employer/company')).company;
  return '<p style="margin-bottom:12px">Status: ' + B(c.verification) + ' Verified status is granted only by an admin.</p>' + (c.verification === 'Verified' ? '<p class="mu">Your company is verified. New jobs publish instantly.</p>' : FM('verify', [['Registration number', 'regNumber', 'text'], ['Document (PDF, up to 2 MB)', 'doc', 'file'], ['Notes', 'notes', 'area']], { regNumber: c.regNumber, notes: c.verificationNotes }, [['Submit for verification']]));
}); };
FORMS.verify = async function (d, f) {
  var body = { regNumber: d.regNumber, notes: d.notes }, file = f.querySelector('input[type=file]').files[0];
  if (file) { body.name = file.name; body.data = await readB64(file); }
  await api('POST', '/api/employer/verification', body); toast('Submitted. An admin will review it shortly.'); render();
};
R['employer-automations'][2] = function () { return autoPage('employer', [['draft', 'Draft job descriptions from my brief', 'You review before publishing'], ['rank', 'Rank new applicants by match score', 'Assists you and never auto-rejects'], ['notify_applicants', 'Notify applicants on status change', 'Keeps candidates informed'], ['auto_close', 'Auto-close jobs after the deadline', 'Prevents stale vacancies'], ['dup_check', 'Check for duplicate listings', 'Flags repeats for review']]); };
R['employer-settings'][2] = function () { return '<p class="mu" style="margin-bottom:10px">Signed in as ' + esc(A.user.email) + '</p>' + passwordForm(); };
R['employer-notifications'] = ['Employer', 'Notifications', notePage];

// admin
R['admin-dashboard'][2] = function () { return AS(async function () {
  var s = (await api('GET', '/api/admin/dashboard')).stats;
  return STAT([['Registered users', s.users], ['Active seekers', s.seekers], ['Employers', s.employers], ['Verified companies', s.verified], ['Published vacancies', s.published], ['Applications', s.applications], ['Pending verifications', s.pendingVerifications], ['Jobs awaiting approval', s.pendingJobs], ['Open reports', s.reports]]);
}); };
var USR_F = { q: '', role: '' };
function renderUsers(u) {
  return u.length ? T(['Name', 'Email', 'Role', 'Status', ''], u.map(function (x) { return [esc(x.name), esc(x.email), esc(x.role), B(x.status), x.role === 'admin' ? '' : (x.status === 'Active' ? btn('Suspend', 'userstatus', x.id, 'd', ' data-v="Suspended" data-confirm="1"') : btn('Restore', 'userstatus', x.id, '', ' data-v="Active"'))]; })) : '<p class="mu">No users match those filters.</p>';
}
function userQS() {
  var qs = [];
  if (USR_F.q) qs.push('q=' + encodeURIComponent(USR_F.q));
  if (USR_F.role) qs.push('role=' + encodeURIComponent(USR_F.role));
  return qs.length ? '?' + qs.join('&') : '';
}
R['admin-users'][2] = function () {
  return '<div style="margin-bottom:14px">' + FM('userfilter', [['Name or email', 'q', 'text', 'Search users'], ['Role', 'role', 'select', [['', 'All roles'], ['seeker', 'Seeker'], ['employer', 'Employer'], ['admin', 'Admin']]]], USR_F, [['Filter']]) + '</div>' +
    '<div id="user-list">' + AS(async function () { return renderUsers((await api('GET', '/api/admin/users' + userQS())).users); }) + '</div>';
};
FORMS.userfilter = function (d) {
  USR_F = { q: (d.q || '').trim(), role: d.role || '' };
  return api('GET', '/api/admin/users' + userQS()).then(function (r) { if ($('user-list')) $('user-list').innerHTML = renderUsers(r.users); });
};
R['admin-employers'][2] = function () { return AS(async function () { return T(['Company', 'Industry', 'Owner', 'Verification'], (await api('GET', '/api/admin/employers')).employers.map(function (c) { return [esc(c.name), esc(c.industry || ''), esc(c.email), B(c.verification)]; })); }); };
R['admin-verifications'][2] = function () { return AS(async function () {
  var i = (await api('GET', '/api/admin/verifications')).items;
  return i.length ? T(['Company', 'Reg. number', 'Submitted', 'Actions'], i.map(function (c) { return [esc(c.name), esc(c.regNumber), ago(c.submittedAt), (c.hasDoc ? btn('View PDF', 'verdoc', c.id) + ' ' : '') + btn('Approve', 'verdecision', c.id, '', ' data-v="approve"') + ' ' + btn('Reject', 'verdecision', c.id, 'd', ' data-v="reject" data-confirm="1"')]; })) : '<p class="mu">The verification queue is empty.</p>';
}); };
R['admin-jobs'][2] = function () { return AS(async function () {
  var j = (await api('GET', '/api/admin/jobs')).jobs;
  return T(['Title', 'Company', 'Status', 'Actions'], j.map(function (x) { return [esc(x.title), esc(x.company), B(x.status), (x.status === 'Pending' ? btn('Approve', 'jobdecision', x.id, '', ' data-v="approve"') + ' ' : '') + (x.status !== 'Removed' ? btn('Remove', 'jobdecision', x.id, 'd', ' data-v="remove" data-confirm="1"') : '')]; }));
}); };
R['admin-reports'][2] = function () { return AS(async function () {
  var r = (await api('GET', '/api/admin/reports')).reports;
  return r.length ? T(['Listing', 'Reason', 'Status', ''], r.map(function (x) { return [x.jobId ? '<a href="#job-' + x.jobId + '">' + esc(x.title) + '</a>' : '—', esc(x.reason), B(x.status), x.status === 'Open' ? btn('Resolve', 'resolve', x.id) : '']; })) : '<p class="mu">No reports.</p>';
}); };
R['admin-contacts'] = ['Admin', 'Contacts', function () { return AS(async function () {
  var c = (await api('GET', '/api/admin/contacts')).contacts;
  return c.length ? T(['Received', 'From', 'Message', 'Status', ''], c.map(function (x) { return [ago(x.createdAt), esc(x.name) + '<br><a class="mu" href="mailto:' + esc(x.email) + '">' + esc(x.email) + '</a>', '<span style="white-space:pre-wrap">' + esc(x.message) + '</span>', B(x.status), x.status === 'New' ? btn('Mark handled', 'chandle', x.id) : '']; })) : '<p class="mu">No contact messages yet.</p>';
}); }];
act('chandle', function (el) { return api('POST', '/api/admin/contacts/' + id(el) + '/resolve').then(ok('Marked as handled.')); });
R['admin-categories'][2] = function () { return AS(async function () {
  var c = (await api('GET', '/api/admin/categories')).categories;
  return '<div class="gl c"><div class="g3">' + c.map(function (x) { return '<div>' + esc(x.icon) + ' ' + esc(x.name) + ' ' + B(x.active ? 'Active' : 'Closed') + ' ' + btn(x.active ? 'Disable' : 'Enable', 'cat', x.name, '', ' data-v="' + (x.active ? 0 : 1) + '"') + '</div>'; }).join('') + '</div></div><div style="margin-top:14px">' + FM('cat', [['New category name', 'name', 'text'], ['Icon (emoji)', 'icon', 'text', '💼']], {}, [['Add category']]) + '</div>';
}); };
FORMS.cat = function (d) { return api('POST', '/api/admin/categories', d).then(loadCategories).then(function () { toast('Category added.'); render(); }); };
R['admin-analytics'][2] = function () { return AS(async function () { return BARS((await api('GET', '/api/admin/analytics')).perDay, 'Applications per day (platform)'); }); };
R['admin-audit-logs'][2] = function () { return AS(async function () { var l = (await api('GET', '/api/admin/audit')).logs; return T(['Time', 'Actor', 'Action'], l.map(function (x) { return [ago(x.createdAt), esc(x.actor), esc(x.action)]; })); }); };
R['admin-automations'][2] = function () { return autoPage('admin', [['flag', 'Flag suspicious listings', 'Fee requests are flagged automatically today'], ['prioritise', 'Prioritise the verification queue', 'Oldest first'], ['expire', 'Auto-expire stale listings', 'Keeps the map trustworthy'], ['escalate', 'Escalate repeated reports', 'Surfaces repeat offenders'], ['mfa', 'Remind me to use two-step verification', 'Enforced by the server in production; set it up under Settings']]); };
var MFA_NEW = null;
act('mfasetup', function () { return api('POST', '/api/auth/mfa/setup').then(function (r) { MFA_NEW = r; render(); }); });
FORMS.mfaenable = function (d) { return api('POST', '/api/auth/mfa/enable', { code: d.code }).then(function () { MFA_NEW = null; toast('Two-step verification is on.'); render(); }); };
FORMS.mfadisable = function (d) { return api('POST', '/api/auth/mfa/disable', { password: d.password, code: d.code }).then(function () { toast('Two-step verification turned off.'); render(); }); };
function mfaBlock() { return AS(async function () {
  var m = await api('GET', '/api/auth/mfa');
  if (m.enabled) return '<div class="gl c"><h3>Two-step verification <span class="bd ok">On</span></h3><p class="mu" style="margin:6px 0 10px">Logging in needs a 6-digit code from your authenticator app.</p>' + (m.required ? '<p class="mu">It is mandatory on this deployment and cannot be turned off.</p>' : FM('mfadisable', [['Password', 'password', 'password', '', 'current-password'], ['Authenticator code', 'code', 'text']], {}, [['Turn off', null, 'd']]).replace('class="gl c f"', 'class="f"')) + '</div>';
  if (MFA_NEW) return '<div class="gl c"><h3>Finish setting up</h3><p style="margin:6px 0">In Google Authenticator, Authy or similar, add an account manually with this key (time-based):</p><p class="mono" style="font-size:16px;letter-spacing:.08em;word-break:break-all;margin:8px 0"><b>' + esc(MFA_NEW.secret) + '</b></p><details class="mu" style="margin-bottom:10px"><summary>Setup link for apps that accept one</summary><p style="word-break:break-all;font-size:12px">' + esc(MFA_NEW.otpauth) + '</p></details>' + FM('mfaenable', [['Enter the 6-digit code to confirm', 'code', 'text']], {}, [['Turn on']]).replace('class="gl c f"', 'class="f"') + '</div>';
  return '<div class="gl c"><h3>Two-step verification <span class="bd">Off</span></h3><p class="mu" style="margin:6px 0 10px">' + (m.required ? 'Required: admin tools stay locked until you turn this on.' : 'Strongly recommended for admin accounts.') + '</p><button class="btn pri" data-act="mfasetup">Set up</button></div>';
}); }
function integrationsBlock() { return AS(async function () {
  var ig = await api('GET', '/api/admin/integrations');
  return '<div class="gl c"><h3>API Integrations (Google Maps &amp; Resend Email)</h3>' +
    '<p style="margin:6px 0 12px"><span class="bd ' + (ig.googleMapsSet ? 'ok' : 'w') + '">Google Maps API: ' + (ig.googleMapsSet ? 'Configured (' + esc(ig.googleMapsHint) + ')' : 'Not set · using free street map') + '</span> ' +
    '<span class="bd ' + (ig.resendSet ? 'ok' : 'w') + '">Resend Email API: ' + (ig.resendSet ? 'Configured (' + esc(ig.resendHint) + ')' : 'Not set · logging emails locally') + '</span></p>' +
    FM('integrations', [
      ['Google Maps API Key (leave blank to keep current)', 'googleMapsKey', 'password', ig.googleMapsSet ? 'Saved (' + ig.googleMapsHint + ')' : 'AIza...'],
      ['Resend Email API Key (leave blank to keep current)', 'resendApiKey', 'password', ig.resendSet ? 'Saved (' + ig.resendHint + ')' : 're_...'],
      ['Sender Email (MAIL_FROM)', 'mailFrom', 'text', 'EMPLOY <onboarding@resend.dev>'],
    ], { mailFrom: ig.mailFrom }, [['Save API keys']]).replace('class="gl c f"', 'class="f"') +
    '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px"><button class="btn sm" data-act="testemail">Send test email</button>' +
    (ig.googleMapsSet ? '<button class="btn sm d" data-act="cleargmap" data-confirm="1">Clear Google Maps key</button>' : '') +
    (ig.resendSet ? '<button class="btn sm d" data-act="clearresend" data-confirm="1">Clear Resend key</button>' : '') + '</div></div>';
}); }
FORMS.integrations = async function (d) {
  await api('PUT', '/api/admin/integrations', d);
  try { CFG = await api('GET', '/api/config'); } catch (e) {}
  toast('API integrations saved.'); render();
};
act('testemail', function () { return api('POST', '/api/admin/integrations/test-email', {}).then(function (r) { toast('Test email ' + r.status + ' to ' + r.to + '.'); }); });
act('cleargmap', function () { return api('PUT', '/api/admin/integrations', { clearGoogleMaps: true }).then(async function () { try { CFG = await api('GET', '/api/config'); } catch (e) {} toast('Google Maps key cleared.'); render(); }); });
act('clearresend', function () { return api('PUT', '/api/admin/integrations', { clearResend: true }).then(function () { toast('Resend key cleared.'); render(); }); });
R['admin-settings'][2] = function () { return mfaBlock() + '<div style="margin-top:18px">' + integrationsBlock() + '</div><div style="margin-top:18px">' + AS(async function () {
  var w = (await api('GET', '/api/admin/settings')).weights;
  return '<p class="mu" style="margin-bottom:10px">Match score weights. They are normalised, so only the ratios matter.</p>' + FM('weights', [['Skills (%)', 'skills', 'number'], ['Experience (%)', 'experience', 'number'], ['Distance (%)', 'distance', 'number'], ['Preferred industry (%)', 'industry', 'number'], ['Employment type (%)', 'type', 'number']], w, [['Save settings']]);
}) + '</div>'; };
FORMS.weights = function (d) { return api('PUT', '/api/admin/settings', d).then(function () { toast('Matching weights saved.'); }); };
R['admin-notifications'] = ['Admin', 'Notifications', notePage];
function placeAfter(after, key) { // keep the workspace sidebar in a sensible order
  var ks = Object.keys(R).filter(function (k) { return k !== key; }), at = ks.indexOf(after), o = {};
  ks.splice(at + 1, 0, key); ks.forEach(function (k) { o[k] = R[k]; }); Object.keys(R).forEach(function (k) { delete R[k]; }); ks.forEach(function (k) { R[k] = o[k]; });
}
placeAfter('employer-candidates', 'employer-shortlisted'); placeAfter('admin-reports', 'admin-contacts');
['employer-notifications', 'admin-notifications', 'employer-shortlisted', 'admin-contacts'].forEach(function (k) { if (NAV.indexOf(k) < 0) NAV.push(k); });

/* ---------- lifecycle ---------- */
document.addEventListener('input', function (e) {
  if (!e.target.matches || !e.target.matches('input.sr')) return;
  var q = e.target.value.trim().toLowerCase();
  [].forEach.call($('app').querySelectorAll('.tw tbody tr, .g2 > .gl, .g3 > .gl'), function (el) {
    el.hidden = !!q && el.textContent.toLowerCase().indexOf(q) < 0;
  });
});
document.addEventListener('change', function (e) {
  var el = e.target;
  if (el.matches && el.matches('input[data-auto-preview]')) {
    el.checked = !el.checked;
    toast('Log in as ' + el.getAttribute('data-auto-preview') + ' to save these settings.');
  }
});
function sectionByTitle(title) {
  var hs = document.querySelectorAll('section.s h2');
  for (var i = 0; i < hs.length; i++) if (hs[i].textContent.trim() === title) return hs[i].closest('section.s');
  return null;
}

/* ---------- first-visit onboarding: "what kind of job are you looking for?" ---------- */
var ONBOARD_DESC = {
  IT: 'Developer, QA, support and IT infrastructure roles.',
  Hospitality: 'Hotels, front desk, housekeeping and guest services.',
  'Food Services': 'Restaurants, cafes, kitchen and delivery roles.',
  Retail: 'Store staff, sales associates and retail management.',
  Healthcare: 'Clinics, hospitals, nursing and care support roles.',
  Logistics: 'Warehousing, delivery, drivers and supply chain.',
  'Customer Support': 'Helpdesk, call centre and client service roles.',
  Construction: 'Site work, skilled trades and project crews.',
  Education: 'Teaching, tutoring and school/college support roles.',
  'Banking and Finance': 'Banks, NBFCs, accounting and finance roles.'
};
var ONBOARD_PICK = '';
function showOnboard() {
  if (document.querySelector('.onboard-ov')) return;
  var cards = Object.keys(IC).map(function (k, i) {
    return '<button type="button" class="onboard-card-item" data-act="onboardpick" data-v="' + k + '" style="--i:' + i + '"><div class="onboard-card-top"><span class="onboard-ic" aria-hidden="true">' + catIcon(k) + '</span><span class="onboard-radio" aria-hidden="true"></span></div><h3>' + catName(k) + '</h3><p>' + (UI_LANG === 'hi' ? tt('catd_' + k) : ONBOARD_DESC[k]) + '</p><span class="onboard-link">' + tt('onbBrowse').replace('{cat}', catName(k)) + '</span></button>';
  }).join('');
  var curTheme = document.documentElement.getAttribute('data-theme') || 'dark';
  var html = '<div class="onboard-ov" role="dialog" aria-modal="true" aria-label="Choose a job category"><div class="onboard-card">'
    + '<button class="onboard-close" type="button" data-act="onboardskip" aria-label="Close (optional)">' + ICON('x') + '</button>'
    + '<div class="onboard-head"><span class="logo">EMPLOY</span><span class="onboard-pill">' + tt('onbPill') + '</span><span class="ui-lang" role="group" aria-label="Site language / भाषा"><button type="button" data-ui-lang="en" aria-pressed="false" title="English">EN</button><button type="button" data-ui-lang="hi" aria-pressed="false" title="हिन्दी">हिं</button></span>'
    + '<button class="btn sm" type="button" data-act="toggletheme" aria-label="Toggle theme">' + ICON(curTheme === 'light' ? 'sun' : 'moon') + '</button></div>'
    + '<h2>' + tt('onbTitle') + '</h2><p class="mu">' + tt('onbSub') + '</p>'
    + '<div class="onboard-grid">' + cards + '</div>'
    + '<div class="onboard-foot"><button class="btn onboard-skip" type="button" data-act="onboardskip">' + esc(tt('onbSkip')) + '</button><button class="btn pri onboard-cta" type="button" data-act="onboardgo" disabled>' + tt('onbCta') + '</button></div>'
    + '</div></div>';
  document.body.insertAdjacentHTML('beforeend', html);
  applyThemeIcon();
  applyStaticI18n();
}
window.onUiLang = function () {
  if (!document.querySelector('.onboard-ov')) return;
  hideOnboard();
  ONBOARD_PICK = '';
  showOnboard();
};
function hideOnboard() {
  var ov = document.querySelector('.onboard-ov');
  if (ov) ov.remove();
}
act('onboardpick', function (el) {
  sfxClick();
  ONBOARD_PICK = el.getAttribute('data-v');
  [].forEach.call(document.querySelectorAll('.onboard-card-item'), function (b) { b.classList.toggle('sel', b === el); });
  var cta = document.querySelector('.onboard-cta');
  if (cta) { cta.disabled = false; cta.textContent = tt('onbCtaPick').replace('{cat}', catName(ONBOARD_PICK)); }
});
/* closing the picker is remembered for this browser session, so it does not come back on every visit to the home page */
function onboardSettled() {
  try { return !!(localStorage.getItem('employ_job_category_chosen') || sessionStorage.getItem('employ_onboard_skipped')); } catch (e) { return true; }
}
act('onboardskip', function () {
  try { sessionStorage.setItem('employ_onboard_skipped', '1'); } catch (e) {}
  hideOnboard();
});
/* phone header: the menu button opens the links, language, theme and account controls */
function setNavMenu(open) {
  var n = document.querySelector('nav.top'), b = $('nav-menu');
  if (!n || !b) return;
  n.classList.toggle('open', !!open);
  b.setAttribute('aria-expanded', open ? 'true' : 'false');
  b.setAttribute('aria-label', TL(open ? 'Close menu' : 'Open menu'));
}
act('navmenu', function () {
  var n = document.querySelector('nav.top');
  setNavMenu(!(n && n.classList.contains('open')));
});
window.addEventListener('hashchange', function () { setNavMenu(false); });
document.addEventListener('keydown', function (e) { if (e.key === 'Escape') setNavMenu(false); });
document.addEventListener('click', function (e) {
  var n = document.querySelector('nav.top');
  if (!n || !n.classList.contains('open')) return;
  var t = e.target;
  /* the dimmed area (the nav's own ::after), anywhere outside, a destination or the bell */
  if (t === n || !n.contains(t) || (t.closest && t.closest('.links a, #auth a, #auth button, #nav-bell, .logo'))) setNavMenu(false);
});
/* jobs page (phones/tablets): show or hide the filter form above the list */
act('jobfilters', function (el) {
  var d = $('disc'); if (!d) return;
  var open = d.className === 'disc l' && d.getAttribute('data-filters') === 'open';
  d.className = 'disc l';
  if (open) d.removeAttribute('data-filters'); else d.setAttribute('data-filters', 'open');
  el.setAttribute('aria-expanded', open ? 'false' : 'true');
});
act('onboardgo', function () {
  if (!ONBOARD_PICK) return;
  try { localStorage.setItem('employ_job_category_chosen', '1'); } catch (e) {}
  SEARCH = { q: '', location: '', industry: ONBOARD_PICK };
  hideOnboard();
  location.hash = 'jobs';
});
window.afterRender = function (h) {
  updateAuth();
  var sb = document.querySelector('.sb');
  if (sb && A.user) sb.insertAdjacentHTML('beforeend', '<a href="#" data-act="logout">Log out</a>');
  refreshNotifications();
  hideUnsupportedVoiceUi();
  [].forEach.call(document.querySelectorAll('[data-act="voicetoggle"]'), function (b) {
    b.setAttribute('aria-pressed', VOICE.on ? 'true' : 'false');
    b.innerHTML = ICON(VOICE.on ? 'volume' : 'mute');
  });
  [].forEach.call(document.querySelectorAll('.lg-opt'), function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-v') === VOICE.lang ? 'true' : 'false'); });
  /* first render of a page load: ask on any entry page (deep links, #jobs, ...), not only on home */
  if (!window.__onbChecked) {
    window.__onbChecked = true;
    if (!onboardSettled()) showOnboard();
  }
  if (h === 'home') {
    if (!onboardSettled()) showOnboard();
    var activeRoleBtn = document.querySelector('.role-tabs button.pri');
    if (activeRoleBtn) positionRoleThumb(activeRoleBtn);
    var pill = document.querySelector('.pill2');
    if (pill && pill.lastChild) pill.lastChild.textContent = tt('heroBadge');
    var indSec = sectionByTitle(tt('secIndustriesTitle'));
    if (indSec) [].forEach.call(indSec.querySelectorAll('.gl p'), function (p) { p.textContent = tt('indExplore'); });
    api('GET', '/api/stats').then(function (s) {
      var bs = document.querySelectorAll('.hs b'), sm = document.querySelectorAll('.hs small');
      function countTo(el, target, suffix) {
        if (!el) return;
        var t = +target || 0, n = 0, step = Math.max(1, Math.ceil(t / 12));
        if (t <= 0 || matchMedia('(prefers-reduced-motion:reduce)').matches) { el.textContent = t + (suffix || ''); return; }
        var iv = setInterval(function () {
          n = Math.min(t, n + step);
          el.textContent = n + (suffix || '');
          if (n >= t) clearInterval(iv);
        }, 28);
      }
      if (bs[0]) { countTo(bs[0], s.vacancies, ''); sm[0].textContent = tt('statOpen'); }
      if (bs[1]) { countTo(bs[1], s.employers, ''); sm[1].textContent = tt('statVerified'); }
      if (bs[2] && s.radius) { bs[2].textContent = s.radius + ' km'; }
    }).catch(function () {});
    api('GET', '/api/jobs?pageSize=3&sort=newest&all=1').then(function (d) {
      var top = document.querySelector('.sh-top span'), list = document.querySelector('.sh-list'), shMap = document.querySelector('.sh-map');
      if (top) top.textContent = 'employ.in/jobs · live map';
      if (shMap) {
        var c0 = LOC || CFG.defaultCenter || { lat: 26.8010, lng: 84.5037 };
        var shW = shMap.clientWidth || 420, shH = shMap.clientHeight || 170, shZ = 11;
        renderTileLayer(shMap, 'sh-tiles', c0.lat, c0.lng, shZ, shW, shH);
        shMap.style.cursor = 'pointer';
        shMap.title = 'Open interactive job map';
        shMap.onclick = function () { location.hash = 'jobs'; };
        if (d.jobs.length) {
          [].forEach.call(shMap.querySelectorAll('b'), function (b) { b.remove(); });
          var cw0 = latLngToWorld(c0.lat, c0.lng, shZ);
          d.jobs.slice(0, 3).forEach(function (j) {
            if (j.lat == null || j.lng == null) return;
            var jw = latLngToWorld(j.lat, j.lng, shZ), b = document.createElement('b');
            b.style.left = Math.max(12, Math.min(shW - 12, shW / 2 + (jw.x - cw0.x))) + 'px';
            b.style.top = Math.max(12, Math.min(shH - 12, shH / 2 + (jw.y - cw0.y))) + 'px';
            b.title = j.title + ' · ' + j.company;
            shMap.appendChild(b);
          });
        }
      }
      if (list && d.jobs.length) {
        list.innerHTML = d.jobs.slice(0, 3).map(function (j) {
          return '<div>' + AV(j.company || 'Co') + '<p><b><a href="#job-' + j.id + '">' + esc(j.title) + '</a></b><small>' + esc(j.company) + (j.distanceKm != null ? ' · ' + j.distanceKm + ' km' : '') + '</small></p>' + (j.match != null ? '<em>' + j.match + '</em>' : '<em>' + esc(TL(j.type || 'Open')) + '</em>') + '</div>';
        }).join('');
      }
      var sec = sectionByTitle(tt('secFeaturedTitle'));
      if (sec) {
        var sub = sec.querySelector('h2 + p.mu'), grid = sec.querySelector('.g3');
        if (sub) sub.textContent = tt('secFeaturedSub');
        if (grid) grid.innerHTML = d.jobs.length ? d.jobs.slice(0, 3).map(function (j) { return JC2(j); }).join('') : '<p class="mu">'+TL('No published vacancies right now.')+'</p>';
      }
    }).catch(function () {});
    api('GET', '/api/companies').then(function (d) {
      var sec = sectionByTitle(tt('secEmployersTitle'));
      if (sec) {
        var sub = sec.querySelector('h2 + p.mu'), grid = sec.querySelector('.g3');
        if (sub) sub.textContent = tt('secEmployersSub');
        if (grid) grid.innerHTML = d.companies.length ? d.companies.slice(0, 3).map(function (c) {
          return '<a class="gl c" href="#company-' + c.id + '"><h3>' + esc(c.name) + '</h3><p>' + esc(catName(c.industry || '')) + ' ' + B(c.verification) + '</p></a>';
        }).join('') : '<p class="mu">'+TL('No employers registered yet.')+'</p>';
      }
    }).catch(function () {});
  }
  if (h === 'automation') {
    var b = document.querySelector('#app > .bd.i'), chatP = document.querySelector('#ac') && document.querySelector('#ac').previousElementSibling;
    if (b) b.textContent = 'Live search over published vacancies';
    if (chatP) chatP.textContent = 'Ask for jobs by skill and distance. It only returns real published vacancies.';
    var rs = $('s-automation-rules');
    if (rs) {
      var cols = rs.querySelectorAll('.g3 > div'), roles = ['seeker', 'employer', 'admin'];
      var sub = rs.querySelector('h2 + p.mu');
      if (sub) sub.textContent = A.user ? 'Your role settings below save directly to your account.' : 'Log in to save automation settings for your account.';
      [].forEach.call(cols, function (col, idx) {
        var role = roles[idx], card = col.querySelector('.gl.c');
        if (!card) return;
        if (A.user && A.user.role === role && R[role + '-automations']) {
          card.outerHTML = R[role + '-automations'][2]();
        } else {
          var badge = card.querySelector('.bd.i');
          if (badge) badge.textContent = 'Log in as ' + role + ' to save';
          [].forEach.call(card.querySelectorAll('input[data-onchange]'), function (inp) {
            inp.removeAttribute('data-onchange');
            inp.setAttribute('data-auto-preview', role);
          });
        }
      });
    }
  }
};
(async function boot() {
  if ('serviceWorker' in navigator && navigator.serviceWorker.getRegistrations) {
    navigator.serviceWorker.getRegistrations().then(function (rs) {
      rs.forEach(function (r) { r.unregister().catch(function () {}); });
    }).catch(function () {});
  }
  try { CFG = await api('GET', '/api/config'); } catch (e) {}
  await loadCategories();
  if (A.tok) { try { A.user = (await api('GET', '/api/me')).user; save(); } catch (e) {} }
  updateAuth(); render();
  if (A.user) startNotifPoll();
})();
})();
