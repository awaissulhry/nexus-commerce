import { runProfileTimer } from '../lib/cron/workspace-timer.js'
import { workspaceIdForQuery } from '../lib/workspace-context.js'
import { workspaceKey } from '@nexus/database/workspace-context'
/**
 * CX.1 — the connection heartbeat (docs/2026-08-29-cx1-connection-core.md §7).
 *
 * Every 15 minutes, for every live connection:
 *   • run the catalogue's heartbeat call (eBay: identity; Amazon env row:
 *     marketplace participations, which also refreshes ConnectionScope and the
 *     Marketplace participation columns that were stale since June);
 *   • write `lastHeartbeatAt`, feed the authStatus state machine, log latency
 *     to the outbound call ledger;
 *   • proactively refresh access tokens expiring within 2× the interval;
 *   • raise expiry alerts 30 / 7 / 1 days before a refresh token expires, and
 *     90 / 30 / 7 days before (and on) an app secret's expiry — once per level
 *     (P0.5, services/cx/app-secret-expiry.ts);
 *   • sweep expired OAuth sessions and stale refresh leases.
 *
 * Replaces ebay-token-refresh.job.ts (its registry key stays as an alias).
 */

import cron from '../lib/cron/clustered.js'
import type { Prisma } from '@prisma/client'
import prisma from '../db.js'
import type { ConnectionRow } from '../services/connection-resolver.service.js'
import { logger } from '../utils/logger.js'
import { recordCronRun } from '../utils/cron-observability.js'
import '../services/cx/connectors/index.js'
import { channelKeyOf, getChannelSpec, scopeDriftOf, type ChannelKey } from '../services/cx/catalog.js'
import { recordConnectionEvent, CRON_ACTOR, type Actor } from '../services/cx/events.service.js'
import { getAccessToken, handleOf, statusAfterConnectionFailure, transition, type AuthStatus } from '../services/cx/token.service.js'
import { sweepSessions } from '../services/cx/oauth.service.js'
import { alertService, AlertType } from '../services/monitoring/alert.service.js'
import { runAppSecretExpiryAlerts } from '../services/cx/app-secret-expiry.js'
import { refreshEbaySigningKeyExpiry } from '../services/cx/signing-key-expiry.js'
import { renamedShop } from '../services/shopify/shop-of-message.js'

const INTERVAL_MIN = 15
const EXPIRY_WARN_DAYS = [30, 7, 1]

let scheduledTask: ReturnType<typeof cron.schedule> | null = null

type Row = ConnectionRow

export interface HeartbeatReport {
  ok: boolean
  connectionId: string
  channelType: string
  latencyMs: number
  authStatus: AuthStatus
  scopeDrift: string[]
  message?: string
  errorClass?: string
}

export async function runHeartbeatFor(row: Row, actor: Actor = CRON_ACTOR): Promise<HeartbeatReport> {
  const key = channelKeyOf(row.channelType)
  if (!key) {
    return { ok: false, connectionId: row.id, channelType: row.channelType, latencyMs: 0, authStatus: row.authStatus as AuthStatus, scopeDrift: [], message: 'no catalogue entry' }
  }
  const spec = getChannelSpec(key)
  const handle = handleOf(row)
  let result = await spec.heartbeat(handle)
  // A successful request made as a different seller is not a successful test
  // of this connection. Never adopt its identity, permissions or marketplaces.
  if (result.ok === true && result.identity?.userId && handle.identity?.userId && result.identity.userId !== handle.identity.userId) {
    result = { ok: false, latencyMs: result.latencyMs, errorClass: 'identity_mismatch', message: 'The credentials belong to a different account. Reconnect the expected account before continuing.' }
  }
  const drift = scopeDriftOf(spec, row.grantedScopes)

  // `=== true`, not truthiness: apps/api compiles WITHOUT strictNullChecks, and
  // truthiness narrowing of a discriminant only exists under it. Equality narrows.
  if (result.ok === true) {
    const data: Prisma.ChannelConnectionUpdateInput = { lastHeartbeatAt: new Date(), consecutiveFailures: 0, lastError: null, lastErrorAt: null }
    if (result.identity && !row.identity) data.identity = result.identity as unknown as Prisma.InputJsonValue
    // The same Shopify shop under another myshopify name: without this its messages find no connection, and its calls go to the
    // old address. Another shop id never comes this far (identity_mismatch above).
    const renamed = renamedShop(row, result.identity)
    if (renamed) {
      Object.assign(data, renamed.data)
      logger.warn('[cx-heartbeat] this Shopify shop has another myshopify name now', { connectionId: row.id, name: renamed.name, earlier: renamed.earlierDomains })
    }
    if (result.scopes !== undefined) data.grantedScopes = result.scopes
    await prisma.channelConnection.update({ where: { id: row.id }, data })
    await transition(row, 'connected', 'heartbeat ok', actor)
    await recordConnectionEvent({ connectionId: row.id, channelKey: key, type: 'heartbeat_ok', actor, detail: { latencyMs: result.latencyMs, ...(renamed ? { shopName: renamed.name, earlierNames: renamed.earlierDomains } : {}) } })
    // A connector whose discovery spends a scarce quota (Google Ads) discovers at connect and on demand only.
    if (spec.discoverScopes && spec.discoverOnHeartbeat !== false) {
      try {
        const scopes = await spec.discoverScopes({ ...handle, region: renamed?.name ?? handle.region, identity: result.identity ?? handle.identity, grantedScopes: result.scopes ?? handle.grantedScopes })
        /**
         * MERGE the metadata, never replace it.
         *
         * Discovery knows what the CHANNEL says about a scope (market, currency,
         * account). It does not know what WE decided about it — the Amazon Ads
         * mode/writesEnabledAt/lastWriteAt a migration or an operator recorded. A
         * replacing upsert silently erased those on the very first heartbeat
         * (measured on prod 2026-08-29, CX.3a). Discovery must not delete what
         * discovery cannot see.
         */
        const existing = new Map(
          (
            await prisma.connectionScope.findMany({
              where: { connectionId: row.id },
              select: { kind: true, externalId: true, metadata: true },
            })
          ).map((e) => [`${e.kind}:${e.externalId}`, (e.metadata ?? {}) as Record<string, unknown>]),
        )
        for (const s of scopes) {
          const merged = { ...(existing.get(`${s.kind}:${s.externalId}`) ?? {}), ...(s.metadata ?? {}) }
          await prisma.connectionScope.upsert({
            where: { connectionId_kind_externalId: workspaceKey({ connectionId: row.id, kind: s.kind, externalId: s.externalId }) },
            create: { connectionId: row.id, kind: s.kind, externalId: s.externalId, label: s.label ?? null, region: s.region ?? null, isActive: s.isActive ?? true, metadata: merged as Prisma.InputJsonValue },
            // Same rule as the metadata merge: `isActive` changes only when discovery MEASURED it (Amazon SP-API's
            // participation). A connector that does not say (Amazon Ads, Shopify, Etsy) leaves what is stored — the
            // heartbeat used to rewrite every Ads profile "active" every 15 minutes (ads wave 4d).
            update: { label: s.label ?? null, region: s.region ?? null, ...(s.isActive !== undefined ? { isActive: s.isActive } : {}), metadata: merged as Prisma.InputJsonValue },
          })
        }
      } catch (err) {
        logger.warn('[cx-heartbeat] scope discovery failed', { connectionId: row.id, error: err instanceof Error ? err.message : String(err) })
      }
    }
    const fresh = await prisma.channelConnection.findUnique({ where: { id: row.id }, select: { authStatus: true } })
    return { ok: true, connectionId: row.id, channelType: row.channelType, latencyMs: result.latencyMs, authStatus: (fresh?.authStatus ?? 'connected') as AuthStatus, scopeDrift: scopeDriftOf(spec, result.scopes ?? row.grantedScopes) }
  }

  const failures = row.consecutiveFailures + 1
  await prisma.channelConnection.update({
    where: { id: row.id },
    data: { lastHeartbeatAt: new Date(), consecutiveFailures: failures, lastError: `${result.errorClass}: ${result.message}`.slice(0, 500), lastErrorAt: new Date() },
  })
  await recordConnectionEvent({ connectionId: row.id, channelKey: key, type: 'heartbeat_failed', actor, detail: { errorClass: result.errorClass, status: result.status ?? null, message: result.message, failures } })
  // Repeated outages, permission denials and signing/configuration defects do
  // not prove the grant expired. Reconnecting cannot repair those failures.
  const next = statusAfterConnectionFailure(row.authStatus as AuthStatus, result.errorClass, failures)
  await transition({ ...row, consecutiveFailures: failures }, next, result.message, actor)
  return { ok: false, connectionId: row.id, channelType: row.channelType, latencyMs: result.latencyMs, authStatus: next, scopeDrift: drift, message: result.message, errorClass: result.errorClass }
}

/**
 * Meta (M1): a system-user token has no refresh token; a 60-day one expires by its own date. Nexus renews it once 30
 * days are left (token.service.ts renewMetaToken), so reaching 14 days means the renewal kept failing: warn at 14, 7 and
 * 1 days, once per level for each token (its expiry), with the date and what to do. A never-expiring token has no date and no alert.
 */
const META_EXPIRY_WARN_DAYS = [14, 7, 1]

/** The warning level (14, 7 or 1 days) a Meta token's expiry is at now, or null. Pure. */
export function metaTokenExpiryLevel(expiresAt: Date | null, now: number = Date.now()): number | null {
  if (!expiresAt) return null
  const daysLeft = Math.floor((expiresAt.getTime() - now) / 86_400_000)
  return META_EXPIRY_WARN_DAYS.includes(daysLeft) ? daysLeft : null
}

/** A Meta token's expiry warnings at 14, 7 and 1 days; exported for its real-PostgreSQL test (meta-links-postgres). */
export async function metaExpiryAlerts(row: Pick<Row, 'id' | 'accessTokenExpiresAt' | 'displayName'>): Promise<void> {
  const d = metaTokenExpiryLevel(row.accessTokenExpiresAt)
  if (!row.accessTokenExpiresAt || d === null) return
  // Once per level per token: a renewed or replaced token has another expiry, and warns afresh.
  const recent = await prisma.connectionEvent.findFirst({
    where: {
      connectionId: row.id, type: 'status_change',
      AND: [{ detail: { path: ['metaTokenExpiryWarnDays'], equals: d } }, { detail: { path: ['accessTokenExpiresAt'], equals: row.accessTokenExpiresAt.toISOString() } }],
    },
    select: { id: true },
  })
  if (recent) return
  const day = row.accessTokenExpiresAt.toISOString().slice(0, 10)
  await recordConnectionEvent({ connectionId: row.id, channelKey: 'META', type: 'status_change', detail: { metaTokenExpiryWarnDays: d, accessTokenExpiresAt: row.accessTokenExpiresAt.toISOString() } })
  await alertService.createAlert(
    AlertType.CONNECTION_HEALTH,
    `Meta account "${row.displayName ?? row.id}": its token expires in ${d} day${d === 1 ? '' : 's'}`,
    `The Meta system-user token expires on ${day} and Nexus could not renew it. Make a new token in Meta Business settings → System users → Generate token, and enter it in Settings → Channels → Meta before then.`,
    1,
    [row.id],
  )
}

async function expiryAlerts(row: Row): Promise<void> {
  if (row.channelType === 'META') return metaExpiryAlerts(row)
  if (!row.refreshTokenExpiresAt) return
  const daysLeft = Math.floor((row.refreshTokenExpiresAt.getTime() - Date.now()) / 86_400_000)
  for (const d of EXPIRY_WARN_DAYS) {
    if (daysLeft !== d) continue
    const key = channelKeyOf(row.channelType) ?? row.channelType
    // Once per day per threshold: skip if an identical event exists in the last 20 h.
    const recent = await prisma.connectionEvent.findFirst({
      where: { connectionId: row.id, type: 'status_change', createdAt: { gt: new Date(Date.now() - 20 * 3_600_000) }, detail: { path: ['expiryWarnDays'], equals: d } },
      select: { id: true },
    })
    if (recent) return
    await recordConnectionEvent({ connectionId: row.id, channelKey: key, type: 'status_change', detail: { expiryWarnDays: d, refreshTokenExpiresAt: row.refreshTokenExpiresAt.toISOString() } })
    await alertService.createAlert(
      AlertType.CONNECTION_HEALTH,
      `${row.channelType} account "${row.displayName ?? row.id}" must be reconnected within ${d} day${d === 1 ? '' : 's'}`,
      `Its refresh token expires on ${row.refreshTokenExpiresAt.toISOString().slice(0, 10)}. Reconnect it in Settings → Channels before then to avoid an outage.`,
      1,
      [row.id],
    )
  }
}

export async function runHeartbeatSweep(): Promise<string> {
  return recordCronRun('cx-heartbeat', async () => {
    // P6.5 — with business profiles ON, a GUEST profile can read an account shared with it but not
    // write it, so heartbeating that row here failed on the first write and stopped the rest of this
    // profile's sweep. The owning profile's own sweep heartbeats it; here only accounts it owns.
    const ownedHere = process.env.NEXUS_WORKSPACES_ENABLED === '1' ? { workspaceId: workspaceIdForQuery() } : {}
    const rows = await prisma.channelConnection.findMany({
      where: { managedBy: { in: ['oauth', 'env'] }, authStatus: { notIn: ['disconnected', 'revoked'] }, isActive: true, ...ownedHere },
    })
    let ok = 0
    let failed = 0
    let refreshed = 0
    for (const row of rows) {
      const key = channelKeyOf(row.channelType)
      if (!key) continue
      // P6.5 — one account's error no longer stops the sweep for the others.
      try {
        // Proactive refresh: anything expiring inside 2 sweeps.
        if (row.managedBy === 'oauth' && row.accessTokenExpiresAt && row.accessTokenExpiresAt.getTime() < Date.now() + 2 * INTERVAL_MIN * 60_000) {
          try {
            await getAccessToken(row.id)
            refreshed++
          } catch (err) {
            logger.warn('[cx-heartbeat] proactive refresh failed', { connectionId: row.id, error: err instanceof Error ? err.message : String(err) })
          }
        }
        const r = await runHeartbeatFor(row)
        if (r.ok) ok++
        else failed++
        await expiryAlerts(row)
      } catch (err) {
        failed++
        logger.warn('[cx-heartbeat] account skipped after an error', { connectionId: row.id, error: err instanceof Error ? err.message : String(err) })
      }
    }
    // App-secret expiry (SP-API LWA secrets rotate every 180 days). P0.5: 90/30/7 days and on
    // expiry, each level once per recorded date — the exact-day match here fired every sweep.
    await runAppSecretExpiryAlerts().catch((err) => logger.warn('[cx-heartbeat] app-secret expiry alerts failed', { error: err instanceof Error ? err.message : String(err) }))
    /**
     * P6.2 — learn when the eBay SIGNING key expires.
     *
     * A read, once per sweep, and only when the date is missing or stale: the key's
     * expiry does not move, so asking every 15 minutes would be 96 pointless calls a
     * day. `signingKeyCheckedAt` is what makes "never asked" distinguishable from
     * "eBay named no date", so a null expiry is retried and a known one is not.
     */
    await refreshEbaySigningKeyExpiry().catch((err) => logger.warn('[cx-heartbeat] signing-key expiry check failed', { error: err instanceof Error ? err.message : String(err) }))
    const swept = await sweepSessions()
    await prisma.channelConnection.updateMany({ where: { refreshLeaseUntil: { lt: new Date(Date.now() - 5 * 60_000) } }, data: { refreshLeaseUntil: null, refreshLeaseOwner: null } })
    return `connections=${rows.length} ok=${ok} failed=${failed} refreshed=${refreshed} sessionsSwept=${swept}`
  })
}

export function startCxHeartbeatCron(): void {
  if (scheduledTask) return
  const schedule = process.env.NEXUS_CX_HEARTBEAT_SCHEDULE ?? `*/${INTERVAL_MIN} * * * *`
  if (!cron.validate(schedule)) {
    logger.error('[cx-heartbeat] invalid schedule', { schedule })
    return
  }
  scheduledTask = cron.schedule(schedule, async () => {
    await runHeartbeatSweep().catch((err) => logger.error('[cx-heartbeat] sweep failed', { error: err instanceof Error ? err.message : String(err) }))
  })
  logger.info('[cx-heartbeat] cron started', { schedule })
  // First pass shortly after boot so a fresh deploy reports real state within a minute.
  setTimeout(() => { void runProfileTimer('cx-heartbeat', async () => { await runHeartbeatSweep().catch(() => undefined) }, INTERVAL_MIN * 60_000) }, 45_000).unref()
}

export type { ChannelKey }
