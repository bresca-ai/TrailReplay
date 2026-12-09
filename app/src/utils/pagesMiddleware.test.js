import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { onRequest } from '../../../functions/_middleware.js';

const publicDir = path.resolve(import.meta.dirname, '../../public');

describe('Pages hostname middleware', () => {
  it('keeps www API requests on their original same-origin hostname', async () => {
    const downstream = new Response('api response');
    const next = vi.fn().mockResolvedValue(downstream);

    const response = await onRequest({
      request: new Request('https://www.trailreplay.com/api/landmarks', { method: 'POST' }),
      next,
    });

    expect(response).toBe(downstream);
    expect(next).toHaveBeenCalledOnce();
  });

  it('still redirects www page requests to the canonical apex hostname', async () => {
    const next = vi.fn();

    const response = await onRequest({
      request: new Request('https://www.trailreplay.com/tutorial?source=test'),
      next,
    });

    expect(response.status).toBe(301);
    expect(response.headers.get('Location')).toBe('https://trailreplay.com/tutorial?source=test');
    expect(next).not.toHaveBeenCalled();
  });

  it('routes HTML pages through Pages Functions while excluding static assets', () => {
    const routes = JSON.parse(readFileSync(path.join(publicDir, '_routes.json'), 'utf8'));
    expect(routes.include).toContain('/*');
    expect(routes.exclude).toContain('/assets/*');
    expect(routes.exclude).toContain('/media/*');
    expect(routes.exclude).not.toContain('/');
  });

  it('redirects all .html landing aliases and marks utility routes noindex', () => {
    const redirects = readFileSync(path.join(publicDir, '_redirects'), 'utf8');
    expect(redirects).toContain('/cinematic-camera.html /cinematic-camera 301');
    expect(redirects).toContain('/relive-alternative.html /relive-alternative 301');

    const headers = readFileSync(path.join(publicDir, '_headers'), 'utf8');
    expect(headers).toContain('/strava-callback\n  X-Robots-Tag: noindex, nofollow');
    expect(headers).toContain('/app-v1\n  X-Robots-Tag: noindex, nofollow');
  });
});
