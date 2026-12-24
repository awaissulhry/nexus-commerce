/**
 * Channels — what does not reach a channel, put together by cause: the numbers beside each account, and the groups of the
 * open one. READ ONLY, but for `setProblemState` (mute, solved, open again).
 *
 * A fault is (1) a change of the last 30 days that failed or was given up, when no newer change of the same thing exists, or
 * (2) an open error that the channel reported about a listing. Both of one listing with one cause are one product in the group.
 * A change that waits, or that failed and goes again by itself at a set time, is no fault, and an ended sign-in is not one either: the red bar and the page's red card speak of it.
 *
 * Mute hides a group until it gets bigger; solved closes it until the fault comes back. Both stand in `SyncLogErrorGroup`
 * (operation `channel-problem`), the table that already holds who muted or solved a raw error.
 */
import { workspaceKey } from '@nexus/database/workspace-context'
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { workspaceIdForQuery } from '../../lib/workspace-context.js'
import { overtakenRows } from '../sync-logs/queue-retry.service.js'
import { PROBLEM_STATE_OPERATION } from '../sync-logs/sync-activity.service.js'
import { causeOf, type Cause, type CauseCount } from './cause.js'

export const FAULT_DAYS = 30
const ROWS_MAX = 5000
const DAY = 24 * 3600_000
export const SHOPS = ['AMAZON', 'EBAY', 'SHOPIFY', 'ETSY'] as const

export type FaultState = 'open' | 'muted' | 'solved'
/** One change that did not arrive: what it carries, from what to what. */
export interface FaultChange { rowId: string; kind: 'price' | 'stock' | 'other'; from: string | null; to: string | null; currency: string | null; at: Date; startedBy: { actor: string | null; source: string | null } }
export interface FaultMember {
  listingId: string | null
  productId: string | null
  sku: string | null
  market: string | null
  aliasKey: string
  changes: FaultChange[]
  /** When it first failed. */
  since: Date
  /** When it failed last: a fault after "Solved" opens the group again. */
  last: Date
}
export interface FaultGroup {
  accountId: string
  channel: string
  cause: Cause
  members: FaultMember[]
  count: CauseCount
  since: Date
  last: Date
  /** The channel's own words, the most frequent ones; `fromChannel` false = Nexus's own words, it was never sent. */
  words: { text: string; code: string | null; fromChannel: boolean } | null
  state: FaultState
  stateBy: { userId: string | null; at: Date } | null
}

const FAILED_ROW = {
  id: true, channelListingId: true, productId: true, targetChannel: true, targetRegion: true, channelConnectionId: true, payload: true, syncType: true, errorCode: true, errorMessage: true, createdAt: true, updatedAt: true,
  channelListing: { select: { marketplace: true, channelConnectionId: true, aliasKey: true, productId: true, product: { select: { sku: true } } } }, product: { select: { sku: true } },
} satisfies Prisma.OutboundSyncQueueSelect
type FailedRow = Prisma.OutboundSyncQueueGetPayload<{ select: typeof FAILED_ROW }>

/** Nexus's own refusals carry a code in capitals; a channel's code is a number or its own word. */
const isOwnCode = (code: string | null) => !!code && /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)+$/.test(code) && code !== 'MAX_RETRIES_EXCEEDED' && code !== 'NON_RETRYABLE'

const text = (value: unknown) => (value === null || value === undefined || value === '' || typeof value === 'object' ? null : String(value))
export const kindOfSync = (syncType: string): FaultChange['kind'] => (/PRICE/.test(syncType) ? 'price' : /QUANTITY|STOCK|INVENTORY/.test(syncType) ? 'stock' : 'other')
/** What a queue row changes: the number it holds and the one it replaces, when the row says it. */
export function changeOfRow(row: { id: string; syncType: string; payload: unknown; createdAt: Date }, currency: string | null): FaultChange {
  const p = (row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload) ? row.payload : {}) as Record<string, unknown>
  const kind = kindOfSync(row.syncType)
  const [from, to] = kind === 'price' ? [text(p.oldPrice), text(p.price)] : kind === 'stock' ? [text(p.oldQuantity), text(p.quantity)] : [null, null]
  return { rowId: row.id, kind, from, to, currency: kind === 'price' ? currency : null, at: row.createdAt, startedBy: { actor: text(p.actor) ?? text(p.userId), source: text(p.source) } }
}

/** The account a row without one goes to: the main account of its channel in this business. */
async function mainAccounts(): Promise<Map<string, string>> {
  const rows = await prisma.channelConnection.findMany({ where: { workspaceId: workspaceIdForQuery(), isActive: true }, select: { id: true, channelType: true }, orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }] })
  const out = new Map<string, string>()
  for (const row of rows) if (!out.has(row.channelType)) out.set(row.channelType, row.id)
  return out
}

/** `channel|market` → its currency. */
export async function marketCurrencies(): Promise<Map<string, string>> {
  const rows = await prisma.marketplace.findMany({ select: { channel: true, code: true, currency: true } })
  return new Map(rows.map((r) => [`${r.channel}|${r.code}`, r.currency]))
}

const fingerprintOf = (accountId: string, key: string) => `${PROBLEM_STATE_OPERATION}:${accountId}:${key}`

/**
 * Every group of the business, or of one account; the worst and the biggest first.
 * Orders › Today reads it too (`services/today/`): its name and its answer (`accountId`, `cause`, `count`, `state`, …) are a contract.
 */
export async function readFaults(opts: { accountId?: string; now?: Date } = {}): Promise<FaultGroup[]> {
  const now = opts.now ?? new Date()
  const since = new Date(now.getTime() - FAULT_DAYS * DAY)
  const [mains, currencies, rows, issues, states] = await Promise.all([
    mainAccounts(), marketCurrencies(),
    prisma.outboundSyncQueue.findMany({
      where: { targetChannel: { in: [...SHOPS] }, createdAt: { gte: since }, OR: [{ isDead: true }, { syncStatus: 'FAILED', OR: [{ nextRetryAt: null }, { nextRetryAt: { lte: now } }] }], syncStatus: { not: 'CANCELLED' } },
      select: FAILED_ROW, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: ROWS_MAX,
    }),
    prisma.listingIssue.findMany({
      where: { resolvedAt: null, severity: 'ERROR', channelListing: { channel: { in: [...SHOPS] }, listingStatus: { notIn: ['ENDED', 'DRAFT'] }, offerClosedAt: null, product: { deletedAt: null } } },
      select: { code: true, message: true, attributeNames: true, firstSeenAt: true, lastSeenAt: true, occurredAt: true, channelListing: { select: { id: true, channel: true, marketplace: true, channelConnectionId: true, aliasKey: true, productId: true, product: { select: { sku: true } } } } },
      orderBy: { lastSeenAt: 'desc' }, take: ROWS_MAX,
    }),
    prisma.syncLogErrorGroup.findMany({ where: { operation: PROBLEM_STATE_OPERATION, ...(opts.accountId ? { fingerprint: { startsWith: fingerprintOf(opts.accountId, '') } } : {}) } }),
  ])
  const old = await overtakenRows(rows)

  const groups = new Map<string, { accountId: string; channel: string; cause: Cause; members: Map<string, FaultMember>; own: boolean; says: Map<string, { n: number; code: string | null; fromChannel: boolean }> }>()
  const put = (accountId: string, channel: string, cause: Cause, at: { listingId: string | null; productId: string | null; sku: string | null; market: string | null; aliasKey: string }, first: Date, last: Date, words: { text: string | null; code: string | null; fromChannel: boolean }, change?: FaultChange) => {
    const id = `${accountId}|${cause.key}`
    const group = groups.get(id) ?? { accountId, channel, cause, members: new Map(), own: true, says: new Map() }
    groups.set(id, group)
    const who = at.listingId ?? at.productId ?? change?.rowId ?? ''
    const member = group.members.get(who) ?? { ...at, changes: [], since: first, last }
    group.members.set(who, member)
    if (change) member.changes.push(change)
    if (first < member.since) member.since = first
    if (last > member.last) member.last = last
    if (words.fromChannel) group.own = false
    if (words.text) {
      const said = group.says.get(words.text) ?? { n: 0, code: words.code, fromChannel: words.fromChannel }
      group.says.set(words.text, { ...said, n: said.n + 1 })
    }
  }

  for (const row of rows as FailedRow[]) {
    if (old.has(row.id)) continue
    const channel = row.targetChannel as string
    const accountId = row.channelConnectionId ?? row.channelListing?.channelConnectionId ?? mains.get(channel)
    if (!accountId || (opts.accountId && accountId !== opts.accountId)) continue
    const market = row.channelListing?.marketplace ?? row.targetRegion ?? null
    const cause = causeOf({ channel, market, code: row.errorCode, message: row.errorMessage })
    if (cause.kind === 'SIGN_IN') continue
    put(accountId, channel, cause, { listingId: row.channelListingId, productId: row.channelListing?.productId ?? row.productId, sku: row.channelListing?.product.sku ?? row.product?.sku ?? null, market, aliasKey: row.channelListing?.aliasKey ?? '' },
      row.createdAt, row.updatedAt, { text: row.errorMessage, code: row.errorCode, fromChannel: !isOwnCode(row.errorCode) }, changeOfRow(row, currencies.get(`${channel}|${market}`) ?? null))
  }
  for (const issue of issues) {
    const l = issue.channelListing
    const accountId = l.channelConnectionId ?? mains.get(l.channel)
    if (!accountId || (opts.accountId && accountId !== opts.accountId)) continue
    const cause = causeOf({ channel: l.channel, market: l.marketplace, code: issue.code, message: issue.message, fields: issue.attributeNames })
    if (cause.kind === 'SIGN_IN') continue
    put(accountId, l.channel, cause, { listingId: l.id, productId: l.productId, sku: l.product.sku, market: l.marketplace, aliasKey: l.aliasKey }, issue.firstSeenAt, issue.occurredAt ?? issue.lastSeenAt, { text: issue.message, code: issue.code, fromChannel: true })
  }

  const state = new Map(states.map((s) => [s.fingerprint, s]))
  return [...groups.values()].map((g): FaultGroup => {
    const members = [...g.members.values()].sort((a, b) => Number(b.changes.length > 0) - Number(a.changes.length > 0) || (a.sku ?? '').localeCompare(b.sku ?? ''))
    const changes = members.flatMap((m) => m.changes)
    const kinds = { price: 0, stock: 0, other: 0 }
    for (const c of changes) kinds[c.kind]++
    const last = new Date(Math.max(...members.map((m) => m.last.getTime())))
    const said = [...g.says].sort((a, b) => b[1].n - a[1].n)[0]
    const set = state.get(fingerprintOf(g.accountId, g.cause.key))
    const isSolved = set?.resolutionStatus === 'RESOLVED' && !!set.resolvedAt && last <= set.resolvedAt
    const isMuted = set?.resolutionStatus === 'MUTED' && members.length <= set.count
    return {
      accountId: g.accountId, channel: g.channel, cause: g.cause, members, last,
      since: new Date(Math.min(...members.map((m) => m.since.getTime()))),
      count: { products: members.length, changes: changes.length, kinds, stoppedHere: g.own },
      words: said ? { text: said[0], code: said[1].code, fromChannel: said[1].fromChannel } : null,
      state: isSolved ? 'solved' : isMuted ? 'muted' : 'open',
      stateBy: set && (isSolved || isMuted) ? { userId: set.resolvedBy, at: set.resolvedAt ?? set.updatedAt } : null,
    }
  }).sort((a, b) => (a.cause.tone === b.cause.tone ? 0 : a.cause.tone === 'danger' ? -1 : 1) || b.members.length - a.members.length || a.cause.key.localeCompare(b.cause.key))
}

/** The queue rows of one group, for "Open 5" in Activity. */
export async function rowsOfProblem(accountId: string, key: string): Promise<string[]> {
  const group = (await readFaults({ accountId })).find((g) => g.cause.key === key)
  return group ? group.members.flatMap((m) => m.changes.map((c) => c.rowId)) : []
}

export class ProblemGone extends Error {}
/** Mute, solve or open a group. Answers the state it had, for Undo. */
export async function setProblemState(input: { accountId: string; key: string; to: FaultState }, actor: string | null): Promise<{ was: FaultState; products: number }> {
  const group = (await readFaults({ accountId: input.accountId })).find((g) => g.cause.key === input.key)
  if (!group) throw new ProblemGone('This problem is gone already. Nothing to do.')
  const fingerprint = fingerprintOf(input.accountId, input.key)
  if (input.to === 'open') {
    await prisma.syncLogErrorGroup.deleteMany({ where: { fingerprint, operation: PROBLEM_STATE_OPERATION } })
    return { was: group.state, products: group.members.length }
  }
  const now = new Date()
  const data = { resolutionStatus: input.to === 'muted' ? 'MUTED' : 'RESOLVED', resolvedAt: now, resolvedBy: actor, count: group.members.length, lastSeen: group.last, sampleMessage: group.words?.text ?? null }
  await prisma.syncLogErrorGroup.upsert({
    where: { workspace_fingerprint: workspaceKey({ fingerprint }) },
    create: { fingerprint, channel: group.channel, operation: PROBLEM_STATE_OPERATION, errorType: group.cause.kind, firstSeen: group.since, ...data },
    update: data,
  })
  return { was: group.state, products: group.members.length }
}
