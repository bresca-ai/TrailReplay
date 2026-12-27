# TrailReplay Render Worker

Headless Playwright + Chromium (+ optional FFmpeg) render worker for generating `.mp4` videos from TrailReplay `.replay` files. Supports both local CLI rendering and Cloudflare API polling for cloud renders.

## 1. Check schema compatibility before deployment

**Fresh worker deployment is blocked.** The checked-in leads migrations through
0004 omit 13 columns from `render_jobs`, three from `render_codes` and the
`render_analytics_events` table used by the worker. A worker built against this
schema can fail while accepting, claiming or finishing a job.

From the repository root, run `node scripts/check-render-schema.mjs` with
Node 22.13 or newer. It builds an in-memory SQLite database and exits nonzero
for missing tables or columns. This check says nothing about a live database.

For offline review only, `node scripts/check-render-schema.mjs --proposal`
also applies [the additive draft](schema/proposed-0005.sql) in memory. It is
deliberately outside the D1 migrations directory. A successful simulation
does not pass the deployment gate above. The draft assumes exactly 0004 and
must run once. Historical amounts, initial code uses and timings are
unknown. Download counts start at zero when tracking begins.
Do not treat legacy reporting as complete. The current stats query coalesces
unknown totals to zero and unknown currency to EUR. Reconcile this with the
reporting owner before rollout, without guessing historical values.
Run `node --test render-worker/test/*.test.mjs` to check populated databases
and upload recovery offline. The schema conflict test rolls back a local
transaction explicitly. The SQL file itself does not provide atomicity.

Before deploying the worker, have the database owner reconcile the schema
with the shared web and mobile clients, review the additive migration and
verify the preflight plus a synthetic render lifecycle. Publishing the Pages
site does not deploy this worker.

### Upload compatibility

The container sends files up to 50 MiB directly. For larger files it treats
the upload ID as opaque. If the connection drops during a part, it can send
the same bytes once more under the same ID and part number. It stops on an
explicit rejection or invalid part receipt. It never automatically restarts
a session or repeats the final POST. On a lost final response, HTTP 408 or
server error it checks the claimed job's public status once without following
redirects or downloading the output. A completed job can have a different
producer. This recovery requires the worker's canonical job URL.

An inconclusive publication check logs a warning. Neither worker loop reports
failure in this case, since that could overwrite an in-flight finalization.
Verify that lease expiry is operating before enabling this client. A final
request that never arrived can leave the job in progress until the existing
reaper handles it (10 minutes of inactivity plus the next scheduled check).
If the reaper is unavailable, the job may remain active indefinitely.

Before rollout, verify the receiver and container together. An old container
still reports failure on a lost response. An old receiver cannot resume an
in-flight `tr1:` multipart ID created by a newer receiver. Drain such sessions
or retain a compatible reader through rollback. A lost session-start response,
a persistent part failure or an inconclusive status check still needs
reconciliation. Check incomplete-upload retention separately. No live cleanup
is part of these checks.

## 2. Configure Cloudflare Pages Secrets

Set the required secrets on your Cloudflare Pages project:

```bash
npx wrangler pages secret put CLOUD_RENDER_PASSWORD
npx wrangler pages secret put RENDER_WORKER_SECRET
```

- `CLOUD_RENDER_PASSWORD`: Password/token used by authorized Web and Expo clients to submit cloud render jobs.
- `RENDER_WORKER_SECRET`: Bearer token used by this worker to claim jobs, download `.replay` inputs, report progress, and upload finished `.mp4` outputs.

## 3. Running Locally

Install dependencies inside `render-worker/`:

```bash
cd render-worker
npm install
```

### Local CLI Mode

Render a single `.replay` file against a running TrailReplay web app:

```bash
node worker.mjs \
  --input path/to/file.replay \
  --output out.mp4 \
  --url http://localhost:5173 \
  --quality high \
  --fps 30 \
  --ffmpeg
```

### Local Polling Mode

Poll a deployed (or local Wrangler) Cloudflare API:

```bash
API_BASE_URL=https://trailreplay.com \
APP_URL=https://trailreplay.com \
RENDER_WORKER_SECRET=your-worker-secret \
USE_FFMPEG=1 \
npm start
```

## 4. Deploying to Cloudflare Containers (or Fly.io / Cloud Run)

Build from the repository root (`trailreplay/`):

```bash
docker build -f render-worker/Dockerfile -t trailreplay-render-worker .
```

Run with environment variables:

```bash
docker run --rm \
  -e API_BASE_URL=https://trailreplay.com \
  -e APP_URL=https://trailreplay.com \
  -e RENDER_WORKER_SECRET=your-worker-secret \
  -e USE_FFMPEG=1 \
  trailreplay-render-worker
```

For Cloudflare Containers, Fly.io, or Google Cloud Run, deploy this image with the same `API_BASE_URL`, `APP_URL`, `RENDER_WORKER_SECRET`, and optional `USE_FFMPEG=1` / `POLL_INTERVAL_MS=5000` environment variables.

## 5. Client API Flow (Web & Expo)

Both the Web app and the Expo mobile app use the same Cloudflare Pages API endpoints:

1. **Create a render job** — `POST /api/render-jobs`
   - Send the `.replay` payload along with render options (`quality`, `fps`) and the `CLOUD_RENDER_PASSWORD` authorization header/field.
   - Returns `{ id, status: "queued", ... }`.
2. **Poll job status** — `GET /api/render-jobs/:id`
   - Poll periodically until `status` transitions from `queued` → `processing` → `completed` (or `failed`).
   - While `processing`, `progress` (0–100) and `message` reflect worker progress.
   - When `completed`, the response includes the downloadable `.mp4` output URL.
