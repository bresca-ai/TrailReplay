import { describe, expect, it } from 'vitest';
import { handleBetaFeedback } from '../functions/api/beta-feedback.js';
import { handleBetaSignup } from '../functions/api/beta-signup.js';
import { handleBetaStats } from '../functions/api/beta-stats.js';
import { localDb } from './localDb.test-helper.js';

function makeRequest(body, { ip = '198.51.100.10', country = 'ES' } = {}) {
  return new Request('https://trailreplay.com/api/beta-signup', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'CF-Connecting-IP': ip,
      'CF-IPCountry': country,
    },
    body: JSON.stringify(body),
  });
}

function configuredEnv(d1, overrides = {}) {
  return {
    LEADS_DB: d1,
    ASC_ISSUER_ID: 'issuer-id',
    ASC_KEY_ID: 'KEY1234567',
    ASC_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\nfake\n-----END PRIVATE KEY-----',
    ASC_BETA_GROUP_ID: 'group-id',
    BETA_IOS_SLOT_CAP: '50',
    BETA_AUTO_INVITE_ENABLED: 'true',
    BETA_NOTIFY_EMAIL: 'alex@bresca.ai',
    BETA_ADMIN_TOKEN: 'super-secret-admin-token',
    ...overrides,
  };
}

describe('mobile beta signup and stats API', () => {
  it('invites iOS signups via App Store Connect, writes D1, and sends clean welcome + admin emails', async () => {
    const { d1 } = localDb();
    const invited = [];
    const emails = [];

    const env = configuredEnv(d1);
    const res = await handleBetaSignup(
      makeRequest({
        email: 'Runner@Example.com',
        platform: 'ios',
        watchBrand: 'garmin',
        locale: 'en',
      }),
      env,
      {
        inviteTestFlightTester: async (_env, payload) => {
          invited.push(payload.email);
          return { outcome: 'invited', testerId: 'tester_123' };
        },
        sendEmail: async (_env, msg) => {
          emails.push(msg);
          return { provider: 'cloudflare', messageId: 'msg_1' };
        },
      },
    );

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.ok).toBe(true);
    expect(data.status).toBe('invited');
    expect(data.iosInviteStatus).toBe('invited');
    expect(data.slotsRemaining).toBe(49);
    expect(invited).toEqual(['runner@example.com']);

    expect(emails).toHaveLength(2);
    const userEmail = emails.find((e) => e.to === 'runner@example.com');
    const adminEmail = emails.find((e) => e.to === 'alex@bresca.ai');
    expect(userEmail).toBeTruthy();
    expect(adminEmail).toBeTruthy();
    expect(userEmail.text).not.toMatch(/[—–-]/);

    const signup = await d1.prepare('SELECT * FROM mobile_beta_signups WHERE email = ?').bind('runner@example.com').first();
    expect(signup.status).toBe('invited');
    expect(signup.ios_tester_id).toBe('tester_123');
    expect(signup.watch_brand).toBe('garmin');
    expect(signup.country).toBe('ES');

    const lead = await d1.prepare('SELECT email FROM leads WHERE email = ?').bind('runner@example.com').first();
    expect(lead.email).toBe('runner@example.com');
  });

  it('enforces BETA_IOS_SLOT_CAP and switches new iOS signups to waitlisted', async () => {
    const { d1 } = localDb();
    let inviteCalls = 0;
    const env = configuredEnv(d1, { BETA_IOS_SLOT_CAP: '1', BETA_NOTIFY_EMAIL: 'off' });
    const deps = {
      inviteTestFlightTester: async () => {
        inviteCalls += 1;
        return { outcome: 'invited', testerId: `tester_${inviteCalls}` };
      },
      sendEmail: async () => ({ provider: 'cloudflare', messageId: 'ok' }),
    };

    const first = await handleBetaSignup(makeRequest({ email: 'first@example.com', platform: 'ios' }, { ip: '198.51.100.1' }), env, deps);
    const firstData = await first.json();
    expect(firstData.status).toBe('invited');
    expect(firstData.slotsRemaining).toBe(0);

    const second = await handleBetaSignup(makeRequest({ email: 'second@example.com', platform: 'ios' }, { ip: '198.51.100.2' }), env, deps);
    const secondData = await second.json();
    expect(secondData.status).toBe('waitlisted');
    expect(secondData.iosInviteStatus).toBe('waitlisted');
    expect(inviteCalls).toBe(1);
  });

  it('respects BETA_AUTO_INVITE_ENABLED=false pause switch', async () => {
    const { d1 } = localDb();
    let inviteCalls = 0;
    const env = configuredEnv(d1, { BETA_AUTO_INVITE_ENABLED: 'false', BETA_NOTIFY_EMAIL: 'off' });

    const res = await handleBetaSignup(
      makeRequest({ email: 'paused@example.com', platform: 'ios' }),
      env,
      {
        inviteTestFlightTester: async () => {
          inviteCalls += 1;
          return { outcome: 'invited', testerId: 'should-not-run' };
        },
        sendEmail: async () => ({ provider: 'cloudflare', messageId: 'ok' }),
      },
    );
    const data = await res.json();
    expect(data.status).toBe('waitlisted');
    expect(inviteCalls).toBe(0);
  });

  it('records Android signup as waitlisted without calling App Store Connect', async () => {
    const { d1 } = localDb();
    let inviteCalls = 0;
    const env = configuredEnv(d1, { BETA_NOTIFY_EMAIL: 'off' });

    const res = await handleBetaSignup(
      makeRequest({ email: 'android@example.com', platform: 'android', watchBrand: 'suunto' }),
      env,
      {
        inviteTestFlightTester: async () => {
          inviteCalls += 1;
          return { outcome: 'invited', testerId: 'nope' };
        },
        sendEmail: async () => ({ provider: 'cloudflare', messageId: 'ok' }),
      },
    );
    const data = await res.json();
    expect(data.status).toBe('waitlisted');
    expect(data.androidStatus).toBe('waitlisted');
    expect(inviteCalls).toBe(0);
  });

  it('rejects disposable emails and ignores honeypot submissions', async () => {
    const { d1 } = localDb();
    const env = configuredEnv(d1, { BETA_NOTIFY_EMAIL: 'off' });

    const bad = await handleBetaSignup(makeRequest({ email: 'bot@mailinator.com', platform: 'ios' }), env);
    expect(bad.status).toBe(400);

    const bot = await handleBetaSignup(makeRequest({ email: 'real@example.com', platform: 'ios', website: 'https://spam.example' }), env);
    expect(bot.status).toBe(200);
    const count = await d1.prepare('SELECT COUNT(*) AS count FROM mobile_beta_signups').first();
    expect(count.count).toBe(0);
  });

  it('requires valid bearer token on GET /api/beta-stats and returns full visibility', async () => {
    const { d1 } = localDb();
    const env = configuredEnv(d1, { BETA_NOTIFY_EMAIL: 'off' });
    const deps = {
      inviteTestFlightTester: async () => ({ outcome: 'invited', testerId: 'tester_99' }),
      sendEmail: async () => ({ provider: 'cloudflare', messageId: 'ok' }),
    };

    await handleBetaSignup(makeRequest({ email: 'a@example.com', platform: 'ios', watchBrand: 'garmin' }), env, deps);
    await handleBetaSignup(makeRequest({ email: 'b@example.com', platform: 'android', watchBrand: 'suunto' }), env, deps);

    const unauth = await handleBetaStats(new Request('https://trailreplay.com/api/beta-stats'), env);
    expect(unauth.status).toBe(401);

    const authed = await handleBetaStats(
      new Request('https://trailreplay.com/api/beta-stats', {
        headers: { Authorization: 'Bearer super-secret-admin-token' },
      }),
      env,
    );
    expect(authed.status).toBe(200);
    const stats = await authed.json();
    expect(stats.totals.all).toBe(2);
    expect(stats.totals.iosInvited).toBe(1);
    expect(stats.totals.androidInterested).toBe(1);
    expect(stats.iosSlotCap).toBe(50);
    expect(stats.iosSlotsRemaining).toBe(49);
    expect(stats.recent).toHaveLength(2);
    expect(stats.v2Feedback.total).toBe(0);
  });

  it('stores Website v2 preference and long-form feedback via POST /api/beta-feedback and exposes it in /api/beta-stats', async () => {
    const { d1 } = localDb();
    const emails = [];
    const env = configuredEnv(d1);

    const res = await handleBetaFeedback(
      new Request('https://trailreplay.com/api/beta-feedback', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '198.51.100.77',
          'CF-IPCountry': 'BR',
        },
        body: JSON.stringify({
          v2Preference: 'much_more',
          feedback: 'Love the new 3D terrain speed and watch sync! One thing I miss is keyboard shortcuts for camera transitions.',
          email: 'tester@example.com',
          locale: 'pt',
        }),
      }),
      env,
      {
        sendEmail: async (_env, msg) => {
          emails.push(msg);
          return { provider: 'cloudflare', messageId: 'fb_1' };
        },
      },
    );

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.ok).toBe(true);
    expect(data.v2Preference).toBe('much_more');
    expect(emails).toHaveLength(1);
    expect(emails[0].to).toBe('alex@bresca.ai');

    const emptyRes = await handleBetaFeedback(
      new Request('https://trailreplay.com/api/beta-feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ feedback: '   ' }),
      }),
      env,
    );
    expect(emptyRes.status).toBe(400);

    const statsRes = await handleBetaStats(
      new Request('https://trailreplay.com/api/beta-stats', {
        headers: { Authorization: 'Bearer super-secret-admin-token' },
      }),
      env,
    );
    const stats = await statsRes.json();
    expect(stats.v2Feedback.total).toBe(1);
    expect(stats.v2Feedback.recent[0].v2_preference).toBe('much_more');
    expect(stats.v2Feedback.recent[0].email).toBe('tester@example.com');
  });
});
