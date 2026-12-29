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
import { IN_FLIGHT_STATES } from '../ads-core/ad-mutation-state.js'
import type { MemoryMoves } from './ads-mutation.service.js'
import { engineForActor } from './ads-engine-actors.js'
import { ONLY_A_STOP_BIDS_THIS_LOW, bidFieldOf, bidWriteOf, finalNo, lowBidWriteOf, type BidEntity, type RefusedBid } from './low-bid-memory.js'
import { afterRefusal, endsTheWalk, fellAway, wishOf, type BidLine } from './way-back-walk.js'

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
/**
 * How far back the lines are read: only until the last bid that Amazon took is found, because the walk ends there. A keyword that an
 * hourly plan writes has it within hours, and 700 lines in a month; a stop of three weeks has it at its far end. Not further than
 * queue rows are kept (30 days): they say what each write was.
 */
const HOUR = 3_600_000
/** So far back, for so many bids together: a month of hourly lines of one bid is 700. */
export const LOOKS = [{ ms: 12 * HOUR, bids: 100 }, { ms: 4 * 24 * HOUR, bids: 100 }, { ms: 29 * 24 * HOUR, bids: 25 }] as const

/** What became of a typed row, in the words of the walk. */
export function endOf(state: string, lastError: string | null, own: boolean): BidLine['end'] {
  if (state === 'APPLIED') return 'taken'
  if (state === 'FAILED') return finalNo(lastError) ? 'refused' : 'waits'
  if (state !== 'CANCELLED') return 'waits'
  if (!lastError) return own ? 'stopped' : 'over'
  return gateSaysNo(lastError.split(':')[0]) ? 'limited' : 'over'
}

/** A row of the queue with what its typed line says: only what the walk needs. `said`: the memory from before it, as its log keeps it. */
export interface TypedRow {
  id: string; at: number; actor: string | null; state: string; intended: string | null; previous: string | null; lastError: string | null
  /** The queue row is still there, and what it said the write was. */
  known: boolean; lowBid: string | null; force: boolean; remembered: MemoryMoves | null; said: Memory | null
  /** When it ended (AdMutation.settledAt). */
  ended?: number | null
}
/** It as a line of the walk. Null: no bid. */
export function typedLine(l: TypedRow): BidLine | null {
  const cents = Number(l.intended), was = l.previous == null ? NaN : Number(l.previous), stored = { lowBid: l.lowBid, force: l.force }, mark = lowBidWriteOf(stored)
  if (l.intended == null || !Number.isFinite(cents)) return null
  const own = l.known && isOwnBid(stored, l.actor)
  // The release before did not mark a stop's lines and its give-backs: both are `force`, and a stop's goes down.
  const what = mark === 'stop' || (mark == null && l.force && cents <= was) ? 'stop' : mark ? 'back' : own ? 'wish' : 'other'
  const before = l.said ? normalOf(l.said) : l.remembered?.baseBidFromCents?.was ?? l.remembered?.suppressedFromBidCents?.was ?? was
  return { at: l.at, id: l.id, queued: true, what, cents, before: Number.isFinite(before) ? before : null, end: endOf(l.state, l.lastError, own), ended: IN_FLIGHT_STATES.some((s) => s === l.state) ? Infinity : l.ended ?? null }
}
/** A stop's low bid is never the bid from before it: the numbers its lines had set, and all that only a stop writes. But a person's own bid can be as low (`own`). */
export function withoutTheStops<L extends BidLine>(lines: readonly L[]): L[] {
  const low = new Set(lines.filter((l) => l.what === 'stop').map((l) => l.cents))
  return lines.map((l) => (l.before != null && !l.own && (l.before < ONLY_A_STOP_BIDS_THIS_LOW || low.has(l.before)) ? { ...l, before: null } : l))
}

interface Told { by: string | null; why: string | null }
type Read = Array<BidLine & Told>
/** What is known of these bids, back to the last one that Amazon took, as lines for the walk; and per line who set it and what was said to it. */
async function linesOf(entity: BidEntity, rows: readonly Row[], now: Date): Promise<Map<string, Read>> {
  const all = await inSteps(rows.map((r) => r.id), (ids, from, to) => linesBetween(entity, ids, from, to), now)
  return new Map([...all].map(([id, lines]) => [id, withoutTheStops(lines)]))
}
/** Reads step by step further back, and only for the bids whose walk has not met its end yet (way-back-walk.ts endsTheWalk). */
export async function inSteps<L extends BidLine>(ids: readonly string[], read: (ids: string[], from: Date, to: Date | null) => Promise<Map<string, L[]>>, now: Date): Promise<Map<string, L[]>> {
  const out = new Map<string, L[]>(ids.map((id) => [id, []]))
  let left = [...ids], to: Date | null = null
  for (const look of LOOKS) {
    const from = new Date(now.getTime() - look.ms)
    for (let i = 0; i < left.length; i += look.bids) for (const [id, lines] of await read(left.slice(i, i + look.bids), from, to)) out.get(id)!.push(...lines)
    left = left.filter((id) => !out.get(id)!.some(endsTheWalk))
    if (!left.length) break
    to = from
  }
  return out
}
/** A time as the columns have it (UTC, no zone), whatever zone the connection is in. */
const utc = (d: Date): string => d.toISOString().replace('T', ' ').replace('Z', '')
/** The number behind this key of a JSON column, else null. */
const num = (column: string, key: string): string => `CASE WHEN jsonb_typeof(${column}->'${key}') = 'number' THEN (${column}->>'${key}')::float8 END`
/** Of these bids, those that a person (or a rule, while a stop was on) had set as far as the lines go back. */
async function withAWish(entity: BidEntity, ids: readonly string[], now: Date): Promise<string[]> {
  const since = utc(new Date(now.getTime() - LOOKS.at(-1)!.ms))
  return (await prisma.$queryRawUnsafe<Array<{ id: string }>>(`
    SELECT x."entityId" AS id FROM "AdMutation" x WHERE x."entityType" = $1 AND x."entityId" = ANY($2::text[]) AND x.field = $4 AND x.actor LIKE 'user:%' AND x."createdAt" >= $3::timestamp
    UNION SELECT x."entityId" FROM "AdvertisingActionLog" x WHERE x."entityType" = $1 AND x."entityId" = ANY($2::text[]) AND x."actionType" = 'AD_BID_UPDATE' AND x."outboundQueueId" IS NULL AND x."amazonResponseStatus" = 'SKIPPED' AND x."createdAt" >= $3::timestamp`,
  entity, [...ids], since, bidFieldOf(entity))).map((r) => r.id)
}
/** The lines of these bids from `from` up to, not including, `to`. */
async function linesBetween(entity: BidEntity, ids: readonly string[], from: Date, to: Date | null): Promise<Map<string, Read>> {
  const out = new Map<string, Read>(ids.map((id) => [id, []])), until = to ? utc(to) : 'infinity', at = `extract(epoch FROM x."createdAt")::float8 * 1000 AS at`
  // The log of a queued line is written a moment after it: read a little further, or a line at the edge would miss its own.
  const logs = await prisma.$queryRawUnsafe<Array<{ id: string; entityId: string; by: string | null; at: number; queue: string | null; status: string; within: boolean; now: number | null; low: number | null; base: number | null; low2: number | null; base2: number | null; refused: number | null }>>(`
    SELECT x.id, x."entityId", x."userId" AS by, ${at}, x."outboundQueueId" AS queue, x."amazonResponseStatus" AS status, x."createdAt" < $4::timestamp AS within,
           ${num('x."payloadBefore"', column(entity))} AS now, ${num('x."payloadBefore"', 'suppressedFromBidCents')} AS low, ${num('x."payloadBefore"', 'baseBidFromCents')} AS base,
           ${num('x."payloadAfter"', 'suppressedFromBidCents')} AS low2, ${num('x."payloadAfter"', 'baseBidFromCents')} AS base2, ${num(`(x.evidence->'wayBackRefused')`, 'cents')} AS refused
      FROM "AdvertisingActionLog" x
     WHERE x."entityType" = $1 AND x."entityId" = ANY($2::text[]) AND x."actionType" = 'AD_BID_UPDATE' AND x."rolledBackAt" IS NULL AND x."createdAt" >= $3::timestamp AND x."createdAt" < $4::timestamp + interval '10 minutes'
       AND ((x."outboundQueueId" IS NULL AND x."amazonResponseStatus" IN ('SKIPPED', 'CANCELLED')) OR (x."outboundQueueId" IS NOT NULL AND x."amazonResponseStatus" IN ('SKIPPED', 'FAILED') AND x."payloadBefore" ? 'suppressedFromBidCents'))`,
  entity, [...ids], utc(from), until)
  const said = new Map<string, Memory>()
  for (const k of logs) {
    const before = k.low == null ? null : { low: k.low, base: k.base }, after = k.low2 == null ? null : { low: k.low2, base: k.base2 }
    if (k.queue) { if (before) said.set(k.queue, before); continue }
    if (!k.within) continue
    const line = { at: Math.round(k.at), id: k.id, queued: false, by: k.by, why: null }
    if (k.refused != null) out.get(k.entityId)!.push({ ...line, what: 'back', cents: k.refused, before: null, end: 'limited' })
    // Also the same number once more: set again after it had fallen away (ads-mutation.service.ts keepForAfterStop).
    else if (k.status === 'SKIPPED' && before && after) out.get(k.entityId)!.push({ ...line, what: 'wish', cents: normalOf(after), before: normalOf(before), end: 'waits', ...(k.low === k.now ? { own: true as const } : {}) })
  }
  // Only what the walk needs, and the words only where somebody reads them.
  const typed = await prisma.$queryRawUnsafe<Array<Omit<TypedRow, 'said'> & { entityId: string; queue: string | null }>>(`
    SELECT x.id, x."entityId", ${at}, CASE WHEN x.actor LIKE 'user:%' THEN x.actor END AS actor, x.state::text AS state, x."intendedValue" AS intended, x."previousValue" AS previous,
           CASE WHEN x.state IN ('FAILED', 'CANCELLED') THEN left(x."lastError", 400) END AS "lastError", x."outboundQueueId" AS queue, extract(epoch FROM x."settledAt")::float8 * 1000 AS ended,
           q.id IS NOT NULL AS known, q.payload->>'lowBid' AS "lowBid", COALESCE(q.payload->>'force', '') = 'true' AS force, q.payload->'remembered' AS remembered
      FROM "AdMutation" x LEFT JOIN "OutboundSyncQueue" q ON q.id = x."outboundQueueId"
     WHERE x."entityType" = $1 AND x."entityId" = ANY($2::text[]) AND x.field = $5 AND x."createdAt" >= $3::timestamp AND x."createdAt" < $4::timestamp`,
  entity, [...ids], utc(from), until, bidFieldOf(entity))
  for (const l of typed) {
    const line = typedLine({ ...l, at: Math.round(l.at), said: (l.queue && said.get(l.queue)) || null })
    if (line) out.get(l.entityId)!.push({ ...line, by: l.actor, why: l.lastError })
  }
  return out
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
    // Only a memory that was a wish can have fallen away: most bids of a stop never had one, and are not read further.
    const wished = await withAWish(entity, ids, now), rows = wished.length ? await rowsOf(entity, wished) : [], all = await linesOf(entity, rows, now)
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
/** Does the memory of this one bid still read a wish that fell away? Then setting the same number again is a new wish, and leaves a line of its own. */
export const isFallenWish = async (entity: BidEntity, id: string, now: Date = new Date()): Promise<boolean> =>
  looked(entity, [id], false, async () => { const [row] = await rowsOf(entity, [id]); return !!row && fellAway((await linesOf(entity, [row], now)).get(id) ?? [], normalOf(row)) })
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
  let at = row.bid
  for (const [k, m] of moves.entries()) {
    if (Number(m.newValue) !== at || m.oldValue == null) continue
    at = Number(m.oldValue)
    if (at <= row.bid) continue
    const setter = moves.slice(k + 1).find((x) => Number(x.newValue) === at)
    // Up from a stop's low bid, it was the way back, so the normal one.
    if (setter && HOURS.has(engineForActor(setter.changedBy) ?? '') && Number(setter.oldValue) > row.bid) continue
    // The lines that set it, not a later way back to it: that one was refused, the bid itself had been there.
    const its = { ...of, intendedValue: String(m.oldValue), createdAt: { lte: m.changedAt } }
    if ((await prisma.adMutation.findFirst({ where: { ...its, state: 'APPLIED' }, select: { id: true } })) || !(await prisma.adMutation.findFirst({ where: { ...its, state: { in: ['FAILED', 'CANCELLED', 'SUPERSEDED'] } }, select: { id: true } }))) return at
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
