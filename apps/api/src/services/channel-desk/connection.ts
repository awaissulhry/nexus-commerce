/**
 * Channels › Connection of one account — the sign-in and its keys with their end dates, what Nexus may do there, each market
 * with its last good send and last order, and the calls and messages of 24 hours. READ ONLY; never a key, only its dates.
 */
import prisma from '../../db.js'
import { placeName } from '@nexus/shared/listing-readiness'
import { accountCallsById } from '../cx/account-calls.service.js'
import { listAppSecrets } from '../cx/app-secret-expiry.js'
import { channelKeyOf, scopeDriftOf, tryGetChannelSpec } from '../cx/catalog.js'
import { isCircuitChannel, readCircuitBreakers } from '../runtime-status/circuit-breakers.service.js'
import { appKeyOf, readDesk } from './accounts.js'
import { plainName } from './activity.js'
import { channelName } from './cause.js'
import { marketSwitches } from './markets.js'
import { messagesIn, type MessagesView } from './messages-in.js'
import { namesOf, whoOf, type Who } from './people.js'

const DAY = 24 * 3600_000
export interface KeyView {
  id: 'signIn' | 'short' | 'app'
  name: string
  what: string
  endsAt: string | null
  /** From when the time to the end counts, for the bar. Null = not known. */
  since: string | null
  /** The channel gives an end date (null end + true = not known), or there is none. */
  hasEnd: boolean
  tone: 'good' | 'warn' | 'bad'
}
export interface RightView { words: string; has: boolean; /** The channel's own names of it. */ scopes: string[] }
export interface MarketView { market: string; name: string; live: number; /** Listings with a fault; the Listings page shows them. */ wrong: number; sentAt: string | null; orderAt: string | null; /** Nexus reads this market; null = this channel has no switch for a market. */ on: boolean | null }
export interface ConnectionView {
  keys: KeyView[]
  checkedAt: string | null
  account: { name: string; nameThere: string | null; color: string | null; isMain: boolean; business: string | null; connectedAt: string; connectedBy: string | null; listings: number; region: string | null; managedBy: string; lastError: { at: string | null; words: string } | null }
  /** The switch that stops sending after many errors: only Amazon, eBay and Shopify have one. */
  safety: { state: 'on' | 'stopped' | 'unknown'; words: string } | null
  rights: RightView[]
  markets: MarketView[]
  calls: { total: number; failed: number; slowMs: number | null; room: { left: number; of: number } | null; givenUp: number }
  /** What the channel told Nexus by itself. */
  messages: MessagesView
}

/** The scopes of each channel in the words of the work they allow. The first match names it; what no line names is shown under its own name. */
const RIGHTS: Record<string, ReadonlyArray<[string, RegExp]>> = {
  EBAY: [
    ['Read and change listings', /sell\.(inventory|stores|account)(\.readonly)?$/], ['Read orders, send tracking', /sell\.fulfillment(\.readonly)?$|commerce\.shipping$/], ['Read and answer messages', /commerce\.(message|feedback)$/],
    ['Refunds and returns', /sell\.payment\.dispute$/], ['Read fees and payouts', /sell\.finances$/], ['Promoted listings (ads)', /sell\.marketing(\.readonly)?$/], ['Numbers and notices', /sell\.analytics|commerce\.(notification|identity)|oauth\/api_scope$/],
  ],
  SHOPIFY: [
    ['Read and change products', /product|publication|metaobject|file|translation|locale|market/], ['Read and change stock', /inventory|location/], ['Read orders, send tracking', /order|fulfillment|shipping|return/], ['Buyers', /customer/], ['Sales and discounts', /discount|price_rule|gift/], ['Read payouts', /payment|payout|dispute/],
  ],
  ETSY: [['Read and change listings', /listing|shop/], ['Read orders, send tracking', /transaction/], ['Buyers', /address|email|profile/]],
}
export function rightsOf(channel: string, wanted: readonly string[], missing: readonly string[]): RightView[] {
  const lines = RIGHTS[channel] ?? []
  const out = new Map<string, RightView>()
  for (const scope of wanted) {
    const words = lines.find(([, is]) => is.test(scope))?.[0] ?? plainName(scope.split('/').pop() ?? scope)
    const now = out.get(words) ?? { words, has: true, scopes: [] }
    out.set(words, { ...now, has: now.has && !missing.includes(scope), scopes: [...now.scopes, scope.split('/').pop() ?? scope] })
  }
  return [...out.values()]
}

export async function readConnection(id: string, now = new Date()): Promise<ConnectionView | null> {
  const { view, rows } = await readDesk(now)
  const account = view.accounts.find((a) => a.id === id), row = rows.find((r) => r.id === id)
  if (!account || !row) return null
  const mine = account.isMain ? { OR: [{ channelConnectionId: id }, { channelConnectionId: null }] } : { channelConnectionId: id }
  const [connection, secrets, grant, calls, circuits, listings, wrong, sent, orders, messages, slow, givenUp, switches] = await Promise.all([
    prisma.channelConnection.findUniqueOrThrow({ where: { id }, select: { createdAt: true, lastRefreshAt: true, displayName: true, externalAccountId: true, grantedScopes: true, workspace: { select: { name: true } } } }),
    listAppSecrets(now.getTime()),
    prisma.connectionEvent.findFirst({ where: { connectionId: id, type: { in: ['grant', 'reconsent', 'adopt'] } }, orderBy: { createdAt: 'desc' }, select: { createdAt: true, actorUserId: true } }),
    accountCallsById(id, { hours: '24', take: 1 }), account.kind === 'shop' ? readCircuitBreakers().catch(() => null) : null,
    prisma.channelListing.groupBy({ by: ['marketplace'], where: { channel: account.channel, listingStatus: 'ACTIVE', product: { deletedAt: null }, ...mine }, _count: { _all: true } }),
    // Taken down, refused, or not taken by the channel at the last sending.
    prisma.channelListing.groupBy({ by: ['marketplace'], where: { channel: account.channel, product: { deletedAt: null }, AND: [mine, { OR: [{ listingStatus: { in: ['ERROR', 'SUPPRESSED'] } }, { listingStatus: 'ACTIVE', lastSyncStatus: 'FAILED' }] }] }, _count: { _all: true } }),
    prisma.$queryRaw<Array<{ market: string; at: Date }>>`SELECT l.marketplace AS market, MAX(o."syncedAt") AS at FROM "OutboundSyncQueue" o JOIN "ChannelListing" l ON l.id = o."channelListingId" WHERE o."syncStatus" = 'SUCCESS' AND o."syncedAt" IS NOT NULL AND l.channel = ${account.channel} AND COALESCE(o."channelConnectionId", l."channelConnectionId", ${account.isMain ? id : null}) = ${id} GROUP BY 1`,
    prisma.order.groupBy({ by: ['marketplace'], where: { channelConnectionId: id, deletedAt: null }, _max: { purchaseDate: true, createdAt: true } }),
    messagesIn(account, now),
    prisma.$queryRaw<Array<{ ms: number | null }>>`SELECT percentile_cont(0.95) WITHIN GROUP (ORDER BY a."latencyMs")::float8 AS ms FROM "OutboundApiCallLog" a WHERE a."connectionId" = ${id} AND a."createdAt" >= ${new Date(now.getTime() - DAY)} AND a."statusCode" IS NOT NULL`,
    prisma.outboundSyncQueue.count({ where: { channelConnectionId: id, isDead: true } }),
    marketSwitches(account.channel),
  ])
  const names = await namesOf([grant?.actorUserId])
  const secret = secrets.find((s) => s.environment === 'production' && s.channelKey === appKeyOf(account.channel))
  const ended = account.state === 'SIGN_IN_ENDED'
  const tone = (at: string | null): KeyView['tone'] => { const days = at ? (Date.parse(at) - now.getTime()) / DAY : Infinity; return days <= 0 ? 'bad' : days <= 30 ? 'warn' : 'good' }
  const keys: KeyView[] = [
    { id: 'signIn', name: 'Your sign-in', what: grant ? `given on ${grant.createdAt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Rome' })}` : 'the day is not known', endsAt: row.refreshTokenExpiresAt, since: grant?.createdAt.toISOString() ?? null, hasEnd: !!row.refreshTokenExpiresAt, tone: ended ? 'bad' : tone(row.refreshTokenExpiresAt) },
    { id: 'short', name: 'Short key', what: 'Nexus renews it by itself', endsAt: row.accessTokenExpiresAt, since: row.lastRefreshAt, hasEnd: !!row.accessTokenExpiresAt, tone: ended ? 'bad' : 'good' },
    { id: 'app', name: 'App key of Nexus', what: secret?.automaticRotation ? 'Nexus renews it by itself' : secret ? 'you make a new one at the channel' : 'no app key is written down here', endsAt: secret?.secretExpiresAt ?? null, since: secret?.rotatedAt ?? null, hasEnd: !!secret?.secretExpiresAt, tone: tone(secret?.secretExpiresAt ?? null) },
  ]
  const spec = tryGetChannelSpec(channelKeyOf(account.channel))
  const drift = spec ? scopeDriftOf(spec, connection.grantedScopes) : []
  const circuit = circuits && isCircuitChannel(account.channel) ? circuits[account.channel] : null
  const markets = [...new Set([...listings.map((l) => l.marketplace), ...orders.map((o) => o.marketplace).filter((m): m is string => !!m && m.length === 2), ...switches.keys()])].sort((a, b) => (listings.find((l) => l.marketplace === b)?._count._all ?? 0) - (listings.find((l) => l.marketplace === a)?._count._all ?? 0))
  const room = calls?.rateHeadroom
  return {
    keys, checkedAt: row.lastHeartbeatAt,
    account: {
      name: account.name, nameThere: connection.displayName ?? connection.externalAccountId, color: account.color, isMain: account.isMain, business: connection.workspace.name, connectedAt: (grant?.createdAt ?? connection.createdAt).toISOString(), connectedBy: grant?.actorUserId ? names.get(grant.actorUserId) ?? null : null,
      listings: listings.reduce((n, l) => n + l._count._all, 0), region: row.region, managedBy: row.managedBy, lastError: row.lastError ? { at: row.lastErrorAt, words: row.lastError } : null,
    },
    safety: circuit ? (circuit.state === 'open' ? { state: 'stopped', words: 'Stopped after many errors' } : circuit.state === 'closed' ? { state: 'on', words: 'On, sending' } : { state: 'unknown', words: 'Not known' }) : null,
    rights: rightsOf(account.channel, spec?.auth.requiredScopes ?? [], drift),
    markets: markets.map((m) => { const o = orders.find((x) => x.marketplace === m)?._max; return { market: m, name: placeName(account.channel, m), live: listings.find((l) => l.marketplace === m)?._count._all ?? 0, wrong: wrong.find((l) => l.marketplace === m)?._count._all ?? 0, sentAt: sent.find((s) => s.market === m)?.at?.toISOString() ?? null, orderAt: (o?.purchaseDate ?? o?.createdAt)?.toISOString() ?? null, on: switches.get(m) ?? null } }),
    calls: {
      total: calls?.summary.total ?? 0, failed: calls?.summary.failed ?? 0, slowMs: slow[0]?.ms ?? null,
      room: room && room.remaining !== null && room.limit !== null ? { left: room.remaining, of: room.limit } : null, givenUp,
    },
    messages,
  }
}

export interface ConnectionLogRow { id: string; at: string; words: string; detail: string | null; who: Who; tone: 'good' | 'bad' | 'plain' }
const LOG: Record<string, [string, ConnectionLogRow['tone']]> = {
  grant: ['Connected', 'good'], reconsent: ['Signed in again', 'good'], adopt: ['Taken over from the old settings', 'plain'], refresh: ['Short key renewed', 'good'], refresh_failed: ['The short key could not be renewed', 'bad'], revoke: ['Sign-in ended', 'bad'], disconnect: ['Disconnected', 'plain'],
  heartbeat_ok: ['Checked: good', 'good'], heartbeat_failed: ['Checked: no good answer', 'bad'], scope_drift: ['A right is missing', 'bad'], status_change: ['State', 'plain'], inbound_failed: ['A message could not be read', 'bad'], secret_rotated: ['New app key', 'good'], app_secret_expiry_set: ['End date of the app key written down', 'plain'],
}
const STATE_WORDS: Record<string, string> = { connected: 'good', degraded: 'bad answers', needs_reauth: 'sign-in ended', revoked: 'taken away', disconnected: 'disconnected', unknown: 'not known' }
/** What happened to this connection, newest first: who, what, when. */
export async function connectionLog(id: string, viewer: string | null, take = 100): Promise<ConnectionLogRow[]> {
  const rows = await prisma.connectionEvent.findMany({ where: { connectionId: id }, orderBy: { createdAt: 'desc' }, take })
  const names = await namesOf(rows.map((r) => r.actorUserId))
  return rows.map((r) => {
    const [words, tone] = LOG[r.type] ?? [plainName(r.type), 'plain']
    const d = (r.detail && typeof r.detail === 'object' ? r.detail : {}) as { from?: unknown; to?: unknown; error?: unknown; message?: unknown }
    const state = (v: unknown) => (typeof v === 'string' ? STATE_WORDS[v] ?? v : null)
    const detail = r.type === 'status_change' && state(d.to) ? [state(d.from), state(d.to)].filter(Boolean).join(' → ') : typeof d.error === 'string' ? d.error : typeof d.message === 'string' ? d.message : null
    return { id: r.id, at: r.createdAt.toISOString(), words, detail, who: whoOf({ actor: r.actorUserId }, names, viewer), tone: r.type === 'status_change' ? (d.to === 'connected' ? 'good' : ['needs_reauth', 'revoked'].includes(String(d.to)) ? 'bad' : 'plain') : tone }
  })
}
