// POST /api/beta-signup — Mobile App Beta signup + automated iOS TestFlight invite.
//
// Controls (Cloudflare Pages env vars / secrets):
// - BETA_AUTO_INVITE_ENABLED: 'true' (default) or 'false' to pause auto-invites
// - BETA_IOS_SLOT_CAP: integer (default 50); '0' or 'unlimited' disables cap
// - BETA_NOTIFY_EMAIL: email address for signup alerts (default 'alex@bresca.ai', 'off' disables)
// - ASC_ISSUER_ID, ASC_KEY_ID, ASC_PRIVATE_KEY, ASC_BETA_GROUP_ID: Apple TestFlight API

import { inviteTestFlightTester, isAppStoreConnectConfigured } from '../../functions-lib/appStoreConnect.js';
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

const ALLOWED_PLATFORMS = new Set(['ios', 'android', 'both']);
const ALLOWED_WATCH_BRANDS = new Set(['garmin', 'suunto', 'apple_watch', 'coros', 'other', 'none']);
const MAX_SIGNUPS_PER_IP_PER_DAY = 5;
const DEFAULT_IOS_SLOT_CAP = 50;
const DEFAULT_NOTIFY_EMAIL = 'alex@bresca.ai';

export function parseSlotCap(value) {
  if (value === undefined || value === null || value === '') return DEFAULT_IOS_SLOT_CAP;
  const raw = String(value).trim().toLowerCase();
  if (raw === '0' || raw === 'unlimited' || raw === 'none') return Infinity;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_IOS_SLOT_CAP;
}

export function isAutoInviteEnabled(env) {
  const raw = String(env?.BETA_AUTO_INVITE_ENABLED ?? 'true').trim().toLowerCase();
  return raw !== 'false' && raw !== '0' && raw !== 'off';
}

function buildWelcomeEmail({ platform, iosInviteStatus }) {
  const invitedOnIos = iosInviteStatus === 'invited' || iosInviteStatus === 'already_invited';

  if (invitedOnIos && platform === 'both') {
    const subject = 'Your TrailReplay iOS beta invite is on the way';
    const text = [
      'Hi there,',
      '',
      'Thanks for joining the TrailReplay mobile app beta!',
      '',
      'Apple TestFlight has just been triggered for your email address. Look for an invite email from TestFlight in the next few minutes, install Apple TestFlight from the App Store if you do not have it yet, and open the invite to download TrailReplay.',
      '',
      'You are also on the priority list for the Android closed beta, and we will email you as soon as Google Play opens.',
      '',
      'Just reply to this email anytime if you hit any issue or want to share feedback.',
      '',
      'Alex',
      'TrailReplay',
    ].join('\n');
    const html = text.split('\n\n').map((p) => `<p>${p.replace(/\n/g, '<br>')}</p>`).join('');
    return { subject, text, html };
  }

  if (invitedOnIos) {
    const subject = 'Your TrailReplay iOS beta invite is on the way';
    const text = [
      'Hi there,',
      '',
      'Thanks for joining the TrailReplay iOS beta!',
      '',
      'Apple TestFlight has just been triggered for your email address. Look for an invite email from TestFlight in the next few minutes, install Apple TestFlight from the App Store if you do not have it yet, and open the invite to download TrailReplay.',
      '',
      'Just reply to this email anytime if you hit any issue or want to share feedback.',
      '',
      'Alex',
      'TrailReplay',
    ].join('\n');
    const html = text.split('\n\n').map((p) => `<p>${p.replace(/\n/g, '<br>')}</p>`).join('');
    return { subject, text, html };
  }

  if (platform === 'android') {
    const subject = 'You are on the TrailReplay Android beta list';
    const text = [
      'Hi there,',
      '',
      'Thanks for signing up for the TrailReplay Android beta!',
      '',
      'We are finalizing Google Play closed testing access right now. Your email is saved on our priority list and we will send your Android beta invite link as soon as it opens.',
      '',
      'Just reply to this email anytime if you have questions or want to tell us what watch or activities you want to replay.',
      '',
      'Alex',
      'TrailReplay',
    ].join('\n');
    const html = text.split('\n\n').map((p) => `<p>${p.replace(/\n/g, '<br>')}</p>`).join('');
    return { subject, text, html };
  }

  const subject = 'You are on the TrailReplay mobile beta list';
  const text = [
    'Hi there,',
    '',
    'Thanks for signing up for the TrailReplay mobile app beta!',
    '',
    'Your email is saved on our beta list and we will send your TestFlight invite as soon as the next batch of spots opens.',
    '',
    'Just reply to this email anytime if you have questions or feedback.',
    '',
    'Alex',
    'TrailReplay',
  ].join('\n');
  const html = text.split('\n\n').map((p) => `<p>${p.replace(/\n/g, '<br>')}</p>`).join('');
  return { subject, text, html };
}

function buildAdminAlertEmail({ email, platform, watchBrand, country, status, iosInviteStatus, invitedCount, slotCap }) {
  const capLabel = Number.isFinite(slotCap) ? `${invitedCount}/${slotCap}` : `${invitedCount}/unlimited`;
  const subject = `[TrailReplay Beta] New ${platform.toUpperCase()} signup (${status})`;
  const text = [
    'New mobile beta signup on trailreplay.com:',
    '',
    `Email: ${email}`,
    `Platform: ${platform}`,
    `Watch: ${watchBrand || 'not specified'}`,
    `Country: ${country || 'unknown'}`,
    `Status: ${status}`,
    `iOS invite: ${iosInviteStatus || 'n/a'}`,
    `iOS invited slots: ${capLabel}`,
  ].join('\n');
  const html = `<pre style="font-family:monospace;font-size:13px">${text}</pre>`;
  return { subject, text, html };
}

export async function handleBetaSignup(request, env, deps = {}) {
  const inviteTester = deps.inviteTestFlightTester || inviteTestFlightTester;
  const deliverEmail = deps.sendEmail || sendEmail;

  const dbError = requireLeadsDb(env);
  if (dbError) return dbError;

  const body = await readJsonBody(request);
  if (!body) {
    return errorResponse('invalid_json', 'Send a JSON body', 400);
  }

  // Honeypot anti-spam field: bots fill hidden fields; return 200 silently.
  if (typeof body.website === 'string' && body.website.trim().length > 0) {
    return json({ ok: true, status: 'waitlisted', iosInviteStatus: null, androidStatus: null }, 200);
  }

  const email = normalizeEmail(body.email);
  if (!email) {
    return errorResponse('invalid_email', 'Enter a valid email address', 400);
  }
  if (isDisposableEmail(email)) {
    return errorResponse('disposable_email', 'Please use a permanent email address', 400);
  }

  const platform = typeof body.platform === 'string' ? body.platform.trim().toLowerCase() : '';
  if (!ALLOWED_PLATFORMS.has(platform)) {
    return errorResponse('invalid_platform', 'Choose ios, android, or both', 400);
  }

  const rawWatch = typeof body.watchBrand === 'string' ? body.watchBrand.trim().toLowerCase() : null;
  const watchBrand = rawWatch && ALLOWED_WATCH_BRANDS.has(rawWatch) ? rawWatch : null;
  const optionalFeedback = typeof body.feedback === 'string' ? body.feedback.trim().slice(0, 5000) : '';
  const locale = normalizeLocale(body.locale);
  const attribution = normalizeLeadAttribution(body.attribution);
  const touch = attribution?.lastTouch || attribution?.firstTouch || null;
  const clientIp = getClientIp(request);
  const country = getCountry(request);
  const now = nowIso();

  // Check if this email already signed up.
  const existing = await env.LEADS_DB.prepare(
    'SELECT email, platform, status, ios_invite_status, ios_tester_id, ios_invited_at, android_status FROM mobile_beta_signups WHERE email = ?',
  ).bind(email).first();

  // Per-IP rolling 24h rate limit (only for brand-new signups).
  if (!existing && clientIp) {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const recent = await env.LEADS_DB.prepare(
      'SELECT COUNT(*) AS count FROM mobile_beta_signups WHERE client_ip = ? AND created_at >= ?',
    ).bind(clientIp, since).first();
    if ((recent?.count ?? 0) >= MAX_SIGNUPS_PER_IP_PER_DAY) {
      return errorResponse('rate_limited', 'Too many beta requests from this network. Try again tomorrow.', 429);
    }
  }

  const wantsIos = platform === 'ios' || platform === 'both';
  const wantsAndroid = platform === 'android' || platform === 'both';

  const countRow = await env.LEADS_DB.prepare(
    "SELECT COUNT(*) AS count FROM mobile_beta_signups WHERE ios_invite_status IN ('invited', 'already_invited')",
  ).first();
  let invitedCount = Number(countRow?.count ?? 0);
  const slotCap = parseSlotCap(env.BETA_IOS_SLOT_CAP);
  const autoInvite = isAutoInviteEnabled(env);

  let iosInviteStatus = existing?.ios_invite_status ?? null;
  let iosTesterId = existing?.ios_tester_id ?? null;
  let iosInvitedAt = existing?.ios_invited_at ?? null;
  let androidStatus = wantsAndroid ? (existing?.android_status || 'waitlisted') : (existing?.android_status ?? null);
  let errorDetail = null;

  const alreadyInvitedIos = iosInviteStatus === 'invited' || iosInviteStatus === 'already_invited';

  if (wantsIos && !alreadyInvitedIos) {
    if (!autoInvite) {
      iosInviteStatus = 'waitlisted';
    } else if (invitedCount >= slotCap) {
      iosInviteStatus = 'waitlisted';
    } else if (!isAppStoreConnectConfigured(env)) {
      iosInviteStatus = 'not_configured';
    } else {
      try {
        const result = await inviteTester(env, { email });
        iosInviteStatus = result.outcome;
        iosTesterId = result.testerId ?? null;
        if (result.outcome === 'invited' || result.outcome === 'already_invited') {
          iosInvitedAt = now;
          invitedCount += 1;
        }
      } catch (err) {
        iosInviteStatus = 'failed';
        errorDetail = err instanceof Error ? err.message.slice(0, 400) : String(err).slice(0, 400);
      }
    }
  }

  const effectivePlatform = existing
    ? (existing.platform === platform ? platform : 'both')
    : platform;

  const status = (iosInviteStatus === 'invited' || iosInviteStatus === 'already_invited')
    ? 'invited'
    : 'waitlisted';

  await env.LEADS_DB.prepare(
    `INSERT INTO mobile_beta_signups (
       email, platform, watch_brand, locale, country, status,
       ios_invite_status, ios_tester_id, ios_invited_at, android_status,
       source, medium, campaign, referrer_host, landing_page,
       client_ip, error, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(email) DO UPDATE SET
       platform = excluded.platform,
       watch_brand = COALESCE(excluded.watch_brand, mobile_beta_signups.watch_brand),
       locale = COALESCE(excluded.locale, mobile_beta_signups.locale),
       country = COALESCE(excluded.country, mobile_beta_signups.country),
       status = excluded.status,
       ios_invite_status = COALESCE(excluded.ios_invite_status, mobile_beta_signups.ios_invite_status),
       ios_tester_id = COALESCE(excluded.ios_tester_id, mobile_beta_signups.ios_tester_id),
       ios_invited_at = COALESCE(excluded.ios_invited_at, mobile_beta_signups.ios_invited_at),
       android_status = COALESCE(excluded.android_status, mobile_beta_signups.android_status),
       error = excluded.error,
       updated_at = excluded.updated_at`,
  ).bind(
    email,
    effectivePlatform,
    watchBrand,
    locale,
    country,
    status,
    iosInviteStatus,
    iosTesterId,
    iosInvitedAt,
    androidStatus,
    touch?.source ?? null,
    touch?.medium ?? null,
    touch?.campaign ?? null,
    touch?.referrerHost ?? null,
    touch?.landingPage ?? null,
    clientIp,
    errorDetail,
    now,
    now,
  ).run();

  // Also ensure the email exists in the durable leads table.
  await env.LEADS_DB.prepare(
    `INSERT INTO leads (
       email, created_at, locale, country,
       first_touch_source, first_touch_medium, first_touch_campaign,
       first_touch_referrer_host, first_touch_landing_page,
       last_touch_source, last_touch_medium, last_touch_campaign,
       last_touch_referrer_host, last_touch_landing_page
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(email) DO NOTHING`,
  ).bind(
    email,
    now,
    locale,
    country,
    attribution?.firstTouch?.source ?? null,
    attribution?.firstTouch?.medium ?? null,
    attribution?.firstTouch?.campaign ?? null,
    attribution?.firstTouch?.referrerHost ?? null,
    attribution?.firstTouch?.landingPage ?? null,
    attribution?.lastTouch?.source ?? null,
    attribution?.lastTouch?.medium ?? null,
    attribution?.lastTouch?.campaign ?? null,
    attribution?.lastTouch?.referrerHost ?? null,
    attribution?.lastTouch?.landingPage ?? null,
  ).run();

  if (optionalFeedback) {
    await env.LEADS_DB.prepare(
      `INSERT INTO beta_feedback (
         id, email, v2_preference, feedback, source_tab,
         locale, country, source, campaign, client_ip, created_at
       ) VALUES (?, ?, NULL, ?, 'mobile_beta', ?, ?, ?, ?, ?, ?)`,
    ).bind(
      crypto.randomUUID(),
      email,
      optionalFeedback,
      locale,
      country,
      touch?.source ?? null,
      touch?.campaign ?? null,
      clientIp,
      now,
    ).run();
  }

  // Send welcome email to new signups (or newly invited users), best-effort.
  const shouldEmailUser = !existing || (!alreadyInvitedIos && (iosInviteStatus === 'invited' || iosInviteStatus === 'already_invited'));
  if (shouldEmailUser) {
    try {
      const welcome = buildWelcomeEmail({ platform: effectivePlatform, iosInviteStatus });
      await deliverEmail(env, { to: email, ...welcome });
    } catch {
      // Never fail signup if transactional email delivery has a transient error.
    }
  }

  // Send admin notification email for new signups, best-effort.
  const notifyTo = String(env.BETA_NOTIFY_EMAIL ?? DEFAULT_NOTIFY_EMAIL).trim();
  if (!existing && notifyTo && notifyTo.toLowerCase() !== 'off') {
    try {
      const alert = buildAdminAlertEmail({
        email,
        platform: effectivePlatform,
        watchBrand,
        country,
        status,
        iosInviteStatus,
        invitedCount,
        slotCap,
      });
      await deliverEmail(env, { to: notifyTo, ...alert });
    } catch {
      // Best-effort admin alert.
    }
  }

  const slotsRemaining = Number.isFinite(slotCap) ? Math.max(0, slotCap - invitedCount) : null;

  return json({
    ok: true,
    alreadySignedUp: Boolean(existing),
    status,
    platform: effectivePlatform,
    iosInviteStatus,
    androidStatus,
    slotsRemaining,
  }, 200);
}

export async function onRequest(context) {
  if (context.request.method !== 'POST') {
    return methodNotAllowed('POST');
  }
  return handleBetaSignup(context.request, context.env);
}
