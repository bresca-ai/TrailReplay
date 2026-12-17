import { Container, getContainer } from '@cloudflare/containers';

export interface Env {
  RENDER_CONTAINER: DurableObjectNamespace<RenderContainer>;
  API_BASE_URL: string;
  APP_URL: string;
  RENDER_WORKER_SECRET: string;
}

export class RenderContainer extends Container<Env> {
  defaultPort = 8080;
  sleepAfter = '5m';

  override envVars = {
    CONTAINER_MODE: '1',
    PORT: '8080',
    USE_FFMPEG: '1',
    API_BASE_URL: this.env.API_BASE_URL,
    APP_URL: this.env.APP_URL,
    RENDER_WORKER_SECRET: this.env.RENDER_WORKER_SECRET,
  };
}

function isAuthorized(request: Request, env: Env): boolean {
  const secret = env.RENDER_WORKER_SECRET;
  if (!secret) return false;
  const auth = request.headers.get('authorization') || '';
  return auth === `Bearer ${secret}`;
}

async function wakeContainer(env: Env): Promise<Response> {
  const container = getContainer(env.RENDER_CONTAINER, 'primary');
  return container.fetch(new Request('http://container/process', { method: 'POST' }));
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/health') {
      return Response.json({ ok: true, service: 'trailreplay-render-worker' });
    }

    if (url.pathname === '/wake' && request.method === 'POST') {
      if (!isAuthorized(request, env)) {
        return Response.json({ error: 'unauthorized' }, { status: 401 });
      }
      const res = await wakeContainer(env);
      const body = await res.text();
      return new Response(body, {
        status: res.status,
        headers: { 'content-type': 'application/json' },
      });
    }

    return Response.json({ error: 'not_found' }, { status: 404 });
  },

  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    // Only wake the container if there's actually work or let the container check & sleep.
    ctx.waitUntil(
      wakeContainer(env).catch((err) => {
        console.error('Failed to wake render container:', err);
      }),
    );
  },
};
