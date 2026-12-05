FROM node:22-bookworm-slim AS build
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/package.json
COPY apps/market/package.json apps/market/package.json
COPY packages/contract/package.json packages/contract/package.json
COPY packages/tool-sdk/package.json packages/tool-sdk/package.json
RUN pnpm --filter @thirdeye/api... --filter @thirdeye/market... install --frozen-lockfile --ignore-scripts
COPY apps/api/src apps/api/src
COPY apps/market apps/market
COPY packages/contract packages/contract
COPY packages/tool-sdk packages/tool-sdk
RUN pnpm --filter @thirdeye/market build

FROM node:22-bookworm-slim
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 MARKET_DB=/data/market.db
WORKDIR /app
COPY --from=build /app /app
RUN mkdir /data && chown node:node /data
USER node
EXPOSE 3000
WORKDIR /app/apps/market
CMD ["node", "node_modules/next/dist/bin/next", "start"]
