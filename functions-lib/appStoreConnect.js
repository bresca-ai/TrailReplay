// Minimal, zero-dependency App Store Connect API client for Cloudflare Workers.
// Uses Web Crypto ES256 (P-256) JWT signing to invite individual beta testers
// into a specific TestFlight External Group via POST /v1/betaTesters.

const ASC_API_BASE = 'https://api.appstoreconnect.apple.com/v1';

export function isAppStoreConnectConfigured(env) {
  return Boolean(
    env?.ASC_ISSUER_ID
    && env?.ASC_KEY_ID
    && env?.ASC_PRIVATE_KEY
    && env?.ASC_BETA_GROUP_ID,
  );
}

function base64UrlEncode(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = '';
  for (let i = 0; i < arr.length; i += 1) {
    binary += String.fromCharCode(arr[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function pemToPkcs8Bytes(pem) {
  const normalized = String(pem).replace(/\\n/g, '\n');
  const body = normalized
    .replace(/-----BEGIN [A-Z ]+-----/g, '')
    .replace(/-----END [A-Z ]+-----/g, '')
    .replace(/\s+/g, '');
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function createAppStoreConnectJwt(env, nowSeconds = Math.floor(Date.now() / 1000)) {
  const header = { alg: 'ES256', kid: String(env.ASC_KEY_ID).trim(), typ: 'JWT' };
  const payload = {
    iss: String(env.ASC_ISSUER_ID).trim(),
    iat: nowSeconds,
    exp: nowSeconds + 300,
    aud: 'appstoreconnect-v1',
  };

  const encoder = new TextEncoder();
  const headerB64 = base64UrlEncode(encoder.encode(JSON.stringify(header)));
  const payloadB64 = base64UrlEncode(encoder.encode(JSON.stringify(payload)));
  const signingInput = `${headerB64}.${payloadB64}`;

  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToPkcs8Bytes(env.ASC_PRIVATE_KEY),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );

  // Web Crypto returns IEEE P1363 raw (r || s) 64-byte signature, which is
  // exactly the format required by RFC 7515 JWS ES256.
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    encoder.encode(signingInput),
  );

  return `${signingInput}.${base64UrlEncode(new Uint8Array(signature))}`;
}

async function ascRequest(token, path, options = {}, fetchImpl = fetch) {
  const response = await fetchImpl(`${ASC_API_BASE}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(options.headers || {}),
    },
  });
  const body = await response.json().catch(() => null);
  return { response, body };
}

/**
 * Adds a tester email to the configured TestFlight External Group.
 * Apple automatically sends the personal TestFlight invite email when a tester
 * is added to a group with an approved beta build.
 */
export async function inviteTestFlightTester(env, { email }, fetchImpl = fetch) {
  if (!isAppStoreConnectConfigured(env)) {
    return { outcome: 'not_configured', testerId: null };
  }

  const groupId = String(env.ASC_BETA_GROUP_ID).trim();
  const token = await createAppStoreConnectJwt(env);

  const createPayload = {
    data: {
      type: 'betaTesters',
      attributes: { email },
      relationships: {
        betaGroups: {
          data: [{ type: 'betaGroups', id: groupId }],
        },
      },
    },
  };

  const created = await ascRequest(
    token,
    '/betaTesters',
    { method: 'POST', body: JSON.stringify(createPayload) },
    fetchImpl,
  );

  if (created.response.ok) {
    return {
      outcome: 'invited',
      testerId: created.body?.data?.id ?? null,
    };
  }

  // 409 Conflict means the tester already exists in App Store Connect.
  // Look up their tester ID and ensure they belong to the target beta group.
  if (created.response.status === 409) {
    const lookup = await ascRequest(
      token,
      `/betaTesters?filter[email]=${encodeURIComponent(email)}`,
      { method: 'GET' },
      fetchImpl,
    );
    const existingId = lookup.body?.data?.[0]?.id ?? null;
    if (existingId) {
      await ascRequest(
        token,
        `/betaGroups/${encodeURIComponent(groupId)}/relationships/betaTesters`,
        {
          method: 'POST',
          body: JSON.stringify({ data: [{ type: 'betaTesters', id: existingId }] }),
        },
        fetchImpl,
      );
      return { outcome: 'already_invited', testerId: existingId };
    }
  }

  const detail = created.body?.errors?.map((e) => e.detail || e.title).filter(Boolean).join('; ')
    || `HTTP ${created.response.status}`;
  throw new Error(`App Store Connect rejected betaTester invite: ${detail}`.slice(0, 400));
}
