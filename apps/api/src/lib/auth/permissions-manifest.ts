/**
 * Phase S2 (RBAC engine) — route → permission manifest.
 *
 * The single declaration of what permission every API route requires.
 * Rather than editing a `preHandler` onto 2,028 handlers across 149 files
 * (huge diff, touches the untouchable flat-file routes), one global hook
 * matches each request's ROUTE PATTERN (request.routeOptions.url, not the
 * concrete URL) against these ordered rules — first match wins.
 *
 * `PUBLIC` = intentionally unauthenticated (health, webhooks verified by
 * signature, OAuth callbacks, the auth entry points). `null` = UNMAPPED →
 * deny-by-default (403) and a CI test (rbac-coverage) fails the build, so
 * a new route is invisible until someone maps it here.
 *
 * Read vs write is the method class by default; known read-shaped POSTs
 * (search / bulk-fetch / preview / validate / estimate / generate) are
 * overridden to the module's view/read permission. Mapping CORRECTNESS is
 * further proven by the permission-matrix tests; this file's contract is
 * COMPLETENESS (no route unmapped) + sane defaults.
 */

import { PAGES as PG, FEATURES as F } from '@nexus/shared/permissions'

export const PUBLIC = 'PUBLIC' as const
export type RoutePermission = string | typeof PUBLIC | null

const READ = new Set(['GET', 'HEAD', 'OPTIONS'])
const isRead = (m: string) => READ.has(m.toUpperCase())

type Matcher = (method: string, path: string) => boolean

// Helpers -----------------------------------------------------------
const pfx = (p: string): Matcher => (_m, path) => path.startsWith(p)
const has = (s: string): Matcher => (_m, path) => path.includes(s)

// A rule needs the method to pick read vs write, so RW entries carry both.
interface RwRule {
  when: Matcher
  read: RoutePermission
  write: RoutePermission
}
type Entry = { fixed: RoutePermission; when: Matcher } | (RwRule & { fixed?: undefined })

const P = (perm: RoutePermission, when: Matcher): Entry => ({ fixed: perm, when })
const RW = (readPerm: RoutePermission, writePerm: RoutePermission, when: Matcher): Entry => ({
  read: readPerm,
  write: writePerm,
  when,
})

/** Exported for the order-sensitivity test — the manifest is first-match-wins,
 *  so its ORDER is part of its meaning and needs to be assertable. */
export const ENTRIES: Entry[] = [
  // Workspace routes require a live session and enforce membership within their plugin.
  P(PUBLIC, (_m, p) => p === '/api/workspaces' || p.startsWith('/api/workspaces/')),
  // ── PUBLIC: health / infra ──────────────────────────────────────
  P(PUBLIC, (_m, p) => ['/api/health', '/api/health/ready', '/admin/health', '/health', '/health/ready'].includes(p)),
  // P0.2 (docs/channel-connections/FINAL-PLAN.md) — these were PUBLIC: anyone could read queue and
  // sync metrics, retry or cancel jobs, pause or resume the queue, and change alert config. No
  // unauthenticated caller existed (one probe each in 7 days of production traffic, 2026-09-16);
  // Railway's health check does not use them. Same rule as /api/job-monitor below.
  RW(F.adminView, F.jobsManage, pfx('/api/monitoring')),
  RW(F.adminView, F.jobsManage, pfx('/monitoring')),

  // ── PUBLIC: webhook receivers (signature-verified, not session) ──
  P(PUBLIC, pfx('/webhooks/')),
  P(PUBLIC, pfx('/api/webhooks/')),
  P(PUBLIC, has('/_webhooks/')),
  P(PUBLIC, pfx('/api/assets/_webhooks/')),

  // AMS.1 — Amazon Marketing Stream ingest. A webhook receiver like the ones above: the AMS
  // subscription delivers Ads API → the operator's AWS Firehose/Lambda → this endpoint, which
  // authenticates the SENDER with the `x-ams-secret` shared secret (NEXUS_AMS_INGEST_SECRET, set
  // in production). A forwarder has no session, so the session check can never be the right gate.
  //
  // Without this entry the route fell through to the /api/advertising catch-all below, which
  // demands `ads.campaigns.manage` on writes, and RBAC rejected every delivery BEFORE the secret
  // check ran: 35,614 rejections in 24h, unbroken since 2026-07-03, while `ams-sqs-poll` received
  // nothing — 70 new hourly rows in a week. The dayparting heatmap has been reading a feed that
  // stopped a month ago.
  //
  // Scoped as tightly as the deny-by-default model allows: this exact path, POST only. Everything
  // else under /api/advertising keeps its permissions.
  P(PUBLIC, (m, p) => m.toUpperCase() === 'POST' && p === '/api/advertising/marketing-stream/ingest'),

  // ── PUBLIC: OAuth callbacks (browser redirect / partner-initiated)
  // CX.0 (S4): only the browser-redirect callback is public; /connect is
  // session-gated by the adsConnect rule below.
  P(PUBLIC, (_m, p) => p === '/api/amazon-ads/auth/callback'),

  // ── Auth surface ────────────────────────────────────────────────
  // Entry points anyone must reach unauthenticated:
  P(PUBLIC, (_m, p) =>
    p === '/api/auth/csrf' ||
    p === '/api/auth/login' ||
    p === '/api/auth/logout' ||
    p === '/api/auth/me' ||
    p === '/api/auth/workspace-invitations/preview' ||
    p === '/api/auth/workspace-invitations/accept' ||
    p === '/api/auth/password/reset-request' ||
    p === '/api/auth/password/reset' ||
    p === '/api/auth/password/reset/preview' ||
    p === '/api/auth/email/confirm' ||
    p === '/api/auth/email/confirm/preview' ||
    p === '/api/auth/invitations/accept' ||
    p === '/api/auth/invitations/accept/preview'),
  // MCP.5 — OAuth for connecting Claude (routes/oauth.routes.ts). Claude calls the token,
  // registration and revocation endpoints with no session; the consent routes guard themselves
  // (session, 2FA, CSRF) like /api/auth/*, and name their business explicitly.
  P(PUBLIC, (_m, p) => p.startsWith('/api/oauth/')),
  // MCP.7 — the MCP endpoint and its RFC 9728 document (routes/mcp.routes.ts). Claude sends a
  // Bearer token, never a session: the route verifies it and takes the business from it alone.
  // C4 — /mcp/w/:workspaceId is one business's own URL: a token issued for it works there only.
  P(PUBLIC, (_m, p) =>
    p === '/mcp' ||
    p.startsWith('/mcp/w/') ||
    p === '/.well-known/oauth-protected-resource' ||
    p.startsWith('/.well-known/oauth-protected-resource/')),
  // Owner-gated auth admin (also guarded in S1 by requireOwner):
  P(F.usersManage, (_m, p) => p === '/api/auth/logout-all'),
  RW(F.invitationsManage, F.invitationsManage, pfx('/api/auth/invitations')),
  // Self-service 2FA (S5): any authenticated user manages their own — the
  // handler operates on req.authUser, so pages.dashboard = "signed in".
  P(PG.dashboard, pfx('/api/auth/2fa')),
  // Password changes are self-service; the handler verifies the current password and session.
  P(PG.dashboard, (m, p) => m.toUpperCase() === 'POST' && p === '/api/auth/password/change'),
  // One's own e-mail: the handler asks for the password (and the code of the phone) and works on req.authUser only.
  P(PG.dashboard, (_m, p) => p === '/api/auth/email/change'),

  // ── Team & Access (S4 console) ──────────────────────────────────
  RW(F.usersManage, F.usersManage, pfx('/api/team/users')),
  RW(F.rolesManage, F.rolesManage, pfx('/api/team/roles')),
  // ── Channels and Settings (routes/channel-desk.routes.ts, change-history.routes.ts, deleted.routes.ts) ──
  // Deleting for good is its own right (admin.purge: owners and admins), whatever the thing is: the right to edit an order or to
  // make a purchase order moves it to "Deleted" and back, never away for ever. Before the page rules of each thing.
  P(F.adminPurge, (m, p) => m.toUpperCase() === 'POST' && (p.endsWith('/bulk-hard-delete') || p === '/api/deleted/for-good' || p === '/api/content/library/bin/delete-for-good' || p === '/api/outbound-queue/purge-failed')),
  // What is deleted: each kind is shown, and put back, with the rights of its own page (checked in the service).
  P(PG.dashboard, pfx('/api/deleted')),
  // Everybody with the page reads the Channels area; a press needs the right of what it does. Only the look before "Fix" is a
  // POST that reads.
  P(PG.syncLogs, (m, p) => m.toUpperCase() === 'POST' && p === '/api/channel-desk/problems/fix/look'),
  P(F.listingsEdit, (m, p) => m.toUpperCase() === 'POST' && p === '/api/channel-desk/problems/fix'),
  // The value lists are field mapping: the same right as the push rules (/api/pim).
  RW(F.pimManage, F.pimManage, (m, p) => p.startsWith('/api/channel-desk/values') || p.startsWith('/api/channel-desk/sizes')),
  // The right to the logs shows what goes in and out, never a sign-in: its dates, its name at the channel and its history ask the right of the connections.
  // So does the switch of a market: it stops the reading of orders.
  P(F.settingsIntegrationsManage, (_m, p) => p === '/api/channel-desk/accounts/:id/connection' || p === '/api/channel-desk/accounts/:id/log' || p === '/api/channel-desk/markets/:market'),
  RW(PG.syncLogs, F.syncManage, pfx('/api/channel-desk')),
  // The history of changes. An Undo is a change of the thing itself: its own right is checked in the service, with this one.
  P(F.auditView, pfx('/api/change-history')),
  // Stops or starts sending to a channel, or queues a price or a stock number for it: never the right to run a report.
  P(F.syncManage, (m, p) => m.toUpperCase() === 'POST' && (p === '/api/dashboard/circuit-breakers/:channel/reset' || p === '/api/dashboard/stock-drift/:id/resync')),
  P(F.auditView, pfx('/api/audit-log')),
  P(F.auditView, (_m, p) => p === '/api/events'),
  P(F.sessionsManage, pfx('/api/team/sessions')),
  // MCP full control C5 — how far Claude may go without a person in this business (routes/claude-control.routes.ts):
  // reading needs ai.view. A brake is easy: Pause and lowering a level or the cap need only ai.run (anyone who may use
  // Claude here). Resume needs settings.security.manage; raising a level, changing limits or raising the cap reach the
  // service with ai.run and are refused there without settings.security.manage and a fresh 2FA code. Exactly this
  // prefix: /api/claude-… is not matched.
  P(F.settingsSecurityManage, (m, p) => m.toUpperCase() === 'POST' && p === '/api/claude/resume'),
  RW(F.aiView, F.aiRun, (_m, p) => p.startsWith('/api/claude/')),
  // MCP.6 — a business's Claude connections (routes/oauth-grants.routes.ts): whoever manages its sessions.
  P(F.sessionsManage, (_m, p) => p === '/api/connected-apps' || p.startsWith('/api/connected-apps/')),

  // ── Settings / connections ──────────────────────────────────────
  RW(F.settingsApikeysManage, F.settingsApikeysManage, pfx('/api/settings/api-keys')),
  RW(F.settingsWebhooksManage, F.settingsWebhooksManage, pfx('/api/settings/webhooks')),
  RW(F.settingsPrivacyManage, F.settingsPrivacyManage, pfx('/api/settings/privacy')),
  RW(F.settingsSecurityManage, F.settingsSecurityManage, pfx('/api/settings/2fa')),
  // A person's own sign-ins, sign-in history and photo: the routes read and change the signed-in person's rows only.
  P(PG.dashboard, (_m, p) => p === '/api/settings/sessions' || p.startsWith('/api/settings/sessions/') || p === '/api/settings/login-history' || p === '/api/settings/profile/avatar'),
  // MCP.6 — a person's own Claude connections, in every business: self-service like /api/auth/2fa.
  // An identity route (personalSettingsRoute); the service reads and revokes the signed-in person's only.
  P(PG.dashboard, (_m, p) => p === '/api/settings/connected-apps' || p.startsWith('/api/settings/connected-apps/')),
  // What reaches ME: the service reads and writes the signed-in person's own row only.
  P(PG.dashboard, (_m, p) => p === '/api/settings/my-alerts' || p === '/api/settings/my-mails'),
  // FBA v3 FB-6 — supply alert settings + their delivery log: read with settings, changed by Owner / admins (X17).
  RW(F.settingsView, F.settingsNotificationsEdit, pfx('/api/settings/notifications/supply-alerts')),
  RW(F.settingsView, F.settingsNotificationsEdit, pfx('/api/settings/notifications')),
  RW(F.settingsView, F.settingsWorkspaceEdit, pfx('/api/settings/profile')),
  RW(F.settingsView, F.settingsWorkspaceEdit, pfx('/api/settings')),
  RW(F.settingsView, F.settingsWorkspaceEdit, pfx('/api/brand-settings')),
  // ── MAP.0/MAP.1 — accounts ──────────────────────────────────────
  // Order matters: permissionForRoute is FIRST-MATCH-WINS, so the diagnostics
  // prefix must precede the broader /api/accounts one or it can never be hit.
  // Diagnostics exposes index definitions and row counts — integration detail.
  P(F.settingsIntegrationsManage, pfx('/api/accounts/diagnostics')),
  // READ backs the top-right chip, which renders on every page, so gating it
  // behind settings access would blank the chrome for most operators. Signed-in is
  // the right bar: it names connected accounts and holds no secrets.
  // WRITE is a different question — relabelling an account, moving the primary or
  // disconnecting one is integration management, and MAP.8 will narrow it further
  // to per-account scope.
  // BP.S1c — sharing an account with another business. BEFORE the broad
  // /api/accounts entry (first match wins), because that one reads at
  // PG.dashboard and these lists NAME other business profiles. Reading and
  // writing both sit at integration management; the OWNER-of-both-sides rule
  // lives in channel-account-grant.service.ts, which the manifest cannot express.
  P(F.settingsIntegrationsManage, (_m, p) => /^\/api\/accounts\/[^/]+\/grants(?:\/|$)/.test(p)),
  P(F.settingsIntegrationsManage, pfx('/api/accounts/shared-with-me')),
  RW(PG.dashboard, F.settingsIntegrationsManage, pfx('/api/accounts')),
  // AE.2 — assortments are product sets (products permissions). Shares name other businesses, so they
  // sit at the business-settings bar; the OWNER checks for both sides are in assortment-share.service.
  RW(F.productsView, F.productsEdit, pfx('/api/assortments')),
  P(F.settingsWorkspaceEdit, pfx('/api/assortment-shares')),
  P(F.settingsWorkspaceEdit, pfx('/api/assortment-copy-runs')),
  // AE.4 — a followed product's link: reading it is a product read; "Follow again" edits the product.
  RW(F.productsView, F.productsEdit, pfx('/api/catalog-links')),
  // Shared stock (2026-09-19). The profile switch names another business (like product shares), so it
  // sits at the business-settings bar; the product switch is a stock setting. Reads are stock reads.
  // OWNER checks for both are in services/stock-pool/, with the database guards behind them.
  P(F.inventoryView, (m, p) => m === 'GET' && p.startsWith('/api/stock-pool/')),
  P(F.settingsWorkspaceEdit, (m, p) => m === 'POST' && p.startsWith('/api/stock-pool/grants')),
  P(F.inventoryAdjust, (m, p) => m === 'POST' && p.startsWith('/api/stock-pool/products/')),
  // Which accounts there are: whoever sees listings (the studio and Publish list them). Without the right to manage connections the
  // route leaves out all but the name and the state (FOR_LISTINGS in connections.routes.ts). Every change stays below.
  P(F.listingsView, (m, p) => isRead(m) && p === '/api/connections'),
  RW(F.settingsIntegrationsManage, F.settingsIntegrationsManage, pfx('/api/connections')),
  RW(F.settingsIntegrationsManage, F.settingsIntegrationsManage, (_m, p) => p.includes('/setup') && p.startsWith('/api/shopify')),
  // The Shopify orders shadow report (read-only counts before order ingest): the people who manage
  // connections. It spends the account's Shopify read budget, so it is not a general orders read.
  P(F.settingsIntegrationsManage, (_m, p) => p === '/api/shopify/shadow-report/:accountId'),
  // Shopify order import per account: its start date (T0, set once) and the order webhooks it registers.
  P(F.settingsIntegrationsManage, (_m, p) => p === '/api/shopify/order-import/:accountId' || p === '/api/shopify/order-import/:accountId/look' || p === '/api/shopify/order-import/:accountId/start'),
  // Shopify marketing consent (2026-10-26) — the one-time backfill of buyers' e-mail consent, by the same people.
  P(F.settingsIntegrationsManage, (_m, p) => p === '/api/shopify/marketing-consent/:accountId/backfill'),

  // ── Channel connect/disconnect (OAuth-adjacent, session-gated) ──
  // CX.1 — the shared connect flow. Only the browser-redirect callback is public.
  P(PUBLIC, (m, p) => m.toUpperCase() === 'GET' && p.startsWith('/api/cx/callback/')),
  RW(F.channelsConnect, F.channelsConnect, pfx('/api/cx/connect/')),
  RW(F.settingsIntegrationsManage, F.settingsIntegrationsManage, pfx('/api/cx/connections')),
  // P0.5 — our app secrets' expiry dates (never a secret): the same people who manage connections.
  RW(F.settingsIntegrationsManage, F.settingsIntegrationsManage, pfx('/api/cx/apps')),
  // Google Ads step 1a — the Google connection's account choice (C1–C3): read by those who manage connections,
  // the choice itself by those who connect ads accounts.
  P(F.settingsIntegrationsManage, (m, p) => isRead(m) && (p === '/api/google-ads/connections' || /^\/api\/google-ads\/connections\/[^/]+\/choices$/.test(p))),
  P(F.adsConnect, (m, p) => m.toUpperCase() === 'PUT' && /^\/api\/google-ads\/connections\/[^/]+\/selection$/.test(p)),
  // Google Ads step 1a — the read-only Google Ads tab (R1–R4) and its "Read now" (the ads sync permission).
  P(F.adsView, (m, p) => isRead(m) && /^\/api\/google-ads\/(overview|campaigns(\/[^/]+\/(days|changes))?|ad-groups|keywords|negatives|search-terms|brand-split|asset-groups|products|acts-on-its-own|recommendations|alerts|disapprovals)$/.test(p)),
  P(F.adsCampaignsManage, (m, p) => m.toUpperCase() === 'POST' && p === '/api/google-ads/sync'),
  // Meta ads step 1 — the Meta connection: connecting and replacing its credentials (app id, app secret, system-user
  // token) is connecting a channel; its health, token check and asset list are integration management; the asset choice
  // is connecting ads (as Google's).
  P(F.channelsConnect, (m, p) => (m.toUpperCase() === 'POST' && p === '/api/meta-ads/connect') || (m.toUpperCase() === 'PUT' && /^\/api\/meta-ads\/connections\/[^/]+\/credentials$/.test(p))),
  P(F.settingsIntegrationsManage, (m, p) => (isRead(m) && (p === '/api/meta-ads/connections' || /^\/api\/meta-ads\/connections\/[^/]+\/choices$/.test(p))) || (m.toUpperCase() === 'POST' && /^\/api\/meta-ads\/connections\/[^/]+\/token-check$/.test(p))),
  P(F.adsConnect, (m, p) => m.toUpperCase() === 'PUT' && /^\/api\/meta-ads\/connections\/[^/]+\/selection$/.test(p)),
  // Meta ads step 33 (D2) — the "Send sales to Meta" switch: read by those who manage connections; turned on or off only by
  // those who manage the business's security (buyers' hashed contact data leaves Nexus), as "Claude's changes need no
  // approval".
  P(F.settingsIntegrationsManage, (m, p) => isRead(m) && p === '/api/meta-ads/conversions-api'),
  P(F.settingsSecurityManage, (m, p) => m.toUpperCase() === 'PUT' && p === '/api/meta-ads/conversions-api'),
  // Meta consent PR 2 — the "Upload customer lists to Meta" switch: the same split as "Send sales to Meta" (buyers' hashed
  // e-mails leave Nexus while it is on).
  P(F.settingsIntegrationsManage, (m, p) => isRead(m) && p === '/api/meta-ads/customer-lists'),
  P(F.settingsSecurityManage, (m, p) => m.toUpperCase() === 'PUT' && p === '/api/meta-ads/customer-lists'),
  // Meta ads step 2 — the read-only Ads › Meta tab and its "Read now" (the ads sync permission), as Google's.
  P(F.adsView, (m, p) => isRead(m) && /^\/api\/meta-ads\/(overview|campaigns(\/[^/]+\/days)?|adsets|ads)$/.test(p)),
  P(F.adsCampaignsManage, (m, p) => m.toUpperCase() === 'POST' && p === '/api/meta-ads/sync'),
  P(F.settingsIntegrationsManage, pfx('/api/cx/channels')),
  // P3.6 — the channel health dashboard and the per-change trace. Read-only, and the
  // same people who manage connections: both answer questions ABOUT the channels this
  // business has connected, and the trace names listings and products.
  P(F.settingsIntegrationsManage, pfx('/api/cx/health')),
  P(F.settingsIntegrationsManage, pfx('/api/cx/trace/')),
  RW(F.channelsConnect, F.channelsConnect, pfx('/api/ebay/auth')),
  RW(F.adsConnect, F.adsConnect, pfx('/api/amazon-ads/auth')), // (callback already PUBLIC above)

  // ── S2 coverage: public token endpoints (server-side) ──────────
  P(PUBLIC, pfx('/api/po/ack/')),
  P(PUBLIC, pfx('/api/po/approve/')),
  P(PUBLIC, pfx('/api/r/')),
  P(PUBLIC, (m, p) => isRead(m) && (p.startsWith('/api/public/track/') || p.startsWith('/api/public/seller/'))),
  P(PUBLIC, (_m, p) => p === '/api/email/unsubscribe'),

  // ── S2 coverage: nav rail counts (any authenticated user) ──────
  P(PG.dashboard, (_m, p) => p === '/api/sidebar/counts'),

  // ── S2 coverage: AI / agents ───────────────────────────────────
  P(F.aiUsageView, pfx('/api/ai/usage')),
  RW(F.aiView, F.aiRun, pfx('/api/ai/')),
  // A tool's policy (on/off, approval, hourly limit) is a security setting, not an AI action.
  P(F.settingsSecurityManage, (m, p) => m.toUpperCase() === 'PUT' && p === '/api/agent/tools/:name'),
  RW(F.aiView, F.aiRun, pfx('/api/agent/')),
  RW(F.adminView, F.jobsManage, pfx('/api/cockpit/')),

  // ── S2 coverage: listings under /api/listings ──────────────────
  // Item ID control (step I1): checking, linking and clearing a listing's channel id is listing recovery — the
  // permission Claude's link-channel-id / unlink-channel-id also require. Before the /api/listings catch-all below.
  P(F.listingsRecover, (m, p) => pfx('/api/listings/')(m, p) && has('/channel-id/')(m, p)),
  P(F.listingsPublish, (m, p) => pfx('/api/listings')(m, p) && (has('/bulk-action')(m, p) || has('/cascade')(m, p))),
  RW(F.listingsView, F.listingsEdit, pfx('/api/listings')),
  P(F.marketingPublish, pfx('/api/image-publish-jobs')),

  // ── S2 coverage: catalog / PIM sub-resources ───────────────────
  // The Products page's "New product" dialog creates one DRAFT product: `products.create`, not the `/api/products`
  // prefix rule's products.edit below (GET /api/products, the list, stays products.view there).
  P(F.productsCreate, (m, p) => m === 'POST' && p === '/api/products'),
  // Every studio publication route is publishing, S10's "Delete the old SKU again" included (Owner 2026-10-19: deletes in
  // the publish flows need products.publish, no separate delete permission).
  P(F.productsPublish, (_m, p) => /^\/api\/products\/[^/]+\/studio-publication(?:\/|$)/.test(p)),
  // Sheet publish parity, step 4 — the publish history. Reading runs is a view for anyone in the business; the exact request a
  // listing received shows raw seller and item identifiers, so it needs products.publish. /api/products/:id/publications is a
  // GET under the /api/products prefix rule (products.view).
  P(F.productsPublish, (_m, p) => /^\/api\/publications\/[^/]+\/listings\/[^/]+\/request$/.test(p)),
  RW(F.productsView, F.productsPublish, (_m, p) => p === '/api/publications' || p.startsWith('/api/publications/')),
  // Sheet publish parity, step 5 — a publication batch sends reviews to channels; reading or cancelling one is part of publishing.
  P(F.productsPublish, (_m, p) => p === '/api/publication-batches' || p.startsWith('/api/publication-batches/')),
  // Publish on a day: seeing the plans is a view, as the publish history; planning, moving and taking back is publishing.
  RW(F.productsView, F.productsPublish, (_m, p) => p === '/api/publish-plans' || p.startsWith('/api/publish-plans/')),
  // Sheet publish parity, step 7 — the Status column's changes. Ending a live listing is a delete (house rule A-10, like
  // /api/ebay/flat-file/delete); pausing, resuming and relisting are publishing. The state read is a GET under the
  // /api/products prefix rule (products.view). Both rules precede that prefix rule.
  // Build shape v2 — Delete (remove the listing from the channel) is a delete too.
  P(F.productsDelete, (m, p) => m === 'POST' && /^\/api\/products\/[^/]+\/listing-actions\/(end|delete)\/(preview|run)$/.test(p)),
  // Delete rows from the product sheet (Owner 2026-10-06): the check reads (products.view); deleting and its Undo move products to
  // and from the recycle bin and archive extra listings (products.delete). Both before the /api/products prefix rule.
  P(F.productsView, (m, p) => m === 'POST' && /^\/api\/products\/[^/]+\/sheet-rows\/delete\/preview$/.test(p)),
  P(F.productsDelete, (m, p) => m === 'POST' && /^\/api\/products\/[^/]+\/sheet-rows\/(delete\/run|restore)$/.test(p)),
  P(F.productsPublish, (m, p) => m === 'POST' && /^\/api\/products\/[^/]+\/listing-actions\/[^/]+\/(preview|run)$/.test(p)),
  // Sheet publish parity, build shape v2 — the waiting Action and Status values of listing rows (publish-actions.routes.ts).
  // Setting a value sends nothing, but it is what Publish will send, so it needs what sending it needs: publishing, Delete
  // (Action) and Ended (Status) included (Owner 2026-10-19: no separate delete permission in the publish flows). Each value
  // has its own path; the service checks again. The read is a GET under the /api/products prefix rule (products.view).
  P(F.productsPublish, (m, p) => m === 'PUT' && /^\/api\/products\/[^/]+\/studio\/publish-actions\/(send\/(partial|full|delete)|status\/(active|inactive|ended|not_listed|none))$/.test(p)),
  // Sheet pop-up P3 A3 — "New attribute" from the variation pop-up creates a dictionary attribute and places it in a family:
  // what `/api/attributes` and `/api/families` require, never the `/api/products` rule's products.edit below.
  P(F.pimManage, (m, p) => m === 'POST' && /^\/api\/products\/[^/]+\/studio\/own-axis-attribute$/.test(p)),
  RW(F.pimManage, F.pimManage, pfx('/api/attribute-groups')),
  RW(F.pimManage, F.pimManage, pfx('/api/attribute-options')),
  RW(F.pimManage, F.pimManage, pfx('/api/family-attributes')),
  RW(F.pimManage, F.pimManage, pfx('/api/workflow-stages')),
  RW(F.pimManage, F.pimManage, pfx('/api/workflow-comments')),
  RW(F.productsEdit, F.productsEdit, pfx('/api/tags')),
  RW(F.productsView, F.productsEdit, pfx('/api/saved-views')),
  // 2026-10-01 — a person's own product sheet layout (the same in every business profile), read and kept like saved views.
  RW(F.productsView, F.productsEdit, pfx('/api/sheet-layouts')),
  RW(F.productsView, F.productsEdit, pfx('/api/bundles')),
  RW(F.productsView, F.productsBulkRun, pfx('/api/bulk-ops')),

  // ── S2 coverage: DAM / brand sub-resources ─────────────────────
  RW(F.assetsManage, F.assetsManage, pfx('/api/asset-')),
  RW(F.aplusManage, F.aplusManage, pfx('/api/aplus-modules')),
  RW(F.brandManage, F.brandManage, pfx('/api/brand-watermarks')),

  // FBA v3 FB-9 — case-pack templates are case sizes: the same permission as the Matrix Case pop-up (`/api/stock`).
  // The carton plan writes nothing: a POST only because it carries the lines.
  P(F.inventoryView, (m, p) => m === 'POST' && p === '/api/fba/case-packs/plan'),
  RW(F.inventoryView, F.inventoryAdjust, pfx('/api/fba/case-packs')),
  // FBA v3 FW-29 — the business's own box sizes, as the case packs.
  RW(F.inventoryView, F.inventoryAdjust, pfx('/api/fba/box-sizes')),
  // ── S2 coverage: FBA inbound v2 (actual path /api/fba/inbound) ──
  // FBA v3 FB-10 — per-market FBA settings, guarded like the FBA automation settings; the Owner-only parts (terms tick,
  // capacity, pallets on) are checked in services/fba-automation/market-settings.service.ts from the session's roles.
  RW(F.inboundManage, F.inboundManage, pfx('/api/fba/inbound/settings/markets')),
  RW(F.inboundManage, F.inboundManage, pfx('/api/fba/inbound')),

  // ── S2 coverage: email suppressions (GDPR) ─────────────────────
  RW(F.settingsPrivacyManage, F.settingsPrivacyManage, pfx('/api/email/suppressions')),

  // ── Orders: fiscal dispatch (MCP full control 07 O1) ───────────
  // Sending the day's corrispettivi to the RT is a fiscal act, not an export. It must precede the Orders section's
  // `/api/corrispettivi` rule (orders.export), which keeps the XML and the preview.
  P(F.ordersEdit, (m, p) => m.toUpperCase() === 'POST' && p.startsWith('/api/corrispettivi') && has('/dispatch')(m, p)),

  // ── S2 coverage: internal service-to-service ───────────────────
  // NOTE: called by the bidding-engine microservice, not humans — it has
  // no session. Before NEXUS_RBAC_MODE=enforce this must move to API-key
  // (requireApiKeyScope) service auth, else the microservice 403s. Tracked
  // as an S2 follow-up; mapped (not PUBLIC) so it isn't silently open.
  // EV.5 — the bidding-engine's internal contract. PUBLIC at the RBAC layer and
  // authenticated by a shared secret in the handler (`x-internal-token` vs
  // NEXUS_INTERNAL_API_TOKEN), exactly like the webhook receivers and the AMS
  // ingest above.
  //
  // 🔴 THIS IS THE AMS.1 BUG, REPEATED. The route was mapped to
  // ads.automation.manage, so rbacHook denied every call 401 `unauthenticated`
  // BEFORE `internalAuthed` ever ran — a service caller has no session, so the
  // session check can never be the right gate. AMS.1 records the same mistake
  // costing 35,614 silent rejections in 24h. Measured here the same way: with
  // NEXUS_INTERNAL_API_TOKEN correctly set and a matching header, the endpoint
  // still returned 401.
  //
  // The secret IS the gate and it fails closed: `internalAuthed` returns false
  // when the env var is unset, so an unconfigured deployment refuses
  // everything rather than opening the route. None of the response's fields are
  // in the financial restricted registry, so PUBLIC costs no field masking.
  P(PUBLIC, pfx('/api/internal/bidding')),

  // Shopify publication controls must precede the broad advertising /automation matcher.
  P(F.productsPublish, (m, p) => m !== 'GET' && /^\/api\/products\/[^/]+\/shopify-linked\/(synchronize|advance|entry|enable-field|automation|automation-check)$/.test(p)),

  // PR.1 Presence W0: specific rules precede every channel/product prefix.
  P(F.productsDelete, (m, p) => m === 'POST' && (p === '/api/amazon/flat-file/remove' || p === '/api/products/bulk-hard-delete')),
  // 🔴 PLAN Step 1.4 / amendment A-10 — the eBay twin of the line above.
  //
  // `/api/amazon/flat-file/remove` was carved out to products.delete here; its eBay counterpart
  // was not, so `/api/ebay/flat-file/delete` fell through to `pfx('/api/ebay/flat-file')` below
  // and resolved to listings.flatfile.edit — an EDIT-class permission ending live eBay listings
  // permanently. The route carries no preHandler assertion of its own, so this table was the only
  // thing deciding. Two sibling destructive routes, two different answers.
  //
  // Measured on production before changing it (2026-09-22): of 6 roles, `listings.flatfile.edit`
  // is held by ADMIN and OPS_MANAGER, and BOTH also hold `products.delete`. So ZERO roles lose the
  // action today; this binds future custom roles, which is the point of it. OWNER is implicit-all
  // and never reads this table.
  //
  // It must stay ABOVE the `/api/ebay/flat-file` prefix rule — `pfx` is `startsWith` and matching
  // is first-wins, which is the shadowing class permissions-manifest-order.vitest.test.ts exists
  // to catch. Both paths are pinned there.
  P(F.productsDelete, (m, p) => m === 'POST' && p === '/api/ebay/flat-file/delete'),
  P(F.productsDelete, (m, p) => m === 'POST' && p === '/api/products/delist-cascade/cancel'),
  P(F.productsEdit, (m, p) => m === 'PUT' && /^\/api\/products\/[^/]+\/matrix\/channel-listing\/[^/]+$/.test(p)),
  P(F.productsDelete, (m, p) => m === 'POST' && /^\/api\/products\/[^/]+\/recover$/.test(p)),
  P(F.productsView, (m, p) => (m === 'POST' && /^\/api\/products\/[^/]+\/recover\/preview$/.test(p)) || (m === 'GET' && /^\/api\/products\/[^/]+\/recover\/events$/.test(p))),
  P(F.productsEdit, (m, p) => m === 'POST' && p === '/etsy/sync/listings'),
  P(F.inventoryAdjust, (m, p) => m === 'POST' && p === '/etsy/sync/inventory/from-etsy'),
  P(F.ordersEdit, (m, p) => m === 'POST' && p === '/etsy/sync/orders'),
  P(F.productsPublish, (m, p) => m === 'POST' && (p === '/etsy/sync/inventory/to-etsy' || /^\/etsy\/orders\/[^/]+\/(?:status|fulfillment)$/.test(p))),

  // ── Stock, supply and pricing on their REAL paths (MCP full control S1, 08 §1.4 F4 and F11) ──
  // Above the advertising block on purpose: its `has('/automation')` hands EVERY path holding '/automation' to the ad
  // permission, so the replenishment automation (a purchasing rule, not an ad) resolved to ads.automation.manage.
  RW(F.replenishmentView, F.replenishmentRun, pfx('/api/fulfillment/replenishment/automation')),
  // F4 — the cost grid's write is a cost edit. The old rule named `/api/product-costs`, a path no route has, so the
  // write fell through to the products prefix and needed products.edit only.
  RW(F.productsView, F.pricingCostsEdit, (_m, p) => p === '/api/products/costs'),
  // F11 — eBay volume pricing lives under /api/ebay (the old `/api/ebay-volume-pricing` rule matched nothing): a volume
  // promotion is a price, so changing one is a pricing edit, never the channel-sync default.
  RW(F.listingsView, F.pricingEdit, pfx('/api/ebay/volume-promotions')),
  RW(F.listingsView, F.pricingEdit, pfx('/api/ebay/volume-tier-templates')),
  // F11 — FBA inbound v1 is inbound work, like v2 (`/api/fba/inbound`) and `/api/fulfillment/inbound`, never a stock edit.
  RW(F.inboundManage, F.inboundManage, pfx('/api/fulfillment/fba/')),
  // F11 — a PO template makes purchase orders.
  RW(F.poView, F.poCreate, pfx('/api/fulfillment/po-templates')),
  // Transfers, counts and lots carry their own permissions (every system role that holds inventory.adjust holds all three).
  RW(F.inventoryView, F.stockTransfer, (_m, p) => p === '/api/stock/transfer' || p === '/api/stock/bulk-transfer' || p === '/api/stock/bins/move'),
  RW(F.inventoryView, F.stockCount, pfx('/api/fulfillment/cycle-counts')),
  RW(F.inventoryView, F.lotsManage, (_m, p) => /^\/api\/stock\/(?:lots|recalls|serials)(?:\/|$)/.test(p)),

  // ── Advertising ─────────────────────────────────────────────────
  // RPT.5 — saved report definitions. Scoped ABOVE the catch-all on purpose:
  // without this, saving a personal view falls through to the /api/advertising
  // write rule and demands `ads.campaigns.manage`, so an analyst with read access
  // could look at a report but not save the filters they just set. A saved report
  // is a named query over data the caller can already read — it changes nothing
  // about the account and touches no channel. Still mapped (never PUBLIC), and
  // still scoped to this exact prefix; every other advertising write is unchanged.
  P(F.adsView, (m, p) => p.startsWith('/api/advertising/reporting/saved')),
  // GX.8 — a saved view is the operator's own arrangement of a page they can already read.
  P(F.adsView, (m, p) => p.startsWith('/api/advertising/reporting/views')),
  P(F.adsView, (m, p) => p.startsWith('/api/advertising/reporting/schedules')),
  // RPT.7 — importing a console export writes only to the import's OWN tables and
  // never touches campaigns, bids or budgets, so it sits with the other reporting
  // reads rather than behind ads.campaigns.manage.
  P(F.adsView, (m, p) => p.startsWith('/api/advertising/reporting/imports')),
  P(F.adsView, (m, p) => p.startsWith('/api/advertising/reporting/custom-metrics')),
  // RPT.15 — resolving a share token is intentionally UNAUTHENTICATED: the whole
  // point is handing a number to someone with no account. It MUST sit above the
  // generic advertising read rule below, which would otherwise demand a session
  // and make every link 401.
  //
  // What keeps this safe is not the auth layer but the endpoint's shape: the
  // query was frozen when the link was minted, the caller supplies nothing but
  // an unguessable token, only a hash of that token is stored, expiry is
  // mandatory and re-checked per request, and missing/expired/revoked are
  // indistinguishable in the response. Scoped to this exact path — note the
  // `/public/` segment, which no other route uses.
  P(PUBLIC, (m, p) => isRead(m) && p.startsWith('/api/advertising/reporting/public/share/')),
  // Managing links is a reporting action, not a campaign write: it changes
  // nothing about the account and touches no channel. Same reasoning as saved
  // reports above, and it must precede the read-only rule so POST and DELETE do
  // not fall through to ads.campaigns.manage.
  P(F.adsView, (m, p) => p.startsWith('/api/advertising/reporting/shares')),
  // 2a — what deleting or pausing a rank schedule would give back: a read (it writes nothing), named on its own so no
  // reorder of the rules below can make the delete dialog need a write permission to show it.
  P(F.adsView, (m, p) => isRead(m) && /^\/api\/advertising\/rank-schedule-groups\/[^/]+\/release-preview$/.test(p)),
  // Hourly bids (2026-12-24, routes/advertising-hourly-plans.routes.ts) — what an unsaved plan would touch and send: three POSTs
  // that write nothing (the question holds up to 2,000 campaign ids), so ads.view, like the page's other reads.
  P(F.adsView, (m, p) => m.toUpperCase() === 'POST' && /^\/api\/advertising\/hourly-plans\/(touch|hours|writes)$/.test(p)),
  // Owner 2026-10-04 — live campaigns rank left bids changed on, waiting for a person: the list is a read; giving one
  // back changes bids, so it asks for what changing a rank schedule asks for (ads.campaigns.manage). Named on their own
  // for the same reason as the preview above.
  P(F.adsView, (m, p) => isRead(m) && p === '/api/advertising/rank-release/enabled-orphans'),
  P(F.adsCampaignsManage, (m, p) => !isRead(m) && /^\/api\/advertising\/rank-release\/enabled-orphans\/[^/]+\/release$/.test(p)),
  // Ads brain page A1 — the bid brain's read views (routes/advertising-brain.routes.ts: the same answers as Claude's bid-brain
  // tool; ads.view): named on their own so no reorder of the /automation rules below can make a read need
  // ads.automation.manage. Reads only; the brain's writes keep the /automation rule.
  P(F.adsView, (m, p) => isRead(m) && /^\/api\/advertising\/automation\/brain\/(bid-brain\/[^/]+|view\/[^/]+|page)$/.test(p)),
  // A5 — the brain's writes (each a request through the approval gate, which checks the tool's own permissions and ai.run):
  // ads.automation.manage, named on its own so the /bid rule below can never catch …/brain/bid-brain/enrollment.
  P(F.adsAutomationManage, (m, p) => !isRead(m) && p.startsWith('/api/advertising/automation/brain/')),
  // Bid page (2026-10-10) — the bid rules (routes/advertising-bid-rules.routes.ts): the list, a rule's history and the preview
  // of a rule body (a POST that writes nothing) are reads (ads.view); archive and unarchive change a rule
  // (ads.automation.manage). Named on their own so the /bid rule below can never hand them ads.bids.edit.
  P(F.adsView, (m, p) => (isRead(m) && /^\/api\/advertising\/bid-rules(\/[^/]+\/(history|days))?$/.test(p)) || (m.toUpperCase() === 'POST' && p === '/api/advertising/bid-rules/preview')),
  P(F.adsAutomationManage, (m, p) => m.toUpperCase() === 'POST' && /^\/api\/advertising\/bid-rules\/[^/]+\/(archive|unarchive)$/.test(p)),
  // The page Rank & share (routes/advertising-rank-share.routes.ts): twelve weeks of every search, one search, the markets, words
  // for a list, the numbers of its rules. Reads, ads.view; money keys stripped without financials.adspend.view. Named on their own.
  P(F.adsView, (m, p) => isRead(m) && /^\/api\/advertising\/rank-share\/(weeks|term|markets|words|rules)$/.test(p)),
  // Keyword Harvest page (2026-10-10, lane HCORE) — the harvest engine (routes/advertising-harvest.routes.ts): its reads and
  // the two previews and the numbers of a few terms (POSTs that write nothing) need ads.view; a harvest change set, its undo, a skip and a decision on a
  // waiting harvest need ads.campaigns.manage (the gate checks the apply-harvest tool's own permissions again); rules and
  // sources change automation (ads.automation.manage). Named on their own, before the /advertising rules below.
  P(F.adsView, (m, p) => (isRead(m) && /^\/api\/advertising\/harvest\/(candidates|destinations|history|rules|rules\/[^/]+\/history|sources)$/.test(p))
    || (m.toUpperCase() === 'POST' && /^\/api\/advertising\/harvest\/(preview|rules\/preview|numbers)$/.test(p))),
  P(F.adsCampaignsManage, (m, p) => m.toUpperCase() === 'POST' && /^\/api\/advertising\/harvest\/(apply|undo|skip|unskip|waiting\/decide)$/.test(p)),
  P(F.adsAutomationManage, (m, p) => m.toUpperCase() === 'POST' && /^\/api\/advertising\/harvest\/(rules\/mode|rules\/[^/]+\/(archive|unarchive)|sources\/(assign|detach|pause|resume))$/.test(p)),
  // Negative Targeting page, RULES block (routes/advertising-waste.routes.ts): the list, a rule's history, the starters and
  // the preview of a rule or the builder's draft (a POST that writes nothing) are reads (ads.view); the mode, archive and
  // unarchive change a rule (ads.automation.manage) — rules are made and edited in the rule builder (automation-rules).
  // Named on their own so no wider /advertising rule catches them.
  P(F.adsView, (m, p) => (isRead(m) && /^\/api\/advertising\/waste\/rules(\/starters|\/[^/]+\/history)?$/.test(p)) || (m.toUpperCase() === 'POST' && p === '/api/advertising/waste/rules/preview')),
  P(F.adsAutomationManage, (m, p) => !isRead(m) && /^\/api\/advertising\/waste\/rules\/(mode|[^/]+\/(archive|unarchive))$/.test(p)),
  // R4 — undoing approved asks of a bid rule puts bids back (as the rule): ads.bids.edit, named on its own.
  P(F.adsBidsEdit, (m, p) => m.toUpperCase() === 'POST' && /^\/api\/advertising\/bid-rules\/[^/]+\/asks\/undo$/.test(p)),
  // Bid page — every bid with its one owner (routes/advertising-bids.routes.ts): a read, ads.view; its money keys are
  // stripped for a person without financials.adspend.view. Named on its own, before the /bid rule below.
  P(F.adsView, (m, p) => isRead(m) && p === '/api/advertising/bids'),
  // Negative Targeting page (2026-10-11) — the waste reads (routes/advertising-waste.routes.ts READ block): rows, rows/ids,
  // stopped, one row, history. Reads, ads.view; money keys stripped without financials.adspend.view. Named on their own.
  // NFIX — a waiting request's every step (GET waiting/:id), before a person decides it on the page.
  P(F.adsView, (m, p) => isRead(m) && /^\/api\/advertising\/waste\/(rows(\/ids)?|stopped|history|row\/[^/]+|waiting\/[^/]+)$/.test(p)),
  // Negative Targeting, Words view (step 4, 2026-10-25): the words, every id that matches, one word. Reads, ads.view; money
  // keys stripped without financials.adspend.view. Named on their own.
  P(F.adsView, (m, p) => isRead(m) && /^\/api\/advertising\/waste\/(words(\/ids)?|word\/[^/]+)$/.test(p)),
  // The same page, window "Protected words": the words, who set them and what was added or removed. A read, ads.view; no money.
  P(F.adsView, (m, p) => isRead(m) && p === '/api/advertising/waste/protected-words'),
  // The places of the advertising pages and the numbers of a choice of them (routes/advertising-places.routes.ts): reads,
  // ads.view; money keys stripped without the financials permissions. Named on their own.
  P(F.adsView, (m, p) => isRead(m) && /^\/api\/advertising\/places(\/summary)?$/.test(p)),
  // A person's own quick picks of the bar "Where" (routes/advertising-place-picks.routes.ts): their own rows and nobody else's, so
  // seeing the ads is enough to keep one and to take it away, as for the saved views of Reporting.
  P(F.adsView, (m, p) => /^\/api\/advertising\/places\/picks(\/[^/]+)?$/.test(p)),
  // The page "New campaign" (routes/advertising-makers.routes.ts): the starts of the business and a person's own drafts are
  // reads, ads.view, money keys stripped; keeping a draft and the parts of a start belong to who may make campaigns.
  P(F.adsView, (m, p) => isRead(m) && /^\/api\/advertising\/makers\/((drafts|starts)(\/[^/]+){0,2}|earns)$/.test(p)),
  P(F.adsCampaignsManage, (m, p) => !isRead(m) && /^\/api\/advertising\/makers\/(drafts(\/[^/]+)?|starts\/[^/]+\/(parts|finish))$/.test(p)),
  // Stopping a change that still waits (services/advertising/stop-writes.ts): who made it may stop it, so seeing the ads opens
  // the door; the service itself refuses somebody else's change without a right that could make it (`not_yours`).
  P(F.adsView, (m, p) => (m === 'POST' && p === '/api/advertising/mutations/stop') || (m === 'DELETE' && /^\/api\/advertising\/mutations\/[^/]+$/.test(p))),
  // Many changes as one press (routes/advertising-press.routes.ts): each goes to its own route with the same person, who needs the
  // right of that route as well. Named on its own, so that no wider rule below hands it another one.
  P(F.adsCampaignsManage, (m, p) => m.toUpperCase() === 'POST' && p === '/api/advertising/press'),
  // The lists of the Ad Manager (routes/advertising-manager.routes.ts): reads, ads.view; money keys stripped without the
  // financials permissions, and nothing sorted or filtered by them. Named on their own.
  P(F.adsView, (m, p) => isRead(m) && /^\/api\/advertising\/manager\/(lines|compare|tabs|choices)$/.test(p)),
  // The page of one campaign, ad group or portfolio (routes/advertising-one.routes.ts): reads, ads.view; its money keys the same way.
  P(F.adsView, (m, p) => isRead(m) && /^\/api\/advertising\/one\//.test(p)),
  // Calendar (routes/advertising-calendar.routes.ts): a read without an amount of money, ads.view.
  P(F.adsView, (m, p) => isRead(m) && p === '/api/advertising/calendar'),
  // Products (routes/advertising-products.routes.ts): a read, ads.view; what a piece costs is taken out for who may not see margins.
  P(F.adsView, (m, p) => isRead(m) && /^\/api\/advertising\/products\/(board|costs|plan|money|stock|sizes|words|history|why)$/.test(p)),
  // What works (routes/advertising-works.routes.ts): a read, ads.view. To put a change back moves a bid or a budget: ads.campaigns.manage, as every undo of the ads.
  P(F.adsView, (m, p) => isRead(m) && p === '/api/advertising/works'),
  P(F.adsCampaignsManage, (m, p) => m.toUpperCase() === 'POST' && p === '/api/advertising/works/back'),
  // The Control room (routes/advertising-room.routes.ts): reads, ads.view; a rule comes without its amounts for who may not see them.
  P(F.adsView, (m, p) => isRead(m) && /^\/api\/advertising\/room\/(helpers|helper|campaigns|next)$/.test(p)),
  // Suggestions, Alerts & health and Change log (routes/advertising-today.routes.ts). Reads: ads.view, money taken out for who may not
  // see it. A no, "quiet" and "ask me again", a yes to an idea of Nexus, what a person says about an alert and a note:
  // ads.campaigns.manage, as the questions of the rules. "When to warn me": ads.automation.manage. Named on their own.
  // Ads settings (routes/advertising-settings.routes.ts): its reads, money keys taken out there. Its writes take the right of the
  // whole ads area below (campaigns): they change the copy in Nexus, never a shop.
  P(F.adsView, (m, p) => isRead(m) && /^\/api\/advertising\/ads-settings\/(limits|older-limit|connections|trust)$/.test(p)),
  // The older limit of a market goes away, and comes back as it was: the right of the limits. What lets a bid go higher asks for more, in the route.
  P(F.adsAutomationManage, (m, p) => m.toUpperCase() === 'POST' && /^\/api\/advertising\/ads-settings\/older-limit\/(drop|back)$/.test(p)),
  // Analytics (routes/advertising-insight.routes.ts): its reads, money keys taken out there; "Stop the second" blocks a search or lowers bids.
  P(F.adsView, (m, p) => isRead(m) && /^\/api\/advertising\/insight\/(market|search|clashes|hours)$/.test(p)),
  P(F.adsCampaignsManage, (m, p) => m.toUpperCase() === 'POST' && /^\/api\/advertising\/insight\/clashes\/(stop|drop)$/.test(p)),
  P(F.adsView, (m, p) => isRead(m) && /^\/api\/advertising\/today\//.test(p)),
  P(F.adsCampaignsManage, (m, p) => m.toUpperCase() === 'POST' && /^\/api\/advertising\/today\/(answers|ideas|marks|notes)$/.test(p)),
  P(F.adsAutomationManage, (m, p) => m.toUpperCase() === 'PUT' && p === '/api/advertising/today/limits'),
  // The page "New rule" (routes/advertising-rule-maker.routes.ts): what a rule can be given, and the test of a rule that is
  // not saved (a POST that writes nothing). Reads, ads.view; money keys stripped. Named on their own.
  P(F.adsView, (m, p) => (isRead(m) && p === '/api/advertising/rule-maker/places') || (m.toUpperCase() === 'POST' && p === '/api/advertising/rule-maker/try')),
  // The Overview (routes/advertising-overview.routes.ts) only reads: ads.view, money keys stripped. A file of it asks for the right to export.
  P(F.adsView, (m, p) => isRead(m) && /^\/api\/advertising\/overview\/(today|movers|profit|days|places|flags|product|gaps(\/[a-z_]+)?)$/.test(p)),
  P(F.adsExport, (m, p) => isRead(m) && p === '/api/advertising/overview/export'),
  // The pages Budgets and Placements (routes/advertising-money-pages.routes.ts). Reads: ads.view, money keys stripped (the
  // hours of some campaigns are a POST only because their list is too long for an address). Many budgets, start values,
  // places or bids and a place together: ads.campaigns.manage, as the one-campaign routes (the last one asks ads.bids.edit
  // too, in the route). Shared money of the Budget Manager: ads.budgets.edit, as the pools it stands for. Archive and bring back a rule: ads.automation.manage. Named on their own, before the /budget rule.
  P(F.adsView, (m, p) => (isRead(m) && /^\/api\/advertising\/money-pages\/(budgets|runs-out|month(\/(past|next-look|limits))?|pools(\/(look|history))?|places|pay-less|places\/[^/]+\/days|schedules\/[^/]+\/(effect|history)|rules\/(budget|placement)(\/[^/]+\/days)?)$/.test(p)) || (m.toUpperCase() === 'POST' && p === '/api/advertising/money-pages/empty-hours')),
  P(F.adsCampaignsManage, (m, p) => m.toUpperCase() === 'POST' && /^\/api\/advertising\/money-pages\/(set-budgets|start-values|set-places|pay-less|month\/(bring-back|keep-off))$/.test(p)),
  P(F.adsBudgetsEdit, (m, p) => m.toUpperCase() === 'POST' && /^\/api\/advertising\/money-pages\/(pools(\/(mode|remove))?|month\/brands)$/.test(p)),
  P(F.adsAutomationManage, (m, p) => m.toUpperCase() === 'POST' && /^\/api\/advertising\/money-pages\/rules\/(budget|placement)\/[^/]+\/(archive|unarchive)$/.test(p)),
  // KAPI-B — one keyword's Auto / Manual (routes/advertising-bid-mode.routes.ts): a hold of its bid or the hand-back,
  // ads.bids.edit, named on its own so no reorder of the broader rules below can hand it another permission.
  P(F.adsBidsEdit, (m, p) => m.toUpperCase() === 'POST' && /^\/api\/advertising\/bids\/([^/]+\/mode|modes)$/.test(p)),
  P(F.adsView, (m, p) => isRead(m) && pfx('/api/advertising')(m, p)),
  // Ads wave 4a — which Amazon Ads accounts Nexus reads is part of connecting the account (ads.connect, as the
  // /api/amazon-ads/auth sign-in): named on its own so it never falls through to ads.campaigns.manage below.
  P(F.adsConnect, (m, p) => !isRead(m) && p === '/api/advertising/connection/set-active'),
  P(F.adsAutomationManage, has('/autopilot')),
  // R16 — a person's per-business engine switch (the Control Room lever drawer): ads.automation.manage, named on its own
  // so no reorder of the broader rules below can hand it a weaker permission.
  P(F.adsAutomationManage, (_m, p) => /^\/api\/advertising\/automation\/engine-switch\/[^/]+$/.test(p)),
  // The ads automation routes only (advertising and eBay ads). MCP full control R18: the bare `has('/automation')` it was
  // also caught the replenishment, review and returns automation routes, which belong to their own prefixes below.
  P(F.adsAutomationManage, (m, p) => (p.startsWith('/api/advertising') || p.startsWith('/api/ebay-ads')) && has('/automation')(m, p)),
  P(F.adsBudgetsEdit, has('/budget')),
  P(F.adsBidsEdit, (m, p) => has('/bid')(m, p) && p.startsWith('/api/advertising')),
  RW(F.adsView, F.adsCampaignsManage, pfx('/api/advertising')),
  RW(F.adsView, F.adsCampaignsManage, pfx('/api/amazon-ads')),
  RW(F.adsView, F.adsCampaignsManage, pfx('/api/ebay-ads')),

  // ── Pricing / repricing ─────────────────────────────────────────
  // (S1 F4/F11: the tier, eBay volume and cost rules that stood here named paths no route has; see the block above.)
  RW(F.repricingView, F.repricingRulesManage, pfx('/api/repricing-rules')),
  RW(F.repricingView, F.repricingRulesManage, pfx('/api/repricing')),
  RW(F.pricingView, F.pricingRulesManage, pfx('/api/pricing-rules')),
  // Auto-pricing: a rule and the stop need "manage price rules"; to use a suggestion is to change a price.
  P(F.pricingRulesManage, (m, p) => !isRead(m) && p.startsWith('/api/pricing/auto/') && !p.startsWith('/api/pricing/auto/suggestions/')),
  RW(F.pricingView, F.pricingEdit, pfx('/api/pricing')),

  // ── Orders + reviews ────────────────────────────────────────────
  P(F.ordersExport, (m, p) => p.startsWith('/api/orders') && has('/export')(m, p)),
  P(F.ordersExport, (_m, p) => p.startsWith('/api/corrispettivi')),
  P(F.ordersRefund, (m, p) => p.startsWith('/api/orders') && has('/refund')(m, p)),
  P(F.ordersCancel, (m, p) => p.startsWith('/api/orders') && has('/cancel')(m, p)),
  P(F.ordersRoutingManage, pfx('/api/orders-routing')),
  P(F.ordersRoutingManage, pfx('/api/orders/routing')),
  // Audit E4 (2026-10-27) — the Orders page's "Request review" (one order and bulk) asks a buyer for a review: a review
  // action. The route itself requires reviews.manage OR orders.edit (assertAnyRequestPermission), so a person who may
  // only edit orders keeps the button and one who may manage reviews gets it too; the manifest asks for orders.view.
  P(F.ordersView, (m, p) => !isRead(m) && (p === '/api/orders/:id/request-review' || p === '/api/orders/bulk-request-reviews')),
  // A person's own views of All orders and Buyers: whoever may read the list may keep a view of it. Nothing of an order changes.
  P(F.ordersView, (_m, p) => p === '/api/orders/views' || p.startsWith('/api/orders/views/')),
  P(F.customersView, (_m, p) => p === '/api/buyers/views' || p.startsWith('/api/buyers/views/')),
  // Which of the ticked orders wait for a person, and why: a read with a long list. Who releases a parcel has no right to edit orders.
  P(F.ordersView, (m, p) => m === 'POST' && p === '/api/orders/bulk-ask'),
  // The tax data of a company names a person: the same right as on the buyer's page.
  P(F.customersEdit, (_m, p) => p === '/api/orders/:id/tax'),
  RW(F.ordersView, F.ordersEdit, pfx('/api/orders')),
  RW(F.ordersView, F.ordersEdit, pfx('/api/ebay/orders')),
  // Audit A12 (2026-10-27) — POSTs of the review pages that write nothing are reads: a rule's Test run (dry-run), the
  // rule editor's timing line and copy check, and the package-insert PDF. A person who may only view reviews uses them.
  // N3 — the rule editor's "Preview email" with its unsaved text (POST: the text is too long for a query) writes nothing.
  P(F.reviewsView, (m, p) => m.toUpperCase() === 'POST' && ['/api/review-rules/:id/dry-run', '/api/review-rules/preview-timing', '/api/review-rules/lint', '/api/review-inserts/bulk', '/api/review-emails/preview'].includes(p)),
  RW(F.reviewsView, F.reviewsManage, pfx('/api/reviews')),
  RW(F.reviewsView, F.reviewsManage, pfx('/api/orders-reviews')),
  RW(F.reviewsView, F.reviewsManage, pfx('/api/review-')),

  // ── Fulfillment / inventory ─────────────────────────────────────
  P(F.fulfillmentExport, (m, p) => p.startsWith('/api/fulfillment') && has('/export')(m, p)),
  // Issuing, retrying, checking or confirming a refund from a return is about the buyer's money: orders.refund, as on /api/orders. Before the
  // returns rule below, which would otherwise match first. Refund READS stay with returns.view.
  P(F.ordersRefund, (m, p) => !isRead(m) && p.startsWith('/api/fulfillment/returns/') && /\/refund(\/(retry|check|confirm-paid))?$/.test(p)),
  RW(F.returnsView, F.returnsProcess, pfx('/api/fulfillment/returns')),
  // The Returns pages (routes/returns-desk.routes.ts): every address that pays, or says that money went, is orders.refund; two POSTs
  // only read (the question before a payment, "Try it" of the rules); a person's own views need no more than reading.
  P(F.ordersRefund, (m, p) => !isRead(m) && p.startsWith('/api/returns/desk/') && /\/(pay|paid|compare\/close|compare\/again)$/.test(p)),
  P(F.returnsView, (m, p) => !isRead(m) && (p === '/api/returns/desk/:id/pay-question' || p === '/api/returns/desk/rules/try' || p.startsWith('/api/returns/views'))),
  P(F.fulfillmentExport, (_m, p) => p.startsWith('/api/returns/desk/') && p.endsWith('/export.csv')),
  RW(F.returnsView, F.returnsProcess, pfx('/api/returns')),
  // PO approval and receiving have their own permissions, so these come BEFORE the PO rule below, which matches every
  // PO path (first match wins; behind it they never applied). The legacy …/:id/submit moves any PO straight to
  // SUBMITTED past approval, so it is an approval. Approving through …/transition and …/bulk-transition is checked in
  // those routes: the transition is in the body, which this manifest cannot see.
  P(F.poApprove, (m, p) => p.startsWith('/api/fulfillment/purchase-orders') && (has('/approve')(m, p) || (!isRead(m) && p.endsWith('/:id/submit')))),
  P(F.poReceive, (m, p) => p.startsWith('/api/fulfillment/purchase-orders') && (has('/receiv')(m, p) || has('/quick-receive')(m, p))),
  RW(F.poView, F.poCreate, pfx('/api/fulfillment/purchase-orders')),
  // ISR v2 RP-3a — a supplier's auto-PO opt-in is a replenishment decision (replenishment.run), not a supplier edit.
  RW(F.suppliersView, F.replenishmentRun, (_m, p) => p === '/api/fulfillment/suppliers/:id/auto-po'),
  RW(F.suppliersView, F.suppliersManage, pfx('/api/fulfillment/suppliers')),
  RW(F.suppliersView, F.suppliersManage, pfx('/api/fulfillment/development')),
  // "Ask an admin" of a what-if is made for a person who may only look: it rings a bell inside Nexus and orders nothing.
  P(F.replenishmentView, (m, p) => m === 'POST' && p === '/api/fulfillment/replenishment/scenarios/:id/ask'),
  RW(F.replenishmentView, F.replenishmentRun, pfx('/api/fulfillment/replenishment')),
  // FBA v3 FB-3 — the one supply status (read only) sits with the replenishment read, not the /api/fulfillment fallback.
  RW(F.replenishmentView, F.replenishmentRun, pfx('/api/fulfillment/supply')),
  RW(F.carriersManage, F.carriersManage, pfx('/api/fulfillment/carriers')),
  RW(F.carriersManage, F.carriersManage, pfx('/api/fulfillment/routing')),
  RW(F.fnskuGenerate, F.fnskuGenerate, pfx('/api/fulfillment/fnsku')),
  RW(F.inboundManage, F.inboundManage, pfx('/api/fulfillment/inbound')),
  RW(F.outboundManage, F.outboundManage, pfx('/api/fulfillment/outbound')),
  RW(F.outboundManage, F.outboundManage, pfx('/api/fulfillment/shipments')),
  RW(F.inventoryView, F.inventoryAdjust, pfx('/api/fulfillment/stock')),
  RW(F.inventoryView, F.inventoryAdjust, pfx('/api/stock')),
  RW(F.inventoryView, F.inventoryAdjust, pfx('/api/inventory')),
  RW(F.inventoryView, F.inventoryAdjust, pfx('/api/reconciliation')),
  RW(F.inventoryView, F.inventoryAdjust, pfx('/api/fulfillment')),

  // ── Marketing / content / DAM ───────────────────────────────────
  RW(F.assetsManage, F.assetsManage, pfx('/api/assets')),
  // Content (24 December 2026): A+ content and Brand Story keep their own rights. "Send to Amazon" needs marketing.publish; the
  // route asks the document's right as well.
  P(F.marketingPublish, (m, p) => m.toUpperCase() === 'POST' && /^\/api\/content\/(?:aplus|story)\/docs\/[^/]+\/send(?:\/|$)/.test(p)),
  RW(F.aplusManage, F.aplusManage, pfx('/api/content/aplus')),
  RW(F.brandManage, F.brandManage, pfx('/api/content/story')),
  RW(F.brandManage, F.brandManage, pfx('/api/content/brand')),
  RW(F.assetsManage, F.assetsManage, pfx('/api/content/library')),
  RW(F.aplusManage, F.aplusManage, pfx('/api/aplus-content')),
  RW(F.brandManage, F.brandManage, pfx('/api/brand-story')),
  RW(F.brandManage, F.brandManage, pfx('/api/brand-stories')),
  RW(F.brandManage, F.brandManage, pfx('/api/brand-kit')),
  RW(F.brandManage, F.brandManage, pfx('/api/brand-brain')),
  P(F.marketingAutomationManage, pfx('/api/marketing-automation')),
  P(F.marketingAutomationManage, (_m, p) => p.startsWith('/api/marketing/os') && has('/action')(_m, p)),
  RW(F.marketingView, F.marketingCampaignsManage, pfx('/api/marketing-os')),
  RW(F.marketingView, F.marketingCampaignsManage, pfx('/api/marketing/os')),
  RW(F.marketingView, F.marketingPublish, pfx('/api/channel-publish')),
  RW(F.marketingView, F.marketingPublish, pfx('/api/bulk-image-publish')),
  RW(F.marketingView, F.marketingPublish, pfx('/api/scheduled-image-publishes')),
  RW(F.marketingView, F.marketingContentEdit, pfx('/api/marketing')),

  // ── Analytics / insights / dashboard ────────────────────────────
  P(F.reportsExport, (m, p) => has('/export')(m, p) && (p.startsWith('/api/insights') || p.startsWith('/api/dashboard') || p.startsWith('/api/analytics'))),
  // What new invoices and takings count is a setting of the business; the route asks for the right to see all money as well.
  P(F.settingsWorkspaceEdit, (m, p) => m.toUpperCase() === 'PUT' && p === '/api/insights/tabs/tax/paper-rule'),
  RW(F.insightsView, F.reportsRun, pfx('/api/insights')),
  RW(F.analyticsView, F.reportsRun, pfx('/api/analytics')),
  RW(F.analyticsView, F.reportsRun, pfx('/api/dashboard')),
  // The Calendar: who may open the page sees the dates of the areas they may see (services/calendar/calendar.ts asks the right of each
  // area, also before a move). Writing notes keeps the right it had on the old page.
  P(F.marketingCampaignsManage, (m, p) => !isRead(m) && p.startsWith('/api/calendar/entries')),
  P(PG.marketing, (_m, p) => p === '/api/calendar' || p.startsWith('/api/calendar/')),
  // The turnover of the business is Insights' own number: who packs parcels does not see it on Today either.
  P(F.insightsView, (_m, p) => p === '/api/today/sales' || p === '/api/today/channels'),
  // Today: everybody's first page. Each line asks the right of its own area (services/today/today.ts); the layout is one's own.
  P(PG.dashboard, (_m, p) => p === '/api/today' || p.startsWith('/api/today/')),
  RW(F.forecastView, F.reportsRun, pfx('/api/forecast')),
  RW(F.insightsView, F.reportsRun, pfx('/api/amazon-reports')),
  RW(F.insightsView, F.reportsRun, pfx('/api/amazon/economics')),
  RW(F.insightsView, F.reportsRun, pfx('/api/amazon-economics')),

  // ── Customers ───────────────────────────────────────────────────
  P(F.customersExport, (m, p) => p.startsWith('/api/customers') && has('/export')(m, p)),
  RW(F.customersView, F.customersSegmentsManage, pfx('/api/customer-segments')),
  RW(F.customersView, F.customersSegmentsManage, pfx('/api/customers/segments')),
  RW(F.customersView, F.customersEdit, pfx('/api/customers')),
  // Orders › Buyers. A decision there stops or frees the buyer's parcels: customers.edit, as the review on /api/customers.
  P(F.customersExport, (m, p) => p.startsWith('/api/buyers') && has('/export')(m, p)),
  RW(F.customersView, F.customersEdit, pfx('/api/buyers')),

  // ── Listings / channels ─────────────────────────────────────────
  P(F.listingsFlatfileEdit, pfx('/api/amazon/flat-file')),
  P(F.listingsFlatfileEdit, pfx('/api/ebay/flat-file')),
  // FF2.8b: import-history routes (preview/apply/list/report) use products.import,
  // not listingsFlatfileEdit. Must appear BEFORE the /api/flat-file catch-all.
  P(F.productsImport, pfx('/api/flat-file/import')),
  P(F.productsImport, pfx('/api/flat-file/imports')),
  P(F.listingsFlatfileEdit, pfx('/api/flat-file')),
  RW(F.listingsView, F.listingsPublish, pfx('/api/listing-wizard')),
  RW(F.listingsView, F.listingsPublish, pfx('/api/wizard-templates')),
  RW(F.listingsView, F.listingsRecover, pfx('/api/listing-recovery')),
  RW(F.listingsView, F.listingsEdit, pfx('/api/listing-')),
  RW(F.listingsView, F.listingsEdit, pfx('/api/gtin-exemption')),
  RW(F.listingsView, F.listingsEdit, pfx('/api/feed-transform')),
  RW(F.listingsView, F.listingsEdit, pfx('/api/feed-export')),
  RW(F.listingsView, F.listingsEdit, pfx('/api/images/')),
  // The ASIN read-back of published Amazon listings completes a publication's record (it writes the ASIN, the status
  // and the published flag), so it takes the listing publish permission rather than the /api/amazon sync default.
  P(F.listingsPublish, (m, p) => m === 'POST' && p === '/api/amazon/listings/fill-asins'),
  RW(F.listingsView, F.channelsSync, pfx('/api/amazon')),
  RW(F.listingsView, F.channelsSync, pfx('/api/ebay')),
  RW(F.listingsView, F.channelsSync, pfx('/listings')),
  RW(F.listingsView, F.channelsSync, pfx('/marketplaces')),
  // P3b S1 — which channels and markets the business uses; read by the sheet and readiness screens.
  P(F.listingsView, (m, p) => isRead(m) && p === '/api/channel-footprint'),
  // The sheet's Etsy resource names (shipping profile, return policy, shop section, readiness state).
  P(F.listingsView, (m, p) => isRead(m) && p === '/api/etsy/information/references'),
  RW(F.listingsView, F.channelsSync, pfx('/api/marketplaces')),
  RW(F.listingsView, F.channelsSync, pfx('/shopify')),
  RW(F.listingsView, F.channelsSync, pfx('/woocommerce')),
  RW(F.listingsView, F.channelsSync, pfx('/etsy')),
  RW(F.listingsView, F.channelsSync, pfx('/ebay')),

  // ── Products / catalog / PIM ────────────────────────────────────
  P(F.productsView, (m, p) => m === 'GET' && ['/api/catalog-transfer/languages', '/api/catalog-transfer/translate/runs'].includes(p) || m === 'POST' && ['/api/products/grid', '/api/catalog-transfer/translate/preview'].includes(p)),
  P(F.productsTranslationsEdit, (m, p) => m === 'POST' && /^\/api\/catalog-transfer\/translate\/[^/]+\/revert$/.test(p)),
  P(F.aiRun, (m, p) => m === 'POST' && p === '/api/catalog-transfer/translate/apply'),
  P(F.productsView, (m, p) => m === 'GET' && (['/api/catalog-transfer/readiness', '/api/catalog-transfer/readiness/options', '/api/catalog-transfer/readiness/families', '/api/catalog-transfer/readiness/detail'].includes(p)
    || /^\/api\/catalog-transfer\/readiness\/families\/[^/]+\/members$/.test(p)
    // The Listing window's link: where one listing sits on the page (before the catch-all import rule below).
    || /^\/api\/catalog-transfer\/readiness\/listing\/[^/]+$/.test(p))
    // The bulk bar's reach: which listings a price action reaches. A read, sent as a POST for its id lists.
    || m === 'POST' && p === '/api/catalog-transfer/readiness/listing-ids'),
  // Listings live layer step 7 — the Problems view reads like the families page (before the catch-all below).
  P(F.productsView, (m, p) => m === 'GET' && p === '/api/catalog-transfer/readiness/problems'),
  P(F.productsView, (m, p) => m === 'GET' && /^\/api\/catalog-transfer\/products\/[^/]+\/options$/.test(p)),
  P(F.productsExport, (_m, p) => p === '/api/catalog-transfer/export' || /^\/api\/catalog-transfer\/products\/[^/]+\/export$/.test(p)),
  // The Listings page's export (live layer step 4): before the catch-all below, which would make it an import.
  P(F.productsExport, (m, p) => m === 'GET' && p === '/api/catalog-transfer/readiness/export'),
  // PSIE — the product sheet's export; its import routes fall under the catalog-transfer prefix below.
  P(F.productsExport, (m, p) => m === 'POST' && /^\/api\/catalog-transfer\/sheet\/products\/[^/]+\/export$/.test(p)),
  P(F.productsImport, pfx('/api/catalog-transfer')),
  // The search index of the whole shop is made new here: not for everybody who may look for a product.
  RW(F.adminView, F.adminRepair, pfx('/admin/search')),
  P(F.productsView, (m, p) => has('/bulk-fetch')(m, p) || has('/search')(m, p)),

  // PH.3 — the product graph. ONE route, so this is the only route-level
  // permission the whole graph can carry: read access to product data. It is
  // deliberately the READ permission — the schema has no mutations, and if one
  // is ever added this entry must be split before it ships, not after.
  //
  // Field-level protection is separate and lives in two places: graph/auth.ts
  // (every field has a stated decision, enforced by a pre-push guard) and the
  // financialFilterHook preSerialization filter, verified to cover mercurius.
  P(F.productsView, (_m, p) => p === '/graphql'),
  P(F.productsImport, pfx('/api/import-wizard')),
  P(F.productsImport, pfx('/api/scheduled-imports')),
  P(F.productsExport, pfx('/api/export-wizard')),
  P(F.productsExport, pfx('/api/scheduled-exports')),
  P(F.productsExport, pfx('/api/export-jobs')),
  RW(F.productsView, F.productsImagesEdit, (_m, p) => /^\/api\/products\/[^/]+\/product-media$/.test(p)),
  // Images server (2026-12-24) — sending photos to a channel is publishing; looking at a send, a place or the photos on sale is
  // a view (reading a place again changes nothing); one photo's edits and uploads are image edits. The move of all products
  // to the photo plan decides what later publishes send, so it is publishing too.
  RW(F.productsView, F.productsPublish, (_m, p) => /^\/api\/products\/[^/]+\/media\/publish(?:\/|$)/.test(p)),
  P(F.productsView, (_m, p) => /^\/api\/products\/[^/]+\/media\/(?:places|place|live)$/.test(p)),
  RW(F.productsView, F.productsImagesEdit, (_m, p) => /^\/api\/products\/[^/]+\/media\/(?:uploads|photos)(?:\/|$)/.test(p)),
  RW(F.productsView, F.productsPublish, (_m, p) => p === '/api/media/plan-move' || p.startsWith('/api/media/plan-move/')),
  // Only the photos of many products (28 December 2026): the same right as "Publish photos" of one.
  P(F.productsView, (m, p) => m === 'POST' && p === '/api/media/photos-many/plan'),
  RW(F.productsView, F.productsPublish, (_m, p) => p === '/api/media/photos-many' || p.startsWith('/api/media/photos-many/')),
  RW(F.productsView, F.productsImagesEdit, (_m, p) => /^\/api\/products\/[^/]+\/media(?:\/ops|\/switch|\/switch-preview|\/library(?:\/lookalikes)?|\/amazon-archive(?:\/file|\/prepare)?)?$/.test(p)),
  RW(F.productsView, F.productsImagesEdit, (_m, p) => /^\/api\/products\/[^/]+\/videos$/.test(p)),
  RW(F.productsView, F.productsImagesEdit, (_m, p) => /^\/api\/products\/[^/]+\/images-workspace\/ebay$/.test(p)),
  P(F.productsEdit, (_m, p) => /^\/api\/products\/[^/]+\/shopify-linked\/rebase$/.test(p)),
  P(F.productsEdit, (m, p) => m === 'POST' && /^\/api\/products\/[^/]+\/shopify-linked\/cells$/.test(p)),
  P(F.productsEdit, (m, p) => m === 'POST' && /^\/api\/products\/[^/]+\/shopify-linked\/schema-subscriptions$/.test(p)),
  P(F.productsView, (_m, p) => /^\/api\/products\/[^/]+\/shopify-linked\/(schema|information|owner|references|reference-names|products|read-links|field-values|import|discover|suggest-sharing|preview|entry)$/.test(p)),
  RW(F.productsView, F.productsEdit, (_m, p) => /^\/api\/products\/[^/]+\/shopify-linked$/.test(p)),
  P(F.productsPublish, (_m, p) => /^\/api\/products\/[^/]+\/shopify-content\/(collections\/[^/]+\/)?synchronize$/.test(p)),
  RW(F.productsView, F.productsEdit, (_m, p) => /^\/api\/products\/[^/]+\/shopify-content\/collections(?:\/[^/]+)?$/.test(p)),
  // Shopify colour products (PR 3): reading the plan is a view; Find reads Shopify and stores proposals (an edit); the
  // store switch changes how every family of the store publishes, Confirm and Link (PR 4) write to Shopify (publish).
  P(F.productsPublish, (m, p) => m === 'PUT' && /^\/api\/products\/[^/]+\/shopify-colour-products\/(?:settings|size-map)$/.test(p)),
  P(F.productsPublish, (m, p) => m === 'POST' && /^\/api\/products\/[^/]+\/shopify-colour-products\/(?:confirm|link|full-sync)$/.test(p)),
  P(F.productsEdit, (m, p) => m === 'POST' && /^\/api\/products\/[^/]+\/shopify-colour-products\/find$/.test(p)),
  P(F.productsView, (m, p) => m === 'GET' && /^\/api\/products\/[^/]+\/shopify-colour-products(?:\/settings|\/store-products)?$/.test(p)),
  P(F.productsView, (_m, p) => /^\/api\/products\/[^/]+\/shopify-content\/preview$/.test(p)),
  P(F.productsView, (_m, p) => /^\/api\/products\/[^/]+\/shopify-content\/import-source$/.test(p)),
  RW(F.productsView, F.productsEdit, (_m, p) => /^\/api\/products\/[^/]+\/shopify-content$/.test(p)),
  RW(F.productsView, F.productsImagesEdit, (_m, p) => /^\/api\/products\/[^/]+\/images-workspace\/amazon(?:\/.*)?$/.test(p)),
  P(F.productsImagesEdit, has('/images')),
  P(F.productsTranslationsEdit, pfx('/api/product-translations')),
  // S1 (F5) — `products.price.edit` is not a route rule: no route under /api/products carries a `/price` segment, so the
  // rule that stood here matched nothing. The services check it on every price write (master price, listing price,
  // bulk price jobs, the sheet's price cells), with the person's permissions from the request.
  RW(F.pimManage, F.pimManage, pfx('/api/pim')),
  RW(F.pimManage, F.pimManage, pfx('/api/families')),
  RW(F.pimManage, F.pimManage, pfx('/api/attributes')),
  RW(F.pimManage, F.pimManage, pfx('/api/workflows')),
  RW(F.pimManage, F.pimManage, pfx('/api/product-workflow')),
  RW(F.pimManage, F.pimManage, pfx('/api/workflow-assignments')),
  RW(F.pimManage, F.pimManage, pfx('/api/categories')),
  RW(F.pimManage, F.pimManage, pfx('/api/pim-categories')),
  RW(F.pimManage, F.pimManage, pfx('/api/value-map')),
  RW(F.pimManage, F.pimManage, pfx('/api/mapping-propagation')),
  RW(F.pimManage, F.pimManage, pfx('/api/field-links')),
  RW(F.productsView, F.productsEdit, pfx('/api/catalog')),
  RW(F.productsView, F.productsEdit, pfx('/api/matrix')),
  // ⚠ ORDER-SENSITIVE. `pfx` is `startsWith` and `permissionForRoute` is
  // FIRST-MATCH-WINS, so a prefix that is an extension of another must be
  // listed BEFORE it. `/api/products-ai` sat below `/api/products` and was
  // therefore unreachable: `/api/products-ai/bulk-generate` resolved to
  // products.edit instead of ai.run, gating an AI spend route on a catalogue
  // permission (found by PES.8, fixed by PES.5 under hub ruling #10).
  // `permissions-manifest-order.vitest.test.ts` now fails on any new instance
  // of this — the shadowing is invisible by reading, so it needs a test, not a
  // convention.
  // MX.1 — the Matrix page's four routes (`studio-matrix.routes.ts`). An EXPLICIT entry rather than the
  // /api/products prefix fall-through, placed BEFORE that prefix (most-specific-first): GET → products.view,
  // PATCH/POST → products.edit. The financial permission `products.price.edit` is enforced INSIDE the matrix
  // services on the price cells (Add 4(d)) — the `has('/price')` rule above cannot see a path that carries no
  // `/price` segment, which is exactly why report 25 §5.10 found it gating nothing.
  RW(F.productsView, F.productsEdit, (_m, p) => /^\/api\/products\/[^/]+\/studio\/matrix(?:\/|$)/.test(p)),
  RW(F.aiView, F.aiRun, pfx('/api/products-ai')),
  // Presence: this POST only reads operational dependencies.
  RW(F.productsView, F.productsView, (_m, p) => p === '/api/products/operational-impact'),
  // 08 S12 — a scheduled price change whose run died: "retry" sets a master price again, so it is a price edit.
  P(F.productsPriceEdit, (m, p) => m === 'POST' && /^\/api\/products\/scheduled-changes\/[^/]+\/resolve$/.test(p)),
  // The tabs of Products and Listings: writing texts with AI spends money; taking them over changes the product.
  P(F.aiRun, (m, p) => m === 'POST' && (p === '/api/products-tabs/texts/runs' || /^\/api\/products-tabs\/ai-facts\/[^/]+\/ask$/.test(p) || /^\/api\/products-tabs\/copy\/[^/]+\/words$/.test(p) || /^\/api\/products-tabs\/texts\/drafts\/[^/]+\/write$/.test(p))),
  // Drawing the pages of a price list, and the same pages as a PDF: a read with a long question.
  P(F.productsView, (m, p) => m === 'POST' && (p === '/api/products-tabs/sheets' || p === '/api/products-tabs/sheets/pdf' || /^\/api\/products-tabs\/copy\/[^/]+\/plan$/.test(p))),
  // Read from the shop, for many: the right of the older file pages that did it. Taking over also asks products.edit (the route).
  P(F.listingsFlatfileEdit, pfx('/api/products-tabs/read-live')),
  // The eBay item: a look asks eBay, a repair changes what stands there. Both belong to the people who may publish.
  P(F.productsPublish, (m, p) => m === 'POST' && /^\/api\/products-tabs\/ebay-item(?:-undo)?\//.test(p)),
  RW(F.productsView, F.productsEdit, pfx('/api/products-tabs')),
  RW(F.productsView, F.productsEdit, pfx('/api/products')),

  // ── AI / agents ─────────────────────────────────────────────────
  RW(F.aiUsageView, F.aiRun, pfx('/api/ai-usage')),
  RW(F.aiView, F.aiRun, pfx('/api/agents')),
  RW(F.pimManage, F.pimManage, pfx('/api/terminology')),
  RW(F.aiView, F.aiRun, pfx('/ai')),

  // ── Bulk operations ─────────────────────────────────────────────
  P(F.bulkRollback, has('/rollback')),
  RW(F.productsView, F.productsBulkRun, pfx('/api/bulk-operations')),
  RW(F.productsView, F.productsBulkRun, pfx('/api/bulk-action-templates')),
  RW(F.productsView, F.productsBulkRun, pfx('/api/scheduled-bulk-actions')),
  RW(F.productsView, F.productsBulkRun, pfx('/api/bulk-automation')),
  RW(F.productsView, F.productsImport, pfx('/api/import-jobs')),

  // ── Sync / observability / notifications ────────────────────────
  RW(F.adminView, F.syncManage, pfx('/api/sync-logs')),
  RW(F.adminView, F.syncManage, pfx('/api/sync')),
  RW(F.adminView, F.syncManage, pfx('/api/outbound')),
  RW(F.adminView, F.jobsManage, pfx('/api/job-monitor')),
  RW(F.adminView, F.jobsManage, pfx('/api/control-tower')),
  RW(F.adminView, F.jobsManage, pfx('/api/push-')),
  RW(F.adminView, F.jobsManage, pfx('/api/outbound-latency')),
  RW(F.adminView, F.jobsManage, pfx('/api/inventory-sync-diagnostics')),
  // Messages with buyers — first the settings, rules and deletes (manage), then the POSTs that only read, then the rest.
  // "Cancel the order" inside a send also needs orders.cancel (checked in the route: the path does not show it).
  P(F.messagesManage, (m, p) => m === 'DELETE' && p === '/api/messages/threads'),
  // The switch of a channel and the last drafts before "Sends by itself": also the windows are only for who may press.
  P(F.messagesManage, (_m, p) => p === '/api/messages/ways/:way' || p === '/api/messages/automation/send-ask'),
  P(F.messagesManage, (m, p) => !isRead(m) && ['/api/messages/threads/restore', '/api/messages/threads/delete-for-good', '/api/messages/automation/mode', '/api/messages/automation/resume', '/api/messages/automation/translate', '/api/messages/automation/test-mail'].includes(p)),
  P(F.messagesView, (m, p) => m === 'POST' && ['/api/messages/check', '/api/messages/for-order/:orderId', '/api/messages/automation/preview', '/api/messages/automation/rules/:id/test'].includes(p)),
  P(F.messagesManage, (m, p) => !isRead(m) && (p.startsWith('/api/messages/automation/rules') || p.startsWith('/api/messages/sources') || p === '/api/messages/settings' || p === '/api/messages/size-tables')),
  RW(F.messagesView, F.messagesSend, pfx('/api/messages')),
  RW(F.adminView, F.syncManage, pfx('/api/inbox')),
  // 2026-09-16 — was RW(adminView, settingsNotificationsEdit). The bell renders for
  // EVERY signed-in person (AppTopBar), so a non-admin got a 403 and an empty bell.
  // Reading and dismissing your OWN notifications is not an admin act, and it is safe
  // at dashboard level because the route scopes every query to the session's user id
  // and the Notification isolation policy scopes it to the business in context.
  // FBA v3 FB-6 — a supply snooze is the person's own (per person + SKU, scoped to the session user), like the bell.
  RW(PG.dashboard, PG.dashboard, pfx('/api/notifications/supply/snoozes')),
  RW(PG.dashboard, PG.dashboard, pfx('/api/notifications')),
  RW(F.adminView, F.settingsNotificationsEdit, pfx('/api/saved-view-alerts')),
  RW(F.adminView, F.jobsManage, pfx('/api/cockpit-telemetry')),

  // ── Admin / ops (destructive) ───────────────────────────────────
  P(F.adminPurge, (m, p) => m === 'DELETE' && p === '/api/admin/connection-dependents/:id'),
  P(F.adminPurge, has('/purge')),
  P(F.adminRestore, has('/restore')),
  P(F.adminRestore, has('/bulk-restore')),
  P(F.adminRepair, has('/repair')),
  P(F.adminRepair, has('/backfill')),
  P(F.adminRepair, has('/cleanup')),
  P(F.adminRepair, has('/rebuild')),
  RW(F.adminView, F.adminRepair, pfx('/api/admin')),
  RW(F.adminView, F.adminRepair, pfx('/admin')),
]

/**
 * Resolve the permission a route requires. Returns a permission string,
 * `PUBLIC`, or `null` (unmapped → deny + CI failure).
 */
export function permissionForRoute(method: string, routePattern: string): RoutePermission {
  for (const e of ENTRIES) {
    if (!e.when(method, routePattern)) continue
    if ('fixed' in e && e.fixed !== undefined) return e.fixed
    return isRead(method) ? (e as RwRule).read : (e as RwRule).write
  }
  return null
}
