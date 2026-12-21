#!/usr/bin/env bash
# Deploy TrailReplay's GPU-accelerated render worker to Google Cloud Run (NVIDIA L4, scale-to-zero).
# Usage:
#   GCP_PROJECT_ID=my-project \
#   RENDER_WORKER_SECRET=... \
#   APP_URL=https://trailreplay.com \
#   ./deploy-cloudrun-gpu.sh

set -euo pipefail

: "${GCP_PROJECT_ID:?Set GCP_PROJECT_ID}"
: "${RENDER_WORKER_SECRET:?Set RENDER_WORKER_SECRET}"

REGION="${GCP_REGION:-europe-west4}"
SERVICE="${CLOUD_RUN_SERVICE:-trailreplay-gpu-renderer}"
API_BASE_URL="${API_BASE_URL:-https://trailreplay-render-worker.reserbee.workers.dev}"
APP_URL="${APP_URL:-https://feat-low-resource-export.trailreplay-web.pages.dev}"

echo "Deploying $SERVICE to Cloud Run ($REGION, NVIDIA L4 GPU, scale-to-zero)..."

gcloud run deploy "$SERVICE" \
  --project "$GCP_PROJECT_ID" \
  --region "$REGION" \
  --source . \
  --gpu 1 \
  --gpu-type nvidia-l4 \
  --no-gpu-zonal-redundancy \
  --cpu 8 \
  --memory 32Gi \
  --min-instances 0 \
  --max-instances 3 \
  --concurrency 1 \
  --timeout 1920 \
  --no-cpu-throttling \
  --allow-unauthenticated \
  --set-env-vars "CONTAINER_MODE=1,GPU_ENABLED=1,USE_FFMPEG=1,REQUIRE_PROCESS_AUTH=1,API_BASE_URL=${API_BASE_URL},APP_URL=${APP_URL},RENDER_WORKER_SECRET=${RENDER_WORKER_SECRET}"

GPU_URL=$(gcloud run services describe "$SERVICE" --project "$GCP_PROJECT_ID" --region "$REGION" --format="value(status.url)")
echo ""
echo "Deployed GPU worker at: $GPU_URL"
echo "Wire it into your Cloudflare Worker with:"
echo "  printf '%s' '$GPU_URL' | npx wrangler secret put GPU_WORKER_URL"
