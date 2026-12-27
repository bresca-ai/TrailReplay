# TrailReplay Render Worker

Headless Playwright + Chromium (+ optional FFmpeg) render worker for generating `.mp4` videos from TrailReplay `.replay` files. Supports both local CLI rendering and Cloudflare API polling for cloud renders.

## 1. Schema, uploads and deployment

Merging to `main` deploys the Pages site only. The worker and its container are
deployed separately, and the database must be migrated first.

### Database schema

The checked-in leads migrations stop at 0004. The worker also needs
[proposed-0005.sql](schema/proposed-0005.sql): 13 columns on `render_jobs`, three
on `render_codes`, `render_analytics_events` and `render_upload_attempts`. A live
database may already have some of them, so generate the missing statements from
its real schema. This reads structure only:

```bash
cd render-worker
npx wrangler d1 execute trailreplay-leads --remote --json \
  --command "$(cat schema/live-schema.sql)" > live-schema.json
node ../scripts/check-render-schema.mjs --plan live-schema.json > plan.sql
```

The plan only adds tables, columns and an index. It is empty when nothing is
missing, and stops with an explanation if an existing column conflicts. Unknown
historical amounts, initial code uses and timings stay `NULL`; the stats query
shows them as zero.

`npm run deploy` reads the live schema again and refuses to deploy if anything
is missing. Calling `wrangler deploy` directly skips that check.

### Leftover uploads

Each upload writes to its own key, `exports/<job>-<uuid>.mp4`, recorded in
`render_upload_attempts` before any bytes are accepted. A job is published with
one conditional write that needs an open attempt; an attempt is discarded with
one that needs a finished job pointing elsewhere. Only one of them can win.

With `UPLOAD_CLEANUP` set to `"on"` in `wrangler.jsonc`:

- A video confirmed after its job expired is deleted when the confirmation is
  rejected with 409.
- Every five minutes the scheduled run aborts unfinished sessions and deletes
  unpublished videos of finished jobs, starting one hour after the upload began.
  It looks once more a day later before dropping the record.

With any other value nothing is deleted and the records are kept, so turning it
on later covers them. Uploads without a record are never touched. That includes
`exports/<job>.mp4` from older workers and the Pages endpoints, and inputs of
failed jobs.

### Deployment order

The worker and the Cloud Run image are deployed by hand and have both run code
that was never committed. Compare what is live with `main` before replacing it.

1. Wait until no job is `rendering`. An older worker cannot continue a session
   opened by this version, and the reverse is supported.
2. Record the current version (`npx wrangler deployments list`) and a recovery
   point (`npx wrangler d1 time-travel info trailreplay-leads`).
3. Apply the plan: `npx wrangler d1 execute trailreplay-leads --remote --file plan.sql`.
   The worker already in service ignores the additions.
4. `npm run deploy` with `UPLOAD_CLEANUP` `"off"`. The upload protocol is
   unchanged, so an older container keeps working. If `/health` reports
   `gpu-external`, rendering runs on Cloud Run. Deploy its image with
   `GCP_PROJECT_ID=<project> ./deploy-cloudrun-gpu.sh`, also with no job running.
5. Render one short project and download it. Then commit `UPLOAD_CLEANUP` `"on"`,
   wait again until no job is `rendering`, and deploy.

To roll back, wait for running jobs and deploy the recorded version. Leave the
added tables and columns in place: older workers work with them, and restoring
the database would lose newer jobs and leads. To stop only the deletion, set
`UPLOAD_CLEANUP` to `"off"` and deploy.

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

A lost session-start response, a persistent part failure or an inconclusive
status check leaves an upload behind, which is what the cleanup above is for.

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
