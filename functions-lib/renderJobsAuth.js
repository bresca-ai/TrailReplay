// Constant-time string comparison for Cloudflare Pages secrets
// (CLOUD_RENDER_PASSWORD for users, RENDER_WORKER_SECRET for workers).

export function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const enc = new TextEncoder();
  const bufA = enc.encode(a);
  const bufB = enc.encode(b);
  if (bufA.length !== bufB.length) return false;
  let diff = 0;
  for (let i = 0; i < bufA.length; i += 1) {
    diff |= bufA[i] ^ bufB[i];
  }
  return diff === 0;
}

export function isValidRenderPassword(env, provided) {
  const expected = env?.CLOUD_RENDER_PASSWORD;
  if (!expected || typeof expected !== 'string') return false;
  return timingSafeEqual(String(provided ?? '').trim(), expected.trim());
}

export function isAuthorizedWorker(request, env) {
  const expected = env?.RENDER_WORKER_SECRET;
  if (!expected || typeof expected !== 'string') return false;
  const authHeader = request.headers.get('authorization') || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  return timingSafeEqual(token, expected.trim());
}
