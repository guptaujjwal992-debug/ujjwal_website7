'use strict';
/**
 * Outgoing email. Production: set RESEND_API_KEY (+ MAIL_FROM) and mail goes out through Resend's HTTP API.
 * Development (no key): the message is printed to the server console so flows like password reset can be tried locally.
 * `exports.transport` can be replaced (the tests do this) to capture messages.
 */
const FROM = () => process.env.MAIL_FROM || 'EMPLOY <onboarding@resend.dev>';

async function resend({ to, subject, text }) {
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + process.env.RESEND_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: FROM(), to: [to], subject, text }),
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw new Error(`Resend responded ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return { status: 'sent' };
}
async function consoleTransport({ to, subject, text }) {
  if (process.env.NODE_ENV !== 'production') console.log(`[mail:dev] to=${to} subject="${subject}"\n${text}\n`);
  return { status: 'logged' };
}
exports.transport = null;
exports.send = (m) => (exports.transport || (process.env.RESEND_API_KEY ? resend : consoleTransport))(m);
