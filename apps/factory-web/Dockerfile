# syntax=docker/dockerfile:1.7
#
# The factory web image (GOLIVE step 3: the factory on a server of the Owner's own): ghcr.io/<owner>/factory-web, built
# by .github/workflows/factory-images.yml (on GitHub, linux/amd64) and run by infra/factory/server/compose.yml.
# `next build`, then `next start -p 3200`, run from /app/apps/factory-web (src/floor/install.ts reads .next/BUILD_ID
# from there).
#
# Not Next's `standalone` output: next.config.ts has no switch for it, and adding one would change the config the
# Owner's test server builds with. So the image keeps what `next start` reads: the build (.next), next.config.ts with the
# source files it imports (src/lib/…, @nexus/factory-domain's client-address), the messages and the production
# dependencies.
#
# FACTORY_API_URL: next.config.ts refuses to build or start without it (src/lib/api-url.ts). The build only checks it;
# the server code reads it per request (the /api proxy route, lib/api/server.ts, the portal's loaders), so the value that
# counts is the one given at run time (http://factory-api:8190 in the compose stack). The build gets the same value as a
# build argument, never as a variable of the image.
#
# Context: the repository root; apps/factory-web/Dockerfile.dockerignore is its allow-list (no .env ever reaches the
# builder). No secret goes into any layer. The workflow runs scripts/ci/check-factory-image-secrets.sh on the image before it
# is pushed; that check looks under /app (and at the image's variables, which may only be the names it allows).

ARG NODE_IMAGE=node:22.23.2-bookworm-slim

FROM ${NODE_IMAGE} AS base
ENV NEXT_TELEMETRY_DISABLED=1 TURBO_TELEMETRY_DISABLED=1 NPM_CONFIG_UPDATE_NOTIFIER=false

# Only the workspaces the web uses (factory-web, ui, shared, factory-domain) and their part of the lockfile.
FROM base AS prune
WORKDIR /repo
COPY . .
RUN npx --yes turbo@2.9.6 prune @nexus/factory-web --docker

# Dependencies from the package.json files alone (development ones included: `next build` type-checks the tests too),
# so this layer stays cached until a dependency changes. Install scripts are skipped.
FROM base AS build
WORKDIR /app
COPY --from=prune /repo/out/json/ ./
RUN --mount=type=cache,target=/root/.npm npm ci --ignore-scripts --no-audit --no-fund
COPY --from=prune /repo/out/full/ ./
COPY patches ./patches
# @types/qrcode: factory-web and packages/ui import qrcode, but only apps/factory-api's package.json declares its types, so
# the web's pruned lockfile leaves them out (in the whole repository npm's hoisting hides it; the first image runs failed
# with TS7016). The version the repository's lockfile holds, for the type check only: not saved, and gone after the prune
# below. The lasting fix is a devDependency of factory-web and packages/ui (a lockfile change).
RUN npm install --no-save --ignore-scripts --no-audit --no-fund @types/qrcode@1.5.6 \
 && node -e "const v = require('/app/node_modules/@types/qrcode/package.json').version; if (v !== '1.5.6') { console.error('@types/qrcode ' + v); process.exit(1) }"
# Then the install script that matters: the root's patch-package (the AG Grid patches; the grid comes in through
# @nexus/ui/grid). Next's compiler and sharp load their prebuilt binaries without one. And @nexus/shared, which
# @nexus/ui imports: its package.json exports dist/ only.
RUN npx --no-install patch-package \
 && npm run build --workspace=@nexus/shared

# The type check first: `npm run typecheck` (next typegen, then typecheck.mjs: the same program and options as tsc, checked
# in batches within a 7 GB heap; it needs scripts/factory/typecheck-in-batches.mjs). Any error stops the build here.
# `next build`'s own whole-program check needs 12+ GB of heap (it ran out at 12 GB on the first GitHub run, 46776940193):
# FACTORY_WEB_IMAGE_BUILD=1 skips only that check (next.config.ts), because it just ran.
COPY scripts/factory/typecheck-in-batches.mjs ./scripts/factory/
RUN cd apps/factory-web && npm run typecheck

ARG FACTORY_API_URL=http://factory-api:8190
# Then the build, without its own type check. 8 GB of heap is plenty for the compile; Turbopack's own (native) memory and
# the system use the rest of the runner's 16 GB.
RUN cd apps/factory-web \
 && NODE_OPTIONS=--max-old-space-size=8192 FACTORY_WEB_IMAGE_BUILD=1 FACTORY_API_URL="$FACTORY_API_URL" node /app/node_modules/next/dist/bin/next build

# No development dependency, no build cache, no test file.
RUN npm prune --omit=dev --ignore-scripts --no-audit --no-fund \
 && rm -rf apps/factory-web/.next/cache patches \
 && find apps packages -name node_modules -prune -o -type f -name '*.test.*' -exec rm -f {} +

FROM base AS runtime
WORKDIR /app/apps/factory-web
ENV NODE_ENV=production
COPY --from=build /app /app
# `next start` may write its own cache (the image optimizer) under .next/cache.
RUN mkdir -p .next/cache && chown node:node .next/cache
USER node
EXPOSE 3200
# Longer than the tunnel keeps an idle connection (cloudflared: 90 seconds). Next closes it after 5 by itself, and what somebody presses in that very moment
# goes into a closed connection: "no connection to the server" out of nowhere.
CMD ["node", "/app/node_modules/next/dist/bin/next", "start", "-p", "3200", "-H", "0.0.0.0", "--keepAliveTimeout", "95000"]
