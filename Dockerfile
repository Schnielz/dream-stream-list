# syntax=docker/dockerfile:1
# Both Node indexes include linux/arm64. No host Docker socket is required.
FROM node:26.13.0-bookworm@sha256:fa52d1669505e29b58c042875b1d65c229e0787a3610fd52869b22b68e480853 AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/contracts/package.json packages/contracts/package.json
RUN test "$(node --version)" = v26.13.0 && test "$(npm --version)" = 11.20.0
RUN npm ci --ignore-scripts --no-audit --no-fund && npm rebuild better-sqlite3 argon2 --ignore-scripts=false
COPY tsconfig*.json ./
COPY apps/api/ apps/api/
COPY apps/web/ apps/web/
COPY packages/contracts/ packages/contracts/
RUN npm run build

FROM build AS api-dependencies
RUN npm ci --omit=dev --workspace=@dream-stream/api --workspace=@dream-stream/contracts --ignore-scripts --no-audit --no-fund && npm rebuild better-sqlite3 argon2 --ignore-scripts=false

FROM node:26.13.0-bookworm-slim@sha256:bc0a2afd3b74ce12222fc8bab99271e66257f021078f5f4a5d687a77d280c1d9 AS api
ENV NODE_ENV=production DREAM_STREAM_DATABASE_PATH=/data/dream-stream.sqlite DREAM_STREAM_PORT=3000 DREAM_STREAM_HOST=0.0.0.0
WORKDIR /app
COPY --from=api-dependencies /app/node_modules ./node_modules
COPY --from=build /app/apps/api/package.json ./apps/api/package.json
COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY --from=build /app/packages/contracts/package.json ./packages/contracts/package.json
COPY --from=build /app/packages/contracts/dist ./packages/contracts/dist
RUN mkdir -p /data && chown 1000:1000 /data
USER 1000:1000
# API has no published port; only the private Compose web proxy reaches it.
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:3000/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["node", "apps/api/dist/server.js"]

# Immutable index inspected read-only: NGINX_VERSION=1.30.6, includes ARM64.
FROM nginx:1.30.6-alpine@sha256:47928bf67eb62a1863cb08d9ecb52d3e704304ba614eaee17884204677702951 AS web
COPY --from=build /app/apps/web/dist/web/browser /usr/share/nginx/html
COPY docker/nginx.conf /etc/nginx/nginx.conf
COPY docker/security-headers.conf /etc/nginx/security-headers.conf
USER 1000:1000
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD wget -q -O - http://127.0.0.1:8080/ | grep -q '<app-root>' || exit 1
ENTRYPOINT ["nginx"]
CMD ["-g", "daemon off;"]