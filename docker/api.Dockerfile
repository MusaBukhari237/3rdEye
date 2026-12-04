# 3rdEye API. Build context: the repository root. Works on linux/arm64 and linux/amd64.
#   docker build -f docker/api.Dockerfile -t thirdeye-api .

FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable

FROM base AS build
# better-sqlite3 ships prebuilt linux binaries; the toolchain is here in case it has to compile.
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY packages/contract/package.json packages/contract/
# Only @thirdeye/api and the workspace packages it uses.
RUN pnpm install --frozen-lockfile --filter "@thirdeye/api..."
COPY packages/contract packages/contract
COPY apps/api apps/api
COPY vault vault
RUN pnpm --filter @thirdeye/api build \
    && pnpm --filter @thirdeye/api deploy --prod --legacy /out \
    && cd /out && node -e "new (require('better-sqlite3'))(':memory:').close()"

FROM node:22-bookworm-slim
# yt-dlp is pinned. Sites change often: bump this date when downloads start failing.
ARG YTDLP_VERSION=2026.11.23
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates ffmpeg git python3 python3-pip \
    && pip3 install --no-cache-dir --break-system-packages "yt-dlp[default,curl-cffi]==${YTDLP_VERSION}" \
    && apt-get purge -y --auto-remove python3-pip \
    && rm -rf /var/lib/apt/lists/* \
    && yt-dlp --version && ffmpeg -version > /dev/null
WORKDIR /app
ENV NODE_ENV=production \
    VAULT_DIR=/vault \
    DATA_DIR=/data \
    PORT=8080
COPY --from=build /out/package.json ./
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /repo/apps/api/dist ./dist
# Owned by the unprivileged user so a new named volume starts out writable.
RUN mkdir -p /data /vault && chown node:node /data /vault
USER node
VOLUME ["/data"]
EXPOSE 8080
CMD ["node", "dist/index.js"]
