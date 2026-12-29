FROM node:24-bookworm-slim AS web
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

FROM node:24-bookworm-slim AS api
WORKDIR /api
RUN npm install --global --ignore-scripts pnpm@12.31.0
COPY backend-api/package.json backend-api/pnpm-lock.yaml backend-api/pnpm-workspace.yaml ./
RUN pnpm install --prod --frozen-lockfile --ignore-scripts
COPY backend-api/generateConfig.js ./
COPY backend-api/data/china_ip_ranges.txt ./data/
COPY backend-api/module/ ./module/
COPY backend-api/util/ ./util/
COPY backend-api/plugins/ ./plugins/

FROM node:24-bookworm-slim AS server
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates ffmpeg tini util-linux \
    && rm -rf /var/lib/apt/lists/* && install -d -o node -g node -m 0700 /data
ENV NODE_ENV=production PANEL_HOST=0.0.0.0 PANEL_PORT=8787 PROJECT_STATE_DIR=/data PROJECT_FFMPEG_PATH=/usr/bin/ffmpeg
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY --from=api /api ./backend-api/
COPY --from=web /web/dist ./frontend/dist/
COPY lib/ ./lib/
COPY scripts/server.cjs ./scripts/server.cjs
USER node
VOLUME ["/data"]
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 CMD ["node", "-e", "fetch('http://127.0.0.1:8787/healthz').then(res=>process.exit(res.ok?0:1)).catch(()=>process.exit(1))"]
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "scripts/server.cjs"]
