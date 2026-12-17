FROM mcr.microsoft.com/playwright:v1.52.0-noble

RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY render-worker/package.json render-worker/package-lock.json* ./
RUN npm ci --omit=dev

COPY render-worker/ ./

CMD ["node", "worker.mjs"]
