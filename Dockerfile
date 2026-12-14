# syntax=docker/dockerfile:1.7
# ---------------------------------------------------------------------------
# Build stage: install once, recreate vendor assets, and validate the committed
# build/ snapshot. Raw Data/ is intentionally absent from the Cloud Run build
# context (it is hundreds of MB); build/ is the runtime source of truth.
# ---------------------------------------------------------------------------
FROM node:24-bookworm-slim AS build
WORKDIR /app
ENV NODE_ENV=development

COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts && npm cache clean --force

COPY . .

# Recreate the browser vendor files (normally done by postinstall).
RUN node scripts/vendor.mjs

# Optional: regenerate build/ only when raw sources were explicitly included.
RUN if [ -f scripts/build-data.mjs ] && [ -d Data ]; then \
      echo "Raw Data/ detected; regenerating build/..."; \
      npm run data; \
    else \
      echo "No raw Data/ in context; using the committed build/ snapshot."; \
    fi

# Fail early if the server, build/ snapshot, analytics assets, or compact booth
# grades are missing. This is the same check developers can run locally.
RUN npm run verify:runtime

# Keep only production dependencies in the runtime layer.
RUN npm prune --omit=dev && npm cache clean --force

# ---------------------------------------------------------------------------
# Runtime stage: minimal files, unprivileged user, health endpoint.
# `lib/store.mjs` imports scripts/lib/match.mjs, so that helper ships too.
# ---------------------------------------------------------------------------
FROM node:24-bookworm-slim AS runtime
WORKDIR /app

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080

COPY --from=build /app/package.json /app/package-lock.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/server.mjs ./
COPY --from=build /app/lib ./lib
COPY --from=build /app/scripts/lib ./scripts/lib
COPY --from=build /app/views ./views
COPY --from=build /app/public ./public
COPY --from=build /app/build ./build

# The official Node image includes an unprivileged `node` user (uid 1000).
USER node
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 8080) + '/healthz').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

# build/ must already be present; the server reads it once on boot.
CMD ["node", "server.mjs"]
