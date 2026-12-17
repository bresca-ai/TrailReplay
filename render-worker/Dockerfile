FROM mcr.microsoft.com/playwright:v1.52.0-noble

RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev

COPY worker.mjs ./

ENV NODE_ENV=production
ENV CONTAINER_MODE=1
ENV PORT=8080
ENV USE_FFMPEG=1

EXPOSE 8080

CMD ["node", "worker.mjs"]
