// RA.SPINE S3 — the routed Rules & Automation tabs, in the one format this CommonJS config can
// read. See that file's header for why it exists and why it is a `.cjs` and not the `.mjs` the
// hand-off note below guessed.
const { tabRedirects, bareIndexRedirect } = require('./src/app/marketing/ads/rules-automation/_shared/rulesTabRoutes.cjs');
// The browser's /backend API calls as an external rewrite that `next start` proxies to the API (see the module's header).
const { backendRewrites } = require('./src/lib/workspaces/backendRewrite.cjs');
// MCP.5 — connecting Claude: the OAuth metadata rewrite and the consent page's headers.
const { oauthRewrites } = require('./src/lib/oauth/oauthRoutes.cjs');
const { pageHeaders } = require('./src/lib/page-headers.cjs');
// Outbound v2 (P1 §2g) — pages that move into the Outbound area; only the moves a unit flipped live redirect.
const { fulfillmentRedirects } = require('./src/app/fulfillment/_area/moves.cjs');
// Content 2026-12-24 — the old addresses of the library, A+ content, Brand Story and the brand kit.
const { contentRedirects } = require('./src/app/marketing/content/_lib/contentMoves.cjs');
// Insights 2026-12-24 — the old report pages lead to its four tabs, or to the page that does the job.
const { insightsRedirects } = require('./src/app/insights/_lib/insightsMoves.cjs');
// Channels and Settings 2026-12-24 — Sync Logs, the health pages, Connections, the two logs and the recycle bin.
const { channelsRedirects } = require('./src/app/channels/_lib/channelsMoves.cjs');
// Pricing 2026-12-24 — the matrix pages, Repricing, eBay markdowns and Product costs lead to its three tabs.
const { pricingRedirects } = require('./src/app/pricing/_lib/pricingMoves.cjs');
// Orders, Buyers and Today 2026-12-24 — the older list, the page of one order, Customers and the old start page.
const { ordersRedirects } = require('./src/app/orders/_lib/ordersMoves.cjs');
// Returns rebuild (2026-12-24) — the four old pages of Returns lead to its six tabs.
const { returnsRedirects } = require('./src/app/fulfillment/returns/_lib/returnsMoves.cjs');
// Products and Listings 2026-12-24 — Drafts, the AI list, Gap analysis and other old pages lead to their tabs or to the studio.
const { tabsRedirects } = require('./src/app/products/_tabs/tabsMoves.cjs');
const path = require('node:path');

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // The Docker image only (apps/web/Dockerfile sets NEXT_OUTPUT=standalone): a server.js with just the files it needs,
  // traced from the repository root so the workspace packages come along. This freezes rewrites, headers and redirects
  // at build time, so the image is built with the values they read. Unset in CI's smoke build and Railway's Railpack build.
  ...(process.env.NEXT_OUTPUT === 'standalone' ? { output: 'standalone', outputFileTracingRoot: path.join(__dirname, '../..') } : {}),
  // Repository instructions are maintained at the root; dev startup must not generate new ones.
  agentRules: false,
  // Preserve the profile URL and origin while middleware rewrites the page tree.
  skipProxyUrlNormalize: process.env.NEXT_PUBLIC_WORKSPACES_ENABLED === '1',
  // Local-dev build-dir isolation. When several sessions edit this app at once,
  // any `git push` runs the pre-push hook's `rm -rf .next && next build`, which
  // nukes a running `next dev`'s build dir → 500s on the shared preview. Running
  // dev with NEXT_DEV_ISOLATED=1 puts its artifacts in `.next-dev`, which the
  // prod build never touches. No-op wherever the env var is unset (prod, the
  // pre-push build) → safe to commit.
  // NEXT_DIST_DIR is the explicit override, and it exists for the PRE-PUSH build. The hook used
  // to `rm -rf .next && next build` into the shared dir, so two sessions pushing at once deleted
  // each other's output mid-build — observed 2026-08-06 with three concurrent pushes, each dying
  // on ENOENT for a file its own build had just written (_ssgManifest.js, pages-manifest.json).
  // Guaranteed, not flaky: any overlap fails. Unset in prod, so behaviour there is byte-identical
  // to before.
  distDir: process.env.NEXT_DIST_DIR || (process.env.NEXT_DEV_ISOLATED === '1' ? '.next-dev' : '.next'),
  // BP (2026-08-21) — local-first verification proxy. Current Chrome's Local Network Access
  // policy blocks cross-port loopback POST/PATCH regardless of the target's CORS headers
  // (measured: simple GETs pass, everything else dies before the wire), so a verify stub on
  // :8099 can never receive writes from a hand-driven browser. With NEXT_DEV_STUB_PROXY set
  // (local dev only), /api/* is rewritten SERVER-SIDE to the stub — same-origin in the browser,
  // so no CORS and no LNA apply. Pair with NEXT_PUBLIC_API_URL=http://localhost:<dev-port>.
  // Unset everywhere real (prod, the pre-push build) → zero rewrites, zero change.
  //
  // beforeFiles: `/backend/api/*` goes straight to the API as an external rewrite (`next start` proxies it), ahead of the
  // `/backend` route handler (which keeps only the channel-connect callback); see src/lib/workspaces/backendRewrite.cjs.
  async rewrites() {
    const stub = process.env.NEXT_DEV_STUB_PROXY
    return {
      beforeFiles: backendRewrites(process.env),
      // No page lives at /.well-known, so the OAuth metadata rewrite needs no precedence over one.
      afterFiles: [
        ...oauthRewrites(process.env),
        ...(stub ? [{ source: '/api/:path*', destination: `${stub}/api/:path*` }] : []),
      ],
      fallback: [],
    }
  },
  async headers() {
    return pageHeaders()
  },
  // CI's smoke build (docs/ci-plan.md §3) and the Docker image (apps/web/Dockerfile): the `checks` job already
  // type-checks the app, so these builds skip that step. Unset in Railway's Railpack build, where next build still
  // type-checks.
  typescript: { ignoreBuildErrors: process.env.NEXUS_CI_SKIP_BUILD_TYPECHECK === '1' },
  // This prevents Turbopack from breaking the Prisma connection
  serverExternalPackages: ["@prisma/client", "pg", "@nexus/database"],
  // The design system is @nexus/ui (packages/ui): TypeScript source, compiled here. The app imports it as
  // `@/design-system/*` (tsconfig paths).
  transpilePackages: ['@nexus/ui'],
  // PERF — client-side Router Cache. Next 15 defaults staleTimes.dynamic to 0,
  // so dynamic (force-dynamic) pages are NEVER kept client-side → every Back
  // navigation re-fetches + re-renders from scratch (skeleton flash + reload).
  // Keeping visited dynamic segments for 3 min makes Back instant (restores the
  // cached page + scroll, no server round trip). Live views still refresh via
  // their own SSE/effect subscriptions.
  experimental: {
    staleTimes: {
      dynamic: 180,
      static: 300,
    },
    // `next start` proxies the `/backend/api/*` rewrite itself and cuts a proxied request
    // after this many ms with no bytes — 30 000 by default. The Amazon ZIP may wait 90 s for its first byte
    // (media-plan-archive.service.ts), so 5 minutes. Live streams ping every ≤ 25 s and stay open.
    proxyTimeout: 300_000,
    // `next start` also cuts a proxied request body at this size (10 MB by default): the rest never reaches the API and
    // the upload hangs until proxyTimeout (measured 2026-09-29). 512 MB covers the largest upload the app sends (a 500 MB
    // Content Hub ZIP); Next keeps an extra copy while it streams (≈ +330 MB of memory for 500 MB).
    proxyClientMaxBodySize: '512mb',
    // ── Turbopack dev cache — bounded by construction (2026-08-27) ─────────────────────────
    //
    // `turbopackFileSystemCacheForDev` defaults to TRUE in Next 16 and NOTHING prunes what it
    // writes. `.next-dev/dev/cache/turbopack` reached 15.8 GB across 1,518 .sst files between
    // 08-05 and 08-27 — 9.36 GB of that on the last day alone. Starting `next dev` against a
    // cache that size exhausted the VM compressor on a 24 GB machine and panicked it TWICE
    // (21:16 and 22:52 CEST): the kernel stalled so long that watchdogd missed 91 seconds of
    // check-ins and the watchdog reset the box. Panic log names the mechanism outright —
    // "100% of segments limit (BAD) with 69 swapfiles".
    //
    // The negative control is what pins it: a third dev server at 22:16 ran WITHOUT
    // NEXT_DEV_ISOLATED, so it used the 203 MB `.next` — and survived. Both runs that opened
    // the 17 GB `.next-dev` died within five minutes. `.next` stayed small only because the
    // pre-push hook wipes it every push; `.next-dev` had no such janitor and nothing else
    // bounds this cache.
    //
    // Hence OFF rather than pruned on a timer: a cache that is never written cannot grow, and
    // there is no sweeper to forget to run — note the 22:16 server reached `next dev` via
    // `npx`, which any predev/npm-script janitor would have missed entirely. The cost is a
    // cold compile per `next dev` start; HMR within a session is unaffected.
    turbopackFileSystemCacheForDev: false,
    // Next 16.3 removed turbopackMemoryLimit. Its new memory eviction requires the
    // filesystem cache, so it cannot replace that numeric target while the cache stays
    // disabled. Preserve the measured protection against accumulated disk cache above;
    // do not retain an ignored setting or claim that native memory has a fixed cap.
  },
  async redirects() {
    const redirects = [
      // The rebuilt catalog now owns /products. Next preserves query parameters,
      // and the workspace expansion below preserves the active business profile.
      { source: '/products/next', destination: '/products', permanent: true },
      // Creating a product is the Products page's "New product" dialog (`?new=1` opens it; 2026-10-01). The old
      // create pages are gone: /products/new posted to a route that did not exist and its "empty draft" made a
      // random SKU in the listing wizard; /catalog/add called Next routes hard-coded to localhost:3001; and
      // /products/upload posted without /api. Files are imported on "Import & export".
      { source: '/products/new', destination: '/products?new=1', permanent: true },
      { source: '/catalog/add', destination: '/products?new=1', permanent: true },
      { source: '/products/upload', destination: '/products/catalog-transfer', permanent: true },
      // ── 2026-10-24 — the Listings swap (docs/listings/LISTINGS-SWAP-2026-10-24.md) ──────────────────────────────
      // `/listings` is the readiness page now. The readiness page's old address lands on it, filters and all (Next
      // passes the request's query through).
      { source: '/products/listing-readiness', destination: '/listings', permanent: true },
      // ── 2026-10-26 — the legacy exit (step 8 of docs/listings/LISTINGS-LIVE-LAYER-PLAN-2026-10-25.md) ──────────────
      // The old Listings pages are gone; each address lands on the page that does its job now, query and all. The new
      // page reads the old page's options (`search`, `listingStatus`, `drawer`, `lens=health`, …:
      // `src/app/listings/_readiness/legacyListingOptions.ts`), so a bookmark or a stored alert keeps its filter.
      { source: '/listings/legacy', destination: '/listings', permanent: true },
      { source: '/listings/legacy/:store', destination: '/listings/:store', permanent: true },
      { source: '/listings/legacy/:store/:market', destination: '/listings/:store/:market', permanent: true },
      // ── 2026-12-09 — Bulk operations › Automation (AUTO-2): the old rule editor page is gone; New rule is /automation/new.
      { source: '/bulk-operations/automation/editor', destination: '/bulk-operations/automation/new', permanent: true },
      // ── 2026-10-26 — Reviews › Requests (Reviews rebuild, PR C) ──────────────────────────────────────────────────────
      // Package inserts and the e-mail preview are windows of the Queue now; the review-request rules and their timing
      // pages moved from Orders into Reviews › Requests. Exact paths, so their order among themselves does not matter;
      // the longer sources still come first.
      { source: '/marketing/reviews/requests/test/preview', destination: '/marketing/reviews/requests?preview=1', permanent: true },
      { source: '/marketing/reviews/inserts', destination: '/marketing/reviews/requests?inserts=1', permanent: true },
      { source: '/orders/reviews/rules/send-times', destination: '/marketing/reviews/requests/timing?section=send-hours', permanent: true },
      { source: '/orders/reviews/rules/timing', destination: '/marketing/reviews/requests/timing', permanent: true },
      { source: '/orders/reviews/rules', destination: '/marketing/reviews/requests/rules', permanent: true },
      // ── RA.SPINE S3 — one derived rule, replacing six hand-written copies ──────────────────
      //
      // The old index client (`RulesAutomationClient.tsx`, since removed) resolved an unknown OR ROUTED
      // `?tab=` to 'rules'. So the moment a tab was flipped to `routed: true`, every existing `?tab=<key>`
      // link silently rendered Apply Rules instead — no 404, no message, just the wrong page. These are real 308s
      // rather than one-line `redirect()` stubs for the reason the ACR.6 block below gives.
      //
      // NEG.1, HV.1, BID.S0, BUD.1, BSP.0 and PLC.0 each hand-wrote one, and BUD.1's own comment
      // recorded that the pattern does not scale: four MORE tabs were routed with no entry, so
      // `?tab=automations`, `?tab=dayparting`, `?tab=keyword-tracker` and `?tab=share-of-voice` all
      // sat on production returning 200 and rendering Apply Rules. **SOV.1 fixed those four**
      // (`f4bc68eb7`, landed mid-session) as four more literals — the seventh, eighth, ninth and
      // tenth copies of one rule.
      //
      // So this is not that fix; it is the collapse the file's own hand-off note asked for. The ten
      // destinations are IDENTICAL to SOV.1's — the derived output was diffed against the committed
      // config entry by entry, and `rulesTabRoutes.vitest.test.ts` pins all ten. What changes is
      // that the ELEVENTH cannot be forgotten: the guard fails when a tab is routed in `tabs.tsx`
      // with no entry here, and when an entry points at a directory with no `page.tsx`.
      //
      // ⚠ Order is load-bearing: these are literal-path rules and must stay ahead of anything
      // parameterised. They match on `has` rather than on the path, so their order among themselves
      // does not matter and nothing later can swallow them.
      ...tabRedirects(),
      // …and the bare index lands on Apply Rules (operator decision 2026-08-15). AFTER the `?tab=`
      // rules on purpose — no `has`, so ahead of them it would swallow all eleven.
      ...bareIndexRedirect(),

      // Phase 4 (2026-05-06): /pim/review → /catalog/organize.
      // Page does catalog organization, not a review queue; renamed
      // so the URL matches the behaviour. Permanent because the new
      // path is the canonical one going forward.
      { source: '/pim/review', destination: '/catalog/organize', permanent: true },
      { source: '/pim/review/:path*', destination: '/catalog/organize/:path*', permanent: true },
      { source: '/pim', destination: '/catalog/organize', permanent: true },

      // ── ACR.6 (Stage 6) — /marketing/advertising is retired ────────────────
      //
      // 39 of its 41 routes are gone; /marketing/ads is the console. Every
      // destination below answers the SAME question the old page answered —
      // where it did not, the capability was ported first (see ACR.6.0 in
      // docs/2026-08-05-ads-control-room-coverage-acr.md) or the page was
      // deleted because prod proved it had never been used.
      //
      // Done here rather than as redirect() stubs so the directory can actually
      // be deleted: a tree of one-line files is a tree that gets edited back
      // into pages. These are real 308s, so bookmarks and the operator runbook
      // keep working, and search engines/browsers stop re-asking.
      //
      // ORDER MATTERS. Next matches this array top-down, so every literal
      // /automation/* path must precede /automation/:id or the parameterised
      // rule swallows them.
      //
      // NOT redirected: /marketing/advertising/ngrams and .../funnel. Both are
      // interpretation surfaces a standing operator decision assigns to
      // Analytics, which another workstream owns. They keep working where they
      // are until that owner takes them.

      // Landing + interpretation → the Overview of the ads; the profit rows by
      // product, market and day are one view of its table.
      { source: '/marketing/advertising', destination: '/marketing/ads', permanent: true },
      { source: '/marketing/advertising/analytics', destination: '/marketing/ads', permanent: true },
      { source: '/marketing/advertising/momentum', destination: '/marketing/ads', permanent: true },
      { source: '/marketing/advertising/profit', destination: '/marketing/ads?by=day', permanent: true },
      // NEG.6 — the n-gram surface folded into Negative Targeting, which is the only place that can
      // act on a word rather than merely report it: its Words view (step 4, 2026-10-25). Literal path,
      // ahead of any parameterised one.
      { source: '/marketing/advertising/ngrams', destination: '/marketing/ads/rules-automation/negative-targeting?view=words', permanent: true },

      // Campaigns — ids carry across unchanged, so a deep link still lands on
      // the same campaign rather than on a list.
      { source: '/marketing/advertising/campaigns', destination: '/marketing/ads/campaigns', permanent: true },
      { source: '/marketing/advertising/campaigns/:id/ad-groups/:agId', destination: '/marketing/ads/campaigns/:id/ad-groups/:agId', permanent: true },
      { source: '/marketing/advertising/campaigns/:id', destination: '/marketing/ads/campaigns/:id', permanent: true },

      // Creation paths → the builder that does the same job.
      { source: '/marketing/advertising/create', destination: '/marketing/ads/campaign-builder/single', permanent: true },
      { source: '/marketing/advertising/architect', destination: '/marketing/ads/campaign-builder/sp-super-wizard', permanent: true },
      { source: '/marketing/advertising/goals', destination: '/marketing/ads/ai-advertising/new-goal', permanent: true },

      // Automation. Literals first — see the ordering note above.
      // The five that pointed at the bare index now name the Automations page directly — the bare
      // index 308s to /apply-rules (landing decision 2026-08-15), and these URLs were automation
      // pages, so riding the landing redirect would be both a two-hop chain and the wrong page.
      { source: '/marketing/advertising/automation/new', destination: '/marketing/ads/rules-automation/builder', permanent: true },
      { source: '/marketing/advertising/automation/library', destination: '/marketing/ads/rules-automation/automations', permanent: true },
      { source: '/marketing/advertising/automation/analytics', destination: '/marketing/ads/rules-automation/automations', permanent: true },
      { source: '/marketing/advertising/automation/health', destination: '/marketing/ads/health', permanent: true },
      { source: '/marketing/advertising/automation/executions/:id', destination: '/marketing/ads/rules-automation/control-room?tab=activity', permanent: true },
      { source: '/marketing/advertising/automation/executions', destination: '/marketing/ads/rules-automation/control-room?tab=activity', permanent: true },
      { source: '/marketing/advertising/automation/:id', destination: '/marketing/ads/rules-automation/automations', permanent: true },
      { source: '/marketing/advertising/automation', destination: '/marketing/ads/rules-automation/automations', permanent: true },
      { source: '/marketing/advertising/dayparting', destination: '/marketing/ads/rules-automation/dayparting', permanent: true },
      // SOV.1 — pointed at the route rather than at `?tab=share-of-voice`. It still worked via the
      // entry added above, but as a two-hop chain through a query param that only exists to be
      // redirected away from. One hop, and the legacy URL now names the page it means.
      { source: '/marketing/advertising/share-of-voice', destination: '/marketing/ads/rules-automation/share-of-voice', permanent: true },

      // The five optimiser engines feed the ranked Recommendations inbox; the
      // account-level planner is now a panel on that same page (ACR.6/R3).
      { source: '/marketing/advertising/autopilot', destination: '/marketing/ads/recommendations', permanent: true },
      { source: '/marketing/advertising/bid-optimizer', destination: '/marketing/ads/recommendations', permanent: true },
      { source: '/marketing/advertising/harvest', destination: '/marketing/ads/recommendations', permanent: true },
      { source: '/marketing/advertising/pacing', destination: '/marketing/ads/recommendations', permanent: true },
      { source: '/marketing/advertising/insights', destination: '/marketing/ads/recommendations', permanent: true },
      { source: '/marketing/advertising/recommendations', destination: '/marketing/ads/recommendations', permanent: true },

      // Health already renders retail-readiness; the probe console is a panel
      // on it since ACR.6/R12.
      { source: '/marketing/advertising/retail-readiness', destination: '/marketing/ads/health', permanent: true },
      { source: '/marketing/advertising/debug', destination: '/marketing/ads/health', permanent: true },

      // Budgets. Pools are a drawer on Budget Manager since ACR.6/R9.
      { source: '/marketing/advertising/budget-manager', destination: '/marketing/ads/budget-manager', permanent: true },
      { source: '/marketing/advertising/budget-pools/:id', destination: '/marketing/ads/budget-manager?tab=pools', permanent: true },
      { source: '/marketing/advertising/budget-pools', destination: '/marketing/ads/budget-manager?tab=pools', permanent: true },

      // Reporting. iROAS is a panel on the landing page since ACR.6/R7.
      { source: '/marketing/advertising/reports', destination: '/marketing/ads/reporting/pipeline', permanent: true },
      { source: '/marketing/advertising/search-terms', destination: '/marketing/ads/reporting/search-term', permanent: true },
      { source: '/marketing/advertising/incrementality', destination: '/marketing/ads/reporting', permanent: true },

      // Change feed. Writing an operator note moved with it (ACR.6/R6).
      { source: '/marketing/advertising/events', destination: '/marketing/ads/changelog', permanent: true },

      // Deleted outright, with prod row counts as the evidence:
      //   dsp          — 0 DSP campaigns ever created; the entitlement is
      //                  refused at Amazon, so it lands on Ad Manager.
      //   audiences    — 0 audiences; AMC likewise refused, so it lands on the
      //                  console's AMC section, which is where it would live if
      //                  the entitlement ever arrives.
      //   storage-age  — 0 rows; the ingest never populated. It was an FBA
      //                  inventory surface misfiled under ads, so it lands in
      //                  fulfillment rather than anywhere in the ads console.
      { source: '/marketing/advertising/dsp', destination: '/marketing/ads/campaigns', permanent: true },
      { source: '/marketing/advertising/audiences', destination: '/marketing/ads/amc/audiences', permanent: true },
      { source: '/marketing/advertising/storage-age', destination: '/fulfillment/replenishment', permanent: true },

      // Never an ads surface — Google/Meta catalogue exports (ACR.6/R11).
      { source: '/marketing/advertising/feeds', destination: '/marketing/ads/google', permanent: true },

      // ── NAF.SB.7 — the Agent Fleet left the ads console for /fleet ─────────
      //
      // It was never a marketing surface: the roster in docs/AGENT_FLEET.md
      // Part 6 already reaches catalog, pricing, inventory and platform-ops
      // analysts, and only the first cohort happens to be ads.
      //
      // These replace an optional catch-all page that called permanentRedirect().
      // That page DID redirect a browser, but only client-side: the ads layout
      // renders before the page, so the response has already begun streaming and
      // headers are gone by the time the redirect throws — 200 with the target in
      // the RSC payload, on dev AND on prod. Verified with curl against prod,
      // not assumed. Config redirects run before routing, so these are real 308s.
      //
      // NOT caught, deliberately: /marketing/ads/rules-automation/fleet/… , where
      // the components and the worker page still live. Different path, untouched.
      { source: '/marketing/ads/fleet', destination: '/fleet', permanent: true },
      // Two pages that only said what they would be one day (28 December 2026). Not permanent: a real page may take the address back.
      { source: '/fleet/files', destination: '/fleet', permanent: false },
      { source: '/fleet/cost', destination: '/fleet', permanent: false },
      { source: '/marketing/ads/fleet/:path*', destination: '/fleet/:path*', permanent: true },

      // ── Ads fix 7d (review 8.8) — the dead "trading desk" links ────────────
      // Automation notices (a halt, the anomaly breaker, auto-bid) linked to /marketing/trading-desk/automation,
      // a page that does not exist. New notices link to the Control Room, where Resume and the dial live; stored
      // notices keep the old link, so it lands there too. The old console's campaign links use
      // /marketing/trading-desk/campaigns/:id, also never a page: that is the Ad Manager's campaign page, which
      // takes the same local campaign id.
      { source: '/marketing/trading-desk/automation', destination: '/marketing/ads/rules-automation/control-room', permanent: true },
      { source: '/marketing/trading-desk/campaigns/:id', destination: '/marketing/ads/campaigns/:id', permanent: true },

      // ── OC (2026-10-06) — the old /marketing/ads-console is retired, Rank Control included ──
      // The Owner: "old ads console is legacy, we can remove it", once every job it does exists in the Ad Manager; and of
      // Rank Control: "I think we have the replacement" — the Hourly Bids page (hourly bid plans), which stays exactly
      // as it was. Every page lands on the Ad Manager page that does the same job; Rank Control lands on the Control
      // Room, where the Rank-defend engine is switched (the rank-defend alert links there too).
      { source: '/marketing/ads-console', destination: '/marketing/ads', permanent: true },
      { source: '/marketing/ads-console/overview', destination: '/marketing/ads', permanent: true },
      { source: '/marketing/ads-console/campaigns', destination: '/marketing/ads/campaigns', permanent: true },
      { source: '/marketing/ads-console/products', destination: '/marketing/ads/reporting/advertised-product', permanent: true },
      { source: '/marketing/ads-console/targeting', destination: '/marketing/ads/reporting/targeting', permanent: true },
      { source: '/marketing/ads-console/activity', destination: '/marketing/ads/rules-automation/control-room?tab=activity', permanent: true },
      { source: '/marketing/ads-console/bulk', destination: '/marketing/ads/bulk', permanent: true },
      // The old hub's ?tab=rank deep link (RC6.5) lands where Rank Control does. Ahead of the plain rule, which would take it.
      { source: '/marketing/ads-console/automation', has: [{ type: 'query', key: 'tab', value: 'rank' }], destination: '/marketing/ads/rules-automation/control-room', permanent: true },
      { source: '/marketing/ads-console/automation', destination: '/marketing/ads/rules-automation/automations', permanent: true },
      { source: '/marketing/ads-console/campaign-builder/guided', destination: '/marketing/ads/campaign-builder/guided', permanent: true },
      { source: '/marketing/ads-console/settings', destination: '/settings/advertising', permanent: true },
      // Rank Control lands on the Control Room, where the Rank-defend engine is switched (the Owner, 2026-10-06: Hourly
      // Bids stays as it is). Stored rank-defend alerts link to `/rank?mode=plan`; the destination's own empty `mode`
      // wins over the request's (Next merges the destination's query over the request's), so no stale filter rides along.
      { source: '/marketing/ads-console/rank', has: [{ type: 'query', key: 'mode' }], destination: '/marketing/ads/rules-automation/control-room?mode=', permanent: true },
      { source: '/marketing/ads-console/rank', destination: '/marketing/ads/rules-automation/control-room', permanent: true },

      // ── Reviews PR B (2026-10-26) — one Inbox for reviews and seller feedback ──
      // The Respond desk and the old Import page are retired: the Inbox answers, and its Import window opens from ?import=1.
      { source: '/marketing/reviews/desk', destination: '/marketing/reviews/inbox', permanent: true },
      { source: '/marketing/reviews/import', destination: '/marketing/reviews/inbox?import=1', permanent: true },
      // ── Reviews PR D (2026-10-26) — Reviews › Settings; the old review pages are retired ──
      // Advanced was a second Overview; the review automations live in Reviews › Settings › Automations; the old
      // seller-feedback page is the Inbox's Seller feedback tab.
      { source: '/marketing/reviews/advanced', destination: '/marketing/reviews', permanent: true },
      { source: '/marketing/reviews/automation', destination: '/marketing/reviews/settings?section=automations', permanent: true },
      { source: '/performance/feedback', destination: '/marketing/reviews/inbox?kind=seller', permanent: true },
      // ── Reviews PR E (2026-10-26) — Insights: themes, products, alerts, fixes, brief ──
      // The old Heatmap, By product, product page, Spikes, Actions and Spotlight pages are retired: each lands on the
      // Insights page that does its job (a product's page opens its pop-up over Products). Insights opens on Themes.
      { source: '/marketing/reviews/heatmap', destination: '/marketing/reviews/insights/themes', permanent: true },
      { source: '/marketing/reviews/by-product', destination: '/marketing/reviews/insights/products', permanent: true },
      { source: '/marketing/reviews/products/:id', destination: '/marketing/reviews/insights/products?product=:id', permanent: true },
      { source: '/marketing/reviews/spikes', destination: '/marketing/reviews/insights/alerts', permanent: true },
      { source: '/marketing/reviews/actions', destination: '/marketing/reviews/insights/fixes', permanent: true },
      { source: '/marketing/reviews/spotlight', destination: '/marketing/reviews/insights/brief', permanent: true },
      { source: '/marketing/reviews/insights', destination: '/marketing/reviews/insights/themes', permanent: true },

      // ── Bulk Operations build (2026-12-09) — the old Matrix grid and the dead bulk-actions dashboard retire into Bulk Operations ──
      // /catalog/matrix is replaced by the Bulk Operations sheet (same job: many products, title/price/status columns, bulk apply).
      // /dashboard/bulk-actions was dead (every call 404'd) — its live equivalent is History's Runs tab.
      { source: '/catalog/matrix', destination: '/bulk-operations', permanent: true },
      { source: '/dashboard/bulk-actions', destination: '/bulk-operations/history', permanent: true },

      // ── Outbound redesign U-A (2026-12-09) — the legacy /outbound page is gone ──
      // It was a broken copy of the listing push queue (its relative /api calls and a Next handler proxying to
      // localhost:3001 never reached the API). The push queue's own page does the job.
      { source: '/outbound', destination: '/channels/activity?kind=push', permanent: true },

      // ── Outbound v2 (2026-12-10) — Carriers, routing, FNSKU labels and MCF move under /fulfillment/outbound ──
      // One entry per move in fulfillment/_area/moves.cjs; each unit flips its own entry live with the PR that deletes the old page.
      ...fulfillmentRedirects(),

      // ── Content (2026-12-24) — one page with four tabs; every old address of it leads there ──
      ...contentRedirects(),

      // ── Insights (2026-12-24) — one page with four tabs; every old report page leads there ──
      ...insightsRedirects(),

      // ── Pricing (2026-12-24) — Prices, Sales and offers, Auto-pricing; every old price page leads there ──
      ...pricingRedirects(),

      // ── Channels and Settings (2026-12-24) — see channelsMoves.cjs: every old address leads to its new place ──
      ...channelsRedirects(),

      // ── Orders and Today (2026-12-24) — Needs you, All orders, Buyers; `/` is Today; see ordersMoves.cjs ──
      ...ordersRedirects(),

      // ── Returns (2026-12-24) — To do, Scan in, All returns, Claims, Why they come back, Rules; see returnsMoves.cjs ──
      ...returnsRedirects(),

      // ── Products and Listings (2026-12-24) — Not finished, AI texts, Not listed yet; see tabsMoves.cjs ──
      ...tabsRedirects(),
    ];
    // Config redirects run before the workspace rewrite. Keep legacy bookmarks
    // and routed tabs working with their original business context.
    if (process.env.NEXT_PUBLIC_WORKSPACES_ENABLED !== '1') return redirects;
    return [...redirects, ...redirects.filter(rule => rule.source.startsWith('/') && rule.destination.startsWith('/') && !rule.destination.startsWith('//')).map(rule => ({
      ...rule, source: `/w/:workspaceId${rule.source}`, destination: `/w/:workspaceId${rule.destination === '/' ? '' : rule.destination}`,
    }))];
  },
};

module.exports = nextConfig;
