/**
 * Stopping changes that still wait: one (cancelPendingMutation), several that belong together (cancelTogether), or a whole
 * press of a person (stopPress, person-window.ts). All of them or none, in ONE transaction with everything that goes back, so
 * no crash leaves a stopped value behind and no reader sees one half. A stopped change is as if it had never been:
 *
 *   the value      goes back to what Amazon holds, with what the row remembers of a bid (`backTo`)
 *   the queue      the row and its typed rows are CANCELLED: the worker takes a row with the same compare-and-set, so one wins
 *   the bid        history loses the line; the hold it set on a campaign of the bid brain goes, and the one it ended holds again
 *   the question   whose yes it was waits again, when all writes of that yes are stopped
 *   the change log is the one place that keeps it, as stopped
 *
 * A change that a newer one of the same field stands on is not stopped alone: a second transfer into a campaign was counted on
 * top of the first, so pulling the first away would leave its money there. A stop's low bid, its give-back and an hour's plan
 * are not such changes: they remember the bid, and what they remember is put right here.
 */
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { IN_FLIGHT_STATES } from '../ads-core/ad-mutation-state.js'
import { MEMORIES, dedupeFieldChanges, neverBegan, putBackRefusedWrite, TRIES_TO_BEGIN, WAITING_ACTS, type AdEntityType, type FieldChange, type MemoryMoves, type Tx } from './ads-mutation.service.js'
import { PRESS_OPEN_MS, type Yes } from './person-window.js'
import { isPressId, recordStopFirst } from './press-record.js'
import { PERSON_STOP_WINDOW_MS } from './stop-window.js'
import { holdAgain } from './waste/hold.js'
import { lowBidWriteOf } from './low-bid-memory.js'

/** Who stops, when a person does. Their own change always, another one's with a right that could make it. */
export interface Stopper { id: string | null; may: (right: StopRight) => boolean }
export type StopRight = 'ads.campaigns.manage' | 'ads.budgets.edit' | 'ads.bids.edit'

interface TooLate { outboundQueueId: string; alreadySent: boolean; reason: string }
export interface StopAnswer {
  ok: boolean
  /** not_found · one_has_left · newer_change · not_yours · nothing_to_stop · not_saved */
  error: string | null
  /** The refusal in words. */
  message?: string
  stopped: string[]
  count: number
  /** What the press had only saved in Nexus, and what went back with it: the rows of the action log. */
  tookBack?: string[]
  tooLate?: TooLate[]
}
type Put = { restored: string[]; kept: string[] }
type Outcome = StopAnswer & { put: Map<string, Put>; stands?: string[] }

const SELECT = { id: true, syncStatus: true, syncType: true, errorCode: true, holdUntil: true, createdAt: true, payload: true } as const
interface Row { id: string; syncStatus: string; syncType: string; errorCode: string | null; holdUntil: Date | null; createdAt: Date; payload: unknown }
interface Kept {
  entityType?: string; entityId?: string; fieldChanges?: FieldChange[]; actor?: string; pressId?: string; pressedBy?: string; yes?: Yes; transfer?: string
  force?: boolean; lowBid?: string | null; remembered?: MemoryMoves; releasedHold?: Parameters<typeof holdAgain>[0]['held']
  brainHold?: BrainHoldNote
}
/** What a person's bid or bidding type did to the holds of a campaign the bid brain owns (bid-brain/brain-holds.ts writes it on the queue row). */
export interface BrainHoldNote { made: string | null; ended: string[]; at: string }
const kept = (row: { payload: unknown }): Kept => (row.payload ?? {}) as Kept

class NotStopped extends Error { constructor(readonly answer: StopAnswer) { super(answer.error ?? 'not stopped') } }
const no = (error: string, more: Partial<StopAnswer> = {}): NotStopped => new NotStopped({ ok: false, error, stopped: [], count: 0, ...more })

export async function cancelTogether(ids: readonly string[], who?: Stopper): Promise<StopAnswer> {
  return answerOf(await stop({ ids: [...new Set(ids)] }, who))
}
/** Every line of a press that still waits. One that was stopped alone, or replaced by a newer change, does not hold the others back. */
export async function stopPress(pressId: string, who?: Stopper): Promise<StopAnswer> {
  const out = answerOf(await stop({ pressId }, who))
  return out.ok && who ? { ...out, ...(await savedGoesBack([pressId], who)) } : out
}
/** The same for the lines of a file that wait (bulksheet/look.ts waitingOf). Only of their press: what an earlier sending of the same file had saved stands. */
export async function stopFile(waiting: readonly string[], who: Stopper): Promise<StopAnswer> {
  const presses = await prisma.adMutation.findMany({ where: { outboundQueueId: { in: [...waiting] } }, select: { changeSetId: true }, distinct: ['changeSetId'] }), out = await cancelTogether(waiting, who)
  return out.ok ? { ...out, ...(await savedGoesBack(presses.flatMap((p) => p.changeSetId ?? []), who)) } : out
}
/** Why such a line is marked as taken back: it is read as "stopped", and a file sends it again (bulksheet/look.ts). */
export const SAVED_STOPPED = 'stopped with its press, before anything of it was sent'
/**
 * A bid that was in force already, or that a stop keeps for its end, was never queued, so there was nothing to stop: it stays saved in Nexus. But a person who
 * presses "Stop" wants nothing of that press, and does not think about which of their bids was one of these. Never throws: the stop itself is done.
 */
async function savedGoesBack(presses: readonly string[], who: Stopper): Promise<Pick<StopAnswer, 'tookBack'>> {
  if (!presses.length) return {}
  try {
    const logs = await prisma.advertisingActionLog.findMany({
      where: { OR: presses.map((press) => ({ evidence: { path: ['press'], equals: press } })), actionType: 'AD_BID_UPDATE', outboundQueueId: null, rolledBackAt: null, createdAt: { gte: new Date(Date.now() - PRESS_OPEN_MS) } }, orderBy: { createdAt: 'desc' }, select: { id: true, executionId: true },
    })
    if (!logs.length) return {}
    const { rollbackByActionLogId, rollbackByChangeSetId } = await import('./rollback.service.js'), how = { actor: `user:${who.id ?? 'anonymous'}` as const, reason: SAVED_STOPPED, manual: true, onlyIfStillStands: true, ownLimits: 'yes' as const }
    const sets = new Map<string, string[]>(), back: string[] = []
    for (const l of logs) if (l.executionId) sets.set(l.executionId, [...(sets.get(l.executionId) ?? []), l.id])
    const answers = await Promise.all([...sets].map(([changeSetId, actionLogIds]) => rollbackByChangeSetId({ changeSetId, actionLogIds, ...how })))
    for (const l of logs) if (!l.executionId) answers.push(await rollbackByActionLogId({ actionLogId: l.id, ...how }))
    for (const a of answers) back.push(...a.details.flatMap((d) => (d.outcome === 'REVERSED' ? [d.actionLogId] : [])))
    return back.length ? { tookBack: back } : {}
  } catch (err) {
    logger.warn('[stop-writes] the press is stopped, but a bid that it had saved in Nexus could not be put back', { presses, error: err instanceof Error ? err.message : String(err) })
    return {}
  }
}
const answerOf = ({ put: _put, stands: _stands, ...answer }: Outcome): StopAnswer => answer

/** A press nobody finished: the words for the log, and since when its process must have been silent. */
interface Left { why: string; silentSince: Date }
/**
 * A press whose process ended while it was open (left-presses.ts): Nexus stops what is there, and the log says why. Asked again
 * with its row locked: one that closed well meanwhile, or whose process spoke again, is left alone (`nothing_to_stop`). `stands`:
 * the lines that were not taken back (`moneyThatStands`).
 */
export async function stopLeft(pressId: string, left: Left): Promise<StopAnswer & { stands: string[] }> {
  const { stands, ...out } = await stop({ pressId }, undefined, left)
  // They hear "send it again": then what Nexus had only saved of it does not stand either, in the name of who pressed.
  if (out.ok) {
    const by = (await prisma.adPress.findUnique({ where: { id: pressId }, select: { pressedBy: true } }))?.pressedBy
    await savedGoesBack([pressId], { id: by?.startsWith('user:') ? by.slice('user:'.length) : null, may: () => true })
  }
  return { ...answerOf(out), stands: stands ?? [] }
}

/** One queued write. `error` as its callers know it: not_found, not_pending:<status>, grace_expired; and newer_change, not_yours. */
export async function cancelPendingMutation(outboundQueueId: string, who?: Stopper): Promise<{ ok: boolean; error: string | null; message?: string; restored?: string[]; kept?: string[] }> {
  const out = await stop({ ids: [outboundQueueId] }, who)
  if (out.ok) return { ok: true, error: null, ...(out.put.get(outboundQueueId) ?? { restored: [], kept: [] }) }
  if (out.error !== 'one_has_left') return { ok: false, error: out.error, ...(out.message ? { message: out.message } : {}) }
  const row = await prisma.outboundSyncQueue.findUnique({ where: { id: outboundQueueId }, select: { syncStatus: true } })
  return { ok: false, error: row && row.syncStatus !== 'PENDING' ? `not_pending:${row.syncStatus}` : 'grace_expired' }
}

async function stop(which: { ids: string[] } | { pressId: string }, who?: Stopper, left?: Left): Promise<Outcome> {
  for (let tries = 1; ; tries++) {
    const put = new Map<string, Put>(), stands: string[] = []
    try {
      const stopped = await prisma.$transaction((tx) => stopIn(tx, which, who, put, left, stands), { maxWait: 10_000, timeout: 120_000 })
      return { ok: true, error: null, stopped, count: stopped.length, put, stands }
    } catch (err) {
      if (err instanceof NotStopped) return { ...err.answer, put }
      if (neverBegan(err) && tries < TRIES_TO_BEGIN) continue
      // Thrown past here, a budget transfer would leave its cut alone.
      logger.warn('[stop-writes] changes could not be stopped; nothing was changed', { which, error: err instanceof Error ? err.message : String(err) })
      return { ok: false, error: 'not_saved', message: 'Nexus could not save the stop, so nothing was stopped. Try again.', stopped: [], count: 0, put }
    }
  }
}

/** Could this person have pressed it? Any right to change an ad. */
const mayPress = (who: Stopper): boolean => (['ads.campaigns.manage', 'ads.budgets.edit', 'ads.bids.edit'] as const).some((right) => who.may(right))

/** `left`: a press nobody finished; it is stopped whatever stands on its lines, but for money that was moved (`stands`). */
async function stopIn(tx: Tx, which: { ids: string[] } | { pressId: string }, who: Stopper | undefined, put: Map<string, Put>, left?: Left, stands: string[] = []): Promise<string[]> {
  // Its row first: a line that is being queued now is seen here, or hears of the stop (press-record.ts stillOpen).
  const pressRow = async (id: string) => (await tx.$queryRawUnsafe<Array<{ pressedBy: string | null; aliveAt: Date; closedAt: Date | null; stoppedAt: Date | null }>>('SELECT "pressedBy", "aliveAt", "closedAt", "stoppedAt" FROM "AdPress" WHERE id = $1 FOR UPDATE', id))[0]
  let press = 'pressId' in which ? await pressRow(which.pressId) : undefined
  // The person was quicker than their press: it is not here yet. Its id is kept as stopped, so nothing of it is done when it
  // comes. Only for who could have pressed it, and only an id that nobody has.
  if ('pressId' in which && !press && who && isPressId(which.pressId) && mayPress(who) && !(await tx.adMutation.count({ where: { changeSetId: which.pressId } }))) {
    if (await recordStopFirst(tx, which.pressId, who.id ? `user:${who.id}` : null)) return []
    press = await pressRow(which.pressId) // it came in this very moment
  }
  const open = press != null && press.closedAt == null && press.stoppedAt == null
  if (left && !(open && press!.aliveAt < left.silentSince)) throw no('nothing_to_stop', { message: 'It was closed, or stopped, meanwhile.' })
  if (open) await tx.adPress.updateMany({ where: { id: (which as { pressId: string }).pressId }, data: { stoppedAt: new Date(), ...(left ? { closedAt: new Date() } : {}) } })
  const ids = 'ids' in which ? which.ids : [...new Set((await tx.adMutation.findMany({ where: { changeSetId: which.pressId }, select: { outboundQueueId: true } })).flatMap((m) => m.outboundQueueId ?? []))]
  if (!ids.length && press && (open || press.stoppedAt)) {
    if (who && !(who.id && press.pressedBy === `user:${who.id}`) && !who.may('ads.campaigns.manage')) throw no('not_yours', { message: NOT_YOURS })
    return [] // nothing of it is queued yet, and nothing will be
  }
  if (!ids.length) throw press ? no('nothing_to_stop', { message: 'Nothing of it waits any more.' }) : no('not_found')
  // Always in the same order, so two stops of the same lines never wait for each other. The worker's claim waits, then finds them stopped.
  await tx.$queryRawUnsafe('SELECT id FROM "OutboundSyncQueue" WHERE id = ANY($1::text[]) ORDER BY id FOR UPDATE', ids)
  let rows: Row[] = await tx.outboundSyncQueue.findMany({ where: { id: { in: ids } }, orderBy: { createdAt: 'desc' }, select: SELECT })
  if ('pressId' in which) {
    rows = rows.filter((r) => (left ? r.syncStatus === 'PENDING' : r.syncStatus !== 'CANCELLED'))
    if (!rows.length && open) return []
    if (!rows.length) throw no('nothing_to_stop', { message: 'Nothing of it waits any more: it was stopped already.' })
  } else if (rows.length < ids.length) {
    const known = new Set(rows.map((r) => r.id))
    throw no('not_found', { tooLate: ids.filter((id) => !known.has(id)).slice(0, NAMED).map((id) => ({ outboundQueueId: id, ...lateWords(null) })) })
  }
  const lines = await linesOf(tx, rows)
  if (who && !rows.every((r) => mayStop(who, r, lines.get(r.id) ?? []))) throw no('not_yours', { message: NOT_YOURS })
  const now = new Date()
  const late = rows.filter((r) => r.syncStatus !== 'PENDING' || (r.holdUntil != null && r.holdUntil <= now))
  if (late.length && !left) throw no('one_has_left', { tooLate: late.slice(0, NAMED).map((r) => ({ outboundQueueId: r.id, ...lateWords(r) })) })

  let all = rows.map((r) => r.id), typed = [...lines.values()].flat()
  let newer = await newerOnes(tx, typed.map((l) => l.id), all)
  const money = left ? moneyThatStands(rows, lines, newer) : null
  if (money?.size) {
    stands.push(...money)
    await letItStand(tx, (which as { pressId: string }).pressId, [...money], left!.why)
    rows = rows.filter((r) => !money.has(r.id)); for (const id of money) lines.delete(id)
    all = rows.map((r) => r.id); typed = [...lines.values()].flat(); newer = newer.filter((n) => !money.has(n.mine))
    if (!rows.length) return []
  }
  const standing = newer.filter((n) => !remembersTheBid(n.payload))
  if (standing.length && !left) {
    throw no('newer_change', { message: newerWords(standing[0]!), tooLate: standing.slice(0, NAMED).map((n) => ({ outboundQueueId: n.mine, alreadySent: false, reason: newerWords(n) })) })
  }
  await tx.outboundSyncQueue.updateMany({ where: { id: { in: all } }, data: { syncStatus: 'CANCELLED', ...(left ? { errorMessage: left.why } : {}) } })

  const replacedOnes = await linesAfterAReplacedOne(tx, typed.map((l) => l.id))
  const bids = await readBids(tx, rows, lines)
  for (const row of rows) put.set(row.id, await putBack(tx, row, lines.get(row.id) ?? null, { newer, replacedOnes, bids }))
  await saveBids(tx, bids)

  await tx.adMutation.updateMany({ where: { id: { in: typed.map((l) => l.id) }, state: { in: [...IN_FLIGHT_STATES] } }, data: { state: 'CANCELLED', settledAt: now, lastError: null } })
  await noteInTheLog(tx, rows, lines, { by: who?.id ? `user:${who.id}` : null, at: now.toISOString(), ...(left ? { why: left.why } : {}) })
  const written = rows.filter((r) => !WAITING_ACTS.has(r.syncType)).flatMap((r) => (lines.get(r.id) ?? []).map((l) => l.id))
  if (written.length) {
    // The change itself never happened.
    await tx.$executeRawUnsafe(`DELETE FROM "CampaignBidHistory" h USING "AdMutation" m WHERE m.id = ANY($1::text[]) AND ${ITS_HISTORY}`, written)
  }
  for (const row of rows) { const note = kept(row).brainHold; if (note) await holdsBack(tx, note) }
  await askAgainWhatWasAnswered(tx, rows)
  return all
}

/**
 * Money moved from one campaign to another by a press that nobody finished, and a newer change of the person stands on one of the
 * budgets: they went on from what they saw. Taking the other half back would leave that money twice (15 and 25 of 20 and 20, 5 of
 * the 25 moved on: 20 and 20 and 25). So neither half is taken back; a person is told (left-presses.ts). Only the two halves of a
 * move, by the mark it was queued with (EnqueueArgs.transfer), and only when what one lost the other got: budgets that were set
 * together, one lower and one higher, are not one thing.
 */
function moneyThatStands(rows: readonly Row[], lines: ReadonlyMap<string, Line[]>, newer: readonly Newer[]): Set<string> {
  const moves = new Map<string, Line[]>()
  for (const row of rows) {
    const { transfer } = kept(row), half = lines.get(row.id)?.find((l) => l.field === 'dailyBudget')
    if (transfer && half) moves.set(transfer, [...(moves.get(transfer) ?? []), half])
  }
  const cents = (l: Line) => Math.round((Number(l.intendedValue) - Number(l.previousValue)) * 100)
  const stands = [...moves.values()].filter((halves) => halves.length === 2 && cents(halves[0]!) + cents(halves[1]!) === 0
    && newer.some((n) => n.field === 'dailyBudget' && halves.some((l) => l.outboundQueueId === n.mine)))
  return new Set(stands.flat().map((l) => l.outboundQueueId!))
}
/** They leave as after any press, 20 seconds from now, and can be stopped by its id until then. The change log says what happened. */
async function letItStand(tx: Tx, pressId: string, ids: string[], why: string): Promise<void> {
  const holdUntil = new Date(Date.now() + PERSON_STOP_WINDOW_MS)
  await tx.adPress.updateMany({ where: { id: pressId }, data: { stoppedAt: null } })
  await tx.outboundSyncQueue.updateMany({ where: { id: { in: ids } }, data: { holdUntil } })
  await tx.adMutation.updateMany({ where: { outboundQueueId: { in: ids } }, data: { holdUntil } })
  await tx.$executeRawUnsafe(`UPDATE "CampaignBidHistory" h SET reason = COALESCE(h.reason || ' — ', '') || $2 FROM "AdMutation" m WHERE m."outboundQueueId" = ANY($1::text[]) AND ${ITS_HISTORY}`, ids, STANDS_WORDS(why))
}
/** "not sent: X" said for a line that is sent. */
const STANDS_WORDS = (why: string): string => `${why.replace(/^not sent: /, '')}, and a newer change of these budgets stands on it: so it was not taken back, and it is sent. Look at both budgets`
/** The line of the bid history (h) of a typed row (m). It is written right after the change was queued. */
const ITS_HISTORY = `h."entityType" = m."entityType" AND h."entityId" = m."entityId" AND h.field = m.field AND h."changedBy" = m.actor AND h."newValue" IS NOT DISTINCT FROM m."intendedValue"
      AND h."changedAt" >= m."createdAt" AND h."changedAt" < m."createdAt" + interval '2 minutes'`

/** How many lines a refusal names one by one. */
const NAMED = 100

const NOT_YOURS = 'You may stop your own changes, and those you could make yourself.'

/** What the change log keeps of a stopped change (`evidence.stopped`): who stopped it, and when. `why`: Nexus did, in words. */
export interface StoppedNote { by: string | null; at: string; why?: string }

/** The one place that keeps it. Places that waited wrote nothing yet, so their line is written here. */
async function noteInTheLog(tx: Tx, rows: readonly Row[], lines: ReadonlyMap<string, Line[]>, stopped: StoppedNote): Promise<void> {
  await tx.$executeRawUnsafe(`UPDATE "AdvertisingActionLog" SET "amazonResponseStatus" = 'CANCELLED', evidence = (CASE WHEN jsonb_typeof(evidence) = 'object' THEN evidence ELSE '{}'::jsonb END) || $2::jsonb WHERE "outboundQueueId" = ANY($1::text[]) AND "amazonResponseStatus" = 'PENDING'`,
    rows.map((r) => r.id), JSON.stringify({ stopped }))
  const places = rows.filter((r) => r.syncType === 'AD_PLACEMENT_UPDATE' && lines.has(r.id))
  if (!places.length) return
  await tx.advertisingActionLog.createMany({ data: places.map((r) => {
    const own = lines.get(r.id)!, side = (of: 'previousValue' | 'intendedValue') => Object.fromEntries(own.map((l) => [l.field, l[of]]))
    return { userId: kept(r).actor ?? null, actionType: STOPPED_PLACES, entityType: 'CAMPAIGN', entityId: own[0]!.entityId, payloadBefore: side('previousValue'), payloadAfter: side('intendedValue'), outboundQueueId: r.id, amazonResponseStatus: 'CANCELLED', evidence: { stopped } as object }
  }) as never })
}
/** A type of its own: no reader of the places that were changed counts one that never was. */
export const STOPPED_PLACES = 'stopped_placement_change'

// ── the lines ─────────────────────────────────────────────────────────────────────────────────────────────────────────

interface Line { id: string; outboundQueueId: string | null; entityType: string; entityId: string; field: string; previousValue: string | null; intendedValue: string | null; state: string; createdAt: Date }
const LINE = { id: true, outboundQueueId: true, entityType: true, entityId: true, field: true, previousValue: true, intendedValue: true, state: true, createdAt: true } as const

async function linesOf(tx: Tx, rows: readonly Row[]): Promise<Map<string, Line[]>> {
  // A press's typed rows carry its id (indexed); the others are found by their queue row.
  const presses = [...new Set(rows.flatMap((r) => kept(r).pressId ?? []))], alone = rows.filter((r) => !kept(r).pressId).map((r) => r.id)
  const found = [
    ...(presses.length ? await tx.adMutation.findMany({ where: { changeSetId: { in: presses } }, select: LINE }) : []),
    ...(alone.length ? await tx.adMutation.findMany({ where: { outboundQueueId: { in: alone } }, select: LINE }) : []),
  ]
  const wanted = new Set(rows.map((r) => r.id)), out = new Map<string, Line[]>()
  for (const l of found) if (l.outboundQueueId && wanted.has(l.outboundQueueId)) out.set(l.outboundQueueId, [...(out.get(l.outboundQueueId) ?? []), l])
  return out
}

const RIGHT_OF: Readonly<Record<string, StopRight>> = { bid: 'ads.bids.edit', defaultBid: 'ads.bids.edit', dailyBudget: 'ads.budgets.edit', budgetAmount: 'ads.budgets.edit' }
function mayStop(who: Stopper, row: Row, lines: readonly Line[]): boolean {
  const p = kept(row), me = who.id ? `user:${who.id}` : null
  if (me && (p.pressedBy === me || (!p.pressedBy && p.actor === me))) return true
  if (who.may('ads.campaigns.manage')) return true
  const fields = lines.length ? lines.map((l) => l.field) : (p.fieldChanges ?? []).map((c) => c.field)
  return fields.length > 0 && fields.every((f) => RIGHT_OF[f] != null && who.may(RIGHT_OF[f]!))
}

interface Newer { mine: string; id: string; field: string; state: string; previousValue: string | null; createdAt: Date; outboundQueueId: string | null; payload: unknown }
/** The changes of the same fields that came after these, and stand (waiting, being sent or sent). Oldest first. */
const newerOnes = (tx: Tx, lineIds: string[], notThese: string[]): Promise<Newer[]> => (lineIds.length ? tx.$queryRawUnsafe<Newer[]>(`
  SELECT m."outboundQueueId" AS mine, x.id, x.field, x.state, x."previousValue", x."createdAt", x."outboundQueueId", q.payload
    FROM "AdMutation" m
    JOIN "AdMutation" x ON x."entityType" = m."entityType" AND x."entityId" = m."entityId" AND x.field = m.field AND x."createdAt" > m."createdAt" AND x.state IN ('PENDING', 'IN_FLIGHT', 'APPLIED')
    LEFT JOIN "OutboundSyncQueue" q ON q.id = x."outboundQueueId"
   WHERE m.id = ANY($1::text[]) AND m.state <> 'SUPERSEDED' AND NOT (x."outboundQueueId" = ANY($2::text[]))
   ORDER BY x."createdAt"`, lineIds, notThese) : Promise.resolve([]))
/** A stop, its give-back, an hour's plan: they remember the bid, so what they remember is put right (`backTo`). */
const remembersTheBid = (payload: unknown): boolean => { const p = payload as Kept | null; return p?.lowBid != null || p?.force === true }
const FIELD_WORDS: Readonly<Record<string, string>> = { bid: 'bid', defaultBid: 'bid', dailyBudget: 'budget', budgetAmount: 'budget', status: 'status', biddingStrategy: 'bidding type', name: 'name', portfolioId: 'portfolio' }
const newerWords = (n: Pick<Newer, 'field' | 'state'>): string =>
  `A newer change of this ${n.field.startsWith('PLACEMENT_') ? 'place' : FIELD_WORDS[n.field] ?? 'setting'} stands on it${n.state === 'PENDING' ? '. Stop that one first.' : ', and it was sent already. Take that one back instead.'}`

/** Of these lines, those right after one that was replaced before it was sent: Amazon never had the value they replaced. */
async function linesAfterAReplacedOne(tx: Tx, lineIds: string[]): Promise<Set<string>> {
  const found = lineIds.length ? await tx.$queryRawUnsafe<Array<{ id: string }>>(`
    SELECT m.id FROM "AdMutation" m
      JOIN LATERAL (SELECT x.state FROM "AdMutation" x WHERE x."entityType" = m."entityType" AND x."entityId" = m."entityId" AND x.field = m.field AND x.state <> 'CANCELLED'
                      AND x."createdAt" < m."createdAt" AND x."outboundQueueId" IS DISTINCT FROM m."outboundQueueId" ORDER BY x."createdAt" DESC LIMIT 1) p ON p.state = 'SUPERSEDED'
     WHERE m.id = ANY($1::text[])`, lineIds) : []
  return new Set(found.map((f) => f.id))
}

// ── what goes back ────────────────────────────────────────────────────────────────────────────────────────────────────

const BID_FIELD: Readonly<Record<string, string>> = { AD_TARGET: 'bid', AD_GROUP: 'defaultBid' }
interface Around { newer: readonly Newer[]; replacedOnes: ReadonlySet<string>; bids: Bids }

/**
 * Each field of one row goes back to what Amazon holds. The write may have replaced another one that never left: then the
 * value before that one is Amazon's. A newer one that remembers the bid and still waits was to replace the stopped value: it
 * replaces Amazon's now, so stopping it too, or a refusal of it, does not bring the stopped value back.
 */
async function putBack(tx: Tx, row: Row, lines: readonly Line[] | null, around: Around): Promise<Put> {
  const p = kept(row)
  const changes = lines ? lines.filter((l) => l.state !== 'SUPERSEDED').map((l) => ({ field: l.field, oldValue: l.previousValue, newValue: l.intendedValue })) : dedupeFieldChanges(p.fieldChanges ?? [])
  // What waits as a whole changed nothing in Nexus yet: the old values stand.
  if (WAITING_ACTS.has(row.syncType)) return { restored: changes.map((c) => c.field), kept: [] }
  const entityType = lines?.[0]?.entityType ?? p.entityType, entityId = lines?.[0]?.entityId ?? p.entityId
  if (!entityType || !entityId) return { restored: [], kept: [] }
  const out: Put = { restored: [], kept: [] }
  const rest: FieldChange[] = []
  for (const c of changes) {
    const own = lines?.find((l) => l.field === c.field), isBid = c.field === BID_FIELD[entityType]
    let oldValue = c.oldValue, memory = isBid ? p.remembered ?? null : null
    if (own && around.replacedOnes.has(own.id)) ({ oldValue, memory } = await beforeTheUnsent(tx, { entityType, entityId, field: c.field, queueId: row.id, createdAt: own.createdAt }, oldValue, memory))
    const next = own && around.newer.find((n) => n.mine === row.id && n.field === c.field && n.state === 'PENDING' && n.previousValue === c.newValue)
    if (next) {
      await tx.adMutation.updateMany({ where: { id: next.id, state: 'PENDING' }, data: { previousValue: oldValue } })
      await replacesNow(tx, next.outboundQueueId, memory)
    }
    // A stop began and ended meanwhile, and its way back to this very bid still waits: it does not leave either. The memory is
    // the bid from before (`backTo`), and the next look asks for that.
    const back = isBid ? around.newer.filter((n) => n.mine === row.id && n.field === c.field && n.state === 'PENDING' && lowBidWriteOf(n.payload) === 'back' && kept(n).fieldChanges?.some((f) => f.field === c.field && sameValue(f.newValue, c.newValue))).flatMap((n) => n.outboundQueueId ?? []) : []
    if (back.length) {
      await tx.outboundSyncQueue.updateMany({ where: { id: { in: back }, syncStatus: 'PENDING' }, data: { syncStatus: 'CANCELLED' } })
      await tx.adMutation.updateMany({ where: { outboundQueueId: { in: back }, state: 'PENDING' }, data: { state: 'CANCELLED', settledAt: new Date(), lastError: null } })
    }
    if (!isBid) { rest.push({ ...c, oldValue }); continue }
    const at = around.bids.get(`${entityType}:${entityId}`)
    if (at && backTo(at, Number(oldValue), Number(c.newValue), memory)) out.restored.push(c.field)
    else if (oldValue !== c.newValue) out.kept.push(c.field)
  }
  const others = await putBackRefusedWrite({ entityType, entityId, fieldChanges: rest }, { queueId: row.id, tx })
  out.restored.push(...others.restored); out.kept.push(...others.kept)
  if (p.releasedHold && out.restored.includes('status')) await holdAgain({ targetId: entityId, held: p.releasedHold, actor: p.actor ?? 'automation:ads-sync-worker' }, tx)
  return out
}

/** Two processes wrote the two times. */
const CLOCKS_MS = 1_000
/** The same value, also when one of the two is written with other digits (20 and 20.00). */
const sameValue = (a: string | null, b: string | null): boolean => a === b || (!!a?.trim() && !!b?.trim() && Number(a) === Number(b))

/**
 * The value from before this line, as Amazon has it: a line that was replaced before it was sent never reached Amazon, so the one
 * before it counts. With what these lines together moved of a bid's memories. Only while the older line is the one that this one
 * replaced: it still waited when this one was made, and its value is the one replaced here, or (the worker had looked at it
 * already, supersedeOlderWrites) the one before it. One of long ago says nothing: Amazon may have another bid by now.
 */
export async function beforeTheUnsent(tx: Pick<Tx, 'adMutation' | 'outboundSyncQueue'>, line: { entityType: string; entityId: string; field: string; queueId: string; createdAt: Date }, oldValue: string | null, memory: MemoryMoves | null): Promise<{ oldValue: string | null; memory: MemoryMoves | null }> {
  const same = { entityType: line.entityType, entityId: line.entityId, field: line.field, NOT: { outboundQueueId: line.queueId } }, isBid = line.field === BID_FIELD[line.entityType]
  for (let before = line.createdAt; ;) {
    const prior = await tx.adMutation.findFirst({ where: { ...same, state: { not: 'CANCELLED' }, createdAt: { lt: before } }, orderBy: { createdAt: 'desc' }, select: { state: true, previousValue: true, intendedValue: true, createdAt: true, settledAt: true, outboundQueueId: true } })
    if (prior?.state !== 'SUPERSEDED' || (prior.settledAt && prior.settledAt.getTime() + CLOCKS_MS < before.getTime())) return { oldValue, memory }
    if (!sameValue(oldValue, prior.intendedValue) && !sameValue(oldValue, prior.previousValue)) return { oldValue, memory }
    oldValue = prior.previousValue
    before = prior.createdAt
    if (isBid) memory = joined(memory, (await payloadOf(tx, prior.outboundQueueId))?.remembered ?? null)
  }
}

const payloadOf = async (tx: Pick<Tx, 'outboundSyncQueue'>, queueId: string | null): Promise<Kept | null> =>
  (queueId ? await tx.outboundSyncQueue.findUnique({ where: { id: queueId }, select: { payload: true } }) : null)?.payload as Kept | null ?? null
/** Two writes that never left, one after the other: together they moved a memory from the first one's `was` to the last one's `set`. */
function joined(last: MemoryMoves | null, first: MemoryMoves | null): MemoryMoves | null {
  const out: MemoryMoves = { ...first, ...last }
  for (const k of MEMORIES) if (last?.[k] && first?.[k]) out[k] = { was: first[k]!.was, set: last[k]!.set }
  return Object.keys(out).length ? out : null
}
/** The write after the stopped one moved the memories on from it: from now on, from where they were before. */
async function replacesNow(tx: Tx, queueId: string | null, stopped: MemoryMoves | null): Promise<void> {
  const payload = stopped ? await payloadOf(tx, queueId) : null
  if (!payload?.remembered) return
  const remembered = joined(payload.remembered, Object.fromEntries(MEMORIES.filter((k) => payload.remembered![k] && stopped![k]).map((k) => [k, stopped![k]!])))
  await tx.outboundSyncQueue.updateMany({ where: { id: queueId!, syncStatus: 'PENDING' }, data: { payload: { ...payload, remembered } as object } })
}

interface BidState { entity: 'AD_TARGET' | 'AD_GROUP'; id: string; bidCents: number; suppressedFromBidCents: number | null; baseBidFromCents: number | null; moved: boolean }
type Bids = Map<string, BidState>
const TABLE = { AD_TARGET: { name: '"AdTarget"', bid: '"bidCents"' }, AD_GROUP: { name: '"AdGroup"', bid: '"defaultBidCents"' } } as const

/** The bids that may go back, held until the stop is saved: a rule or a plan that writes one now waits, and then sees the old bid. */
async function readBids(tx: Tx, rows: readonly Row[], lines: ReadonlyMap<string, Line[]>): Promise<Bids> {
  const out: Bids = new Map()
  for (const entity of ['AD_GROUP', 'AD_TARGET'] as const) {
    const ids = new Set<string>()
    for (const row of rows) {
      const p = kept(row), own = lines.get(row.id)
      const its = own ? own.filter((l) => l.entityType === entity && l.field === BID_FIELD[entity]).map((l) => l.entityId) : p.entityType === entity && p.fieldChanges?.some((c) => c.field === BID_FIELD[entity]) ? [p.entityId!] : []
      its.forEach((id) => ids.add(id))
    }
    if (!ids.size) continue
    const t = TABLE[entity]
    const found = await tx.$queryRawUnsafe<Array<Omit<BidState, 'entity' | 'moved'>>>(`SELECT id, ${t.bid} AS "bidCents", "suppressedFromBidCents", "baseBidFromCents" FROM ${t.name} WHERE id = ANY($1::text[]) ORDER BY id FOR UPDATE`, [...ids])
    for (const f of found) out.set(`${entity}:${f.id}`, { ...f, entity, moved: false })
  }
  return out
}

/**
 * A stopped bid goes back with what the row remembers. True: the bid itself went back. When something newer holds the row (a
 * stop, the hour's plan), the bid stays, but the stopped bid is no normal bid:
 *   · a stop that came in the window remembers the stopped bid → it remembers the bid from before it. Also when that stop is over
 *     and its way back to the stopped bid still waits;
 *   · the hour's baseline the stopped bid had moved → the baseline from before it. Also when the hour ended meanwhile and the
 *     baseline is gone: the bid that goes back is the hour's, so the way to the normal bid must be known again;
 *   · a baseline that came after it and is the stopped bid itself → none, or, under the hour's bid, the bid from before.
 */
function backTo(at: BidState, oldCents: number, stoppedCents: number, moved: MemoryMoves | null): boolean {
  // Both the same: they went back to the bid from before a wish that never left. The bid stays, the memories it moved do not.
  if (!Number.isFinite(oldCents) || !Number.isFinite(stoppedCents)) return false
  const back = at.bidCents === stoppedCents
  const { suppressedFromBidCents: low, baseBidFromCents: base } = moved ?? {}
  const next = {
    bidCents: back ? oldCents : at.bidCents,
    suppressedFromBidCents: low && at.suppressedFromBidCents === low.set ? low.was
      : at.suppressedFromBidCents === stoppedCents && (back || at.bidCents < stoppedCents) ? oldCents : at.suppressedFromBidCents,
    baseBidFromCents: base && (at.baseBidFromCents === base.set || (back && at.baseBidFromCents == null)) ? base.was ?? (back ? null : oldCents) : at.baseBidFromCents,
  }
  if (next.bidCents === at.bidCents && next.suppressedFromBidCents === at.suppressedFromBidCents && next.baseBidFromCents === at.baseBidFromCents) return false
  Object.assign(at, next, { moved: true })
  return back
}

async function saveBids(tx: Tx, bids: Bids): Promise<void> {
  for (const entity of ['AD_GROUP', 'AD_TARGET'] as const) {
    const moved = [...bids.values()].filter((b) => b.moved && b.entity === entity), t = TABLE[entity]
    if (!moved.length) continue
    await tx.$executeRawUnsafe(`UPDATE ${t.name} t SET ${t.bid} = v.bid, "suppressedFromBidCents" = v.low, "baseBidFromCents" = v.base, "updatedAt" = CURRENT_TIMESTAMP
      FROM unnest($1::text[], $2::int[], $3::int[], $4::int[]) AS v(id, bid, low, base) WHERE t.id = v.id`,
      moved.map((b) => b.id), moved.map((b) => b.bidCents), moved.map((b) => b.suppressedFromBidCents), moved.map((b) => b.baseBidFromCents))
  }
}

/** The hold a stopped bid (or bidding type) set goes, and the one it had ended holds again, unless somebody set another meanwhile. */
async function holdsBack(tx: Tx, note: BrainHoldNote): Promise<void> {
  const mine = note.made ? await tx.bidHold.findUnique({ where: { id: note.made }, select: { campaignId: true, targetId: true, kind: true } }) : null
  if (note.made) await tx.bidHold.deleteMany({ where: { id: note.made } })
  if (!note.ended.length) return
  const before = await tx.bidHold.findFirst({ where: { id: { in: note.ended } }, select: { campaignId: true, targetId: true, kind: true } })
  const of = before ?? mine
  if (!of) return
  const since = await tx.bidHold.count({ where: { campaignId: of.campaignId, targetId: of.targetId, id: { notIn: note.ended }, OR: [{ endedAt: null, kind: of.kind === 'STRATEGY' ? 'STRATEGY' : { in: ['PIN', 'PERSON', 'CLAUDE'] } }, { kind: 'HANDBACK', createdAt: { gt: new Date(note.at) } }] } })
  if (!since) await tx.bidHold.updateMany({ where: { id: { in: note.ended }, endedAt: new Date(note.at) }, data: { endedAt: null, endedBy: null } })
}

/** The writes of a yes are all stopped: the question waits again. While one of them stands, it was answered. */
async function askAgainWhatWasAnswered(tx: Tx, rows: readonly Row[]): Promise<void> {
  const answers = new Map(rows.flatMap((r) => { const yes = kept(r).yes; return yes ? [[yes.id, yes] as const] : [] }))
  if (!answers.size) return
  const times = rows.map((r) => r.createdAt.getTime()), around = 2 * 60 * 60_000 // a press is open for an hour at most
  const stand = await tx.$queryRawUnsafe<Array<{ id: string }>>(`SELECT DISTINCT payload->'yes'->>'id' AS id FROM "OutboundSyncQueue"
    WHERE "createdAt" BETWEEN $2 AND $3 AND "syncStatus" <> 'CANCELLED' AND payload->'yes'->>'id' = ANY($1::text[])`, [...answers.keys()], new Date(Math.min(...times) - around), new Date(Math.max(...times) + around))
  for (const { id } of stand) answers.delete(id)
  for (const yes of answers.values()) {
    if (yes.proposalId) await tx.keywordBidProposal.updateMany({ where: { id: yes.proposalId, status: 'APPLIED' }, data: { status: 'PROPOSED', decidedAt: null } })
    if (yes.decisionId) await tx.autopilotDecision.updateMany({ where: { id: yes.decisionId, status: 'APPLIED' }, data: { status: 'PROPOSED', executionId: null, outboundQueueId: null } })
    if (yes.suggestionId) await tx.adsRuleSuggestion.updateMany({ where: { id: yes.suggestionId, status: 'applied' }, data: { status: 'pending', decidedAt: null, decidedBy: null, appliedResult: { stopped: true } } })
  }
}

// ── too late ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Why a change cannot be stopped any more, as it is: sent, leaving now, stopped before, replaced, or never taken. */
export async function tooLateToStop(outboundQueueId: string): Promise<{ alreadySent: boolean; reason: string }> {
  return lateWords(await prisma.outboundSyncQueue.findUnique({ where: { id: outboundQueueId }, select: { syncStatus: true, errorCode: true } }))
}
function lateWords(row: Pick<Row, 'syncStatus' | 'errorCode'> | null): { alreadySent: boolean; reason: string } {
  switch (row?.syncStatus) {
    case undefined: return { alreadySent: false, reason: 'Nexus does not know this change.' }
    case 'SUCCESS': return { alreadySent: true, reason: 'Already sent: Amazon has it. Take it back instead.' }
    case 'IN_PROGRESS': return { alreadySent: true, reason: 'Already sent: it is on its way to Amazon now. Take it back instead.' }
    case 'PENDING': return { alreadySent: false, reason: 'Too late: the time to stop it is over, and it leaves for Amazon now. Take it back instead.' }
    case 'CANCELLED': return row!.errorCode === 'ADS_SUPERSEDED'
      ? { alreadySent: false, reason: 'Nothing to stop: a newer change replaced it before it was sent.' }
      : { alreadySent: false, reason: 'It was stopped already. Nothing was sent.' }
    default: return { alreadySent: false, reason: 'Nothing to stop: it was not taken by Amazon, or a limit refused it.' }
  }
}
