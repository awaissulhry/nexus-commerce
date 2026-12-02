# syntax=docker/dockerfile:1.7
#
# The factory API image (GOLIVE step 3: the factory on a server of the Owner's own). Two targets, both built by
# .github/workflows/factory-images.yml (on GitHub, linux/amd64) and run by infra/factory/server/compose.yml:
#
#   runtime  (the default: the last stage) ghcr.io/<owner>/factory-api. The API, the worker and the scheduler: the same
#            code, three commands, run from /app/apps/factory-api:
#              node dist/index.js                  the API (FACTORY_PORT, 8190 by default)
#              node dist/background.js worker      the queue consumers
#              node dist/background.js scheduler   the crons
#   migrate  ghcr.io/<owner>/factory-migrate. `prisma migrate deploy` of packages/factory-db, run once before the
#            programs start, as the database OWNER login (FACTORY_MIGRATION_DATABASE_URL). A target of its own: the
#            Prisma CLI is only a development dependency of factory-db, and the runtime image drops development
#            dependencies. So the three programs never hold the migration tool, and only this container ever holds the
#            owner login.
#
# Context: the repository root; apps/factory-api/Dockerfile.dockerignore is its allow-list (no .env ever reaches the
# builder). No secret goes into any layer and there is no build argument: every variable comes at run time. The workflow
# runs scripts/ci/check-factory-image-secrets.sh on each image before it is pushed; that check looks under /app (and at the
# image's variables, which may only be the names it allows), so everything lives under /app.

ARG NODE_IMAGE=node:22.23.2-bookworm-slim

# OpenSSL and CA certificates: Prisma's migration engine needs both, and Prisma picks its engine build from the OpenSSL
# it finds at install time.
FROM ${NODE_IMAGE} AS base
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
ENV TURBO_TELEMETRY_DISABLED=1 NPM_CONFIG_UPDATE_NOTIFIER=false

# Only the workspaces each target uses, and their part of the lockfile: the API (factory-api, factory-db,
# factory-domain, db-kit) and the migrations (factory-db, factory-domain, db-kit).
FROM base AS prune
WORKDIR /repo
COPY . .
RUN npx --yes turbo@2.9.6 prune @nexus/factory-api --docker --out-dir out/api \
 && npx --yes turbo@2.9.6 prune @nexus/factory-db --docker --out-dir out/db

# --- migrate -----------------------------------------------------------------------------------------------------------
# Every dependency of the three workspaces, development ones included (the Prisma CLI is one), exactly as the lockfile
# says. Install scripts are skipped, then only Prisma's run: they fetch the migration (schema) engine for this platform.
# No Prisma client is generated: `migrate deploy` does not need one.
FROM base AS migrate-build
WORKDIR /app
COPY --from=prune /repo/out/db/json/ ./
RUN --mount=type=cache,target=/root/.npm npm ci --ignore-scripts --no-audit --no-fund
COPY --from=prune /repo/out/db/full/ ./
RUN npm rebuild @prisma/engines prisma \
 && find packages -name node_modules -prune -o -type f -name '*.test.*' -exec rm -f {} +

# packages/factory-db/prisma.config.ts reads the URL from FACTORY_MIGRATION_DATABASE_URL and, off Railway, refuses any
# database host but loopback. So the compose stack runs this container inside the database container's network, where
# the database is 127.0.0.1.
FROM base AS migrate
WORKDIR /app/packages/factory-db
COPY --from=migrate-build /app /app
USER node
CMD ["/app/node_modules/.bin/prisma", "migrate", "deploy"]

# --- runtime -----------------------------------------------------------------------------------------------------------
# Dependencies from the package.json files alone, so this layer stays cached until a dependency changes.
FROM base AS build
WORKDIR /app
COPY --from=prune /repo/out/api/json/ ./
RUN --mount=type=cache,target=/root/.npm npm ci --ignore-scripts --no-audit --no-fund
COPY --from=prune /repo/out/api/full/ ./
# Then, from the sources:
# - only the install scripts that matter: Prisma's (`prisma generate`) and esbuild's (it checks its binary for this
#   platform); bullmq's msgpackr loads its prebuilt binary without one;
# - the build, as `npm run build -w @nexus/factory-api` does it: the factory-db client, then one esbuild bundle
#   (build.mjs: every @nexus/* package and the generated client inside, every other package loaded from node_modules);
# - no development dependency: the bundle imports production dependencies only;
# - only what runs is kept (/runtime): node_modules, the package.json files (node_modules/@nexus/* link to them),
#   dist/ (the bundle, with its source maps) and assets/ (the PDF fonts, found from dist/: platform/documents/fonts.ts).
#   The sources stay behind: the bundle holds them.
RUN npm rebuild @prisma/engines prisma esbuild \
 && npm run build --workspace=@nexus/factory-api \
 && npm prune --omit=dev --ignore-scripts --no-audit --no-fund \
 && mkdir -p /runtime/apps/factory-api \
 && cp -a package.json node_modules /runtime/ \
 && cp -a apps/factory-api/package.json apps/factory-api/dist apps/factory-api/assets /runtime/apps/factory-api/ \
 && if [ -d apps/factory-api/node_modules ]; then cp -a apps/factory-api/node_modules /runtime/apps/factory-api/; fi \
 && for p in packages/*; do \
      mkdir -p "/runtime/$p" && cp -a "$p/package.json" "/runtime/$p/" \
      && if [ -d "$p/node_modules" ]; then cp -a "$p/node_modules" "/runtime/$p/"; fi; \
    done

# The layout of a worktree (code finds its files from import.meta.url): /app/apps/factory-api/dist, /app/node_modules.
FROM base AS runtime
WORKDIR /app/apps/factory-api
ENV NODE_ENV=production
COPY --from=build /runtime /app
# The files folder (FACTORY_LOCAL_FILES_DIR=/data/files in the compose stack). A new named volume mounted here starts as
# a copy of this empty folder, owner included, so the programs (not root) can write into it.
RUN mkdir -p /data/files && chown node:node /data/files
USER node
EXPOSE 8190
CMD ["node", "dist/index.js"]
