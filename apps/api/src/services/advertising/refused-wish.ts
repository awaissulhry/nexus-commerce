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
import { bidFieldOf, bidWriteOf, finalNo, lowBidWriteOf, type BidEntity, type RefusedBid } from './low-bid-memory.js'

/** The gate's refusals that judge the bid: a person's own change would hear the same. Not a campaign that is closed for Nexus: it only has to be opened. */
const JUDGES_IT: ReadonlySet<string> = new Set(['market_limits', 'value_cap', 'entity_bounds', 'needs_confirmation', 'spend_ceiling'])
export const gateSaysNo = (deniedAt: string | null | undefined): boolean => JUDGES_IT.has(deniedAt ?? '')
/** Is the bid of this queued write refused? A person's own, whatever the gate says: it is not sent, and they read why. An engine's that only had to wait (ads halted) is still wanted. */
export const gateRefuses = (actor: string | null | undefined, deniedAt: string): boolean => isPerson(actor) || gateSaysNo(deniedAt)

interface Memory { low: number; base: number | null }
interface Row extends Memory { id: string; bid: number }
const normalOf = (m: Memory): number => m.base ?? m.low
/** Queue rows are kept for 30 days: they say which writes were a stop's own. */
const LOOK_BACK_MS = 29 * 24 * 3_600_000

/** What the log keeps of a wish set while the stop held the row (keepForAfterStop). */
const memoryIn = (payload: unknown): Memory | null => {
  const p = (payload ?? {}) as { suppressedFromBidCents?: unknown; baseBidFromCents?: unknown }
  return typeof p.suppressedFromBidCents === 'number' ? { low: p.suppressedFromBidCents, base: typeof p.baseBidFromCents === 'number' ? p.baseBidFromCents : null } : null
}

/** One bid that was to be the normal one and never reached Amazon: what the memory was before it, and after. */
interface Wish { at: Date; by: string | null; before: Memory; after: Memory; /** Its own line was refused, and `why`. */ refused?: string | null; /** The log of a queued line says nothing of the hour. */ own?: boolean }

/**
 * For each row its wishes that never reached Amazon, newest first, since the last bid Amazon took. Two kinds: kept in the log
 * while the stop was on (or refused: the log of its queue row), and queued but replaced before they left.
 */
async function wishesOf(entity: BidEntity, rows: readonly Row[], now: Date): Promise<Map<string, Wish[]>> {
  const ids = rows.map((r) => r.id), since = { gte: new Date(now.getTime() - LOOK_BACK_MS) }
  const logs = await prisma.advertisingActionLog.findMany({
    where: { entityType: entity, entityId: { in: ids }, actionType: 'AD_BID_UPDATE', amazonResponseStatus: { in: ['SKIPPED', 'FAILED'] }, rolledBackAt: null, createdAt: since },
    select: { entityId: true, userId: true, createdAt: true, payloadBefore: true, payloadAfter: true, outboundQueueId: true },
  })
  const lines = await prisma.adMutation.findMany({
    where: { entityType: entity, entityId: { in: ids }, field: bidFieldOf(entity), state: { in: ['SUPERSEDED', 'APPLIED', 'FAILED', 'CANCELLED'] }, createdAt: since },
    select: { entityId: true, actor: true, state: true, intendedValue: true, previousValue: true, lastError: true, createdAt: true, outboundQueueId: true },
  })
  const queued = new Map((await prisma.outboundSyncQueue.findMany({ where: { id: { in: lines.flatMap((l) => (l.state === 'APPLIED' || l.state === 'SUPERSEDED' ? l.outboundQueueId ?? [] : [])) } }, select: { id: true, payload: true } })).map((q) => [q.id, q.payload]))
  const refusal = new Map(lines.flatMap((l) => (l.outboundQueueId && l.lastError && (l.state === 'CANCELLED' ? gateRefuses(l.actor, l.lastError.split(':')[0]!) : l.state === 'FAILED' && finalNo(l.lastError)) ? [[l.outboundQueueId, l.lastError] as const] : [])))
  return new Map(rows.map((row) => {
    // A stop's own line is none of them. The release before did not mark those: the line that set the bid at which the row is held low.
    const stops = (l: typeof lines[number]) => lowBidWriteOf(queued.get(l.outboundQueueId ?? '')) === 'stop' || (row.bid < normalOf(row) && Number(l.intendedValue) === row.bid)
    const took = Math.max(0, ...lines.filter((l) => l.entityId === row.id && l.state === 'APPLIED' && !stops(l)).map((l) => l.createdAt.getTime()))
    const kept = logs.filter((k) => k.entityId === row.id).flatMap((k): Wish[] => {
      const before = memoryIn(k.payloadBefore), after = memoryIn(k.payloadAfter), own = k.outboundQueueId != null
      if (!before || !after || before.low === after.low) return []
      return [{ at: k.createdAt, by: k.userId, before: own ? { ...before, base: row.base } : before, after: own ? { ...after, base: row.base } : after, own, refused: own ? refusal.get(k.outboundQueueId!) : null }]
    })
    const replaced = lines.filter((l) => l.entityId === row.id && l.state === 'SUPERSEDED' && isPerson(l.actor) && queued.has(l.outboundQueueId ?? '')).map((l): Wish => {
      const moved = (queued.get(l.outboundQueueId!) as { remembered?: MemoryMoves | null } | null)?.remembered, bid = Number(l.intendedValue)
      return { at: l.createdAt, by: l.actor, after: { low: bid, base: null }, before: { low: moved?.suppressedFromBidCents?.was ?? Number(l.previousValue), base: moved?.baseBidFromCents?.was ?? null } }
    })
    return [row.id, [...kept, ...replaced].filter((w) => w.at.getTime() > took).sort((a, b) => b.at.getTime() - a.at.getTime())]
  }))
}
/** The wish that this memory is. One that does not fit was replaced, taken back or refused since: it is passed over. */
const wishBehind = (row: Memory, wishes: readonly Wish[]): Wish | undefined => wishes.find((w) => normalOf(w.after) === normalOf(row) && (!w.own || w.after.low === row.low))
const isPerson = (actor: string | null | undefined): boolean => (actor ?? '').startsWith('user:')

const column = (entity: BidEntity) => (entity === 'AD_GROUP' ? 'defaultBidCents' as const : 'bidCents' as const)
/** The memory after the wish is gone. An hour that was on when the wish was set, and is over now: the normal bid, not the hour's. */
function backTo(row: Memory, before: Memory): Memory {
  if (row.base != null && before.base != null) return before
  return { low: row.base == null ? normalOf(before) : before.low, base: null }
}

type Found = Row & { name: string; campaign: { id: string; name: string } }
/** Each of these rows forgets the wish, if it still is as it was read; the change log says so, and people are told. */
async function goBack(entity: BidEntity, gone: ReadonlyArray<{ row: Found; next: Memory; by: string | null; why: string }>, now: Date): Promise<number> {
  const done: typeof gone[number][] = []
  for (const g of gone) {
    const { row, next } = g, was = { suppressedFromBidCents: row.low, baseBidFromCents: row.base }, data = { suppressedFromBidCents: next.low, baseBidFromCents: next.base }
    const { count } = entity === 'AD_GROUP' ? await prisma.adGroup.updateMany({ where: { id: row.id, ...was }, data }) : await prisma.adTarget.updateMany({ where: { id: row.id, ...was }, data })
    if (!count) continue
    done.push(g)
    const wish = normalOf(row), back = normalOf(next)
    // The change log lists it as a change that did not happen, and why (ads-changes.service.ts stoppedChange).
    const said = `not sent: ${euros(wish)}, set while a stop held this bid low, was refused (${g.why.slice(0, 300)}). The bid from before it comes back: ${euros(back)}`
    await prisma.advertisingActionLog.create({
      data: {
        userId: g.by, actionType: 'AD_BID_UPDATE', entityType: entity, entityId: row.id, amazonResponseStatus: 'CANCELLED',
        payloadBefore: { [column(entity)]: back }, payloadAfter: { [column(entity)]: wish }, evidence: { stopped: { by: null, at: now.toISOString(), why: said } },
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
  return done.length
}

/**
 * These rows' way back was refused (`why`, in the words of who refused). Where it was a wish that never reached Amazon, the
 * memory goes back to the bid from before that wish. Any other refused bid stays, and is asked for again. Never throws.
 */
export async function wishesRefused(entity: BidEntity, ids: readonly string[], why: string, now: Date = new Date()): Promise<number> {
  return looked(entity, ids, 0, async () => {
    const rows = await rowsOf(entity, ids), wishes = rows.length ? await wishesOf(entity, rows, now) : new Map<string, Wish[]>()
    return goBack(entity, rows.flatMap((row) => { const w = wishBehind(row, wishes.get(row.id) ?? []); return w ? [{ row, next: backTo(row, w.before), by: w.by, why }] : [] }), now)
  })
}

/**
 * Asked before a give-back: rows whose memory still reads a wish that a person's own line was refused for. This release puts the
 * memory back with the refusal; the one before it did not, so its refused bids would be sent when their stop ends. The rows whose
 * memory went back now: they are asked for on the next look.
 */
export async function wishesRefusedBefore(entity: BidEntity, ids: readonly string[], now: Date = new Date()): Promise<Set<string>> {
  return looked(entity, ids, new Set<string>(), async () => {
    const rows = await rowsOf(entity, ids), wishes = rows.length ? await wishesOf(entity, rows, now) : new Map<string, Wish[]>()
    const gone = rows.flatMap((row) => {
      let next: Memory = row, last: Wish | undefined
      for (let w = wishBehind(next, wishes.get(row.id) ?? []); w?.refused; w = wishBehind(next, (wishes.get(row.id) ?? []).filter((x) => x.at < last!.at))) { next = backTo(next, w.before); last = w }
      return last ? [{ row, next, by: last.by, why: last.refused! }] : []
    })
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
 * Amazon refused these bids' way back for good, twice, and no wish explains it. They are not left at the stop's low bid while
 * another one is known: the last bid that Amazon really had before it was lowered is asked for instead. From the bid history, two
 * years long; a value whose line never arrived is passed over. Answers those that stay: Amazon refused that one too, or nobody
 * knows one (`unknown`).
 */
export async function lastBidsAtAmazon(refused: readonly RefusedBid[]): Promise<RefusedBid[]> {
  const stay: RefusedBid[] = []
  for (const b of refused) {
    const of = { entityType: b.entity, entityId: b.id, field: bidFieldOf(b.entity) }
    const moves = await prisma.campaignBidHistory.findMany({ where: of, orderBy: { changedAt: 'desc' }, take: 200, select: { oldValue: true, newValue: true, changedAt: true } })
    const lines = await prisma.adMutation.findMany({ where: { ...of, state: { in: ['APPLIED', 'FAILED', 'CANCELLED', 'SUPERSEDED'] } }, select: { state: true, intendedValue: true, lastError: true, createdAt: true } })
    let at = b.bidCents, found: number | null = null
    for (const m of moves) {
      if (Number(m.newValue) !== at || m.oldValue == null) continue
      at = Number(m.oldValue)
      // The lines that set it, not a later way back to it: that one was refused, the bid itself had been there.
      const its = lines.filter((l) => Number(l.intendedValue) === at && l.createdAt <= m.changedAt)
      if (at > b.bidCents && (!its.length || its.some((l) => l.state === 'APPLIED'))) { found = at; break }
    }
    const no = found != null && (found === b.wantCents || lines.some((l) => Number(l.intendedValue) === found && l.state === 'FAILED' && finalNo(l.lastError)))
    if (found == null || no) { stay.push({ ...b, ...(found == null ? { unknown: true } : {}) }); continue }
    const where = { id: b.id, suppressedFromBidCents: b.wantCents }, data = { suppressedFromBidCents: found, baseBidFromCents: null }
    const { count } = b.entity === 'AD_GROUP' ? await prisma.adGroup.updateMany({ where, data }) : await prisma.adTarget.updateMany({ where, data })
    if (count) logger.info('[low-bid] Amazon refuses a way back for good: the last bid it really had is asked for', { entity: b.entity, id: b.id, refusedCents: b.wantCents, wantCents: found })
  }
  return stay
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
 * what was refused, it may be a wish. A newer one, or an older one behind it, has not been judged.
 */
export async function wishRefusedAtDispatch(payload: Parameters<typeof bidWriteOf>[0] & { actor?: string | null }, stored: unknown, no: { gate: string } | { amazon: string | null | undefined }, why: string): Promise<void> {
  const w = bidWriteOf(payload)
  if (!w || lowBidWriteOf(stored) === 'stop' || ('amazon' in no ? !finalNo(no.amazon) : !gateRefuses(payload.actor, no.gate))) return
  if ((await rowsOf(w.entity, [w.id])).some((r) => r.low === w.cents)) await wishesRefused(w.entity, [w.id], why)
}
