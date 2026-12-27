import test from 'node:test';
import assert from 'node:assert/strict';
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

test('iOS beta signup invites via App Store Connect, writes D1, and sends clean welcome + admin emails', async () => {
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

  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.status, 'invited');
  assert.equal(data.iosInviteStatus, 'invited');
  assert.equal(data.slotsRemaining, 49);
  assert.deepEqual(invited, ['runner@example.com']);

  // Verify user welcome email + admin notification email
  assert.equal(emails.length, 2);
  const userEmail = emails.find((e) => e.to === 'runner@example.com');
  const adminEmail = emails.find((e) => e.to === 'alex@bresca.ai');
  assert.ok(userEmail);
  assert.ok(adminEmail);
  assert.doesNotMatch(userEmail.text, /[—–-]/, 'user email must not contain dashes');

  // Verify DB rows
  const signup = await d1.prepare('SELECT * FROM mobile_beta_signups WHERE email = ?').bind('runner@example.com').first();
  assert.equal(signup.status, 'invited');
  assert.equal(signup.ios_tester_id, 'tester_123');
  assert.equal(signup.watch_brand, 'garmin');
  assert.equal(signup.country, 'ES');

  const lead = await d1.prepare('SELECT email FROM leads WHERE email = ?').bind('runner@example.com').first();
  assert.equal(lead.email, 'runner@example.com');
});

test('enforces BETA_IOS_SLOT_CAP and switches new iOS signups to waitlisted', async () => {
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
  assert.equal(firstData.status, 'invited');
  assert.equal(firstData.slotsRemaining, 0);

  const second = await handleBetaSignup(makeRequest({ email: 'second@example.com', platform: 'ios' }, { ip: '198.51.100.2' }), env, deps);
  const secondData = await second.json();
  assert.equal(secondData.status, 'waitlisted');
  assert.equal(secondData.iosInviteStatus, 'waitlisted');
  assert.equal(inviteCalls, 1);
});

test('respects BETA_AUTO_INVITE_ENABLED=false pause switch', async () => {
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
  assert.equal(data.status, 'waitlisted');
  assert.equal(inviteCalls, 0);
});

test('Android signup records waitlisted without calling App Store Connect', async () => {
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
  assert.equal(data.status, 'waitlisted');
  assert.equal(data.androidStatus, 'waitlisted');
  assert.equal(inviteCalls, 0);
});

test('rejects disposable emails and ignores honeypot submissions', async () => {
  const { d1 } = localDb();
  const env = configuredEnv(d1, { BETA_NOTIFY_EMAIL: 'off' });

  const bad = await handleBetaSignup(makeRequest({ email: 'bot@mailinator.com', platform: 'ios' }), env);
  assert.equal(bad.status, 400);

  const bot = await handleBetaSignup(makeRequest({ email: 'real@example.com', platform: 'ios', website: 'https://spam.example' }), env);
  assert.equal(bot.status, 200);
  const count = await d1.prepare('SELECT COUNT(*) AS count FROM mobile_beta_signups').first();
  assert.equal(count.count, 0);
});

test('GET /api/beta-stats requires valid bearer token and returns full visibility', async () => {
  const { d1 } = localDb();
  const env = configuredEnv(d1, { BETA_NOTIFY_EMAIL: 'off' });
  const deps = {
    inviteTestFlightTester: async () => ({ outcome: 'invited', testerId: 'tester_99' }),
    sendEmail: async () => ({ provider: 'cloudflare', messageId: 'ok' }),
  };

  await handleBetaSignup(makeRequest({ email: 'a@example.com', platform: 'ios', watchBrand: 'garmin' }), env, deps);
  await handleBetaSignup(makeRequest({ email: 'b@example.com', platform: 'android', watchBrand: 'suunto' }), env, deps);

  const unauth = await handleBetaStats(new Request('https://trailreplay.com/api/beta-stats'), env);
  assert.equal(unauth.status, 401);

  const authed = await handleBetaStats(
    new Request('https://trailreplay.com/api/beta-stats', {
      headers: { Authorization: 'Bearer super-secret-admin-token' },
    }),
    env,
  );
  assert.equal(authed.status, 200);
  const stats = await authed.json();
  assert.equal(stats.totals.all, 2);
  assert.equal(stats.totals.iosInvited, 1);
  assert.equal(stats.totals.androidInterested, 1);
  assert.equal(stats.iosSlotCap, 50);
  assert.equal(stats.iosSlotsRemaining, 49);
  assert.equal(stats.recent.length, 2);
});
