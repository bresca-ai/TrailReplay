#!/usr/bin/env bash
# Deploy TrailReplay's GPU-accelerated render worker to Google Cloud Run (NVIDIA L4, scale-to-zero).
# Usage:
#   GCP_PROJECT_ID=my-project ./deploy-cloudrun-gpu.sh
# Set RENDER_WORKER_SECRET only for the first deploy or to change it. Other
# variables already on the service are kept.

set -euo pipefail

: "${GCP_PROJECT_ID:?Set GCP_PROJECT_ID}"

REGION="${GCP_REGION:-europe-west4}"
SERVICE="${CLOUD_RUN_SERVICE:-trailreplay-gpu-renderer}"
API_BASE_URL="${API_BASE_URL:-https://trailreplay-render-worker.reserbee.workers.dev}"
APP_URL="${APP_URL:-https://trailreplay.com}"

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
  --max-instances 2 \
  --concurrency 1 \
  --timeout 1920 \
  --no-cpu-throttling \
  --allow-unauthenticated \
  --update-env-vars "CONTAINER_MODE=1,GPU_ENABLED=1,USE_FFMPEG=1,REQUIRE_PROCESS_AUTH=1,AWAIT_PROCESS=1,RENDER_TIMEOUT_MS=1800000,API_BASE_URL=${API_BASE_URL},APP_URL=${APP_URL}${RENDER_WORKER_SECRET:+,RENDER_WORKER_SECRET=${RENDER_WORKER_SECRET}}"

GPU_URL=$(gcloud run services describe "$SERVICE" --project "$GCP_PROJECT_ID" --region "$REGION" --format="value(status.url)")
echo ""
echo "Deployed GPU worker at: $GPU_URL"
echo "Wire it into your Cloudflare Worker with:"
echo "  printf '%s' '$GPU_URL' | npx wrangler secret put GPU_WORKER_URL"
