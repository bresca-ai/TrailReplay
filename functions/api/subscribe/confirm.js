// GET /api/subscribe/confirm?t=<token> — completes double opt-in.
//
// Until this runs, a lead has only *asked* to be subscribed. Nothing may be
// mailed to them: the marketable list is defined as rows with
// marketing_confirmed_at set and marketing_unsubscribed_at null.

import { methodNotAllowed, requireLeadsDb } from '../../../functions-lib/http.js';
import { hashToken } from '../../../functions-lib/tokens.js';
import { renderNoticePage } from '../../../functions-lib/emailTemplates.js';

export async function onRequest({ request, env }) {
  if (request.method !== 'GET') return methodNotAllowed('GET');
  const notConfigured = requireLeadsDb(env);
  if (notConfigured) return notConfigured;

  const token = new URL(request.url).searchParams.get('t');
  if (!token) {
    return renderNoticePage({
      title: 'Link not valid',
      message: 'This confirmation link is incomplete. Try the link in your email again.',
      status: 400,
    });
  }

  // Looked up by hash rather than compared row by row: the token carries 256
  // bits of entropy, so an indexed exact match is both safe and O(1).
  const tokenHash = await hashToken(token);
  const lead = await env.LEADS_DB
    .prepare('SELECT email, marketing_confirmed_at FROM leads WHERE confirm_token_hash = ?')
    .bind(tokenHash)
    .first();

  const invalidLink = () => renderNoticePage({
    title: 'Link not valid',
    message: 'This confirmation link has already been used or is no longer valid.',
    status: 404,
  });
  if (!lead) return invalidLink();

  if (lead.marketing_confirmed_at) {
    return renderNoticePage({
      title: 'Already confirmed',
      message: 'You are on the list. We will email you when the phone app is ready.',
    });
  }

  // Unsubscribe, token replacement, and a second click can all race the read.
  // Only an explicit new opt-in can clear an unsubscribe.
  const result = await env.LEADS_DB
    .prepare(`
      UPDATE leads
      SET marketing_confirmed_at = ?, confirm_token_hash = NULL
      WHERE email = ? AND confirm_token_hash = ?
        AND marketing_unsubscribed_at IS NULL AND marketing_confirmed_at IS NULL
    `)
    .bind(new Date().toISOString(), lead.email, tokenHash)
    .run();
  if (result.meta.changes !== 1) return invalidLink();

  return renderNoticePage({
    title: 'You are on the list',
    message: 'Thanks — we will let you know the moment the TrailReplay phone app is ready.',
  });
}
