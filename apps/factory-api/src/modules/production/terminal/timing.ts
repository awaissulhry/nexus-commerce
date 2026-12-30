import { saidOf, inWords, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import type { CheckResult, OverrideInput } from '@nexus/factory-domain/core/overrides'
import { can, type Permission } from '@nexus/factory-domain/core/permissions'
import { newId } from '@nexus/factory-domain/core/ids'
import { parseInstant, toUtcIso } from '@nexus/factory-domain/core/time'
import { parseScanId, tenantTag } from '@nexus/factory-domain/numbering/scan-id'
import { NO_REASON_PAUSE } from '@nexus/factory-domain/production/events'
import { standingForStart } from '@nexus/factory-domain/production/baskets/place'
import { believedTime } from '@nexus/factory-domain/production/offstandard/rules'
import { PRODUCTION_SCAN_BEHALF } from '@nexus/factory-domain/production/onbehalf/permissions'
import { PRODUCTION_SCAN } from '@nexus/factory-domain/production/scans/permissions'
import { clientIdReusedRefusal, reportDecision, scansReadyRefusal, standingScans, subjectRefusal, unknownBundleRefusal, type ScanRefusal } from '@nexus/factory-domain/production/scans/rules'
import type { ScanSubject } from '@nexus/factory-domain/production/settings/monitoring'
import {
  doneWords,
  openOperationFor,
  openStretchOf,
  otherRunningCheck,
  pauseReasonRefusal,
  pausedWords,
  piecesRefusal,
  piecesSoFarOf,
  qualificationRefusal,
  sameSubject,
  stretchesOf,
  TAKE_OVER_REASON,
  takeOverAnywayOf,
  takeOverClientId,
  takeOverNoticeRefusal,
  takeOverWords,
  teamMembers,
  teamRefusal,
  timingRefusal,
  timingViewOf,
  switchPauseNote,
  type TakeOverFacts,
  type TimingKind,
  type TimingRefusal,
  type TimingSubject,
  type WorkPlace,
} from '@nexus/factory-domain/production/terminal/rules'
import { command, IdempotencyKeyReusedError, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf, type FloorContext, type OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { membersIn, readOpenCrew } from '../../../platform/auth/floor/crew-store'
import { passChecks } from '../../../platform/overrides/overrides'
import { floorReadinessFor } from '../../../platform/privacy/read'
import { reasonFor } from '../../../platform/reasons/service'
import { stationBlock } from '../../plant/checks'
import { qualificationCheck, qualificationGuard } from '../../people/skills/check'
import { readMoves } from '../baskets/store'
import { bundleFlowOf } from '../bundles/flow'
import { couponForScan } from '../bundles/coupons'
import { lockBundleForScan, readBundle, readBundleByCode, type BundleRow } from '../bundles/store'
import type { VerifiedOverride } from '../guards/override'
import { endRunningBlock } from '../offstandard/writes'
import { floorOf, mayScan, officeOf, refuse as refuseScan, systemView } from '../scans/access'
import { refuseIfHeld } from '../scans/scans'
import { firstPieceAt } from './first-piece'
// owr-s5-c15-fold (BLOCKS.md C19): a passed run declares its passes.
import { declarePasses } from '../baskets/pass-declare'
import { deviceStationOf, lockBundleScans, readBundleScans, readHeader, readOperations, readStations, scanWorkOrderLock, siteTimeZone, workStationOf, type OperationRow, type ScanHeader } from '../scans/store'
import { floorRecordSubjectFor, hasAcknowledgedNotice, scanSubjectFor } from '../settings/subject'
import { startOnFirstWork } from '../work-orders/moves'
import { refuseTiming } from './access'
import { timedEvent } from './timed-event'
// owr-s5-41: the team leader's take over of a basket another worker paused (the START's leader branch).
import { closeForTakeOver, TAKE_OVER_ACTION, takeOverAudit, takeOverFactsOf } from './take-over'
// S5 N26: who had which basket (the office's history): a take over is a row, written in the START's own command.
import { prefetchTrack, trackActs, type TrackPrefetch } from '../history/track'
// S5 N25: Start for a person (production/onbehalf/start.ts).
import type { OnBehalfReasonCode } from '@nexus/factory-domain/production/onbehalf/rules'
import { reportReason } from '../scans/hooks/onbehalf'
// owr-s5-ov-c3 (C22): "B-1 runs: pause it and start this?" — the running one paused first, in the act's command.
import { pauseForSwitch } from './switch'
import { employeesOf, openCandidates, openCandidatesOfWorkers, readByClient, readMembers, readOperationRows, readRow, readBundlesRows, type TimingScanRow } from './store'

/**
 * Operation timing on the tablet (B-W2b-40; MES-087 start, MES-088 pause with a reason, MES-089 resume, MES-091 hand back,
 * MES-092 pieces done so far, MES-094 team operation; design floor.operation "Start, pause, finish"). Each action is ONE
 * command() on the floor (production.scan, its own site), keyed `<device>.<clientScanId>` (a resend answers from its
 * receipt; after the receipt is gone, the row's unique key (tenant, device, client scan id) answers `duplicate`), in the
 * scans' lock order (the work order's issue lock shared → the bundle FOR SHARE → the bundle's scan lock → the timing
 * trigger's own lock), judged by factory-domain production/terminal/rules; the …_floor_work_w2b_guards timing trigger
 * stays the last word.
 *
 *   START      the bundle (its ticket, a coupon of an operation, or its id) at the operation the station does next (as a
 *              report decides it: the scans' rules for a replaced or voided ticket, a work order not open, another kind
 *              of station with its reason, "already reported"); gated like a report (the floor's readiness, a hold, a
 *              machine not to be used); refused while someone's work on it is open or the subject runs another bundle;
 *              the subject's running off-standard block ends first (MES-156); B-W2b-39's qualification check: a WARN is
 *              told, a STRICT skill hold needs a team leader's override (PIN and a reason: POST …/start/override), an
 *              authorisation hold is never lifted. A team (MES-094) names the tablet's crew members asked. owr-s5-41: the
 *              team leader of the basket's team takes over another worker's PAUSED work with it (./take-over.ts: their
 *              stretch closed first, in the same transaction, never deleted; ONE audit row naming both); RUNNING stays refused.
 *   PAUSE      the subject's running work on the bundle, with an active code of the PAUSE reason list (a note when the
 *              code asks one), or with no code (owr-s5-10: the basket page's one tap; the server writes NO_REASON_PAUSE);
 *              never refused by a hold (stopping the clock always works).
 *   RESUME     the subject's paused work (after a clock-out too, on any tablet of the site); the team carries on while
 *              its people are still in the tablet's crew, or the crew members asked anew.
 *   HAND_BACK  the subject's open work given back unfinished: the time is kept; anyone may start it again.
 *   PARTIAL    the pieces done so far (from 1, all of them together fewer than the bundle's live garments): the stretch
 *              closes so another person may continue; the team that did them is named.
 * The REPORT (one tap, Owner answer F3) stays the scans' (POST /production/scans): it ends a running stretch, and the
 * scans' hook (scans/hooks/timing.ts) names the stretch's team on it.
 */

export interface BundleRef {
  /** The scanned ticket's code (a bundle's, current or replaced, or a coupon's), or the bundle's id: exactly one. */
  readonly code?: string | undefined
  readonly bundleId?: string | undefined
  /** The operation; absent: START the one this station does next, the others the subject's open work on the bundle. */
  readonly workOrderOperationId?: string | undefined
}

export interface TimingInput extends BundleRef {
  readonly clientScanId: string
  /** When it happened, by the device's clock (offline: the queue's time). */
  readonly occurredAt?: string | undefined
  /** From the queue: when it was done, by the server's clock (../scans/worked-at). Never the caller's own word, and not part of "the same request". */
  readonly workedAt?: Date | null | undefined
  /** START: why a station starts an operation of another kind of work. */
  readonly kindReason?: string | undefined
  /** START, RESUME, PARTIAL: a team's members, people of the tablet's crew (the one signed in is added). */
  readonly memberIds?: readonly string[] | undefined
  /** PAUSE: a code of the PAUSE reason list, and a note when the code asks one; none: no reason given (owr-s5-10, NO_REASON_PAUSE). */
  readonly reasonCode?: string | undefined
  readonly note?: string | undefined
  /** PARTIAL: the pieces done so far. */
  readonly pieces?: number | undefined
  /** owr-s5-ov-c3 (C20, C22): START / RESUME — the warnings passed with a reason (the override kit: OTHER_RUNNING, TAKE_OVER_…). */
  readonly override?: OverrideInput | undefined
}

/**
 * S5 N25 (owner round 2026-12-17; session-5 plan.md § 2 N25 "Start for = a NEW twin"): a START the team leader enters for a person who
 * could not scan (production/onbehalf/start.ts checked the person, their notice, the reason and the own team). The START's subject is
 * that person (or, where the site records stations, the station): every START rule judges them — their notice, their other running
 * work (paused first with a reason, the kit's OTHER_RUNNING), their qualification, their open off-standard block (it ends) — never
 * the team leader's. The row names them, the leader is who entered it (createdById), its reason starts with the on-behalf mark. No
 * take over (another person's open work stays refused: give it first, the give pauses it for them) and no crew.
 */
export interface StartFor {
  readonly workerId: string | null
  readonly stationId: string | null
  readonly reasonCode: OnBehalfReasonCode
  /** The mark, the tile's words, the note (onBehalfReasonText). */
  readonly reason: string
  /** The own-team warnings (dispatch/own-team.ts), passed with the START's other warnings. */
  readonly checks: readonly CheckResult[]
  /** The history's prefetch (history/track.ts prefetchTrack), read before the command. */
  readonly track: TrackPrefetch | undefined
}

/** S5 N25: a Start for a basket someone else has open: the give pauses their work for them first. */
const startForOpenElsewhere = (place: WorkPlace): TimingRefusal => ({ code: 'OPEN_BY_OTHER', ...inWords(`Another person has ${place.bundleCode} open at Op ${place.operation.seq}: it is not started for someone else.`, `Un’altra persona ha aperto ${place.bundleCode} all’operazione ${place.operation.seq}: non si avvia per qualcun altro.`), fix: 'Give it to this person first (their work is paused for them), then start it.', final: false })

const COMMAND: Readonly<Record<TimingKind, `production.${string}`>> = Object.freeze({
  START: 'production.startOperation',
  PAUSE: 'production.pauseOperation',
  RESUME: 'production.resumeOperation',
  HAND_BACK: 'production.handBackOperation',
  PARTIAL: 'production.reportPiecesSoFar',
})

/** S5 N25: the audit action of a Start for (one row, on the START). */
export const START_FOR_ACTION = 'production.startOperationFor'

const at = (value: Date | null) => (value ? toUtcIso(value) : null)
/**
 * S5 N25: who sends a timing action (as scans.ts Sender for a report): a floor device (its own site, its signed-in worker,
 * production.scan), or the office starting a basket for a person (Start for only, always with `onBehalf`): the basket's site, no device
 * (the command's key `office.<send id>`, a resend answered from the row's client scan id), production.scan.behalf.
 */
interface TimingSender {
  readonly reach: FloorContext | OfficeContext
  readonly tenantId: string
  readonly actorId: string
  readonly siteId: string
  /** null: the office. */
  readonly deviceId: string | null
  readonly right: Permission
  readonly postedBy: 'FLOOR' | 'OFFICE'
}

const floorSender = (context: FloorContext): TimingSender => ({ reach: context, tenantId: context.tenantId, actorId: context.actorId, siteId: context.siteId, deviceId: context.deviceId, right: PRODUCTION_SCAN, postedBy: 'FLOOR' })
const officeSender = (context: OfficeContext, siteId: string): TimingSender => ({ reach: context, tenantId: context.tenantId, actorId: context.actorId, siteId, deviceId: null, right: PRODUCTION_SCAN_BEHALF, postedBy: 'OFFICE' })

const keyOf = (sender: { readonly deviceId: string | null }, clientScanId: string) => `${sender.deviceId ?? 'office'}.${clientScanId}`
const opRef = (operation: Pick<OperationRow, 'id' | 'seq' | 'code' | 'name'>) => ({ id: operation.id, seq: operation.seq, code: operation.code, name: operation.name })

// ---- views ------------------------------------------------------------------------------------------------------------------------

export interface TimingScanView {
  readonly id: string
  readonly kind: TimingKind
  readonly workOrderId: string
  readonly bundleId: string
  readonly bundleCode: string
  readonly operation: { readonly id: string; readonly seq: number; readonly code: string; readonly name: string }
  readonly pauseReasonCode: string | null
  readonly pieces: number
  /** A team's members on it (0: one person, or a station). */
  readonly team: number
  readonly stationId: string | null
  readonly deviceId: string | null
  readonly clientScanId: string
  readonly deviceTime: string | null
  readonly serverTime: string
}

export function timingScanView(row: TimingScanRow, operation: Pick<OperationRow, 'id' | 'seq' | 'code' | 'name'>, bundleCode: string, team: number): TimingScanView {
  return {
    id: row.id,
    kind: row.kind as TimingKind,
    workOrderId: row.workOrderId,
    bundleId: row.bundleId,
    bundleCode,
    operation: opRef(operation),
    pauseReasonCode: row.pauseReasonCode,
    pieces: row.kind === 'PARTIAL' ? row.goodQuantity + row.scrapQuantity + row.reworkQuantity : 0,
    team,
    stationId: row.stationId,
    deviceId: row.deviceId,
    clientScanId: row.clientScanId,
    deviceTime: at(row.deviceTime),
    serverTime: toUtcIso(row.serverTime),
  }
}

/** What a bundle at an operation shows on the operation screen (state, its own clock, buttons), as JSON. */
export function stateView(rows: readonly TimingScanRow[], viewer: TimingSubject, members: ReadonlyMap<string, readonly string[]>) {
  const view = timingViewOf(rows, viewer, members)
  return { ...view, startedAt: at(view.startedAt), runningSince: at(view.runningSince), pausedAt: at(view.pausedAt), actions: [...view.actions] }
}
export type StateView = ReturnType<typeof stateView>

export interface TimingAnswer {
  readonly scan: TimingScanView
  readonly timing: StateView
  readonly words: string
  /** START: the qualification check's warning (WARN: told, not held), or null. */
  readonly qualification: { readonly mode: 'WARN'; readonly message: string; readonly fix: string } | null
  /** START: the team leader's override that lifted a qualification hold, or null. */
  readonly override: { readonly reasonCode: string } | null
}

// ---- the subject and the bundle -------------------------------------------------------------------------------------------------

interface Facts {
  readonly context: TimingSender
  readonly stationId: string | null
  readonly scanSubject: ScanSubject
  readonly timeZone: string
}

async function factsOf(caller: CommandCaller, context: TimingSender): Promise<Facts> {
  return caller.withClient(async (db) => ({ context, stationId: context.deviceId ? await workStationOf(db, context.deviceId) : null, scanSubject: await scanSubjectFor(db, context.siteId), timeZone: await siteTimeZone(db, context.siteId) }))
}

/** The viewer as a timing subject: the signed-in worker where the site names workers, else the device's station. */
export const subjectOf = (facts: Pick<Facts, 'stationId' | 'scanSubject'> & { readonly context: { readonly actorId: string } }): TimingSubject =>
  facts.scanSubject === 'WORKER' ? { workerId: facts.context.actorId, stationId: facts.stationId } : { workerId: null, stationId: facts.stationId }

/** The bundle a request names (its ticket's code, a coupon's or its id) at the device's site, with the code scanned; or a 400 / 404. */
export const resolveBundle = (caller: CommandCaller, context: FloorContext, ref: BundleRef) => resolveFor(caller, floorSender(context), ref)

async function resolveFor(caller: CommandCaller, context: TimingSender, ref: BundleRef): Promise<{ readonly bundle: BundleRow; readonly scanned: string; readonly workOrder: ScanHeader }> {
  if ((ref.code === undefined) === (ref.bundleId === undefined)) {
    throw new ValidationError("Scan the bundle's ticket, or name the bundle.", [{ path: 'body/code', ...inWords('Send a code or a bundle id, not both.', 'Manda un codice o l’id di un cesto, non tutti e due.') }], 'Scansiona il cartellino del cesto, o indica il cesto.')
  }
  let scanned: string | null = null
  const bundle = await caller.withClient(async (client) => {
    if (ref.code !== undefined) {
      const typed = ref.code.trim().toUpperCase()
      const scan = parseScanId(typed, { tenantTag: tenantTag(context.tenantId), types: ['BUNDLE'] })
      if (!scan.ok && scan.problem !== 'format') return scan.message
      scanned = scan.ok ? scan.text : typed
      return readBundleByCode(client, scanned)
    }
    return readBundle(client, ref.bundleId!)
  })
  if (typeof bundle === 'string') throw new ValidationError(unknownBundleRefusal(bundle).message, [{ path: 'body/code', message: bundle }])
  if (!bundle || bundle.siteId !== context.siteId) throw new NotFoundError(unknownBundleRefusal().message, saidOf(unknownBundleRefusal()).words?.it)
  const workOrder = await caller.withClient((client) => readHeader(client, bundle.workOrderId))
  if (!workOrder || !mayScan(context.reach, context.right, workOrder)) throw new NotFoundError(unknownBundleRefusal().message)
  return { bundle, scanned: scanned ?? bundle.code, workOrder }
}

/** The subject's open stretches on these rows (any bundles and operations), one per bundle and operation. */
export function openOfSubject(rows: readonly TimingScanRow[], subject: TimingSubject, members: ReadonlyMap<string, readonly string[]> = new Map()) {
  const groups = new Map<string, TimingScanRow[]>()
  for (const row of rows) groups.set(`${row.bundleId}|${row.workOrderOperationId}`, [...(groups.get(`${row.bundleId}|${row.workOrderOperationId}`) ?? []), row])
  const open = []
  for (const group of groups.values()) {
    const stretch = openStretchOf(stretchesOf(group, members))
    if (stretch && sameSubject(stretch, subject)) open.push({ bundleId: group[0]!.bundleId, workOrderOperationId: group[0]!.workOrderOperationId, workOrderId: group[0]!.workOrderId, stretch, rows: group })
  }
  return open
}

/** The subject's open work at the site now (running or paused), read in the caller's scope (a command's tx, or a client). */
export async function openWorkOf(db: Parameters<typeof openCandidates>[0], siteId: string, subject: TimingSubject, now: Date) {
  const candidates = await openCandidates(db, { siteId, workerId: subject.workerId, stationId: subject.workerId ? null : subject.stationId, now })
  if (candidates.length === 0) return []
  const rows = await readBundlesRows(db, [...new Set(candidates.map((entry) => entry.bundleId))])
  const wanted = new Set(candidates.map((entry) => `${entry.bundleId}|${entry.workOrderOperationId}`))
  const members = await readMembers(db, rows.filter((row) => row.kind === 'START' || row.kind === 'RESUME').map((row) => row.id))
  return openOfSubject(rows.filter((row) => wanted.has(`${row.bundleId}|${row.workOrderOperationId}`)), subject, members)
}

/**
 * gh-s4 (speed sweep S5): `openWorkOf` of several workers at the site, by worker: their candidates, the candidates' bundles' rows and
 * the rows' team members read once for all of them (the team home asked one worker after another); each worker's open work
 * answered as openWorkOf answers it for that worker.
 */
export async function openWorkOfWorkers(db: Parameters<typeof openCandidates>[0], siteId: string, workerIds: readonly string[], now: Date) {
  const candidatesOf = await openCandidatesOfWorkers(db, { siteId, workerIds, now })
  const all = [...candidatesOf.values()].flat()
  const rows = all.length === 0 ? [] : await readBundlesRows(db, [...new Set(all.map((entry) => entry.bundleId))])
  const members = rows.length === 0 ? new Map<string, string[]>() : await readMembers(db, rows.filter((row) => row.kind === 'START' || row.kind === 'RESUME').map((row) => row.id))
  return new Map(
    [...candidatesOf].map(([workerId, candidates]) => {
      if (candidates.length === 0) return [workerId, []]
      const wanted = new Set(candidates.map((entry) => `${entry.bundleId}|${entry.workOrderOperationId}`))
      return [workerId, openOfSubject(rows.filter((row) => wanted.has(`${row.bundleId}|${row.workOrderOperationId}`)), { workerId, stationId: null }, members)]
    }),
  )
}

// ---- the action --------------------------------------------------------------------------------------------------------------------

/** A resend under the same client scan id: the row recorded first (same kind and bundle), else CLIENT_ID_REUSED. */
async function sentBefore(caller: CommandCaller, context: TimingSender, action: TimingKind, input: TimingInput): Promise<TimingAnswer | null> {
  const found = await caller.withClient(async (db) => {
    const row = await readByClient(db, context.deviceId, input.clientScanId)
    if (!row) return null
    const bundle = await readBundle(db, row.bundleId)
    const operation = (await readOperations(db, row.workOrderId)).find((entry) => entry.id === row.workOrderOperationId)
    const rows = await readOperationRows(db, row.bundleId, row.workOrderOperationId)
    const members = await readMembers(db, rows.map((entry) => entry.id))
    // The code sent again names the same bundle (its ticket, an old ticket or one of its coupons: readBundleByCode reads them all).
    const named = input.bundleId !== undefined ? input.bundleId : input.code !== undefined ? ((await readBundleByCode(db, input.code.trim().toUpperCase()))?.id ?? null) : null
    return { row, bundle, operation, rows, members, sameBundle: named === row.bundleId }
  })
  if (!found) return null
  const { sameBundle } = found
  if (found.row.kind !== action || !sameBundle || !found.operation || (input.workOrderOperationId !== undefined && input.workOrderOperationId !== found.row.workOrderOperationId)) refuseScan(clientIdReusedRefusal(input.clientScanId))
  const facts = await factsOf(caller, context)
  const place: WorkPlace = { bundleCode: found.bundle?.code ?? '', operation: found.operation! }
  const closing = found.row.kind === 'START' ? found.rows.findIndex((entry) => entry.clientScanId === takeOverClientId(found.row.id)) : -1
  return {
    scan: timingScanView(found.row, found.operation!, found.bundle?.code ?? '', found.members.get(found.row.id)?.length ?? 0),
    timing: stateView(found.rows, subjectOf(facts), found.members),
    // owr-s5-41: a START that took over says so again (its closing row names it: takeOverClientId); owr-s5-ov-c3: running work too.
    words: closing >= 0 ? takeOverWords(place, found.rows[closing - 1]?.kind !== 'PAUSE') : doneWords(action, place, found.row.kind === 'PARTIAL' ? found.row.goodQuantity : 0),
    qualification: null,
    override: null,
  }
}

/**
 * One timing action of the signed-in worker (or the device's station) on the floor: online (the routes) and from the
 * offline queue (platform/floor-sync kinds.ts, which maps a refusal to the queue's words). Answers the record and whether
 * it was a resend.
 */
export async function timeOperation(caller: CommandCaller, action: TimingKind, input: TimingInput, options: { readonly override?: VerifiedOverride | undefined } = {}): Promise<TimingAnswer & { readonly replayed: boolean }> {
  return timeAs(caller, floorSender(floorOf(caller)), action, input, options)
}

/**
 * S5 N25: a START entered for a person, by the team leader on their device or by the office (`officeSiteId`: the basket's site). The
 * entry's own checks (the person, their notice, the station, the reason, the own team) are production/onbehalf/start.ts's.
 */
export async function startOperationFor(caller: CommandCaller, input: TimingInput, onBehalf: StartFor, options: { readonly officeSiteId?: string | undefined } = {}): Promise<TimingAnswer & { readonly replayed: boolean }> {
  const sender = options.officeSiteId ? officeSender(officeOf(caller), options.officeSiteId) : floorSender(floorOf(caller))
  return timeAs(caller, sender, 'START', input, { onBehalf })
}

async function timeAs(caller: CommandCaller, context: TimingSender, action: TimingKind, input: TimingInput, options: { readonly override?: VerifiedOverride | undefined; readonly onBehalf?: StartFor | undefined }): Promise<TimingAnswer & { readonly replayed: boolean }> {
  const before = await sentBefore(caller, context, action, input)
  if (before) return { ...before, replayed: true }
  const { bundle, scanned, workOrder } = await resolveFor(caller, context, input)
  const facts = await factsOf(caller, context)
  // owr-s5-41: a START reads the take over's facts first — a team leader's team and the basket's (the tenant's system view: the floor
  // role reads no team); the rows are judged inside the command. Not a team leader: no read (./take-over.ts takeOverFactsOf).
  const takeOver = action === 'START' && !options.onBehalf ? await takeOverFactsOf(caller, floorOf(caller), { bundle, workOrder }) : undefined
  // S5 N26: a team leader's START may take work over: what its history row needs that the floor cannot read (the order, the open gives).
  const track = takeOver?.lead ? await prefetchTrack(caller, { workOrderIds: [workOrder.id], bundleIds: [bundle.id] }) : undefined
  const working = action === 'START' || action === 'RESUME' || action === 'PARTIAL'
  if (working) {
    // The floor's readiness (B-W1-36, B-W1-37), read as the tenant's system caller, as a report's.
    const ready = scansReadyRefusal(await systemView(caller).withClient((client) => floorReadinessFor(client, context.siteId, serverClock.now())))
    if (ready) refuseScan(ready)
  }
  const deviceTime = input.occurredAt ? parseInstant(input.occurredAt) : null
  // The tablet's time is not part of "the same request": an online try has none, its retry from the queue has. When the try
  // is still running, the retry waits on the locks and then answers from the try's receipt.
  const { occurredAt: _tabletTime, workedAt: _done, ...same } = input
  try {
    const { result, replayed } = await command(
      caller,
      { name: COMMAND[action], idempotencyKey: keyOf(context, input.clientScanId), input: { ...same, bundleId: bundle.id }, ...(deviceTime ? { deviceTime } : {}) },
      (tools) => timeInCommand(tools, { action, input, bundle, scanned, workOrder, facts, deviceTime, override: options.override, takeOver, track, onBehalf: options.onBehalf }),
    )
    if (!replayed && action === 'START') await startsWorkOrder(caller, workOrder, result.scan.id)
    return { ...result, replayed }
  } catch (error) {
    if (error instanceof IdempotencyKeyReusedError) refuseScan(clientIdReusedRefusal(input.clientScanId))
    // The same action sent twice at once (the unique key refused the second): the first one's record is the answer.
    const first = await sentBefore(caller, context, action, input).catch(() => null)
    if (first) return { ...first, replayed: true }
    throw error
  }
}

/** The first START of a released work order starts it (as the tenant's system caller; the next scan retries a failure). */
async function startsWorkOrder(caller: CommandCaller, workOrder: ScanHeader, scanId: string): Promise<void> {
  if (workOrder.status !== 'RELEASED') return
  try {
    await startOnFirstWork(systemView(caller), workOrder.id, { what: `the start ${scanId}` })
  } catch {
    // The start stands; the work order stays RELEASED until the next scan starts it (or the office does).
  }
}

interface Work {
  readonly action: TimingKind
  readonly input: TimingInput
  readonly bundle: BundleRow
  readonly scanned: string
  readonly workOrder: ScanHeader
  readonly facts: Facts
  readonly deviceTime: Date | null
  readonly override: VerifiedOverride | undefined
  /** owr-s5-41: START only — the take over's facts (the caller a team leader? their team and the basket's), read before the command. */
  readonly takeOver: TakeOverFacts | undefined
  /** S5 N26: a team leader's START — the history's prefetch (history/track.ts prefetchTrack), read before the command. */
  readonly track?: TrackPrefetch | undefined
  /** S5 N25: a START entered for a person (see StartFor). */
  readonly onBehalf?: StartFor | undefined
}

const refusalOf = (refusal: ScanRefusal) => refuseScan(refusal)

/** The action INSIDE its command: the locks, the facts read again, the rules, the row, its members, audit and event. */
async function timeInCommand(tools: CommandTools, work: Work): Promise<TimingAnswer> {
  const { tx } = tools
  const { context, scanSubject, timeZone } = work.facts
  const { action, input, onBehalf } = work
  // S5 N25: a Start for happens at its station (the picked one, else the device's) and for its person.
  const stationId = onBehalf ? onBehalf.stationId : work.facts.stationId
  const person = onBehalf ? onBehalf.workerId : context.actorId
  const working = action === 'START' || action === 'RESUME' || action === 'PARTIAL'
  await scanWorkOrderLock(tx, context.tenantId, work.bundle.workOrderId)
  const locked = await lockBundleForScan(tx, work.bundle.id, work.scanned)
  if (!locked) throw new NotFoundError(unknownBundleRefusal().message)
  if (working && locked.refusal) {
    refusalOf(
      locked.refusal.code === 'REPLACED'
        ? { code: 'REPLACED', message: locked.refusal.message, fix: `Scan the new ticket ${locked.bundle.code}.`, final: true }
        : { code: 'VOIDED', message: locked.refusal.message, fix: 'Discard it: the bundle was voided.', final: true },
    )
  }
  await lockBundleScans(tx, context.tenantId, locked.bundle.siteId, locked.bundle.id)
  // A hold, or a station whose machines may not be used, stops work going on — never a pause or a hand back.
  // owr-s5-c15-fold (C12, C13): a basket every hold of which is passed goes on (refuseIfHeld declares the passes).
  const { holdPassed } = action === 'START' || action === 'RESUME' || action === 'PARTIAL' ? await refuseIfHeld(tools, locked.bundle.id, locked.bundle.workOrderId) : { holdPassed: false }
  if (action === 'START' || action === 'RESUME') {
    const unsafe = await stationBlock(tx, stationId, context.deviceId ? await deviceStationOf(tx, context.deviceId) : null)
    if (unsafe) refusalOf({ code: 'MACHINE_UNSAFE', message: unsafe.message, fix: unsafe.fix, final: false })
  }
  const workOrder = (await readHeader(tx, locked.bundle.workOrderId))!
  const operations = await readOperations(tx, workOrder.id)
  const acknowledged = scanSubject === 'WORKER' && person ? await hasAcknowledgedNotice(tx, workOrder.siteId, person) : false
  const notNamed = subjectRefusal({ scanSubject, workerId: person, acknowledged, stationId })
  if (notNamed) refusalOf(notNamed)
  const subject: TimingSubject = scanSubject === 'WORKER' ? { workerId: person, stationId } : { workerId: null, stationId }
  const now = tools.now
  const when = believedTime(work.deviceTime, now)

  // The operation: START as a report decides it; the others, the subject's open work on the bundle.
  const countRows = await readBundleScans(tx, locked.bundle.id)
  const flow = working ? await bundleFlowOf(tx, locked.bundle, operations, standingScans(countRows)) : null
  if (flow?.refusal) refusalOf(flow.refusal)
  const coupon = await couponForScan(tx, locked.bundle.id, work.scanned, input.workOrderOperationId ?? null)
  if (coupon && !coupon.ok && working) refusalOf({ code: coupon.code, message: coupon.message, fix: coupon.fix, final: true })
  const namedOperation = input.workOrderOperationId ?? (coupon?.ok ? coupon.operationId : null)
  let operation: OperationRow
  if (action === 'START') {
    const stations = await readStations(tx, [stationId, ...countRows.map((row) => row.stationId)])
    const station = stationId ? (stations.get(stationId) ?? null) : null
    // owr-s5-13 (look row W-93; the Owner's yes of 2026-11-30): a step a "Work again" move reopened starts again — its report older than
    // the REDO move no longer counts for the START (factory-domain baskets/place standingForStart; the database's rule too,
    // …_production_redo_start_guards). "Moved by mistake", "Other" and the move's Undo keep today's ALREADY_REPORTED.
    const moves = (await readMoves(tx, [locked.bundle.id])).get(locked.bundle.id) ?? []
    const standing = standingForStart(operations, flow!.standing, locked.bundle.id, moves)
    const decision = reportDecision({
      workOrder,
      bundleId: locked.bundle.id,
      bundle: { code: locked.bundle.code, quantity: flow!.quantity, status: locked.bundle.status, replacedCodes: locked.bundle.replacedCodes },
      scanned: work.scanned,
      operations,
      operationId: namedOperation,
      station: station ? { code: station.code, kind: station.kind } : null,
      kindReason: input.kindReason?.trim() || null,
      standing,
      // A START carries no counts: one garment stands in for the bundle so the report's rules decide the operation only.
      counts: { good: 1, scrap: 0, rework: 0 },
      viewer: { scanSubject, workerId: person, stationId },
      stationCodes: new Map([...stations.values()].map((row) => [row.id, row.code])),
      timeZone,
      guarded: true,
      holdPassed, // owr-s5-c15-fold (C13)
    })
    if (!decision.ok) refusalOf(decision.refusal)
    operation = operations.find((entry) => entry.id === (decision as { operation: { id: string } }).operation.id)!
  } else if (namedOperation) {
    const named = operations.find((entry) => entry.id === namedOperation)
    if (!named) refusalOf({ code: 'NOT_AN_OPERATION', ...inWords(`This is not an operation of work order ${workOrder.number}.`, `Questa non è un’operazione dell’ordine di lavoro ${workOrder.number}.`), fix: 'Scan the bundle again and pick one of its operations.', final: true })
    operation = named!
  } else {
    const rows = (await readBundlesRows(tx, [locked.bundle.id]))
    const open = openOfSubject(rows, subject).flatMap((entry) => {
      const found = operations.find((candidate) => candidate.id === entry.workOrderOperationId)
      return found ? [{ operation: found, state: entry.stretch.open! }] : []
    })
    const picked = openOperationFor(action, open, locked.bundle.code)
    if (!picked.ok) refuseTiming(picked.refusal)
    operation = (picked as { operation: OperationRow }).operation
  }
  // B-W2b-99 hook (./first-piece.ts; QHS-039): a run waiting for its first piece starts no other bundle (pause, hand back pass).
  if (working) {
    const firstPiece = await firstPieceAt(tx, { workOrderId: workOrder.id, bundleId: locked.bundle.id, workOrderOperationId: operation.id, workedAt: input.workedAt })
    if (firstPiece.refusal) refuseScan(firstPiece.refusal)
    await declarePasses(tools, firstPiece.covering) // owr-s5-c15-fold (C19)
  }
  const place: WorkPlace = { bundleCode: locked.bundle.code, operation }
  const rows = await readOperationRows(tx, locked.bundle.id, operation.id)
  // owr-s5-16 (look W-6; design fplus.js:134 floorDock — Pause beside Done for whoever has the basket open; core.js:574 pause): a team
  // leader pauses work another person runs here, FOR them. The row names the stretch's own subject (the timing trigger's "same worker or
  // station"), the leader only as the one who entered it (createdById; nobody at a site of stations); a paused one says "paused already".
  // Only a Pause: a resume, a hand back or pieces stay the subject's own (nobody's clock is started for them).
  const runs = action === 'PAUSE' ? openStretchOf(stretchesOf(rows)) : null
  const forOther = runs !== null && !sameSubject(runs, subject) && can(actorOf(context.reach), 'floor.lead', { companyId: workOrder.companyId, siteId: workOrder.siteId })
  const actsFor: TimingSubject = forOther && runs ? { workerId: runs.workerId, stationId: runs.stationId } : subject
  const stateRefusal = timingRefusal(action, { rows, subject: actsFor, place, scanSubject, takeOver: work.takeOver })
  if (stateRefusal) refuseTiming(onBehalf && stateRefusal.code === 'OPEN_BY_OTHER' ? startForOpenElsewhere(place) : stateRefusal)
  // owr-s5-41 (./take-over.ts): the START of the basket team's leader on another worker's PAUSED work takes it over — that stretch is
  // closed first (below, before the START row). Its worker is named on the closing row, so they must have acknowledged the notice in
  // force (the database's rule; redo-close.ts leaves such a stretch open): else refused in words, nothing written.
  // owr-s5-ov-c3 (C20): ANY team leader of the site, on paused or RUNNING work — another team's basket and running work are warnings
  // passed with a reason (`warnings`, below); a restricted basket outside their need to know stays refused (factory-domain rules).
  const takeOver = action === 'START' ? takeOverAnywayOf({ rows, subject, place, scanSubject, takeOver: work.takeOver }) : null
  const taken = takeOver?.stretch ?? null
  const warnings: CheckResult[] = [...(takeOver?.checks ?? [])]
  if (taken && (taken.workerId === null || !(await hasAcknowledgedNotice(tx, workOrder.siteId, taken.workerId)))) refuseTiming(takeOverNoticeRefusal(place))
  const runsMembers = await readMembers(tx, rows.filter((row) => row.kind === 'START' || row.kind === 'RESUME').map((row) => row.id))

  // One bundle at a time: starting or resuming while another of the subject's runs is refused.
  // owr-s5-ov-c3 (C22): a warning — "B-1 runs: pause it and start this?" — passed with a reason (`warnings`); the running one is then
  // paused first (./switch.ts), below.
  let switchFrom: { readonly entry: Awaited<ReturnType<typeof openWorkOf>>[number]; readonly place: WorkPlace } | null = null
  if (action === 'START' || action === 'RESUME') {
    const running = (await openWorkOf(tx, workOrder.siteId, subject, now)).find((entry) => entry.stretch.open === 'RUNNING' && !(entry.bundleId === locked.bundle.id && entry.workOrderOperationId === operation.id))
    if (running) {
      const [code] = (await tx.bundle.findMany({ where: { id: running.bundleId }, select: { code: true } })).map((row) => row.code)
      const runningOp = (await readOperations(tx, running.workOrderId)).find((entry) => entry.id === running.workOrderOperationId)
      const from: WorkPlace = { bundleCode: code ?? '', operation: runningOp ?? { seq: 0, name: '' } }
      warnings.push(otherRunningCheck(from, scanSubject))
      switchFrom = { entry: running, place: from }
    }
  }

  // PARTIAL: the pieces so far, against the bundle's live garments (a split parent counts its own).
  const pieces = action === 'PARTIAL' ? (input.pieces ?? 0) : 0
  if (action === 'PARTIAL') {
    const tooMany = piecesRefusal(pieces, { earlier: piecesSoFarOf(rows), bundleQuantity: Math.min(flow!.quantity, locked.bundle.quantity), place })
    if (tooMany) refuseTiming(tooMany)
  }

  // PAUSE: an active code of the PAUSE list (MES-088), with a note when the code asks one. owr-s5-10 (lead 14's decision C): no code
  // is the basket page's one-tap Pause (design core.js:574): the server writes NO_REASON_PAUSE, with no note; a code sent is judged
  // exactly as before (a wrong one is still refused).
  const pauseCode = action === 'PAUSE' ? input.reasonCode?.trim() || null : null
  const note = pauseCode === null ? null : input.note?.trim() || null
  if (pauseCode !== null) {
    const wrong = pauseReasonRefusal(pauseCode, await reasonFor(tx, 'PAUSE', pauseCode), note)
    if (wrong) refuseTiming(wrong)
  }

  // The team (MES-094): the crew members asked; a RESUME or PARTIAL with none asked carries the running team on while its
  // people are still in the tablet's crew.
  let members: string[] = []
  // S5 N25: a Start for names one person, never a crew.
  if ((action === 'START' && !onBehalf) || action === 'RESUME' || action === 'PARTIAL') {
    const crew = context.deviceId ? await readOpenCrew(tx, context.deviceId) : null
    const crewIds = crew ? membersIn(crew).map((member) => member.workerId) : []
    let asked = [...(input.memberIds ?? [])]
    if (asked.length === 0 && action !== 'START') {
      const open = openStretchOf(stretchesOf(rows, runsMembers))
      const last = open?.runs.at(-1)
      const before = last ? (runsMembers.get(last.openedBy) ?? []) : []
      asked = before.length > 1 ? before.filter((workerId) => workerId === context.actorId || crewIds.includes(workerId)) : []
      if (asked.length < 2) asked = []
    }
    if (asked.length > 0) {
      const askedOthers = asked.filter((workerId) => workerId !== context.actorId)
      const acked = new Set<string>()
      for (const workerId of new Set([context.actorId, ...asked])) if (scanSubject === 'WORKER' && (await hasAcknowledgedNotice(tx, workOrder.siteId, workerId))) acked.add(workerId)
      const team = teamRefusal({ scanSubject, asked: teamMembers(asked, context.actorId), crew: [...new Set([context.actorId, ...crewIds])], acknowledged: acked })
      if (team) refuseTiming(team)
      members = askedOthers.length > 0 ? teamMembers(asked, context.actorId) : []
    }
  }

  // B-W2b-39's qualification check at the start (MES-024, MES-246): told (WARN) or held (STRICT); a team leader's override
  // lifts a skill hold, never an authorisation.
  let warning: TimingAnswer['qualification'] = null
  let overridden: TimingAnswer['override'] = null
  if (action === 'START' && (!onBehalf || person !== null)) {
    const guard = qualificationGuard(await qualificationCheck(tx, { workerId: person ?? context.actorId, workOrderOperationId: operation.id, stationId }, { names: 'DISPLAY', now }))
    if (guard) {
      const held = qualificationRefusal(guard)
      if (held && !(work.override && guard.overridable)) refuseTiming(held)
      if (held) overridden = { reasonCode: work.override!.reasonCode }
      else warning = { mode: 'WARN', message: guard.message, fix: guard.fix }
      tools.audit({ action: held ? 'production.startQualificationOverridden' : 'production.startQualificationWarned', recordType: 'WorkOrder', recordId: workOrder.id, companyId: workOrder.companyId, siteId: workOrder.siteId, after: { bundleId: locked.bundle.id, operationId: operation.id, mode: guard.mode, findings: guard.findings.map((finding) => finding.code), ...(held ? { leadWorkerId: work.override!.leadWorkerId, reasonCode: work.override!.reasonCode, note: work.override!.note } : {}) } })
    }
  }

  // owr-s5-ov-c3 (C20, C22): the act's warnings, passed with a reason in ONE go (the override kit), after every hard stop above.
  await passChecks(tools, [...warnings, ...(onBehalf?.checks ?? [])], input.override)

  // MES-156: scanning a bundle returns to standard work — the subject's running off-standard block ends first.
  if (action === 'START' || action === 'RESUME') await endRunningBlock(tools, { tenantId: context.tenantId, siteId: workOrder.siteId, subject, at: when, endedBy: 'SCAN' })

  const named = await floorRecordSubjectFor(tx, { siteId: workOrder.siteId, workerId: person, stationId })
  // owr-s5-41: the closing row's id is made BEFORE the START's (UUIDv7: in order), so at the same server time it sorts first.
  const closeId = taken ? newId() : null
  const id = newId()
  // owr-s5-ov-c3 (C22): the subject's other running work paused first ("pause it and start this").
  const switched = switchFrom
    ? await pauseForSwitch(tools, { tenantId: context.tenantId, subject, running: switchFrom.entry, note: switchPauseNote(place), switchedTo: { bundleId: locked.bundle.id, operationId: operation.id, scanId: id }, actId: id, actorId: context.actorId, deviceId: context.deviceId, deviceTime: work.deviceTime })
    : null
  const closed =
    taken && closeId && context.deviceId
      ? await closeForTakeOver(tools, { workOrder, bundleId: locked.bundle.id, operationId: operation.id, taken, stationId: rows.at(-1)?.stationId ?? taken.stationId, closeId, startId: id, leadId: context.actorId, deviceId: context.deviceId, deviceTime: work.deviceTime })
      : null
  const otherKind = action === 'START' && !!input.kindReason?.trim()
  await tx.operationScan.create({
    data: {
      id,
      siteId: workOrder.siteId,
      workOrderId: workOrder.id,
      workOrderOperationId: operation.id,
      bundleId: locked.bundle.id,
      kind: action,
      goodQuantity: pieces,
      pauseReasonCode: action === 'PAUSE' ? (pauseCode ?? NO_REASON_PAUSE) : null,
      reason: action === 'PAUSE' ? note : onBehalf ? reportReason(onBehalf, otherKind ? input.kindReason!.trim() : null) : otherKind ? input.kindReason!.trim() : null,
      workerId: forOther ? actsFor.workerId : named.workerId,
      stationId: forOther ? actsFor.stationId : named.stationId,
      deviceId: context.deviceId,
      clientScanId: input.clientScanId,
      deviceTime: work.deviceTime,
      workedAt: input.workedAt ?? null,
      serverTime: now,
      createdById: (forOther ? actsFor.workerId : named.workerId) ? context.actorId : null,
    },
    select: { id: true },
  })
  if (members.length > 0) {
    const employees = await employeesOf(tx, members)
    await tx.operationScanMember.createMany({ data: members.map((workerId) => ({ id: newId(), siteId: workOrder.siteId, scanId: id, workerId, employeeId: employees.get(workerId) ?? null, createdById: context.actorId })) })
  }
  const row = (await readRow(tx, id))!
  const after = { workOrderId: workOrder.id, bundleId: locked.bundle.id, operationId: operation.id, operationSeq: operation.seq, kind: action, pauseReasonCode: row.pauseReasonCode, pieces, team: members.length, workerId: row.workerId, stationId: row.stationId, clientScanId: row.clientScanId, ...(forOther ? { onBehalf: true } : {}) }
  if (closed && taken) {
    // owr-s5-41: ONE audit row for the take over, on the START: both people (the paused worker, the leader), the basket, the step and
    // the row it closed — in the place of the START's own row. A START's own words (another kind of work) stay in `after`.
    tools.audit({ action: TAKE_OVER_ACTION, recordType: 'OperationScan', recordId: id, companyId: workOrder.companyId, siteId: workOrder.siteId, after: { ...after, ...(row.reason ? { kindReason: row.reason } : {}), takeOver: takeOverAudit({ taken, closed, leadId: context.actorId }) }, reason: TAKE_OVER_REASON })
    tools.emit(timedEvent(workOrder, closed, operation.seq, 0, 'FLOOR'))
    // S5 N26: the leader took the basket over from the worker (it ends that worker's give, when the history has one).
    await trackActs(
      tools,
      [{ act: 'TAKEN_OVER', siteId: workOrder.siteId, workOrderId: workOrder.id, bundleId: locked.bundle.id, operationId: operation.id, toWorkerId: context.actorId, fromWorkerId: taken.workerId, source: { type: 'OperationScan', id }, deviceTime: work.deviceTime }],
      { prefetch: work.track },
    )
  } else if (onBehalf) {
    // S5 N25: ONE audit row naming who it started for and who entered it (the actor), and the history's STARTED_FOR.
    tools.audit({ action: START_FOR_ACTION, recordType: 'OperationScan', recordId: id, companyId: workOrder.companyId, siteId: workOrder.siteId, after: { ...after, onBehalf: true, reasonCode: onBehalf.reasonCode }, ...(row.reason ? { reason: row.reason } : {}) })
    await trackActs(
      tools,
      [{ act: 'STARTED_FOR', siteId: workOrder.siteId, workOrderId: workOrder.id, bundleId: locked.bundle.id, operationId: operation.id, toWorkerId: row.workerId, source: { type: 'OperationScan', id }, reason: onBehalf.reason, deviceTime: work.deviceTime }],
      { prefetch: onBehalf.track },
    )
  } else {
    tools.audit({ action: COMMAND[action], recordType: 'OperationScan', recordId: id, companyId: workOrder.companyId, siteId: workOrder.siteId, after, ...(row.reason ? { reason: row.reason } : {}) })
  }
  tools.emit(timedEvent(workOrder, row, operation.seq, members.length, context.postedBy))
  const allRows = closed ? [...rows, closed, row] : [...rows, row]
  const allMembers = new Map(runsMembers)
  if (members.length > 0) allMembers.set(id, members)
  return {
    scan: timingScanView(row, operation, locked.bundle.code, members.length),
    timing: stateView(allRows, subject, allMembers),
    words: `${switched && switchFrom ? `${pausedWords(switchFrom.place)} ` : ''}${closed && taken ? takeOverWords(place, taken.open === 'RUNNING') : doneWords(action, place, pieces)}`,
    qualification: warning,
    override: overridden,
  }
}
