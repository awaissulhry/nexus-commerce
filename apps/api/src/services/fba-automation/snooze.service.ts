/**
 * FBA suggested sends — "Skip and snooze these SKUs 7 days" (28 December 2026).
 *
 * A snooze stands per From warehouse + Amazon market + SKU (`FbaSendSnooze`, one row each: a second snooze replaces the
 * first). Until it ends, no run proposes that SKU for that From → To: the nightly run, "Run now", the Test and the run on low
 * stock log it as skipped, with who snoozed it, until when and why. It ends by itself at `until` (the same time of day, seven
 * days later, on the clock of the business), or earlier by "Wake up now" and by an Undo of the skip.
 *
 * A snooze hides no stock-out: the list says what Amazon has now, sold-out SKUs first.
 *
 * One at a time per From + market (`lockSnoozeKey`): a skip that snoozes, an Undo, a "Wake up now" and the moment a run
 * stores its cards wait for each other. Take this lock BEFORE a card's row and before `lockProposalKey`.
 */
import type { Prisma } from '@prisma/client'
import { workspaceIdForQuery, workspaceKey } from '@nexus/database/workspace-context'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { personNames } from '../fba-inbound/person-names.js'
import { businessPlace } from '../numbers/period.js'
import { computeFbaSendQty, type FbaSendQtyAnswer, type FbaSendQtyQuery } from '../replenishment/fba-send-qty.service.js'
import { lineProducts, productOf } from '../supply/inbound-line-product.js'
import { DAY_MS, FbaAutoError, linesOf, publishProposalChanged, type FbaAutoActor, type FbaProposalStatus, type Tx } from './common.js'

type Db = Prisma.TransactionClient | typeof prisma

export const FBA_SNOOZE_DAYS = 7
const TX_OPTIONS = { isolationLevel: 'ReadCommitted' as const, maxWait: 5_000, timeout: 30_000 }

/* ── when it ends ─────────────────────────────────────────────────────────────────────────────── */

/** The clock of a zone at a moment, as if it were UTC (whole minutes). */
function wallClock(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(at)
  const of = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0)
  return Date.UTC(of('year'), of('month') - 1, of('day'), of('hour'), of('minute'))
}

/** The same time of day `days` later on the clock of `timeZone`: 10:40 stays 10:40 when the clocks change in between. */
export function snoozeEnd(now: Date, timeZone: string, days = FBA_SNOOZE_DAYS): Date {
  const guess = new Date(now.getTime() + days * DAY_MS)
  return new Date(guess.getTime() + (wallClock(now, timeZone) + days * DAY_MS - wallClock(guess, timeZone)))
}

/** "Mon 4 Jan 10:40" on the clock of the business. */
export const snoozeTime = (at: Date, timeZone: string): string =>
  new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at).replace(/,/g, '')

/* ── the rows ─────────────────────────────────────────────────────────────────────────────────── */

export type Snooze = Prisma.FbaSendSnoozeGetPayload<object>
export const snoozeKey = (fromLocationId: string, productId: string): string => `${fromLocationId}~${productId}`

export async function lockSnoozeKey(tx: Tx, fromLocationId: string, market: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(['nexus-fba-send-snooze', workspaceIdForQuery(), fromLocationId, market])}, 0))`
}

/** The snoozes that hold at `now`. */
export async function activeSnoozes(db: Db, at: { market?: string; fromLocationIds?: readonly string[]; productIds?: readonly string[] }, now: Date): Promise<Snooze[]> {
  return db.fbaSendSnooze.findMany({
    where: {
      endedAt: null, until: { gt: now },
      ...(at.market ? { market: at.market } : {}),
      ...(at.fromLocationIds ? { fromLocationId: { in: [...at.fromLocationIds] } } : {}),
      ...(at.productIds ? { productId: { in: [...at.productIds] } } : {}),
    },
    orderBy: [{ until: 'asc' }, { id: 'asc' }],
  })
}

/** Snooze these SKUs of a card, under the caller's `lockSnoozeKey`. */
export async function snoozeIn(
  tx: Tx, card: { id: string; fromLocationId: string; market: string }, productIds: readonly string[],
  s: { reason: string; until: Date; now: Date }, who: FbaAutoActor,
): Promise<void> {
  for (const productId of productIds) {
    const at = { fromLocationId: card.fromLocationId, market: card.market, productId }
    const data = { until: s.until, reason: s.reason, proposalId: card.id, snoozedBy: who.actor, snoozedAt: s.now, endedAt: null, endedBy: null }
    await tx.fbaSendSnooze.upsert({ where: { fromLocationId_market_productId: workspaceKey(at) }, create: { ...at, ...data }, update: data })
  }
}

/** An Undo of the skip: the snoozes it made end with it. → how many ended. */
export async function endSnoozesOfCard(tx: Tx, proposalId: string, productIds: readonly string[], who: FbaAutoActor): Promise<number> {
  if (productIds.length === 0) return 0
  const { count } = await tx.fbaSendSnooze.updateMany({
    where: { proposalId, productId: { in: [...productIds] }, endedAt: null, until: { gt: new Date() } }, data: { endedAt: new Date(), endedBy: who.actor },
  })
  return count
}

/** What a run says about snoozed SKUs: "Snoozed until Mon 4 Jan 10:40 by Anna Verdi: Enough at Amazon". */
export async function snoozeWords(rows: readonly Snooze[]): Promise<(s: Snooze) => string> {
  if (rows.length === 0) return () => ''
  const [names, { timeZone }] = await Promise.all([personNames(prisma, rows.map((r) => r.snoozedBy)), businessPlace()])
  return (s) => `Snoozed until ${snoozeTime(s.until, timeZone)} by ${names.get(s.snoozedBy) ?? 'a person'}: ${s.reason}`
}

/* ── the list ("Snoozed SKUs") ────────────────────────────────────────────────────────────────── */

export interface SnoozeView {
  id: string
  productId: string
  sku: string | null
  name: string | null
  imageUrl: string | null
  market: string
  from: { id: string; code: string | null }
  until: string
  snoozedAt: string
  reason: string
  /** The display name; null = the person has none (never an e-mail). */
  by: string | null
  /** Amazon's stock as Nexus knows it now; null = not known (`notRead` says why when Amazon's read names it). `onTheWay` null =
   *  Amazon's number for it is too old. */
  atAmazon: { available: number; onTheWay: number | null; cover: number | null; band: string | null } | null
  notRead: string | null
  /** Amazon has 0 to sell now: said also while the SKU sleeps. */
  soldOut: boolean
}
export interface SnoozeList {
  snoozes: SnoozeView[]
  /** How many of them are sold out at Amazon now. */
  soldOut: number
  /** The clock `until` is meant on. */
  timeZone: string
  days: number
}

export interface SnoozeDeps { compute: (query: FbaSendQtyQuery) => Promise<FbaSendQtyAnswer> }
const DEFAULT_DEPS: SnoozeDeps = { compute: (query) => computeFbaSendQty(query) }

export async function listSnoozes(now: Date = new Date(), deps: SnoozeDeps = DEFAULT_DEPS): Promise<SnoozeList> {
  const { timeZone } = await businessPlace()
  return viewsOf(await activeSnoozes(prisma, {}, now), timeZone, now, deps)
}

async function viewsOf(rows: Snooze[], timeZone: string, now: Date, deps: SnoozeDeps): Promise<SnoozeList> {
  if (rows.length === 0) return { snoozes: [], soldOut: 0, timeZone, days: FBA_SNOOZE_DAYS }
  const [products, locations, shown, names] = await Promise.all([
    prisma.product.findMany({ where: { id: { in: rows.map((r) => r.productId) } }, select: { id: true, sku: true } }),
    prisma.stockLocation.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.fromLocationId))] } }, select: { id: true, code: true } }),
    lineProducts(rows.map((r) => r.productId)),
    personNames(prisma, rows.map((r) => r.snoozedBy)),
  ])
  const codeOf = new Map(locations.map((l) => [l.id, l.code]))
  const skuOf = new Map(products.map((p) => [p.id, p.sku]))
  const numbers = await amazonNow(rows, codeOf, now, deps)
  const snoozes = rows.map((r): SnoozeView => {
    const product = productOf(shown, r.productId)
    const row = numbers.get(`${snoozeKey(r.fromLocationId, r.productId)}~${r.market}`)
    const notRead = row?.skip?.code === 'AMAZON_NOT_READ' ? row.skip.words : null
    const atAmazon = row && !notRead ? { available: row.fbaAvailable, onTheWay: row.fbaInTransitStale ? null : row.fbaInTransit, cover: row.fbaCover, band: row.band } : null
    return {
      id: r.id, productId: r.productId, sku: skuOf.get(r.productId) ?? null, name: product.title, imageUrl: product.thumbnailUrl, market: r.market,
      from: { id: r.fromLocationId, code: codeOf.get(r.fromLocationId) ?? null }, until: r.until.toISOString(), snoozedAt: r.snoozedAt.toISOString(),
      reason: r.reason, by: names.get(r.snoozedBy) ?? null, atAmazon, notRead, soldOut: atAmazon?.available === 0,
    }
  })
  // Sold out at Amazon first, then the one that wakes up first.
  snoozes.sort((a, b) => Number(b.soldOut) - Number(a.soldOut) || a.until.localeCompare(b.until) || (a.sku ?? '').localeCompare(b.sku ?? ''))
  return { snoozes, soldOut: snoozes.filter((s) => s.soldOut).length, timeZone, days: FBA_SNOOZE_DAYS }
}

/** Amazon's numbers for the snoozed SKUs, one read per From + market. A read that fails leaves those SKUs without a number. */
async function amazonNow(rows: readonly Snooze[], codeOf: ReadonlyMap<string, string>, now: Date, deps: SnoozeDeps) {
  const out = new Map<string, FbaSendQtyAnswer['rows'][number]>()
  const groups = new Map<string, { from: string; fromId: string; market: string; productIds: string[] }>()
  for (const r of rows) {
    const from = codeOf.get(r.fromLocationId)
    if (!from) continue
    const key = `${r.fromLocationId}~${r.market}`
    const group = groups.get(key) ?? { from, fromId: r.fromLocationId, market: r.market, productIds: [] }
    group.productIds.push(r.productId)
    groups.set(key, group)
  }
  for (const g of groups.values()) {
    try {
      const answer = await deps.compute({ from: g.from, market: g.market, productIds: g.productIds, now })
      for (const row of answer.rows) out.set(`${snoozeKey(g.fromId, row.productId)}~${g.market}`, row)
    } catch (error) {
      logger.warn('fba-automation: the Amazon numbers of snoozed SKUs could not be read', { from: g.from, market: g.market, error: error instanceof Error ? error.message : String(error) })
    }
  }
  return out
}

/* ── "Wake up now" ────────────────────────────────────────────────────────────────────────────── */

/**
 * End a snooze now: the next run may propose the SKU again. Pressed twice, or by two people at once, it ends once and both
 * hear so. `until` = the end the page showed: when somebody snoozed the SKU again since, nothing ends (409).
 */
export async function wakeSnooze(id: string, body: { until?: unknown }, who: FbaAutoActor): Promise<{ id: string; awake: true; endedAt: string }> {
  const pre = await prisma.fbaSendSnooze.findFirst({ where: { id } })
  if (!pre) throw new FbaAutoError('NOT_FOUND', 'This snooze is not there any more. Read the page again.')
  const seen = typeof body?.until === 'string' ? new Date(body.until) : null
  if (!seen || Number.isNaN(seen.getTime())) throw new FbaAutoError('REFUSED', '`until`: the end of the snooze as the page showed it')
  const { timeZone } = await businessPlace()
  const endedAt = await prisma.$transaction(async (tx) => {
    await lockSnoozeKey(tx, pre.fromLocationId, pre.market)
    const row = await tx.fbaSendSnooze.findFirstOrThrow({ where: { id } })
    const now = new Date()
    if (row.until.getTime() !== seen.getTime()) {
      throw new FbaAutoError('CHANGED', `Somebody snoozed this SKU again: it sleeps until ${snoozeTime(row.until, timeZone)}. Nothing was changed. Read the page again.`)
    }
    if (row.endedAt) return row.endedAt
    if (row.until <= now) return row.until
    await tx.fbaSendSnooze.update({ where: { id }, data: { endedAt: now, endedBy: who.actor } })
    // The other open pages read again when a card changes; the card it was skipped on is the one that did.
    const card = row.proposalId ? await tx.fbaAutomationProposal.findFirst({ where: { id: row.proposalId }, select: { id: true, ruleId: true, status: true, planId: true, lines: true } }) : null
    if (card) await publishProposalChanged(tx, { id: card.id, ruleId: card.ruleId, status: card.status as FbaProposalStatus, planId: card.planId, lines: linesOf(card.lines) })
    return now
  }, TX_OPTIONS)
  return { id, awake: true, endedAt: endedAt.toISOString() }
}
