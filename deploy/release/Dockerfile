# Install native dependencies for the same libc used by the API runtime.
FROM node:24.22.1-alpine3.23@sha256:0468540aa58203ff9e40c2aab3907c52644ab818af6176b1c70a026137dc92a2 AS node-base

FROM node-base AS build
RUN npm install --global --ignore-scripts pnpm@11.19.0
WORKDIR /source
ENV CI=true
COPY . .
RUN pnpm install --frozen-lockfile --filter arden --filter @arden/api... --filter @arden/web...
RUN pnpm --filter @arden/api build && pnpm --filter @arden/web build
RUN pnpm --filter @arden/api deploy --prod --legacy /release/api

FROM node-base AS api
# Apply current Alpine security patches to the digest-pinned runtime.
RUN apk upgrade --no-cache busybox busybox-binsh libcrypto3 libssl3 ssl_client
ARG REVISION
ARG SOURCE_TREE
ARG MIGRATIONS
LABEL org.opencontainers.image.revision=$REVISION \
      io.arden.release.tree=$SOURCE_TREE \
      io.arden.release.migrations=$MIGRATIONS \
      io.arden.release.managed="1"
WORKDIR /app
# Runtime needs Node only. Do not ship package-manager toolchains or their
# unrelated transitive dependencies in the service image.
# The pinned Node base ships vulnerable OpenSSL (CVE-2026-107494, CVE-2026-124709) and BusyBox (CVE-2026-140044)
# packages; upgrade them to the fixed Alpine releases, as the web image does.
RUN apk upgrade --no-cache busybox busybox-binsh libcrypto3 libssl3 ssl_client
RUN rm -rf /usr/local/lib/node_modules /opt/yarn-* \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/yarn /usr/local/bin/yarnpkg /usr/local/bin/corepack
COPY --from=build --chown=1000:1000 /release/api/package.json ./package.json
COPY --from=build --chown=1000:1000 /release/api/node_modules/ ./node_modules/
COPY --from=build --chown=1000:1000 /release/api/dist/ ./dist/
COPY --from=build --chown=1000:1000 /release/api/migrations/ ./migrations/
RUN mkdir -p /var/lib/arden/private && chown 1000:1000 /var/lib/arden/private
USER 1000:1000
ENV NODE_ENV=production ARDEN_API_HOST=0.0.0.0 ARDEN_API_PORT=3001
EXPOSE 3001
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=6 CMD node -e "fetch('http://127.0.0.1:3001/api/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/index.js"]

FROM nginx:1.30.7-alpine@sha256:caf4e1e032a20f9c3c5e28fc7f25ffd768ad8677b4975c54193075997b3a97e3 AS web
# Alpine repositories prune superseded patch revisions. Take current security
# patches from this digest-pinned base's repository; scanning still gates release.
RUN apk upgrade --no-cache brotli-libs busybox busybox-binsh curl libcrypto3 libcurl libexpat libssl3 libxml2 libxslt \
    ssl_client
ARG REVISION
ARG SOURCE_TREE
ARG MIGRATIONS
LABEL org.opencontainers.image.revision=$REVISION \
      io.arden.release.tree=$SOURCE_TREE \
      io.arden.release.migrations=$MIGRATIONS \
      io.arden.release.managed="1"
COPY --from=build /source/apps/web/dist/ /usr/share/nginx/html/
COPY deploy/release/web.conf /etc/nginx/nginx.conf
RUN printf '{"commit":"%s","tree":"%s"}\n' "$REVISION" "$SOURCE_TREE" > /usr/share/nginx/html/release.json
USER 101:101
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=5s --retries=6 CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1
ENTRYPOINT ["nginx", "-g", "daemon off;"]
