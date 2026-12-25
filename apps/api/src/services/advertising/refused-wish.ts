/**
 * A bid that was refused does not come back as the way back of a stop.
 *
 * A bid a person sets on a row that a stop holds low, or whose way back still waits, is the normal bid from then on, so the stop's
 * memory follows it (ads-mutation.service.ts goesToMemory, memoryToSave). Refused, it was still what the stop gave back: a bid of
 * 90 that a limit had refused was sent to Amazon after all, and one that Amazon had refused left the row at 2 cents for good. The
 * memory now goes back to what it was before that wish, one wish at a time: 84 and then 90, and the 90 is refused, brings the 84
 * back, which nobody refused. What comes back is asked for like any other way back.
 *
 *   their own line refused     the queue row knows what it moved (ads-mutation.service.ts putBackRefusedWrite)
 *   the way back refused       it was a wish that never reached Amazon: the log and the queue know the bid before it (wishesRefused)
 *   refused, and yet the memory still reads it   as the release before this one left it: not asked for again (wishesRefusedBefore)
 *   refused twice, and no wish explains it       the last bid that Amazon really had (lastBidsAtAmazon)
 *
 * A refusal that says nothing of the bid is none: Amazon is busy, ads are halted, the campaign is closed for Nexus. The wish waits
 * then, and is sent.
 */
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import type { MemoryMoves } from './ads-mutation.service.js'
import { engineForActor } from './ads-engine-actors.js'
import { ONLY_A_STOP_BIDS_THIS_LOW, bidFieldOf, bidWriteOf, finalNo, lowBidWriteOf, type BidEntity, type RefusedBid } from './low-bid-memory.js'
import { afterRefusal, fellAway, wishOf, type BidLine } from './way-back-walk.js'

/** The gate's refusals that judge the bid: a person's own change would hear the same. Not a campaign that is closed for Nexus: it only has to be opened. */
const JUDGES_IT: ReadonlySet<string> = new Set(['market_limits', 'value_cap', 'entity_bounds', 'needs_confirmation', 'spend_ceiling'])
export const gateSaysNo = (deniedAt: string | null | undefined): boolean => JUDGES_IT.has(deniedAt ?? '')

type Stored = { actor?: string | null; force?: boolean | null; remembered?: MemoryMoves | null } | null | undefined
const isPerson = (actor: string | null | undefined): boolean => (actor ?? '').startsWith('user:')
/**
 * Is this queued write a person's own bid? What the write IS says it, never who pressed: a stop that a person sets, and a
 * give-back that a person asks for, go in their name too (`lowBid`; the release before only marked those `force`).
 */
export const isOwnBid = (stored: unknown, actor: string | null | undefined): boolean => isPerson(actor) && lowBidWriteOf(stored) == null && (stored as Stored)?.force !== true
/**
 * Is the bid of this queued write over, now that the gate said no? A person's own, whatever the gate says: it is not sent, and
 * they read why. A give-back or an engine's bid that only has to wait (a closed campaign, ads halted) is still wanted.
 */
export const gateRefuses = (stored: unknown, actor: string | null | undefined, deniedAt: string): boolean => isOwnBid(stored, actor) || gateSaysNo(deniedAt)

interface Memory { low: number; base: number | null }
interface Row extends Memory { id: string; bid: number }
const normalOf = (m: Memory): number => m.base ?? m.low
/** Queue rows are kept for 30 days: they say what each write was. */
const LOOK_BACK_MS = 29 * 24 * 3_600_000

/** What the log keeps of a wish set while the stop held the row (keepForAfterStop). */
const memoryIn = (payload: unknown): Memory | null => {
  const p = (payload ?? {}) as { suppressedFromBidCents?: unknown; baseBidFromCents?: unknown }
  return typeof p.suppressedFromBidCents === 'number' ? { low: p.suppressedFromBidCents, base: typeof p.baseBidFromCents === 'number' ? p.baseBidFromCents : null } : null
}

/** What became of a typed row, in the words of the walk. */
export function endOf(state: string, lastError: string | null, own: boolean): BidLine['end'] {
  if (state === 'APPLIED') return 'taken'
  if (state === 'FAILED') return finalNo(lastError) ? 'refused' : 'waits'
  if (state !== 'CANCELLED') return 'waits'
  if (!lastError) return own ? 'stopped' : 'over'
  return gateSaysNo(lastError.split(':')[0]) ? 'limited' : 'over'
}

export interface TypedRow { id: string; actor: string | null; state: string; intendedValue: string | null; previousValue: string | null; lastError: string | null; createdAt: Date }
/** A typed row of the queue as a line of the walk. `said`: the memory from before it, as its log keeps it. Null: no bid. */
export function typedLine(l: TypedRow, payload: unknown, said: Memory | null): BidLine | null {
  const cents = Number(l.intendedValue), was = l.previousValue == null ? NaN : Number(l.previousValue), moved = (payload as Stored)?.remembered, mark = lowBidWriteOf(payload)
  if (l.intendedValue == null || !Number.isFinite(cents)) return null
  const own = payload != null && isOwnBid(payload, l.actor)
  // The release before did not mark a stop's lines and its give-backs: both are `force`, and a stop's goes down.
  const what = mark === 'stop' || (mark == null && (payload as Stored)?.force === true && cents <= was) ? 'stop' : mark ? 'back' : own ? 'wish' : 'other'
  const before = said ? normalOf(said) : moved?.baseBidFromCents?.was ?? moved?.suppressedFromBidCents?.was ?? was
  return { at: l.createdAt.getTime(), id: l.id, queued: true, what, cents, before: Number.isFinite(before) ? before : null, end: endOf(l.state, l.lastError, own) }
}
/** A stop's low bid is never the bid from before it: the numbers its lines had set, and all that only a stop writes. */
export function withoutTheStops<L extends BidLine>(lines: readonly L[]): L[] {
  const low = new Set(lines.filter((l) => l.what === 'stop').map((l) => l.cents))
  return lines.map((l) => (l.before != null && (l.before < ONLY_A_STOP_BIDS_THIS_LOW || low.has(l.before)) ? { ...l, before: null } : l))
}

interface Told { by: string | null; why: string | null }
/** All that is known of these bids, as lines for the walk; and per line who set it and what was said to it. */
async function linesOf(entity: BidEntity, rows: readonly Row[], now: Date): Promise<Map<string, Array<BidLine & Told>>> {
  const ids = rows.map((r) => r.id), since = { gte: new Date(now.getTime() - LOOK_BACK_MS) }
  const logs = await prisma.advertisingActionLog.findMany({
    where: { entityType: entity, entityId: { in: ids }, actionType: 'AD_BID_UPDATE', rolledBackAt: null, createdAt: since, OR: [{ outboundQueueId: null, amazonResponseStatus: { in: ['SKIPPED', 'CANCELLED'] } }, { outboundQueueId: { not: null }, amazonResponseStatus: { in: ['SKIPPED', 'FAILED'] } }] },
    select: { id: true, entityId: true, userId: true, createdAt: true, payloadBefore: true, payloadAfter: true, outboundQueueId: true, amazonResponseStatus: true, evidence: true },
  })
  const typed = await prisma.adMutation.findMany({
    where: { entityType: entity, entityId: { in: ids }, field: bidFieldOf(entity), createdAt: since },
    select: { id: true, entityId: true, actor: true, state: true, intendedValue: true, previousValue: true, lastError: true, createdAt: true, outboundQueueId: true },
  })
  const stored = new Map((await prisma.outboundSyncQueue.findMany({ where: { id: { in: typed.flatMap((l) => l.outboundQueueId ?? []) } }, select: { id: true, payload: true } })).map((q) => [q.id, q.payload]))
  const logOf = new Map(logs.flatMap((k) => (k.outboundQueueId ? [[k.outboundQueueId, k] as const] : [])))
  const byRow = <T extends { entityId: string }>(list: readonly T[]) => { const m = new Map<string, T[]>(); for (const x of list) m.set(x.entityId, [...(m.get(x.entityId) ?? []), x]); return m }
  const logsOf = byRow(logs.filter((k) => !k.outboundQueueId)), typedOf = byRow(typed)
  return new Map(rows.map((row) => {
    const kept = (logsOf.get(row.id) ?? []).flatMap((k): Array<BidLine & Told> => {
      const line = { at: k.createdAt.getTime(), id: k.id, queued: false, by: k.userId, why: null }
      const no = (k.evidence as { wayBackRefused?: { cents?: unknown } } | null)?.wayBackRefused?.cents
      if (typeof no === 'number') return [{ ...line, what: 'back', cents: no, before: null, end: 'limited' }]
      const before = memoryIn(k.payloadBefore), after = memoryIn(k.payloadAfter)
      return k.amazonResponseStatus === 'SKIPPED' && before && after && normalOf(before) !== normalOf(after) ? [{ ...line, what: 'wish', cents: normalOf(after), before: normalOf(before), end: 'waits' }] : []
    })
    const queued = (typedOf.get(row.id) ?? []).flatMap((l): Array<BidLine & Told> => {
      const line = typedLine(l, stored.get(l.outboundQueueId ?? ''), memoryIn(logOf.get(l.outboundQueueId ?? '')?.payloadBefore))
      return line ? [{ ...line, by: l.actor, why: l.lastError }] : []
    })
    return [row.id, withoutTheStops([...kept, ...queued])]
  }))
}
/** The memory that reads this normal bid. An hour that is on asks from it at its next look. */
const reads = (row: Memory, cents: number): Memory => ({ low: cents, base: row.base == null ? null : cents })

const column = (entity: BidEntity) => (entity === 'AD_GROUP' ? 'defaultBidCents' as const : 'bidCents' as const)
type Found = Row & { name: string; campaign: { id: string; name: string } }
/** Each of these rows forgets the wish, if it still is as it was read; the change log says so, and people are told. */
async function goBack(entity: BidEntity, gone: ReadonlyArray<{ row: Found; next: Memory; by: string | null; why: string }>, now: Date): Promise<number> {
  const done: typeof gone[number][] = []
  let changed = 0
  for (const g of gone) {
    const { row, next } = g, was = { suppressedFromBidCents: row.low, baseBidFromCents: row.base }, data = { suppressedFromBidCents: next.low, baseBidFromCents: next.base }
    const { count } = entity === 'AD_GROUP' ? await prisma.adGroup.updateMany({ where: { id: row.id, ...was }, data }) : await prisma.adTarget.updateMany({ where: { id: row.id, ...was }, data })
    if (!count) continue
    changed++
    const wish = normalOf(row), back = normalOf(next)
    if (wish === back) continue // only the hour's bid on top of it was refused: the wish itself is asked for now
    done.push(g)
    // The change log lists it as a change that did not happen, and why (ads-changes.service.ts stoppedChange).
    const said = `not sent: ${euros(wish)}, set while a stop held this bid low, was refused (${g.why.slice(0, 300)}). The bid from before it comes back: ${euros(back)}`
    await prisma.advertisingActionLog.create({
      data: {
        userId: g.by, actionType: 'AD_BID_UPDATE', entityType: entity, entityId: row.id, amazonResponseStatus: 'CANCELLED',
        payloadBefore: { [column(entity)]: back }, payloadAfter: { [column(entity)]: wish }, evidence: { stopped: { by: null, at: now.toISOString(), why: said }, wayBackRefused: { cents: row.low } }, createdAt: now,
      } as never,
    })
  }
  if (done.length) {
    logger.info('[low-bid] refused wishes go, the bids from before them come back', { entity, wishes: done.length, why: done[0]!.why.slice(0, 300) })
    const { growNotice } = await import('./ads-notice-grows.js')
    for (const campaignId of new Set(done.map((g) => g.row.campaign.id))) {
      const its = done.filter((g) => g.row.campaign.id === campaignId)
      await growNotice({
        type: 'ads_wish_refused', campaignId, href: '/marketing/ads/campaigns',
        lines: its.map((g) => `${g.row.campaign.name} · ${g.row.name}: ${euros(normalOf(g.row))} refused, ${euros(normalOf(g.next))} comes back`),
        title: (n) => (n === 1 ? 'A bid set during a stop was refused: the bid from before it comes back' : `${n} bids set during a stop were refused: the bids from before them come back`),
        body: (lines) => `${lines.slice(0, 10).join('\n')}${lines.length > 10 ? `\nand ${lines.length - 10} more` : ''}\nWhy: ${its[0]!.why.slice(0, 300)}`,
      })
    }
  }
  return changed
}

/**
 * These rows' way back was refused, and the refusal judged the bid (`why`, in the words of who refused). The memory goes to the
 * next bid of the walk (way-back-walk.ts), or stays. Never throws.
 */
export async function wishesRefused(entity: BidEntity, ids: readonly string[], why: string, now: Date = new Date()): Promise<number> {
  return looked(entity, ids, 0, async () => {
    const rows = await rowsOf(entity, ids), all = await linesOf(entity, rows, now)
    return goBack(entity, rows.flatMap((row) => {
      // The gate may have been asked before anything was queued: then no line says so yet.
      const no: BidLine = { at: now.getTime(), id: '~', what: 'back', cents: row.low, before: null, end: 'limited', queued: false }
      const lines = all.get(row.id) ?? [], cents = afterRefusal([...lines, no], normalOf(row))
      return cents == null ? [] : [{ row, next: reads(row, cents), by: byOf(lines, row), why }]
    }).filter((g) => moves(g.row, g.next)), now)
  })
}
const byOf = (lines: ReadonlyArray<BidLine & Told>, row: Memory): string | null => wishOf(lines, normalOf(row))?.by ?? null
/** An hour's own bid on top of the normal one is no other wish. */
const moves = (row: Memory, next: Memory): boolean => next.low !== row.low || next.base !== row.base

/**
 * Asked before a give-back: rows whose memory still reads a wish that fell away already. This release puts the memory right with
 * the refusal; the one before it did not, so its refused bids would be sent when their stop ends. The rows whose memory went back
 * now: they are asked for on the next look.
 */
export async function wishesRefusedBefore(entity: BidEntity, ids: readonly string[], now: Date = new Date()): Promise<Set<string>> {
  return looked(entity, ids, new Set<string>(), async () => {
    const rows = await rowsOf(entity, ids), all = await linesOf(entity, rows, now)
    const gone: Parameters<typeof goBack>[1][number][] = []
    for (const row of rows) {
      const lines = all.get(row.id) ?? [], holds = normalOf(row)
      if (!fellAway(lines, holds)) continue
      const cents = afterRefusal(lines, holds) ?? afterRefusal(lines, holds, await bidAtAmazon(entity, row))
      if (cents != null && cents !== holds) gone.push({ row, next: reads(row, cents), by: byOf(lines, row), why: wishOf(lines, holds)?.why ?? 'it was not sent' })
    }
    return (await goBack(entity, gone, now)) ? new Set(gone.map((g) => g.row.id)) : new Set<string>()
  })
}
const looked = async <T>(entity: BidEntity, ids: readonly string[], otherwise: T, work: () => Promise<T>): Promise<T> => {
  try { return await work() } catch (err) {
    logger.warn('[low-bid] refused wishes could not be looked at — the next look sees them', { entity, ids: ids.length, error: err instanceof Error ? err.message : String(err) })
    return otherwise
  }
}

/**
 * Amazon refused these bids' way back for good, twice. Where the walk knows another bid to ask for (way-back-walk.ts; now with
 * the one Amazon really had), the memory reads that. Answers those that stay, for a person: `unknown` when nobody knows another.
 */
export async function lastBidsAtAmazon(refused: readonly RefusedBid[], now: Date = new Date()): Promise<RefusedBid[]> {
  const stay: RefusedBid[] = []
  for (const b of refused) {
    const row = (await rowsOf(b.entity, [b.id]))[0]
    if (!row) { stay.push(b); continue }
    const lines = (await linesOf(b.entity, [row], now)).get(b.id) ?? [], had = await bidAtAmazon(b.entity, row), holds = normalOf(row), cents = afterRefusal(lines, holds, had)
    if (cents == null || cents === holds) { stay.push({ ...b, ...(had == null && !lines.some((l) => l.what === 'wish' && l.before != null) ? { unknown: true } : {}) }); continue }
    const where = { id: b.id, suppressedFromBidCents: row.low, baseBidFromCents: row.base }, next = reads(row, cents), data = { suppressedFromBidCents: next.low, baseBidFromCents: next.base }
    const { count } = b.entity === 'AD_GROUP' ? await prisma.adGroup.updateMany({ where, data }) : await prisma.adTarget.updateMany({ where, data })
    if (count) logger.info('[low-bid] Amazon refuses a way back for good: the last bid it really had is asked for', { entity: b.entity, id: b.id, refusedCents: holds, wantCents: cents })
  }
  return stay
}
/** Their bids are the hour's, not the normal ones. */
const HOURS: ReadonlySet<string> = new Set(['rank-defend', 'dayparting'])
/** The bid Amazon really had before this row was lowered: from the bid history, two years long. A value whose own line never arrived is passed over, and one that an hour's plan had set. */
async function bidAtAmazon(entity: BidEntity, row: Row): Promise<number | null> {
  const of = { entityType: entity, entityId: row.id, field: bidFieldOf(entity) }
  const moves = await prisma.campaignBidHistory.findMany({ where: of, orderBy: { changedAt: 'desc' }, take: 200, select: { oldValue: true, newValue: true, changedAt: true, changedBy: true } })
  const typed = await prisma.adMutation.findMany({ where: { ...of, state: { in: ['APPLIED', 'FAILED', 'CANCELLED', 'SUPERSEDED'] } }, select: { state: true, intendedValue: true, createdAt: true } })
  let at = row.bid
  for (const [k, m] of moves.entries()) {
    if (Number(m.newValue) !== at || m.oldValue == null) continue
    at = Number(m.oldValue)
    if (at <= row.bid) continue
    const setter = moves.slice(k + 1).find((x) => Number(x.newValue) === at)
    // Up from a stop's low bid, it was the way back, so the normal one.
    if (setter && HOURS.has(engineForActor(setter.changedBy) ?? '') && Number(setter.oldValue) > row.bid) continue
    // The lines that set it, not a later way back to it: that one was refused, the bid itself had been there.
    const its = typed.filter((l) => Number(l.intendedValue) === at && l.createdAt <= m.changedAt)
    if (!its.length || its.some((l) => l.state === 'APPLIED')) return at
  }
  return null
}
const euros = (cents: number) => `€${(cents / 100).toFixed(2)}`

async function rowsOf(entity: BidEntity, ids: readonly string[]): Promise<Found[]> {
  const where = { id: { in: [...ids] }, suppressedFromBidCents: { not: null } }, campaign = { select: { id: true, name: true } }
  if (entity === 'AD_GROUP') {
    return (await prisma.adGroup.findMany({ where, select: { id: true, name: true, defaultBidCents: true, suppressedFromBidCents: true, baseBidFromCents: true, campaign } }))
      .map((g) => ({ id: g.id, bid: g.defaultBidCents, name: `the default bid of ${g.name}`, low: g.suppressedFromBidCents!, base: g.baseBidFromCents, campaign: g.campaign }))
  }
  return (await prisma.adTarget.findMany({ where, select: { id: true, expressionValue: true, bidCents: true, suppressedFromBidCents: true, baseBidFromCents: true, adGroup: { select: { campaign } } } }))
    .map((t) => ({ id: t.id, bid: t.bidCents, name: t.expressionValue, low: t.suppressedFromBidCents!, base: t.baseBidFromCents, campaign: t.adGroup.campaign }))
}

/**
 * The ads worker calls this after it put a refused bid write back in Nexus (`gate`: the write gate's code; else Amazon's answer).
 * A give-back, an hour's own bid on top of it (108 for a wish of 90), or the same bid set once more: when the memory still reads
 * what was refused, the walk says what is asked for next. A give-back that only met a closed campaign was not judged.
 */
export async function wishRefusedAtDispatch(payload: Parameters<typeof bidWriteOf>[0] & { actor?: string | null }, stored: unknown, no: { gate: string } | { amazon: string | null | undefined }, why: string): Promise<void> {
  const w = bidWriteOf(payload)
  if (!w || lowBidWriteOf(stored) === 'stop' || ('amazon' in no ? !finalNo(no.amazon) : !gateSaysNo(no.gate))) return
  if ((await rowsOf(w.entity, [w.id])).some((r) => r.low === w.cents)) await wishesRefused(w.entity, [w.id], why)
}
