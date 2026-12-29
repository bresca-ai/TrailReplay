// POST /api/beta-feedback — Website v2 comparison rating + detailed feedback.
//
// Stores rich user feedback in `beta_feedback` (trailreplay-leads D1) and
// optionally alerts BETA_NOTIFY_EMAIL (default 'alex@bresca.ai').

import { sendEmail } from '../../functions-lib/email.js';
import {
  errorResponse,
  getClientIp,
  getCountry,
  json,
  methodNotAllowed,
  nowIso,
  readJsonBody,
  requireLeadsDb,
} from '../../functions-lib/http.js';
import {
  isDisposableEmail,
  normalizeEmail,
  normalizeLeadAttribution,
  normalizeLocale,
} from '../../functions-lib/validation.js';

const ALLOWED_PREFERENCES = new Set(['much_more', 'more', 'same', 'less']);
const MAX_FEEDBACK_LENGTH = 5000;
const MAX_SUBMISSIONS_PER_IP_PER_DAY = 10;
const DEFAULT_NOTIFY_EMAIL = 'alex@bresca.ai';

const PREFERENCE_LABELS = {
  much_more: 'Likes v2 much more',
  more: 'Likes v2 a bit more',
  same: 'About the same',
  less: 'Likes v2 less',
};

function buildFeedbackAlertEmail({ email, v2Preference, feedback, country, locale }) {
  const prefLabel = v2Preference ? (PREFERENCE_LABELS[v2Preference] || v2Preference) : 'Not rated';
  const subject = `[TrailReplay v2 Feedback] ${prefLabel}`;
  const text = [
    'New Website v2 feedback from trailreplay.com:',
    '',
    `Preference: ${prefLabel}`,
    `Email: ${email || 'anonymous'}`,
    `Country: ${country || 'unknown'}`,
    `Locale: ${locale || 'unknown'}`,
    '',
    'Feedback:',
    feedback || '(no written comment)',
  ].join('\n');
  const escaped = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const html = `<pre style="font-family:monospace;font-size:13px;white-space:pre-wrap">${escaped}</pre>`;
  return { subject, text, html };
}

export async function handleBetaFeedback(request, env, deps = {}) {
  const deliverEmail = deps.sendEmail || sendEmail;

  const dbError = requireLeadsDb(env);
  if (dbError) return dbError;

  const body = await readJsonBody(request);
  if (!body) {
    return errorResponse('invalid_json', 'Send a JSON body', 400);
  }

  // Honeypot anti-spam field.
  if (typeof body.website === 'string' && body.website.trim().length > 0) {
    return json({ ok: true, id: 'ignored' }, 200);
  }

  const rawPref = typeof body.v2Preference === 'string' ? body.v2Preference.trim().toLowerCase() : '';
  const v2Preference = rawPref ? (ALLOWED_PREFERENCES.has(rawPref) ? rawPref : null) : null;
  if (rawPref && !v2Preference) {
    return errorResponse('invalid_preference', 'Invalid v2 preference value', 400);
  }

  const feedback = typeof body.feedback === 'string' ? body.feedback.trim().slice(0, MAX_FEEDBACK_LENGTH) : '';
  if (!v2Preference && !feedback) {
    return errorResponse('empty_feedback', 'Choose a rating or write your feedback before submitting', 400);
  }

  let email = null;
  if (typeof body.email === 'string' && body.email.trim().length > 0) {
    email = normalizeEmail(body.email);
    if (!email) {
      return errorResponse('invalid_email', 'Enter a valid email address', 400);
    }
    if (isDisposableEmail(email)) {
      return errorResponse('disposable_email', 'Please use a permanent email address', 400);
    }
  }

  const clientIp = getClientIp(request);
  if (clientIp) {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const recent = await env.LEADS_DB.prepare(
      'SELECT COUNT(*) AS count FROM beta_feedback WHERE client_ip = ? AND created_at >= ?',
    ).bind(clientIp, since).first();
    if ((recent?.count ?? 0) >= MAX_SUBMISSIONS_PER_IP_PER_DAY) {
      return errorResponse('rate_limited', 'Too many feedback submissions from this network. Try again tomorrow.', 429);
    }
  }

  const locale = normalizeLocale(body.locale);
  const country = getCountry(request);
  const attribution = normalizeLeadAttribution(body.attribution);
  const touch = attribution?.lastTouch || attribution?.firstTouch || null;
  const id = crypto.randomUUID();
  const now = nowIso();

  await env.LEADS_DB.prepare(
    `INSERT INTO beta_feedback (
       id, email, v2_preference, feedback, source_tab,
       locale, country, source, campaign, client_ip, created_at
     ) VALUES (?, ?, ?, ?, 'v2_feedback', ?, ?, ?, ?, ?, ?)`,
  ).bind(
    id,
    email,
    v2Preference,
    feedback,
    locale,
    country,
    touch?.source ?? null,
    touch?.campaign ?? null,
    clientIp,
    now,
  ).run();

  const notifyTo = String(env.BETA_NOTIFY_EMAIL ?? DEFAULT_NOTIFY_EMAIL).trim();
  if (notifyTo && notifyTo.toLowerCase() !== 'off') {
    try {
      const alert = buildFeedbackAlertEmail({ email, v2Preference, feedback, country, locale });
      await deliverEmail(env, { to: notifyTo, ...alert });
    } catch {
      // Best-effort admin alert.
    }
  }

  return json({ ok: true, id, v2Preference }, 200);
}

export async function onRequest(context) {
  if (context.request.method !== 'POST') {
    return methodNotAllowed('POST');
  }
  return handleBetaFeedback(context.request, context.env);
}
