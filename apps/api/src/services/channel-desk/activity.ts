/**
 * Channels › Activity — everything that went out and came in, in one list: pushes (the queue), calls (the call ledger),
 * incoming messages and jobs. READ ONLY. One question to the database for a page, one for the counts, both over the same
 * filter, so the number on a chip is the number of its rows.
 *
 * A row's state is one of a few words that mean the same for every kind: `wait` it waits or runs, `ok` it arrived, `bad` it failed,
 * `slow` the channel asked us to slow down, `off` it was cancelled or not sent on purpose.
 */
import { Prisma } from '@prisma/client'
import { placeName } from '@nexus/shared/listing-readiness'
import prisma from '../../db.js'
import { lineProducts, productOf } from '../supply/inbound-line-product.js'
import { UNKNOWN_WORD_JOB } from '../channel-word.js'
import { channelName, causeOf, causeWords, jobSays, withoutNumbers } from './cause.js'
import { changeOfRow, marketCurrencies, SHOPS, type FaultChange } from './faults.js'
import { namesOf, whoOf, type Who } from './people.js'

export const KINDS = ['push', 'call', 'incoming', 'job'] as const
export type Kind = (typeof KINDS)[number]
export type RowState = 'wait' | 'ok' | 'bad' | 'slow' | 'off'
export const PAGE_MAX = 200
const HOUR = 3600_000
/** A job that runs longer than this hangs. */
export const JOB_HANGS_MS = 2 * HOUR
/** Rows of the longest window; a longer look is an export. */
export const MAX_HOURS = 24 * 30

export interface ActivityQuery {
  /** `push`, `call`, `incoming`, `job`; `errors` = every row that failed; empty = all. */
  kind?: string
  /** One channel, or more with a comma. */
  channel?: string
  account?: string
  /** `wait`, `ok`, `bad`, `slow`, `off`, comma separated; `failed` or `refused` alone = the failed pushes that can go again, or cannot. */
  state?: string
  hours?: number
  /** A SKU, a product name, an order, or words of the channel. */
  q?: string
  product?: string
  /** One listing. */
  listing?: string
  /** Only these queue rows ("Open 5"). */
  ids?: readonly string[]
  page?: number
  pageSize?: number
}
export interface ActivityRow {
  id: string
  kind: Kind
  at: string
  /** What it is about: a product, an order, a job, an operation. */
  title: string
  detail: string
  photo: string | null
  productId: string | null
  what: { words: string | null; change: Pick<FaultChange, 'kind' | 'from' | 'to' | 'currency'> | null }
  channel: string | null
  place: string
  accountId: string | null
  state: RowState
  word: string
  tries: number | null
  who: Who | null
  /** Its button: cancel a waiting change, send a failed one again, read a message again, run a job now. */
  act: 'cancel' | 'again' | 'read' | 'run' | null
  /** The name that starts a job (`POST /api/sync-logs/cron/:job/trigger`). */
  job?: string
}
export interface ActivityPage { /** Failed changes of this filter that can go again. */ again: string[]; rows: ActivityRow[]; total: number; page: number; pageSize: number; counts: Record<Kind | 'all' | 'errors', number> }

interface Raw { kind: Kind; id: string; at: Date; state: RowState }

const text = Prisma.sql
const like = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`

/** The four sources as one relation: kind, id, at, state, channel, account. Every filter of the page stands inside its source. */
function union(q: ActivityQuery, now: Date): Prisma.Sql {
  const hours = Math.min(Math.max(Number(q.hours) || 24, 1), MAX_HOURS)
  const since = new Date(now.getTime() - hours * HOUR)
  const words = q.q?.trim() ? like(q.q.trim()) : null
  const channel = q.channel || null, channels = channel?.split(',').map((c) => c.trim()).filter(Boolean) ?? [], account = q.account || null, product = q.product || null, listing = q.listing || null
  const and = (parts: Array<Prisma.Sql | null>) => Prisma.join(parts.filter((p): p is Prisma.Sql => p !== null), ' AND ')
  const found = words ? text`IN (SELECT p.id FROM "Product" p WHERE p.sku ILIKE ${words} OR p.name ILIKE ${words})` : null
  const hangs = new Date(now.getTime() - JOB_HANGS_MS)
  const push = text`SELECT 'push' AS kind, o.id, COALESCE(CASE WHEN o."syncStatus" = 'SUCCESS' THEN o."syncedAt" WHEN o."syncStatus" IN ('FAILED', 'CANCELLED', 'SKIPPED') THEN o."updatedAt" END, o."createdAt") AS at,
      CASE WHEN o."isDead" THEN 'bad' WHEN o."syncStatus" IN ('PENDING', 'IN_PROGRESS') THEN 'wait' WHEN o."syncStatus" = 'SUCCESS' THEN 'ok'
           WHEN o."syncStatus" = 'FAILED' AND (o."nextRetryAt" > ${now} OR o."errorCode" = 'AUTH_REQUIRED') THEN 'wait' WHEN o."syncStatus" = 'FAILED' THEN 'bad' ELSE 'off' END AS state
    FROM "OutboundSyncQueue" o LEFT JOIN "ChannelListing" l ON l.id = o."channelListingId"
    WHERE ${and([
      q.ids ? text`o.id = ANY(${[...q.ids]}::text[])` : text`(o."createdAt" >= ${since} OR o."updatedAt" >= ${since})`,
      channel ? text`o."targetChannel"::text = ANY(${channels}::text[])` : null,
      account ? text`COALESCE(o."channelConnectionId", l."channelConnectionId", (SELECT c.id FROM "ChannelConnection" c WHERE c."channelType" = o."targetChannel"::text AND c."isPrimary" AND c."isActive" LIMIT 1)) = ${account}` : null,
      product ? text`COALESCE(l."productId", o."productId") = ${product}` : null, listing ? text`o."channelListingId" = ${listing}` : null,
      words ? text`(COALESCE(l."productId", o."productId") ${found!} OR o."errorMessage" ILIKE ${words} OR o."externalListingId" ILIKE ${words})` : null,
    ])}`
  if (q.ids) return push
  const call = text`SELECT 'call' AS kind, a.id, a."createdAt" AS at, CASE WHEN a.success THEN 'ok' WHEN a."statusCode" = 429 OR a."errorClass" = 'rate_limited' OR a."errorType" = 'RATE_LIMIT' THEN 'slow' WHEN a.outcome IN ('held', 'gated', 'would_send') THEN 'off' ELSE 'bad' END AS state
    FROM "OutboundApiCallLog" a WHERE ${and([
      text`a."createdAt" >= ${since}`, channel ? text`a.channel = ANY(${channels}::text[])` : null, account ? text`a."connectionId" = ${account}` : null, product ? text`a."productId" = ${product}` : null, listing ? text`a."listingId" = ${listing}` : null,
      words ? text`(a.operation ILIKE ${words} OR a."errorMessage" ILIKE ${words} OR a."orderId" ILIKE ${words} OR a.endpoint ILIKE ${words} OR a."requestId" ILIKE ${words} OR a."productId" ${found!})` : null,
    ])}`
  const incoming = text`SELECT 'incoming' AS kind, w.id, w."createdAt" AS at, CASE WHEN w.status = 'done' OR w."isProcessed" THEN 'ok' WHEN w.status IN ('failed', 'dlq') THEN 'bad' ELSE 'wait' END AS state
    FROM "WebhookEvent" w WHERE ${and([
      text`w."createdAt" >= ${since}`, channel ? text`w.channel = ANY(${channels}::text[])` : null, account ? text`w."connectionId" = ${account}` : null, product || listing ? text`false` : null,
      words ? text`(w."eventType" ILIKE ${words} OR w."externalId" ILIKE ${words} OR w."lastError" ILIKE ${words})` : null,
    ])}`
  // A job belongs to no channel: it stands in the list only when no channel, account or product is asked for.
  const job = text`SELECT 'job' AS kind, j.id, j."startedAt" AS at, CASE WHEN j.status = 'RUNNING' AND j."startedAt" < ${hangs} THEN 'bad' WHEN j.status = 'RUNNING' THEN 'wait' WHEN j.status = 'SUCCESS' THEN 'ok' WHEN j.status = 'NOT_CONFIGURED' THEN 'off' ELSE 'bad' END AS state
    FROM "CronRun" j WHERE ${and([text`j."startedAt" >= ${since}`, channel || account || product || listing ? text`false` : null, words ? text`(j."jobName" ILIKE ${words} OR j."errorMessage" ILIKE ${words} OR j."outputSummary" ILIKE ${words})` : null])}`
  return Prisma.join([push, call, incoming, job], ' UNION ALL ')
}

/** Of the failed pushes of this filter: the ones that can go again, and the ones that the channel refused (the same again gives the same answer). */
async function failedPushes(q: ActivityQuery, now: Date): Promise<{ again: string[]; refused: string[] }> {
  if (kindOf(q) && kindOf(q) !== 'push' && kindOf(q) !== 'errors') return { again: [], refused: [] }
  const found = await prisma.$queryRaw<Array<{ id: string }>>(text`SELECT u.id FROM (${union(q, now)}) u WHERE u.kind = 'push' AND u.state = 'bad' ORDER BY u.at DESC LIMIT 2000`)
  const rows = await prisma.outboundSyncQueue.findMany({ where: { id: { in: found.map((r) => r.id) } }, select: { id: true, targetChannel: true, syncType: true, errorCode: true, errorMessage: true } })
  const again = rows.filter((r) => !REMOVALS.has(r.syncType) && causeOf({ channel: r.targetChannel, market: null, code: r.errorCode, message: r.errorMessage }).again).map((r) => r.id)
  const goes = new Set(again)
  return { again, refused: rows.filter((r) => !goes.has(r.id)).map((r) => r.id) }
}

const states = (q: ActivityQuery): string[] => (q.state ?? '').split(',').map((s) => s.trim()).filter((s) => ['wait', 'ok', 'bad', 'slow', 'off'].includes(s))
const kindOf = (q: ActivityQuery): Kind | 'errors' | null => ((KINDS as readonly string[]).includes(q.kind ?? '') || q.kind === 'errors' ? q.kind as Kind | 'errors' : null)

export async function listActivity(asked: ActivityQuery, viewer: string | null, now = new Date()): Promise<ActivityPage> {
  const failed = await failedPushes(asked, now)
  const split = asked.state === 'failed' ? failed.again : asked.state === 'refused' ? failed.refused : null
  const q: ActivityQuery = split ? { ...asked, kind: 'push', state: 'bad', ids: split } : asked
  const pageSize = Math.min(Math.max(Math.trunc(Number(q.pageSize) || 25), 1), PAGE_MAX), page = Math.max(1, Math.trunc(Number(q.page) || 1))
  const all = union(q, now), wanted = states(q), kind = kindOf(q)
  const inState = wanted.length ? text`u.state = ANY(${wanted}::text[])` : text`true`
  const inKind = kind === 'errors' ? text`u.state = 'bad'` : kind ? text`u.kind = ${kind}` : text`true`
  const [counted, found] = await Promise.all([
    prisma.$queryRaw<Array<{ kind: Kind; n: number; bad: number }>>(text`SELECT u.kind, COUNT(*) FILTER (WHERE ${inState})::int AS n, COUNT(*) FILTER (WHERE u.state = 'bad')::int AS bad FROM (${all}) u GROUP BY u.kind`),
    prisma.$queryRaw<Raw[]>(text`SELECT u.kind, u.id, u.at, u.state FROM (${all}) u WHERE ${inState} AND ${inKind} ORDER BY u.at DESC, u.id DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`),
  ])
  const counts: ActivityPage['counts'] = { all: 0, errors: 0, push: 0, call: 0, incoming: 0, job: 0 }
  for (const c of counted) { counts[c.kind] = c.n; counts.all += c.n; counts.errors += c.bad }
  return { again: asked.state === 'refused' ? [] : failed.again, rows: await rowsOf(found, viewer), total: kind ? counts[kind] : counts.all, page, pageSize, counts }
}

const PUSH = { id: true, productId: true, channelListingId: true, targetChannel: true, targetRegion: true, channelConnectionId: true, syncType: true, syncStatus: true, isDead: true, payload: true, retryCount: true, errorCode: true, errorMessage: true, nextRetryAt: true, createdAt: true, updatedAt: true, syncedAt: true, holdUntil: true, externalListingId: true, traceId: true, channelListing: { select: { productId: true, marketplace: true, channelConnectionId: true } }, product: { select: { sku: true } } } satisfies Prisma.OutboundSyncQueueSelect
const CALL = { id: true, channel: true, marketplace: true, connectionId: true, operation: true, endpoint: true, method: true, statusCode: true, success: true, latencyMs: true, errorMessage: true, errorCode: true, errorClass: true, triggeredBy: true, productId: true, orderId: true, attempts: true, outcome: true, traceId: true, requestId: true, rateLimitRemaining: true, rateLimitLimit: true } satisfies Prisma.OutboundApiCallLogSelect
const INCOMING = { id: true, channel: true, eventType: true, externalId: true, status: true, attempts: true, connectionId: true, lastError: true, error: true, createdAt: true, processedAt: true, signatureOk: true, deliveries: true } satisfies Prisma.WebhookEventSelect

/** "getOrders" → "Get orders", "order/create" → "Order create", "ebay-returns-poll" → "eBay returns poll". */
export function plainName(name: string): string {
  const words = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[-_/.:]+/g, ' ').trim().toLowerCase().replace(/\bebay\b/g, 'eBay').replace(/\bamazon\b/g, 'Amazon').replace(/\bshopify\b/g, 'Shopify').replace(/\betsy\b/g, 'Etsy').replace(/\bfba\b/g, 'FBA').replace(/\bai\b/g, 'AI').replace(/\bpo\b/g, 'PO')
  return words.startsWith('eBay') ? words : words.charAt(0).toUpperCase() + words.slice(1)
}
const SOURCES: Record<string, string> = { ORDER: 'An order', ORDER_PLACED: 'An order', FOLLOW_MASTER: 'Shared stock', MASTER_PRICE_CHANGE: 'Shared price', MASTER_CONTENT_CHANGE: 'Shared text', PROMOTION: 'A sale' }
const place = (channel: string | null, market: string | null | undefined) => (!channel ? 'Nexus' : channel === 'SHOPIFY' || channel === 'ETSY' || !market || market === 'GLOBAL' ? channelName(channel) : `${channelName(channel)} ${market}`)
const WORD: Record<Kind, Record<RowState, string>> = {
  push: { wait: 'Waiting', ok: 'Sent', bad: 'Failed', slow: 'Slow down', off: 'Not sent' }, call: { wait: 'Waiting', ok: 'OK', bad: 'Failed', slow: 'Slow down', off: 'Held back' },
  incoming: { wait: 'Waiting', ok: 'Read', bad: 'Not read', slow: 'Slow down', off: 'Left out' }, job: { wait: 'Running', ok: 'Done', bad: 'Failed', slow: 'Slow down', off: 'Not in use' },
}
type Push = Prisma.OutboundSyncQueueGetPayload<{ select: typeof PUSH }>
/** Failed for a reason that sending again does not change: the channel (or Nexus) said no. */
const refused = (row: Push) => !causeOf({ channel: row.targetChannel, market: row.channelListing?.marketplace ?? null, code: row.errorCode, message: row.errorMessage }).again
const REMOVALS = new Set(['UNPUBLISH_LISTING', 'DELETE_LISTING'])
const wordOfPush = (row: Push, state: RowState) => (row.syncStatus === 'IN_PROGRESS' ? 'On its way' : row.syncStatus === 'CANCELLED' ? 'Cancelled' : state === 'wait' && row.syncStatus === 'FAILED' ? (row.errorCode === 'AUTH_REQUIRED' ? 'Waits for sign-in' : 'Tries again') : state === 'bad' && row.errorMessage && refused(row) ? 'Refused' : WORD.push[state])

async function rowsOf(raw: readonly Raw[], viewer: string | null): Promise<ActivityRow[]> {
  const ids = (kind: Kind) => raw.filter((r) => r.kind === kind).map((r) => r.id)
  const [pushes, calls, messages, jobs, currencies] = await Promise.all([
    ids('push').length ? prisma.outboundSyncQueue.findMany({ where: { id: { in: ids('push') } }, select: PUSH }) : [],
    ids('call').length ? prisma.outboundApiCallLog.findMany({ where: { id: { in: ids('call') } }, select: CALL }) : [],
    ids('incoming').length ? prisma.webhookEvent.findMany({ where: { id: { in: ids('incoming') } }, select: INCOMING }) : [],
    ids('job').length ? prisma.cronRun.findMany({ where: { id: { in: ids('job') } } }) : [],
    marketCurrencies(),
  ])
  const productOfPush = (p: Push) => p.channelListing?.productId ?? p.productId
  const changes = new Map<string, FaultChange>(pushes.map((p) => [p.id, changeOfRow(p, currencies.get(`${p.targetChannel}|${p.channelListing?.marketplace ?? p.targetRegion}`) ?? null)] as const))
  const productIds = [...pushes.map(productOfPush), ...calls.map((c) => c.productId)]
  const [faces, skus, names] = await Promise.all([
    lineProducts(productIds), prisma.product.findMany({ where: { id: { in: productIds.filter((id): id is string => !!id) } }, select: { id: true, sku: true } }).then((rows) => new Map(rows.map((r) => [r.id, r.sku]))),
    namesOf([...changes.values()].map((c) => c.startedBy.actor)),
  ])
  const byId = <T extends { id: string }>(rows: readonly T[]) => new Map(rows.map((r) => [r.id, r]))
  const push = byId(pushes), call = byId(calls), message = byId(messages), job = byId(jobs)

  return raw.flatMap((r): ActivityRow[] => {
    const base = { id: r.id, kind: r.kind, at: r.at.toISOString(), state: r.state }
    if (r.kind === 'push') {
      const p = push.get(r.id)
      if (!p) return []
      const productId = productOfPush(p), face = productOf(faces, productId), change = changes.get(p.id)!
      const { actor, source } = change.startedBy
      const said = r.state === 'bad' || p.syncStatus === 'SKIPPED' ? p.errorMessage : null
      return [{
        ...base, title: face.title ?? p.product?.sku ?? plainName(p.syncType), detail: [productId ? skus.get(productId) : null, face.variant].filter(Boolean).join(' · ') || (p.externalListingId ?? ''), photo: face.thumbnailUrl, productId,
        what: { words: said ?? (change.to === null && change.from === null ? plainName(p.syncType) : null), change: change.kind === 'other' ? null : { kind: change.kind, from: change.from, to: change.to, currency: change.currency } },
        channel: p.targetChannel, place: place(p.targetChannel, p.channelListing?.marketplace ?? p.targetRegion), accountId: p.channelConnectionId ?? p.channelListing?.channelConnectionId ?? null,
        word: wordOfPush(p, r.state), tries: p.retryCount, who: actor ? whoOf({ actor, source }, names, viewer) : { kind: 'nexus', name: SOURCES[source ?? ''] ?? (source ? plainName(source) : 'Nexus') },
        act: p.syncStatus === 'PENDING' ? 'cancel' : r.state === 'bad' && !REMOVALS.has(p.syncType) && !refused(p) ? 'again' : null,
      }]
    }
    if (r.kind === 'call') {
      const c = call.get(r.id)
      if (!c) return []
      const face = productOf(faces, c.productId)
      return [{
        ...base, title: plainName(c.operation), detail: c.orderId ? `Order ${c.orderId}` : face.title ?? (c.endpoint ?? '').slice(0, 80), photo: null, productId: c.productId,
        what: { words: c.success ? `Answered in ${(c.latencyMs / 1000).toFixed(1)} s` : c.errorMessage ? withoutNumbers(c.errorMessage) : c.statusCode ? `Answer ${c.statusCode}` : 'No answer', change: null },
        channel: c.channel, place: place(c.channel, c.marketplace && c.marketplace.length === 2 ? c.marketplace : null), accountId: c.connectionId, word: WORD.call[r.state], tries: c.attempts, who: null, act: null,
      }]
    }
    if (r.kind === 'incoming') {
      const m = message.get(r.id)
      if (!m) return []
      return [{ ...base, title: plainName(m.eventType), detail: m.externalId.slice(0, 60), photo: null, productId: null, what: { words: r.state === 'bad' ? m.lastError ?? m.error ?? 'Nexus could not read it' : `${channelName(m.channel)} told us`, change: null }, channel: m.channel, place: place(m.channel, null), accountId: m.connectionId, word: WORD.incoming[r.state], tries: m.attempts, who: null, act: 'read' }]
    }
    const j = job.get(r.id)
    if (!j) return []
    if (j.jobName === UNKNOWN_WORD_JOB) return [{ ...base, title: 'A word that Nexus does not know', detail: 'told once a day', photo: null, productId: null, what: { words: j.errorMessage, change: null }, channel: null, place: 'Nexus', accountId: null, word: 'New word', tries: null, who: null, act: null }]
    const hangs = j.status === 'RUNNING' && r.state === 'bad'
    return [{ ...base, title: plainName(j.jobName), detail: j.triggeredBy === 'manual' ? 'started by hand' : 'by itself', photo: null, productId: null, what: { words: hangs ? 'It runs for more than 2 hours. It hangs.' : j.errorMessage ?? (j.outputSummary ? jobSays(j.outputSummary) : null) ?? (j.status === 'RUNNING' ? 'Runs now' : 'Nothing to tell'), change: null }, channel: null, place: 'Nexus', accountId: null, word: hangs ? 'Hangs' : j.status === 'PARTIAL' ? 'Partly' : WORD.job[r.state], tries: null, who: null, act: 'run', job: j.jobName }]
  })
}

export interface ActivityHead {
  hours: Array<{ at: string; calls: number; failed: number }>
  facts: { waiting: number; oldestAt: string | null; failed: number; refused: number; slowMs: number | null; limit: { percent: number; words: string } | null }
}
/** The bars of the last 24 hours and the five facts beside them. */
export async function activityHead(now = new Date()): Promise<ActivityHead> {
  const start = new Date(Math.floor(now.getTime() / HOUR) * HOUR - 23 * HOUR)
  const [bars, waiting, bad, slow, near] = await Promise.all([
    prisma.$queryRaw<Array<{ at: Date; calls: number; failed: number }>>(text`SELECT date_trunc('hour', a."createdAt") AS at, COUNT(*)::int AS calls, COUNT(*) FILTER (WHERE NOT a.success)::int AS failed FROM "OutboundApiCallLog" a WHERE a."createdAt" >= ${start} GROUP BY 1`),
    prisma.outboundSyncQueue.aggregate({ where: { syncStatus: { in: ['PENDING', 'IN_PROGRESS'] }, isDead: false, targetChannel: { in: [...SHOPS] } }, _count: { _all: true }, _min: { createdAt: true } }),
    prisma.outboundSyncQueue.findMany({ where: { targetChannel: { in: [...SHOPS] }, updatedAt: { gte: new Date(now.getTime() - 24 * HOUR) }, OR: [{ isDead: true }, { syncStatus: 'FAILED' }] }, select: { targetChannel: true, errorCode: true, errorMessage: true }, take: 5000 }),
    prisma.$queryRaw<Array<{ ms: number | null }>>(text`SELECT percentile_cont(0.95) WITHIN GROUP (ORDER BY a."latencyMs")::float8 AS ms FROM "OutboundApiCallLog" a WHERE a."createdAt" >= ${start} AND a."statusCode" IS NOT NULL`),
    prisma.$queryRaw<Array<{ channel: string; operation: string; used: number }>>(text`SELECT a.channel, a.operation, MAX(1 - a."rateLimitRemaining" / a."rateLimitLimit")::float8 AS used FROM "OutboundApiCallLog" a WHERE a."createdAt" >= ${new Date(now.getTime() - HOUR)} AND a."rateLimitLimit" > 0 AND a."rateLimitRemaining" IS NOT NULL GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 1`),
  ])
  const at = new Map(bars.map((b) => [new Date(b.at).toISOString(), b]))
  let refusedCount = 0
  for (const row of bad) if (!causeOf({ channel: row.targetChannel, market: null, code: row.errorCode, message: row.errorMessage }).again) refusedCount++
  return {
    hours: Array.from({ length: 24 }, (_, i) => { const hour = new Date(start.getTime() + i * HOUR).toISOString(); const b = at.get(hour); return { at: hour, calls: b?.calls ?? 0, failed: b?.failed ?? 0 } }),
    facts: {
      waiting: waiting._count._all, oldestAt: waiting._min.createdAt?.toISOString() ?? null, failed: bad.length - refusedCount, refused: refusedCount, slowMs: slow[0]?.ms ?? null,
      limit: near[0] ? { percent: Math.round(near[0].used * 100), words: `${channelName(near[0].channel)}, ${plainName(near[0].operation).toLowerCase()}` } : null,
    },
  }
}

export interface ActivityDetail {
  row: ActivityRow
  /** One sentence: what it means and what helps. Null = nothing to say. */
  means: string | null
  says: { who: string; text: string; code: string | null } | null
  steps: Array<{ at: string; words: string; tone: 'plain' | 'info' | 'bad' | 'good' }>
  facts: Array<{ label: string; value: string }>
  /** Other rows of the same product in the last 24 hours. */
  sameProduct: number
  /** The message as it came or went, without keys. Only for people who may see it: it can hold a buyer's name and address. */
  raw: { sent: unknown; got: unknown } | null
  rawHeld: string | null
}
/** One row, opened at the side. Null = it is gone. `seesRaw` = this person may read the message itself. */
export async function activityDetail(kind: Kind, id: string, viewer: { userId: string | null; seesRaw: boolean }, now = new Date()): Promise<ActivityDetail | null> {
  const RAW_HELD = 'The message itself can hold the name and address of a buyer. An owner or an admin can read it.'
  const [found] = await prisma.$queryRaw<Raw[]>(text`SELECT u.kind, u.id, u.at, u.state FROM (${union({ hours: MAX_HOURS, ...(kind === 'push' ? { ids: [id] } : {}) }, now)}) u WHERE u.kind = ${kind} AND u.id = ${id} LIMIT 1`)
  const row = found ? (await rowsOf([found], viewer.userId))[0] : undefined
  if (!row) return null
  const steps: ActivityDetail['steps'] = [], facts: ActivityDetail['facts'] = []
  let means: string | null = null, says: ActivityDetail['says'] = null, raw: ActivityDetail['raw'] = null
  const account = row.accountId ? await prisma.channelConnection.findUnique({ where: { id: row.accountId }, select: { accountLabel: true, displayName: true } }) : null
  if (account) facts.push({ label: 'Account', value: account.accountLabel?.trim() || account.displayName?.trim() || channelName(row.channel ?? '') })
  if (kind === 'push') {
    const p = await prisma.outboundSyncQueue.findUniqueOrThrow({ where: { id }, select: PUSH })
    const market = p.channelListing?.marketplace ?? p.targetRegion
    if (row.state === 'bad') {
      const cause = causeOf({ channel: p.targetChannel, market, code: p.errorCode, message: p.errorMessage })
      const change = changeOfRow(p, null)
      const words = causeWords(cause, p.targetChannel, { products: 1, changes: 1, kinds: { price: +(change.kind === 'price'), stock: +(change.kind === 'stock'), other: +(change.kind === 'other') }, stoppedHere: false })
      means = `${words.title}. ${words.why}`
    }
    if (p.errorMessage) says = { who: channelName(p.targetChannel), text: p.errorMessage, code: p.errorCode }
    steps.push({ at: p.createdAt.toISOString(), words: row.who && row.who.kind !== 'nexus' ? `${row.who.name} saved the change` : 'The change was saved', tone: 'plain' })
    if (row.state === 'wait') steps.push({ at: (p.nextRetryAt ?? p.holdUntil ?? p.createdAt).toISOString(), words: p.syncStatus === 'IN_PROGRESS' ? 'It is on its way' : p.nextRetryAt ? 'Nexus tries again by itself' : 'It waits to go', tone: 'info' })
    if (row.state === 'ok') steps.push({ at: row.at, words: `It arrived at ${placeName(p.targetChannel, market)}`, tone: 'good' })
    if (row.state === 'bad') steps.push({ at: row.at, words: row.word === 'Refused' ? `${channelName(p.targetChannel)} said no` : `${channelName(p.targetChannel)} did not take it`, tone: 'bad' })
    if (row.state === 'off') steps.push({ at: row.at, words: row.word === 'Cancelled' ? 'It was cancelled' : 'It was not sent', tone: 'plain' })
    facts.push({ label: 'Tries', value: String(Math.max(p.retryCount, row.state === 'wait' ? 0 : 1)) }, { label: 'What', value: plainName(p.syncType) })
    raw = { sent: p.payload, got: null }
  } else if (kind === 'call') {
    const c = await prisma.outboundApiCallLog.findUniqueOrThrow({ where: { id }, select: { ...CALL, requestPayload: true, responsePayload: true } })
    if (c.errorMessage) says = { who: channelName(c.channel), text: c.errorMessage, code: c.errorCode ?? (c.statusCode ? String(c.statusCode) : null) }
    facts.push({ label: 'Took', value: `${(c.latencyMs / 1000).toFixed(1)} s` }, { label: 'Answer', value: c.statusCode ? String(c.statusCode) : 'none' }, { label: 'Started by', value: plainName(c.triggeredBy) }, { label: 'Address', value: `${c.method ?? ''} ${c.endpoint ?? ''}`.trim() || 'Not known' })
    if (c.requestId) facts.push({ label: 'Number at the channel', value: c.requestId })
    raw = { sent: c.requestPayload, got: c.responsePayload }
  } else if (kind === 'incoming') {
    const m = await prisma.webhookEvent.findUniqueOrThrow({ where: { id }, select: { ...INCOMING, payload: true } })
    if (m.lastError ?? m.error) says = { who: 'Nexus', text: (m.lastError ?? m.error)!, code: null }
    steps.push({ at: m.createdAt.toISOString(), words: `${channelName(m.channel)} sent it`, tone: 'plain' })
    if (m.processedAt) steps.push({ at: m.processedAt.toISOString(), words: 'Nexus read it', tone: 'good' })
    facts.push({ label: 'Tries', value: String(m.attempts) }, { label: 'Signature', value: m.signatureOk === null ? 'Not checked' : m.signatureOk ? 'Good' : 'Wrong' }, { label: 'Number', value: m.externalId })
    raw = { sent: null, got: m.payload }
  } else {
    const j = await prisma.cronRun.findUniqueOrThrow({ where: { id } })
    if (j.errorMessage) says = { who: 'Nexus', text: j.errorMessage, code: null }
    if (j.jobName === UNKNOWN_WORD_JOB) steps.push({ at: j.startedAt.toISOString(), words: 'Nexus read this word for the first time today', tone: 'plain' })
    else {
      steps.push({ at: j.startedAt.toISOString(), words: 'It started', tone: 'plain' })
      if (j.finishedAt) steps.push({ at: j.finishedAt.toISOString(), words: j.status === 'FAILED' ? 'It failed' : 'It was done', tone: j.status === 'FAILED' ? 'bad' : 'good' })
      facts.push({ label: 'Took', value: j.finishedAt ? `${((j.finishedAt.getTime() - j.startedAt.getTime()) / 1000).toFixed(1)} s` : 'Not done yet' }, { label: 'Name', value: j.jobName })
    }
  }
  const sameProduct = row.productId ? (await listActivityCount({ product: row.productId, hours: 24 }, now)) - (now.getTime() - Date.parse(row.at) <= 24 * HOUR ? 1 : 0) : 0
  // A change that we send holds a value of a listing, never a buyer: everybody who may see the page may read it.
  const seen = raw === null || kind === 'push' || viewer.seesRaw
  return { row, means, says, steps, facts, sameProduct: Math.max(0, sameProduct), raw: seen ? raw : null, rawHeld: seen ? null : RAW_HELD }
}
async function listActivityCount(q: ActivityQuery, now: Date): Promise<number> {
  const [row] = await prisma.$queryRaw<Array<{ n: number }>>(text`SELECT COUNT(*)::int AS n FROM (${union(q, now)}) u`)
  return row?.n ?? 0
}
