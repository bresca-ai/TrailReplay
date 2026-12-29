// GET /api/beta-stats — Protected admin summary of mobile beta signups.
// Requires Authorization: Bearer <BETA_ADMIN_TOKEN>.

import { isAppStoreConnectConfigured } from '../../functions-lib/appStoreConnect.js';
import { errorResponse, json, methodNotAllowed, requireLeadsDb } from '../../functions-lib/http.js';
import { isAutoInviteEnabled, parseSlotCap } from './beta-signup.js';

async function sha256Bytes(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(value)));
  return new Uint8Array(digest);
}

async function timingSafeEquals(a, b) {
  const [hashA, hashB] = await Promise.all([sha256Bytes(a), sha256Bytes(b)]);
  let diff = 0;
  for (let i = 0; i < hashA.length; i += 1) {
    diff |= hashA[i] ^ hashB[i];
  }
  return diff === 0;
}

export async function handleBetaStats(request, env) {
  const dbError = requireLeadsDb(env);
  if (dbError) return dbError;

  const expected = typeof env.BETA_ADMIN_TOKEN === 'string' ? env.BETA_ADMIN_TOKEN.trim() : '';
  if (!expected) {
    return errorResponse('not_configured', 'Admin token is not configured', 503);
  }

  const auth = request.headers.get('Authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
  if (!match || !(await timingSafeEquals(match[1], expected))) {
    return errorResponse('unauthorized', 'Invalid or missing bearer token', 401);
  }

  const [totalsRow, byPlatformRes, byStatusRes, byWatchRes, recentRes, feedbackTotalsRow, feedbackByPrefRes, recentFeedbackRes] = await Promise.all([
    env.LEADS_DB.prepare(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN ios_invite_status IN ('invited', 'already_invited') THEN 1 ELSE 0 END) AS ios_invited,
         SUM(CASE WHEN android_status IS NOT NULL THEN 1 ELSE 0 END) AS android_interested
       FROM mobile_beta_signups`,
    ).first(),
    env.LEADS_DB.prepare(
      'SELECT platform, COUNT(*) AS count FROM mobile_beta_signups GROUP BY platform ORDER BY count DESC',
    ).all(),
    env.LEADS_DB.prepare(
      'SELECT status, COUNT(*) AS count FROM mobile_beta_signups GROUP BY status ORDER BY count DESC',
    ).all(),
    env.LEADS_DB.prepare(
      "SELECT COALESCE(watch_brand, 'unspecified') AS watch_brand, COUNT(*) AS count FROM mobile_beta_signups GROUP BY watch_brand ORDER BY count DESC",
    ).all(),
    env.LEADS_DB.prepare(
      `SELECT email, platform, watch_brand, country, locale, status,
              ios_invite_status, ios_tester_id, ios_invited_at, android_status,
              source, campaign, error, created_at
       FROM mobile_beta_signups
       ORDER BY created_at DESC
       LIMIT 100`,
    ).all(),
    env.LEADS_DB.prepare('SELECT COUNT(*) AS total FROM beta_feedback').first(),
    env.LEADS_DB.prepare(
      "SELECT COALESCE(v2_preference, 'unrated') AS v2_preference, COUNT(*) AS count FROM beta_feedback GROUP BY v2_preference ORDER BY count DESC",
    ).all(),
    env.LEADS_DB.prepare(
      `SELECT id, email, v2_preference, feedback, source_tab, country, locale, source, campaign, created_at
       FROM beta_feedback
       ORDER BY created_at DESC
       LIMIT 50`,
    ).all(),
  ]);

  const slotCap = parseSlotCap(env.BETA_IOS_SLOT_CAP);
  const iosInvited = Number(totalsRow?.ios_invited ?? 0);

  return json({
    autoInviteEnabled: isAutoInviteEnabled(env),
    appStoreConnectConfigured: isAppStoreConnectConfigured(env),
    iosSlotCap: Number.isFinite(slotCap) ? slotCap : null,
    iosSlotsUsed: iosInvited,
    iosSlotsRemaining: Number.isFinite(slotCap) ? Math.max(0, slotCap - iosInvited) : null,
    totals: {
      all: Number(totalsRow?.total ?? 0),
      iosInvited,
      androidInterested: Number(totalsRow?.android_interested ?? 0),
    },
    byPlatform: byPlatformRes.results ?? [],
    byStatus: byStatusRes.results ?? [],
    byWatchBrand: byWatchRes.results ?? [],
    recent: recentRes.results ?? [],
    v2Feedback: {
      total: Number(feedbackTotalsRow?.total ?? 0),
      byPreference: feedbackByPrefRes.results ?? [],
      recent: recentFeedbackRes.results ?? [],
    },
  });
}

export async function onRequest(context) {
  if (context.request.method !== 'GET') {
    return methodNotAllowed('GET');
  }
  return handleBetaStats(context.request, context.env);
}
