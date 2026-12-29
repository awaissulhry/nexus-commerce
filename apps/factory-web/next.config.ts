import type { NextConfig } from 'next'
import { join } from 'node:path'
import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD } from 'next/constants'
import { pageLists } from './src/lib/i18n/page-lists-build'
import { readFactoryApiUrl } from './src/lib/api-url'
import { readWebTrustedProxies } from './src/lib/api/forwarded'
import { pageExtensionsFor } from './src/lib/design/route'
import { officeRedirects } from './src/shell/nav/renamed'
import { WEB_BUILD_HEADER } from './src/lib/router-guard/guard' // fx-12
import { securityHeaderRules } from './src/lib/security/headers' // owr-b-45
import { OWN_FILE, UI_FILE, uiFiles } from './src/lib/ui-files/ui-files-build'

/**
 * `next dev`, `next build` and `next start` call this function: without FACTORY_API_URL none of them starts. The one
 * exception is `next typegen` (the first half of `npm run typecheck`): it also loads this file, but only to read the
 * route shapes, so type checking needs no API.
 * B-W2b-F57: nor does any of them start with a FACTORY_TRUSTED_PROXIES that is not valid, or on Railway without it (the
 * edges in front of this web: lib/api/forwarded.ts).
 * fx-8: FACTORY_WEB_BROWSER_FLOW_BUILD=1 marks the browser golden flow's own build (scripts/factory/browser-golden-flow.mjs
 * --next-start, the GitHub end check): it keeps the test seams `next dev` has (inlined at build time; the floor queue on
 * window, src/floor/FloorApp.tsx) and leaves type checking to the typecheck job, as `next dev` does. Never a deploy's build:
 * refused on Railway.
 * GOLIVE: FACTORY_WEB_IMAGE_BUILD=1 marks the factory-web image's build (apps/factory-web/Dockerfile). That build runs
 * `npm run typecheck` (typecheck.mjs: the same program and options as tsc, checked in batches) first and stops on any error,
 * so `next build` skips its own whole-program check, which needs more heap (12+ GB) than a GitHub runner has. Nothing else
 * changes: no test seam, the same pages.
 */
export default function factoryWebConfig(phase: string): NextConfig {
  const typegenOnly = process.argv.slice(2).includes('typegen')
  const browserFlowBuild = process.env.FACTORY_WEB_BROWSER_FLOW_BUILD === '1'
  const imageBuild = process.env.FACTORY_WEB_IMAGE_BUILD === '1'
  if (!typegenOnly) {
    readFactoryApiUrl(process.env.FACTORY_API_URL)
    readWebTrustedProxies(process.env.FACTORY_TRUSTED_PROXIES, process.env.RAILWAY_ENVIRONMENT)
    if (browserFlowBuild && process.env.RAILWAY_ENVIRONMENT) {
      throw new Error('FACTORY_WEB_BROWSER_FLOW_BUILD is set on Railway: only the browser golden flow builds with the test seams')
    }
  }
  return {
    reactStrictMode: true,
    poweredByHeader: false,
    // Repository instructions live in the CLAUDE.md files; the dev server must not write its own.
    agentRules: false,
    // A check build beside a running dev server writes elsewhere (FACTORY_WEB_DIST_DIR=.next-check); unset: `.next`.
    ...(process.env.FACTORY_WEB_DIST_DIR ? { distDir: process.env.FACTORY_WEB_DIST_DIR } : {}),
    // The design system is TypeScript source (packages/ui): this app compiles it, as the Commerce web does.
    transpilePackages: ['@nexus/ui'],
    // A page carries the parts of the design system that it names, not the whole list they stand in (lib/ui-files).
    ...(phase === PHASE_PRODUCTION_BUILD || phase === PHASE_DEVELOPMENT_SERVER ? { modularizeImports: uiFiles(join(process.cwd(), '../../packages/ui/src')) } : {}),
    // The browser gets no cryptography program made for servers (lib/server-parts). The name is Next's own replacement for `node:crypto`.
    turbopack: { resolveAlias: { [`${UI_FILE}/*`]: '../../packages/ui/src/*', [`${OWN_FILE}/*`]: './src/lib/table/*', 'next/dist/compiled/crypto-browserify': { browser: './src/lib/server-parts/node-crypto.ts' } } },
    // `/design` (the local design index) exists only under `next dev`: src/lib/design/route.ts.
    pageExtensions: pageExtensionsFor(phase === PHASE_DEVELOPMENT_SERVER),
    // B-W2b-F6 (floor/moves.ts): a floor tablet keeps the pages it prefetched whole for a day, and a move with the network gone
    // waits instead of falling back to a full page load, which ends on the browser's error page.
    experimental: {
      staleTimes: { static: 86_400 },
      // A customer's own mail is put into the chat as it is, up to 25 MB; above this size only the first part of a body would go on, and nobody would be told.
      proxyClientMaxBodySize: '26mb',
      useOffline: true,
      // On a slow line each file costs its way there and back: fewer and larger ones. A day of eight pages brings 65 files and not 195, and no more in all.
      turbopackChunking: { requestCost: 800_000, minChunkSize: 200_000, maxMergeChunkSize: 600_000 },
    },
    // fx-8: the browser golden flow's own build (above); every other build inlines '' and drops the seams.
    // The word lists each page's programs read by themselves (src/lib/i18n/page-lists.ts): known from the imports, written into the server's code.
    env: { FACTORY_WEB_BROWSER_FLOW_BUILD: browserFlowBuild ? '1' : '', FACTORY_WEB_PAGE_LISTS: phase === PHASE_PRODUCTION_BUILD ? JSON.stringify(pageLists(join(process.cwd(), 'src'))) : '' },
    // fx-8 and GOLIVE: the type check ran elsewhere (above).
    ...(browserFlowBuild || imageBuild ? { typescript: { ignoreBuildErrors: true } } : {}),
    // B-TH-216 (threads plan TH-1b): an Office page that changed its address opens from its old one, its query and record id
    // kept (Sales › Inquiries → Sales › Incoming; src/shell/nav/renamed.ts).
    redirects: async () => officeRedirects(),
    // fx-12: every answer names the build that served it (`dev` under `next dev`, `build` after `next build`: written into the
    // build's routes manifest, so `next start` says what the build's pages were compiled as). A tab of the other build stops its
    // router before it loops on answers it cannot read (src/lib/router-guard/guard.ts).
    // owr-b-45: and the page security headers (CSP with frame-ancestors 'none', X-Frame-Options, nosniff, Referrer-Policy; HSTS only
    // over HTTPS) — one place, src/lib/security/headers.ts.
    headers: async () => [
      { source: '/:path*', headers: [{ key: WEB_BUILD_HEADER, value: phase === PHASE_DEVELOPMENT_SERVER ? 'dev' : 'build' }] },
      ...securityHeaderRules(phase === PHASE_DEVELOPMENT_SERVER),
    ],
    // B-W2b-F57: the browser talks to the factory API through this app's route `src/app/api/[...path]/route.ts`
    // (`/api/<route>` → `<FACTORY_API_URL>/<route>`, the session cookie first-party), no longer a rewrite: a rewrite cannot
    // tell the API whose call it is (lib/api/forwarded.ts). The API's routes carry no `/api` prefix of their own.
  }
}
