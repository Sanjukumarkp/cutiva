# Stage 1: Install dependencies & build Next.js
FROM node:22-bookworm-slim AS builder
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

# Stage 2: Runtime image with FFmpeg + Inter/DejaVu fonts for burned-in ASS captions
FROM node:22-bookworm-slim AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

RUN apt-get update -qq \
  && apt-get install -y --no-install-recommends ffmpeg fonts-inter fonts-dejavu-core curl \
  && rm -rf /var/lib/apt/lists/*

COPY --from=builder /app/package.json /app/package-lock.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/.next ./.next
COPY --from=builder /app/next.config.ts ./next.config.ts
COPY --from=builder /app/src ./src

# Pre-create persistent local storage directories for uploads, proxies, and exports
RUN mkdir -p /app/data/media/uploads /app/data/media/proxies /app/data/media/audio /app/data/media/thumbs /app/data/media/exports

VOLUME ["/app/data"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -sf http://127.0.0.1:3000/api/settings || exit 1

CMD ["npx", "next", "start", "-p", "3000", "-H", "0.0.0.0"]
