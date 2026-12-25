/**
 * A person's bid that was refused does not come back as the way back of a stop.
 *
 * A bid a person sets on a row that a stop holds low, or whose way back still waits, is the normal bid from then on, so the stop's
 * memory follows it (ads-mutation.service.ts goesToMemory, memoryToSave). Refused, it was still what the stop gave back: a bid of
 * 90 that a limit had refused was sent to Amazon after all, and one that Amazon had refused left the row at 2 cents for good. The
 * memory now goes back to the bid from before the stop, which is asked for like any other.
 *
 *   their own line refused   the queue row knows what it moved (ads-mutation.service.ts putBackRefusedWrite)
 *   the way back refused     the bid it was to give back is a wish that never reached Amazon (`bidsBefore`)
 *
 * A refusal that says nothing of the bid is none: Amazon is busy, or ads are halted. The wish waits then, and is sent.
 */
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import type { MemoryMoves } from './ads-mutation.service.js'
import { bidFieldOf, bidWriteOf, finalNo, lowBidWriteOf, type BidEntity } from './low-bid-memory.js'

/** The gate's refusals that judge the bid, or the campaign for everybody: a person's own change would hear the same. */
const JUDGES_IT: ReadonlySet<string> = new Set(['campaign_allowlist', 'ad_product_unsupported', 'market_limits', 'value_cap', 'entity_bounds', 'needs_confirmation', 'spend_ceiling'])
export const gateSaysNo = (deniedAt: string | null | undefined): boolean => JUDGES_IT.has(deniedAt ?? '')
/** Is the bid of this queued write refused? A person's own, whatever the gate says: it is not sent, and they read why. An engine's that only had to wait (ads halted) is still wanted. */
export const gateRefuses = (actor: string | null | undefined, deniedAt: string): boolean => isPerson(actor) || gateSaysNo(deniedAt)

interface Memory { low: number; base: number | null }
interface Row extends Memory { id: string }
const normalOf = (m: Memory): number => m.base ?? m.low
/** Queue rows are kept for 30 days: they say which writes were a stop's own. */
const LOOK_BACK_MS = 29 * 24 * 3_600_000

/** What the log keeps of a wish set while the stop held the row (keepForAfterStop). */
const memoryIn = (payload: unknown): Memory | null => {
  const p = (payload ?? {}) as { suppressedFromBidCents?: unknown; baseBidFromCents?: unknown }
  return typeof p.suppressedFromBidCents === 'number' ? { low: p.suppressedFromBidCents, base: typeof p.baseBidFromCents === 'number' ? p.baseBidFromCents : null } : null
}

/**
 * For each row whose normal bid is a person's wish that Amazon never had: the memory from before that wish, and before every
 * older one that was not sent either. Two kinds of wishes, newest first: kept in the log while the stop was on, and queued but
 * replaced by the stop before they left. The walk ends at a bid Amazon took, and at a wish that was refused before.
 */
async function bidsBefore(entity: BidEntity, rows: readonly Row[], now: Date): Promise<Map<string, Memory & { by: string }>> {
  const ids = rows.map((r) => r.id), since = { gte: new Date(now.getTime() - LOOK_BACK_MS) }
  const kept = await prisma.advertisingActionLog.findMany({
    where: { entityType: entity, entityId: { in: ids }, actionType: 'AD_BID_UPDATE', outboundQueueId: null, amazonResponseStatus: { in: ['SKIPPED', 'CANCELLED'] }, rolledBackAt: null, createdAt: since },
    select: { entityId: true, userId: true, createdAt: true, payloadBefore: true, payloadAfter: true, evidence: true },
  })
  const lines = await prisma.adMutation.findMany({
    where: { entityType: entity, entityId: { in: ids }, field: bidFieldOf(entity), state: { in: ['SUPERSEDED', 'APPLIED'] }, createdAt: since },
    select: { entityId: true, actor: true, state: true, intendedValue: true, previousValue: true, createdAt: true, outboundQueueId: true },
  })
  const queued = new Map((await prisma.outboundSyncQueue.findMany({ where: { id: { in: lines.flatMap((l) => l.outboundQueueId ?? []) } }, select: { id: true, payload: true } })).map((q) => [q.id, q.payload]))
  const out = new Map<string, Memory & { by: string }>()
  for (const row of rows) {
    const events: Array<{ at: Date; ends?: boolean; by?: string | null; after?: number; before?: Memory }> = []
    for (const k of kept.filter((x) => x.entityId === row.id)) {
      const before = memoryIn(k.payloadBefore), after = memoryIn(k.payloadAfter)
      events.push(before && after ? { at: k.createdAt, by: k.userId, after: normalOf(after), before } : { at: k.createdAt, ends: (k.evidence as { stopped?: unknown } | null)?.stopped != null })
    }
    for (const l of lines.filter((x) => x.entityId === row.id)) {
      const payload = queued.get(l.outboundQueueId ?? '')
      if (l.state === 'APPLIED') { if (lowBidWriteOf(payload) !== 'stop') events.push({ at: l.createdAt, ends: true }); continue }
      if (!isPerson(l.actor)) continue
      const moved = (payload as { remembered?: MemoryMoves | null } | undefined)?.remembered
      events.push({ at: l.createdAt, ends: !payload, by: l.actor, after: Number(l.intendedValue), before: { low: moved?.suppressedFromBidCents?.was ?? Number(l.previousValue), base: moved?.baseBidFromCents?.was ?? null } })
    }
    let bid = normalOf(row)
    for (const e of events.sort((a, b) => b.at.getTime() - a.at.getTime())) {
      if (!e.ends && !e.before) continue // a line of the log that is nothing to a bid
      if (e.ends || e.after !== bid) break
      if (isPerson(e.by)) out.set(row.id, { ...e.before!, by: e.by! })
      bid = normalOf(e.before!)
    }
  }
  return out
}
const isPerson = (actor: string | null | undefined): boolean => (actor ?? '').startsWith('user:')

const column = (entity: BidEntity) => (entity === 'AD_GROUP' ? 'defaultBidCents' as const : 'bidCents' as const)
/** The memory after the wish is gone. An hour that was on when the wish was set, and is over now: the normal bid, not the hour's. */
function backTo(row: Memory, before: Memory): Memory {
  if (row.base != null && before.base != null) return before
  return { low: row.base == null ? normalOf(before) : before.low, base: null }
}

/**
 * These rows' way back was refused (`why`, in the words of who refused). Where it was a person's wish, the memory goes back to the
 * bid from before the stop, the change log says so and people are told. Any other refused bid stays, and is asked for again.
 * Never throws. Returns how many wishes went.
 */
export async function wishesRefused(entity: BidEntity, ids: readonly string[], why: string, now: Date = new Date()): Promise<number> {
  try {
    const rows = await rowsOf(entity, ids)
    const before = rows.length ? await bidsBefore(entity, rows, now) : new Map<string, Memory & { by: string }>()
    const gone: Array<{ campaign: { id: string; name: string }; name: string; wish: number; back: number }> = []
    for (const r of rows) {
      const old = before.get(r.id)
      if (!old) continue
      const next = backTo(r, old)
      if (next.low === r.low && next.base === r.base) continue // they had set the old bid again themselves
      const was = { suppressedFromBidCents: r.low, baseBidFromCents: r.base }, data = { suppressedFromBidCents: next.low, baseBidFromCents: next.base }
      const { count } = entity === 'AD_GROUP' ? await prisma.adGroup.updateMany({ where: { id: r.id, ...was }, data }) : await prisma.adTarget.updateMany({ where: { id: r.id, ...was }, data })
      if (!count) continue
      const wish = normalOf(r), back = normalOf(next)
      gone.push({ campaign: r.campaign, name: r.name, wish, back })
      // The change log lists it as a change that did not happen, and why (ads-changes.service.ts stoppedChange).
      const said = `not sent: ${euros(wish)}, set while a stop held this bid low, was refused (${why.slice(0, 300)}). The bid from before the stop comes back: ${euros(back)}`
      await prisma.advertisingActionLog.create({
        data: {
          userId: old.by, actionType: 'AD_BID_UPDATE', entityType: entity, entityId: r.id, amazonResponseStatus: 'CANCELLED',
          payloadBefore: { [column(entity)]: back }, payloadAfter: { [column(entity)]: wish }, evidence: { stopped: { by: null, at: now.toISOString(), why: said } },
        } as never,
      })
    }
    if (gone.length) {
      logger.info('[low-bid] refused wishes go, the bids from before the stop come back', { entity, wishes: gone.length, why: why.slice(0, 300) })
      const { notifyAutomation } = await import('./ads-automation-notify.service.js')
      await notifyAutomation({
        type: 'ads_wish_refused', severity: 'warn', title: gone.length === 1 ? 'A bid you set during a stop was refused: the bid from before the stop comes back' : `${gone.length} bids you set during a stop were refused: the bids from before the stop come back`,
        body: `${gone.slice(0, 10).map((g) => `${g.campaign.name} · ${g.name}: ${euros(g.wish)} refused, ${euros(g.back)} comes back`).join('\n')}${gone.length > 10 ? `\nand ${gone.length - 10} more` : ''}\nWhy: ${why.slice(0, 300)}`,
        href: '/marketing/ads/campaigns', meta: { campaignIds: [...new Set(gone.map((g) => g.campaign.id))].slice(0, 50) },
      }).catch(() => 0)
    }
    return gone.length
  } catch (err) {
    logger.warn('[low-bid] a refused wish could not be looked at — the next refusal looks again', { entity, ids: ids.length, error: err instanceof Error ? err.message : String(err) })
    return 0
  }
}
const euros = (cents: number) => `€${(cents / 100).toFixed(2)}`

async function rowsOf(entity: BidEntity, ids: readonly string[]): Promise<Array<Row & { bid: number; name: string; campaign: { id: string; name: string } }>> {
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
 *   a give-back, or an hour's own bid on top of it (108 for a wish of 90)   what it asked for may be a wish
 *   a person's own bid   the one it had replaced may be a wish too, kept while the stop was on: not wanted any more either
 */
export async function wishRefusedAtDispatch(payload: Parameters<typeof bidWriteOf>[0] & { actor?: string | null }, stored: unknown, no: { gate: string } | { amazon: string | null | undefined }, why: string): Promise<void> {
  const w = bidWriteOf(payload)
  if (!w || lowBidWriteOf(stored) === 'stop' || ('amazon' in no ? !finalNo(no.amazon) : !gateRefuses(payload.actor, no.gate))) return
  // What the memory reads now, if nobody set a newer wish: that one has not been judged.
  const asked = (isPerson(payload.actor) ? (stored as { remembered?: MemoryMoves | null } | null)?.remembered?.suppressedFromBidCents?.was : null) ?? w.cents
  if ((await rowsOf(w.entity, [w.id])).some((r) => r.low === asked)) await wishesRefused(w.entity, [w.id], why)
}
