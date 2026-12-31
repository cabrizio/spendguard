# syntax=docker/dockerfile:1.7
# 004 T013 / research R2 / contracts/runtime.md#image.
# One image for every environment: no setting is read at build time.

# node:24-bookworm-slim, multi-arch index pinned on 2026-12-31.
ARG NODE_IMAGE=node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202

FROM ${NODE_IMAGE} AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
# Install scripts are skipped: the build needs none, and the supabase CLI
# package would otherwise download a binary the image never uses.
RUN --mount=type=cache,target=/root/.npm npm ci --ignore-scripts --no-audit --no-fund
COPY . .
# prebuild copies the pinned PDF.js worker into public/pdfjs/.
RUN npm run build

FROM ${NODE_IMAGE} AS runtime
ARG APP_RELEASE=dev
ARG REVISION=unknown
ARG CREATED=unknown
ARG SOURCE=https://github.com/cabrizio/spendguard
LABEL org.opencontainers.image.title="SpendGuard" \
      org.opencontainers.image.source="${SOURCE}" \
      org.opencontainers.image.revision="${REVISION}" \
      org.opencontainers.image.version="${APP_RELEASE}" \
      org.opencontainers.image.created="${CREATED}"
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    APP_RELEASE=${APP_RELEASE}
WORKDIR /app

# Files are owned by root and only readable by the app, so the root
# filesystem can be mounted read-only. Next's cache goes to the /tmp tmpfs.
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
COPY --from=build /app/src/lib/env.ts ./src/lib/env.ts
COPY --from=build /app/scripts/docker-entrypoint.mjs ./scripts/docker-entrypoint.mjs
RUN rm -rf .next/cache && ln -s /tmp/next-cache .next/cache

USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/up').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
ENTRYPOINT ["node", "scripts/docker-entrypoint.mjs"]
