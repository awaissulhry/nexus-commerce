import { NotFoundError, ValidationError, saidOf } from '@nexus/factory-domain/core/errors'
import type { CheckResult, OverrideInput } from '@nexus/factory-domain/core/overrides'
import { newId } from '@nexus/factory-domain/core/ids'
import { parseInstant, toUtcIso } from '@nexus/factory-domain/core/time'
import { parseScanId, tenantTag } from '@nexus/factory-domain/numbering/scan-id'
import { PRODUCTION_SCAN, PRODUCTION_SCAN_CORRECT } from '@nexus/factory-domain/production/scans/permissions'
import type { ScanReason } from '@nexus/factory-domain/production/scans/reasons'
import {
  CAME_BACK_REASON,
  chargedOperationRefusal,
  clockCheck,
  correctionAskRefusal,
  countStandsRefusal,
  countWaitsRefusal,
  isOpenFor,
  isOwn,
  normaliseDefects,
  notYoursCheck,
  operationFor,
  otherWorkerRefusal,
  reportDecision,
  scansReadyRefusal,
  scrapReasonColumn,
  standingKey,
  standingScans,
  subjectRefusal,
  undoRefusal,
  unknownBundleRefusal,
  unknownScanRefusal,
  clientIdReusedRefusal,
  UNDO_WINDOW_MS,
  type DefectLine,
  type ScanRefusal,
} from '@nexus/factory-domain/production/scans/rules'
import type { ScanSubject } from '@nexus/factory-domain/production/settings/monitoring'
import { command, IdempotencyKeyReusedError, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf, type FloorContext, type OfficeContext } from '../../../core/context'
import { can, type Permission } from '@nexus/factory-domain/core/permissions'
import { passChecks } from '../../../platform/overrides/overrides'
import { inspectionOfReport } from '@nexus/factory-domain/quality/final/lots'
import { serverClock } from '../../../core/time'
import { floorReadinessFor } from '../../../platform/privacy/read'
import { bundleFlowOf } from '../bundles/flow'
import { lockBundleForScan, readBundle, readBundleByCode, type BundleRow } from '../bundles/store'
// W2b B-W2b-41: coupons per operation (MES-067).
import { couponForScan } from '../bundles/coupons'
import { newCountCall } from '../calls/new-count'
import { floorRecordSubjectFor, hasAcknowledgedNotice, scanSubjectFor } from '../settings/subject'
// W2b B-W2b-29: a bundle scanned ends the running off-standard block (MES-156).
import { cameBackCounts, newCountNote } from '@nexus/factory-domain/production/baskets/garments'
import { believedTime } from '@nexus/factory-domain/production/offstandard/rules'
import { endRunningBlock } from '../offstandard/writes'
import { startOnFirstWork } from '../work-orders/moves'
import { stationBlock } from '../../plant/checks'
import { basketHoldsOnScan } from '../../quality/holds/checks'
import { checkStopsParting, releasedBaskets } from '../../quality/final/basket-check'
// owr-s5-c15-fold (BLOCKS.md C12, C13, C19): an act of work on a passed basket declares the pass (the override kit).
import { newCountWaits } from '../baskets/new-count-waits'
import { declarePasses } from '../baskets/pass-declare'
import { firstPieceAt } from '../terminal/first-piece'
import { floorOf, mayScan, officeOf, ScanRefusedError, refuse, systemView } from './access'
import { workedAtOfSend } from './worked-at'
import { insertCorrectionRequest, readCorrectionRequests, type CorrectionRequest } from './corrections-store'
import { readDefects, writeDefects } from './defects-store'
import { readReasons } from './reasons-store'
import { discardRefusal, readRefusals, recordRefusal, resolveRefusals, type RefusedAction } from './refusals-store'
import {
  deviceStationOf,
  latestOnDevice,
  lockBundleScans,
  readBundleScans,
  readHeader,
  readOperations,
  readScan,
  readScanByClient,
  readStations,
  scanWorkOrderLock,
  siteTimeZone,
  workStationOf,
  type OperationRow,
  type ScanHeader,
  type ScanRow,
} from './store'
// B-W2b-46 hook (modules/production/guards): the site's checks before a scan counts, the override, the lots at the operation.
import { guardReportInCommand, recordGuardsInCommand, type ComponentInput, type VerifiedOverride } from './hooks/guards'
// B-W2b-53 hook: scrap above the site's limit waits for the team leader (the answer's words).
import { scrapWaitsInCommand, type ScrapWaits } from './hooks/scrap-limit'
// B-W2b-40 hook (modules/production/terminal; MES-094): a report that ends a team's stretch names the team.
import { timingAfterReportInCommand, timingAfterUndoInCommand } from './hooks/timing'
// B-W2b-47 hooks: a report entered on someone's behalf (MES-099), Finish held by the operation's steps (MES-102).
import { isHandEntry, undoViewer } from '@nexus/factory-domain/production/onbehalf/rules'
import { PRODUCTION_SCAN_BEHALF } from '@nexus/factory-domain/production/onbehalf/permissions'
import { checklistHoldInCommand } from './hooks/checklist'
import { onBehalfRecordedInCommand, reportReason, trackDoneFor, trackDoneUndone, type OnBehalf } from './hooks/onbehalf'
// S5 N25: the newest row of the basket at the step (its timing too) ends the office's Undo of a Done for.
import { readOperationRows } from '../terminal/store'
// S5 N26: an entry on behalf is a hand act of the office's history (DONE_FOR).
import { prefetchTrack, type TrackPrefetch } from '../history/track'
// owb-fl2 (S5): the basket's own route and place in the report, and the second Done (a FORWARD move, no second scan).
import { basketInCommand, isSecondDone, secondDone, type MovedOn } from '../baskets/second-done'
import { readEdits } from '../baskets/store'
import { basketRoute } from '@nexus/factory-domain/production/baskets/route'
import { passStepOf } from '@nexus/factory-domain/quality/final/tiles'
import { undoReleaseInsteadRefusal } from '@nexus/factory-domain/quality/release/basket'

/**
 * The floor's scans (B-W1-42; MES-069, MES-090, MES-095, MES-096, MES-308; PLAN §4.7 stage 12-scans, risk 17; A1 §3.8;
 * A2 SCR-090; design floor.operation, floor.sync): report a bundle at an operation, undo one's own last report, ask a
 * correction of an older own report, online one at a time or as the offline queue's batch in device order. Each action
 * is ONE command() on the floor (production.scan, its own site) in the lock order of store.ts, judged by
 * factory-domain production/scans/rules; the …_production_guards trigger stays the last word.
 *
 * Offline (A1 §3.8): every action carries the device's id for it (`clientScanId`, unique per device) and its time on the
 * device (`occurredAt`, kept as deviceTime beside the server's time). The command's idempotency key is
 * `<deviceId>.<clientScanId>`, so a resend answers from the receipt, and the scan's unique key (tenant, device, client
 * scan id) answers a resend after the receipt is gone: either way `duplicate` with the scan recorded first, never a
 * second row. The same id for another action is refused (CLIENT_ID_REUSED). A batch is judged item by item in the order
 * sent (the queue's FIFO is the device's order): each is accepted, a duplicate, or refused with a code, its words, ONE
 * fix and whether it may pass when sent again; every refused item is kept (refusals-store.ts) for the device's queue
 * and the office's refused scans (SCR-023 data), until it is discarded or the same id is accepted later.
 *
 * Gates: a report waits for the site's floor to be ready (platform/privacy floorReadinessFor, read as the tenant's
 * system caller: FLOOR_NOT_READY in the gate's words); who a scan names is the site's floor rules' (production/settings
 * subject.ts: the signed-in worker who acknowledged the notice in force, or only the device's station). The undo and the
 * ask are not held by the readiness gate (they take a record back or ask a person to), but the ask names its asker by the
 * same rules. The first accepted report of a RELEASED work order starts it (work-orders startOnFirstWork, as the
 * tenant's system caller, after the commit; a failure there is retried by the next scan).
 */

export interface DefectInput {
  readonly reason: string
  readonly quantity: number
  /** B-W2b-99 (MES-127): the operation of the same work order it is charged to. */
  readonly causedAtOperationId?: string | null | undefined
}

export interface ReportInput {
  readonly clientScanId: string
  /** The scanned ticket's code, or the bundle's id: exactly one. */
  readonly code?: string | undefined
  readonly bundleId?: string | undefined
  /** The operation; absent: the one this station does next for the bundle. */
  readonly workOrderOperationId?: string | undefined
  readonly good: number
  readonly scrap?: readonly DefectInput[] | undefined
  readonly rework?: readonly DefectInput[] | undefined
  /** Why a station reports an operation of another kind of work. */
  readonly kindReason?: string | undefined
  /** When it happened, by the device's clock. */
  readonly occurredAt?: string | undefined
  /** From the queue: when it was done, by the server's clock (./worked-at). Never the caller's own word, and not part of "the same request". */
  readonly workedAt?: Date | null | undefined
  /** B-W2b-46 (MES-114): the lots scanned at the operation, each with the garments it traces. */
  readonly components?: readonly ComponentInput[] | undefined
  /** B-W2b-46: a team leader's verified override of the held checks (POST /production/guards/override; never a PIN). */
  readonly override?: VerifiedOverride | undefined
  /** B-W2b-47: the team leader enters it for this person or station (POST /production/on-behalf/report; checked there). */
  readonly onBehalf?: OnBehalf | undefined
  /** S5 N25 (G8): with `onBehalf` — another team's basket or person (dispatch/own-team.ts), passed with a reason (the override kit). Not part of "the same request". */
  readonly ownTeam?: { readonly checks: readonly CheckResult[]; readonly override?: OverrideInput | undefined } | undefined
  /** With `onBehalf`: the kit's reason of the entry, for the packing points nobody ticked (hooks/checklist.ts). Not part of "the same request". */
  readonly handOverride?: OverrideInput | undefined
}

export interface UndoInput {
  readonly clientScanId: string
  /** The report to undo: its id, or the client scan id this device sent it under (an offline queue knows only that). */
  readonly scanId?: string | undefined
  readonly undoesClientScanId?: string | undefined
  readonly occurredAt?: string | undefined
}

export interface AskInput {
  readonly clientScanId: string
  /** The report to correct: its id, or the client scan id this device sent it under. */
  readonly scanId?: string | undefined
  readonly targetClientScanId?: string | undefined
  readonly good: number
  readonly scrap?: readonly DefectInput[] | undefined
  readonly rework?: readonly DefectInput[] | undefined
  readonly reason: string
  readonly occurredAt?: string | undefined
  /** owr-s5-ov-c3 (C37): online only — NOT_YOURS passed with a reason (a team leader asks for the person who took the report). */
  readonly override?: OverrideInput | undefined
}

export type BatchItem =
  | ({ readonly action: 'REPORT'; readonly workerId?: string | undefined } & ReportInput)
  | ({ readonly action: 'UNDO'; readonly workerId?: string | undefined } & UndoInput)
  | ({ readonly action: 'ASK_CORRECTION'; readonly workerId?: string | undefined } & AskInput)

const UNDO_NOTE = 'Undone on the floor right after the report.'
/** S5 N25: the UNDO row's words when the office takes back a Done for it entered (undoFromOffice). */
const OFFICE_UNDO_NOTE = 'Undone in the office right after it was entered.'

const at = (value: Date | null) => (value ? toUtcIso(value) : null)
const deviceTimeOf = (occurredAt: string | undefined) => (occurredAt ? parseInstant(occurredAt) : null)
// owb-fl-lm16: the office has no device; its own send id is unique per office send (`office.<id>`), the command's receipt answers a resend.
const keyOf = (sender: { readonly deviceId: string | null }, clientScanId: string) => `${sender.deviceId ?? 'office'}.${clientScanId}`

// ---- views ----------------------------------------------------------------------------------------------------------------------

export interface ScanView {
  readonly id: string
  readonly kind: 'REPORT' | 'UNDO' | 'CORRECTION'
  readonly workOrderId: string
  readonly bundleId: string
  readonly bundleCode: string
  readonly operation: { readonly id: string; readonly seq: number; readonly code: string; readonly name: string }
  readonly correctsId: string | null
  readonly goodQuantity: number
  readonly scrapQuantity: number
  readonly reworkQuantity: number
  readonly defects: DefectLine[]
  readonly reason: string | null
  readonly stationId: string | null
  readonly deviceId: string | null
  readonly clientScanId: string
  readonly deviceTime: string | null
  readonly serverTime: string
  /** A REPORT: the last moment its undo is taken on the floor (or the next scan on the device, whichever first). */
  readonly undoUntil: string | null
  /** B-W2b-10: an outside operation's REPORT names the subcontract receipt line that brought the bundle back. */
  readonly subcontractReceiptLineId: string | null
  /** B-W2b-53: a floor REPORT whose scrap is above the site's limit (the answer when it was taken; null: no approval needed). */
  readonly scrapWaits?: ScrapWaits | null
}

export function scanView(scan: ScanRow, operations: readonly OperationRow[], bundleCode: string, defects: readonly DefectLine[]): ScanView {
  const operation = operations.find((row) => row.id === scan.workOrderOperationId)
  return {
    id: scan.id,
    kind: scan.kind,
    workOrderId: scan.workOrderId,
    bundleId: scan.bundleId,
    bundleCode,
    operation: { id: scan.workOrderOperationId, seq: operation?.seq ?? 0, code: operation?.code ?? '', name: operation?.name ?? '' },
    correctsId: scan.correctsId,
    goodQuantity: scan.goodQuantity,
    scrapQuantity: scan.scrapQuantity,
    reworkQuantity: scan.reworkQuantity,
    defects: [...defects],
    reason: scan.reason,
    stationId: scan.stationId,
    deviceId: scan.deviceId,
    clientScanId: scan.clientScanId,
    deviceTime: at(scan.deviceTime),
    serverTime: toUtcIso(scan.serverTime),
    undoUntil: scan.kind === 'REPORT' && scan.deviceId ? toUtcIso(new Date(scan.serverTime.getTime() + UNDO_WINDOW_MS)) : null,
    subcontractReceiptLineId: scan.subcontractReceiptLineId ?? null,
  }
}

export function requestView(request: CorrectionRequest) {
  return {
    id: request.id,
    status: request.status,
    workOrderId: request.workOrderId,
    bundleId: request.bundleId,
    workOrderOperationId: request.workOrderOperationId,
    scanId: request.scanId,
    goodQuantity: request.goodQuantity,
    scrapQuantity: request.scrapQuantity,
    reworkQuantity: request.reworkQuantity,
    defects: request.defects.map((line) => ({ ...line })),
    reason: request.reason,
    stationId: request.stationId,
    deviceId: request.deviceId,
    // owr-s5-ov-c3b (C37): an office ask has no device.
    askedOn: (request.deviceId === null ? 'OFFICE' : 'FLOOR') as 'FLOOR' | 'OFFICE',
    clientRequestId: request.clientRequestId,
    deviceTime: request.deviceTime,
    serverTime: request.serverTime,
    decidedAt: request.decidedAt,
    decisionNote: request.decisionNote,
    correctionScanId: request.correctionScanId,
  }
}
export type RequestView = ReturnType<typeof requestView>

// ---- outcomes ------------------------------------------------------------------------------------------------------------------

export type Outcome =
  | { readonly status: 'accepted' | 'duplicate'; readonly scan: ScanView; readonly request?: undefined; readonly refusal?: undefined; readonly moved?: undefined }
  // owb-fl2: a second Done moved the basket on (a FORWARD move): no scan.
  | { readonly status: 'accepted' | 'duplicate'; readonly moved: MovedOn; readonly scan?: undefined; readonly request?: undefined; readonly refusal?: undefined }
  | { readonly status: 'accepted' | 'duplicate'; readonly request: RequestView; readonly scan?: undefined; readonly refusal?: undefined; readonly moved?: undefined }
  | { readonly status: 'refused'; readonly refusal: ScanRefusal; readonly scan?: undefined; readonly request?: undefined; readonly moved?: undefined }

const refused = (refusal: ScanRefusal): Outcome => ({ status: 'refused', refusal })

/** Online, a missing bundle or scan is a 404 (and a bad label a 400); in a batch it is a refusal kept for the queue. */
type Mode = 'online' | 'batch'

/**
 * owb-fl-lm16 (S5; LF look/S5.md row 30; P/lines.js chainSelBar; lead 88's yes of 2026-11-29): who sends a REPORT. A floor device
 * (its own session: its site, its device, its signed-in worker; production.scan), or the office counting at a chain's cell on
 * someone's behalf (modules/production/chains; always with `onBehalf`): the chain's site, no device (the command's key
 * `office.<send id>`; the row keeps the send id as its client scan id), the office person as who entered it, production.scan.behalf,
 * the scan's event posted by the OFFICE. Everything else of the report is the same code. S5 N25: the Undo of a Done for the office
 * entered is the floor's undo with this sender too (undoFromOffice). The ask and the batch stay the floor's.
 */
export interface Sender {
  /** Who reaches the work order (mayScan): the floor's context (its own site only), or the office's (within its grants). */
  readonly reach: FloorContext | OfficeContext
  readonly tenantId: string
  readonly actorId: string
  readonly siteId: string
  /** null: the office. */
  readonly deviceId: string | null
  readonly right: Permission
  readonly postedBy: 'FLOOR' | 'OFFICE'
}

export const floorSender = (context: FloorContext): Sender => ({ reach: context, tenantId: context.tenantId, actorId: context.actorId, siteId: context.siteId, deviceId: context.deviceId, right: PRODUCTION_SCAN, postedBy: 'FLOOR' })

export const officeSender = (context: OfficeContext, siteId: string): Sender => ({ reach: context, tenantId: context.tenantId, actorId: context.actorId, siteId, deviceId: null, right: PRODUCTION_SCAN_BEHALF, postedBy: 'OFFICE' })

/** What one request reads once for all its reports: the device's station, the site's rules, the reasons, the gate. */
interface ReportSession {
  readonly sender: Sender
  readonly mode: Mode
  stationId?: string | null
  subject?: ScanSubject
  reasons?: ScanReason[]
  ready?: ScanRefusal | null
  timeZone?: string
}

/** A floor request: its reports, undos, asks and the batch. */
interface Session extends ReportSession {
  readonly context: FloorContext
}

function sessionOf(caller: CommandCaller, mode: Mode): Session {
  const context = floorOf(caller)
  return { context, sender: floorSender(context), mode }
}

async function stationOf(caller: CommandCaller, session: ReportSession): Promise<string | null> {
  const deviceId = session.sender.deviceId
  if (session.stationId === undefined) session.stationId = deviceId ? await caller.withClient((client) => workStationOf(client, deviceId)) : null
  return session.stationId
}

async function subjectOf(caller: CommandCaller, session: ReportSession): Promise<ScanSubject> {
  if (session.subject === undefined) session.subject = await caller.withClient((client) => scanSubjectFor(client, session.sender.siteId))
  return session.subject
}

async function reasonsOf(caller: CommandCaller, session: ReportSession): Promise<ScanReason[]> {
  if (session.reasons === undefined) session.reasons = await caller.withClient((client) => readReasons(client))
  return session.reasons
}

/** The site's floor is ready (B-W1-36, B-W1-37), or the refusal in the gate's words; read once as the tenant's system caller. */
async function readyOf(caller: CommandCaller, session: ReportSession): Promise<ScanRefusal | null> {
  if (session.ready === undefined) session.ready = scansReadyRefusal(await systemView(caller).withClient((client) => floorReadinessFor(client, session.sender.siteId, serverClock.now())))
  return session.ready
}

const linesOf = (input: { readonly scrap?: readonly DefectInput[] | undefined; readonly rework?: readonly DefectInput[] | undefined }): DefectLine[] => [
  ...(input.scrap ?? []).map((line) => ({ kind: 'SCRAP' as const, reason: line.reason, quantity: line.quantity, ...(line.causedAtOperationId ? { causedAtOperationId: line.causedAtOperationId } : {}) })),
  ...(input.rework ?? []).map((line) => ({ kind: 'REWORK' as const, reason: line.reason, quantity: line.quantity, ...(line.causedAtOperationId ? { causedAtOperationId: line.causedAtOperationId } : {}) })),
]

/** The bundle a report names (its ticket's code, current or replaced, or its id) at the device's site. */
async function resolveBundle(caller: CommandCaller, session: ReportSession, input: Pick<ReportInput, 'code' | 'bundleId'>): Promise<{ readonly bundle: BundleRow; readonly scanned: string } | (ScanRefusal & { readonly label: boolean })> {
  const context = session.sender
  let scanned: string | null = null
  const bundle = await caller.withClient(async (client) => {
    if (input.code !== undefined) {
      const typed = input.code.trim().toUpperCase()
      const scan = parseScanId(typed, { tenantTag: tenantTag(context.tenantId), types: ['BUNDLE'] })
      if (!scan.ok && scan.problem !== 'format') return scan.message
      scanned = scan.ok ? scan.text : typed
      return readBundleByCode(client, scanned)
    }
    return input.bundleId !== undefined ? readBundle(client, input.bundleId) : null
  })
  // Another kind of label or another factory's: the label is wrong (online a 400); no such bundle here: not found.
  if (typeof bundle === 'string') return { ...unknownBundleRefusal(bundle), label: true }
  if (!bundle || bundle.siteId !== context.siteId) return { ...unknownBundleRefusal(), label: false }
  return { bundle, scanned: scanned ?? bundle.code }
}

/** The work order of a bundle or scan, reachable by the device (else null). */
async function workOrderOf(caller: CommandCaller, session: ReportSession, workOrderId: string): Promise<ScanHeader | null> {
  const workOrder = await caller.withClient((client) => readHeader(client, workOrderId))
  return workOrder && mayScan(session.sender.reach, session.sender.right, workOrder) ? workOrder : null
}

/** Runs one action's command; a rule's refusal, a resent id and a race with a resend become outcomes. */
async function judged(work: () => Promise<Outcome>, raced: () => Promise<Outcome | null>, clientScanId: string): Promise<Outcome> {
  try {
    return await work()
  } catch (error) {
    if (error instanceof ScanRefusedError) return refused(error.refusal)
    if (error instanceof IdempotencyKeyReusedError) return refused(clientIdReusedRefusal(clientScanId))
    // The same action sent twice at once (the unique key refused the second): the first one's record is the answer.
    const first = await raced().catch(() => null)
    if (first) return first
    throw error
  }
}

/** The first report of a released work order starts it (as the tenant's system caller; the next scan retries a failure). */
export async function startsWorkOrder(caller: CommandCaller, workOrder: ScanHeader, scanId: string): Promise<void> {
  if (workOrder.status !== 'RELEASED') return
  try {
    await startOnFirstWork(systemView(caller), workOrder.id, { what: `the scan ${scanId}` })
  } catch {
    // The scan stands; the work order stays RELEASED until the next scan starts it (or the office does).
  }
}

/**
 * W2a B-W2a-26 hook (modules/quality/holds/checks.ts): a scan of a bundle on hold, or of a work order on hold, is refused
 * with the hold's reason before the database's triggers would (MES-008: "floor devices refuse to start it and show the
 * reason"); not final: it passes once quality releases the hold. owr-s5-ov-c1 (C15): a REPORT and new work only — an UNDO and an
 * approved CORRECTION pass a hold (they mend a count), so neither calls it.
 */
export async function refuseIfHeld(tools: CommandTools, bundleId: string, workOrderId: string): Promise<{ readonly holdPassed: boolean }> {
  const holds = await basketHoldsOnScan(tools.tx, tools.context, { bundleId, workOrderId })
  if (holds.refusal) refuse({ code: 'ON_HOLD', message: holds.refusal.message, fix: holds.refusal.fix, final: false })
  // owr-s5-c15-fold (C12, C13): every standing hold is passed for this basket (factory-db HoldPass): the act declares the passes (its
  // audit rows carry `overridden` with the pass's reason; the database's hold rules ask the same codes), and a work order ON_HOLD
  // whose every hold is passed takes the basket's work (`holdPassed`).
  await declarePasses(tools, holds.covering)
  return { holdPassed: holds.workOrderPassed }
}

// ---- report ----------------------------------------------------------------------------------------------------------------------

async function reportedBefore(caller: CommandCaller, session: ReportSession, input: ReportInput): Promise<Outcome | null> {
  const found = await caller.withClient(async (client) => {
    const scan = await readScanByClient(client, session.sender.deviceId, input.clientScanId)
    if (!scan) return null
    const bundle = await readBundle(client, scan.bundleId)
    return { scan, bundle, operations: await readOperations(client, scan.workOrderId) }
  })
  if (!found) return null
  // W2b B-W2b-41: a resent coupon's code names its bundle too (bundles/store.ts readBundleByCode reads coupons).
  const resent = input.code?.trim().toUpperCase() ?? ''
  const sameBundle =
    input.bundleId !== undefined
      ? input.bundleId === found.scan.bundleId
      : !!found.bundle && (resent === found.bundle.code || found.bundle.replacedCodes.includes(resent) || (await caller.withClient((client) => readBundleByCode(client, resent)))?.id === found.bundle.id)
  if (found.scan.kind !== 'REPORT' || !sameBundle || (input.workOrderOperationId !== undefined && input.workOrderOperationId !== found.scan.workOrderOperationId)) {
    return refused(clientIdReusedRefusal(input.clientScanId))
  }
  const defects = (await caller.withClient((client) => readDefects(client, [found.scan.id]))).get(found.scan.id) ?? []
  return { status: 'duplicate', scan: scanView(found.scan, found.operations, found.bundle?.code ?? '', defects) }
}

async function report(caller: CommandCaller, session: ReportSession, input: ReportInput): Promise<Outcome> {
  const context = session.sender
  const before = await reportedBefore(caller, session, input)
  if (before) return before
  const resolved = await resolveBundle(caller, session, input)
  if (!('bundle' in resolved)) {
    const { label, ...refusal } = resolved
    if (session.mode === 'online') throw label ? new ValidationError(refusal.message, [{ path: 'body/code', ...saidOf(refusal) }]) : new NotFoundError(refusal.message, saidOf(refusal).words?.it)
    return refused(refusal)
  }
  const { bundle, scanned } = resolved
  const workOrder = await workOrderOf(caller, session, bundle.workOrderId)
  if (!workOrder) {
    if (session.mode === 'online') throw new NotFoundError(unknownBundleRefusal().message)
    return refused(unknownBundleRefusal())
  }
  const ready = await readyOf(caller, session)
  if (ready) return refused(ready)
  const normal = normaliseDefects(linesOf(input), await reasonsOf(caller, session))
  if (!normal.ok) return refused(normal.refusal)
  const counts = { good: input.good, scrap: normal.scrap, rework: normal.rework }
  const deviceTime = deviceTimeOf(input.occurredAt)
  // B-W2b-47 hook: an entry on behalf happened at the station picked, not at the team leader's tablet.
  const stationId = input.onBehalf ? input.onBehalf.stationId : await stationOf(caller, session)
  const timeZone = session.timeZone ?? (session.timeZone = await caller.withClient((client) => siteTimeZone(client, context.siteId)))
  // S5 N26: an entry on behalf writes its history row; what the floor role cannot read of it is read now (history/track.ts).
  const track = input.onBehalf ? await prefetchTrack(caller, { workOrderIds: [bundle.workOrderId], bundleIds: [bundle.id] }) : undefined
  const { ownTeam: _checked, handOverride: _reason, workedAt: _done, ...same } = input
  // Something is bad: if the basket came back, its count is asked anew and the team leader called to it in the same command.
  const callToCount = counts.scrap + counts.rework > 0 && !input.onBehalf && context.deviceId !== null ? await callToNewCount(caller, session, bundle, { clientScanId: input.clientScanId, workerId: context.actorId }) : null

  const outcome = await judged(
    async () => {
      const { result, replayed } = await command(
        caller,
        {
          name: 'production.reportScan',
          idempotencyKey: keyOf(context, input.clientScanId),
          input: { ...same, bundleId: bundle.id, lines: normal.lines },
          ...(deviceTime ? { deviceTime } : {}),
        },
        (tools) => reportInCommand(tools, { sender: context, bundle, scanned, input, lines: normal.lines, counts, deviceTime, stationId, timeZone, track, callToCount }),
      )
      if ('asked' in result) return { status: replayed ? 'duplicate' : 'accepted', request: result.asked } as Outcome
      // owb-fl2: a second Done answers the move, not a scan.
      if ('moved' in result) return { status: replayed ? 'duplicate' : 'accepted', moved: result } as Outcome
      return { status: replayed ? 'duplicate' : 'accepted', scan: result } as Outcome
    },
    () => reportedBefore(caller, session, input),
    input.clientScanId,
  )
  if (outcome.status === 'accepted' && outcome.scan) await startsWorkOrder(caller, workOrder, outcome.scan.id)
  return outcome
}

/** The call to a basket's new count, ready for the command that asks it: the reasons in English and in the language of who counted. */
async function callToNewCount(caller: CommandCaller, session: ReportSession, bundle: Pick<BundleRow, 'id' | 'workOrderId'>, sent: { readonly clientScanId: string; readonly workerId: string }): Promise<ReportWork['callToCount']> {
  const raise = await newCountCall(caller, bundle)
  if (!raise) return null
  const reasons = await reasonsOf(caller, session)
  const reader = await caller.withClient((client) => client.worker.findUnique({ where: { id: sent.workerId }, select: { locale: true } }))
  const labelsOf = (line: DefectLine): string[] => {
    const reason = reasons.find((entry) => entry.kind === line.kind && entry.code === line.reason)
    if (!reason) return [line.reason]
    const own = reader?.locale === 'it' ? reason.label.it : reader?.locale ? reason.labelI18n?.[reader.locale] : undefined
    return [reason.label.en, ...(own ? [own] : [])]
  }
  return (tools, good, found) => raise(tools, { clientEventId: `${sent.clientScanId}.call`, note: newCountNote({ good }, found, labelsOf) })
}

export interface ReportWork {
  /** owb-fl-lm16: who sends it (the floor device, or the office on someone's behalf): the session's sender. */
  readonly sender: Sender
  readonly bundle: BundleRow
  readonly scanned: string
  readonly input: ReportInput
  readonly lines: DefectLine[]
  readonly counts: { readonly good: number; readonly scrap: number; readonly rework: number }
  readonly deviceTime: Date | null
  readonly stationId: string | null
  readonly timeZone: string
  /** S5 N26: an entry on behalf — the history's prefetch (history/track.ts prefetchTrack; none in the office). */
  readonly track: TrackPrefetch | undefined
  /**
   * The office person checked the basket at the quality step themselves (baskets/check-once.ts): the report names no worker, station or
   * device, and the office person as who entered it — nobody on the floor did this step. At an INSPECTION operation only (the database's
   * factory_production_office_check says the same).
   */
  readonly officeCheck?: boolean | undefined
  /** The final inspection of its lot passed and writes this Done (baskets/passed-lot.ts). */
  readonly inspected?: boolean | undefined
  /** Calls the team leader to the new count of a basket that came back (calls/new-count.ts); null: this site has no such call. */
  readonly callToCount?: ((tools: CommandTools, good: number, found: readonly DefectLine[]) => Promise<void>) | null | undefined
}

/** The report INSIDE its command: the locks, the facts read again, the rules, the row, its lines, audits and event. */
/** The Done of a basket that came back, with garments found bad: the ask to correct the count that stands. */
export interface CountAsked {
  readonly asked: RequestView
}

export async function reportInCommand(tools: CommandTools, work: ReportWork): Promise<ScanView | MovedOn | CountAsked> {
  // owb-fl-lm16: the session's sender (a floor device's own context, or the office's on someone's behalf).
  const context = work.sender
  const { tx } = tools
  await scanWorkOrderLock(tx, context.tenantId, work.bundle.workOrderId)
  const locked = await lockBundleForScan(tx, work.bundle.id, work.scanned)
  if (!locked) throw new NotFoundError(unknownBundleRefusal().message)
  await lockBundleScans(tx, context.tenantId, locked.bundle.siteId, locked.bundle.id)
  const { holdPassed } = await refuseIfHeld(tools, locked.bundle.id, locked.bundle.workOrderId)
  // W2a B-W2a-35b hook (plant/checks.ts, Owner answer H1): a station whose machines are all do-not-use takes no report; not final: it passes once one of them may be used again (a technician signed it safe).
  const unsafe = await stationBlock(tx, work.stationId, context.deviceId ? await deviceStationOf(tx, context.deviceId) : null)
  if (unsafe) refuse({ code: 'MACHINE_UNSAFE', message: unsafe.message, fix: unsafe.fix, final: false })
  const workOrder = (await readHeader(tx, locked.bundle.workOrderId))!
  const operations = await readOperations(tx, workOrder.id)
  const scans = await readBundleScans(tx, locked.bundle.id)
  const standing = standingScans(scans)
  const stations = await readStations(tx, [work.stationId, ...scans.map((scan) => scan.stationId)])
  const station = work.stationId ? (stations.get(work.stationId) ?? null) : null
  const scanSubject = await scanSubjectFor(tx, workOrder.siteId)
  // B-W2b-47 hook (hooks/onbehalf.ts): who the report names, the person a team leader enters it for, else the signed-in worker.
  const onBehalf = work.input.onBehalf
  const person = work.officeCheck ? null : onBehalf ? onBehalf.workerId : context.actorId
  const acknowledged = scanSubject === 'WORKER' && person ? await hasAcknowledgedNotice(tx, workOrder.siteId, person) : false
  const notNamed = work.officeCheck ? null : subjectRefusal({ scanSubject, workerId: person, acknowledged, stationId: work.stationId })
  if (notNamed) refuse(notNamed)
  // W2a B-W2a-13 hook (bundles/flow.ts): a split bundle's live garments, a child's place in the flow, rework back in it.
  const flow = await bundleFlowOf(tx, locked.bundle, operations, standing)
  if (flow.refusal) refuse(flow.refusal)
  // W2b B-W2b-41 hook (bundles/coupons.ts couponForScan; MES-067): a scanned coupon reports its own operation; an old or
  // voided coupon, or a coupon of another operation than the one named, is refused.
  const coupon = await couponForScan(tx, locked.bundle.id, work.scanned, work.input.workOrderOperationId ?? null)
  if (coupon && !coupon.ok) refuse({ code: coupon.code, message: coupon.message, fix: coupon.fix, final: true })
  // owb-fl2 (S5; factory-domain production/baskets): the basket's OWN route (its route edits) and place (its hand moves). With no
  // edit and no move these are the operations array itself and today's answers: every rule below reads the route. A phone (no
  // station) at a basket placed by a hand move reports at that step.
  const basket = await basketInCommand(tx, locked.bundle.id, operations, flow.standing)
  const movedHere = basket.place.how === 'MOVE' ? basket.place.operationId : null
  const named = work.input.workOrderOperationId ?? (coupon?.ok ? coupon.operationId : null) ?? (station === null ? movedHere : null)
  const bundleFacts = { code: locked.bundle.code, quantity: flow.quantity, status: locked.bundle.status, replacedCodes: locked.bundle.replacedCodes }
  // The second Done (where today's rule would refuse ALREADY_REPORTED): the step's report is older than the hand move that put
  // the basket back here → a FORWARD move to the next step of its route; no second scan, no pay, no cost (both triggers stay).
  const doneAt = named ?? (station ? ((found) => (found.ok ? found.operation.id : null))(operationFor({ operations: basket.route, station: { code: station.code, kind: station.kind }, standing: flow.standing, bundleId: locked.bundle.id, bundle: bundleFacts })) : null)
  // A new count of this basket waits for the team leader: it leaves the step with the answer, by no Done of this step or of another.
  const waiting = await newCountWaits(tx, standing)
  if (waiting && waiting.workOrderOperationId === basket.place.operationId) refuse(countWaitsRefusal(locked.bundle.code))
  if (isOpenFor(workOrder.status, holdPassed) && locked.refusal === null && isSecondDone(basket, flow.standing, locked.bundle.id, doneAt)) {
    // The second Done writes no count: a garment found bad now would be lost with it. It becomes an ask to correct the count that stands, and the
    // basket waits here for the yes; the corrected count is newer than the move back, so it moves the basket on by itself.
    const counted = standing.get(standingKey(locked.bundle.id, doneAt!)) ?? null
    const bad = work.counts.scrap + work.counts.rework > 0
    // Another ask of the same count (the first round's, the office's) holds only a second ask of it.
    if (bad && counted && (await readCorrectionRequests(tx, { scanIds: [counted.id], status: 'PENDING' })).length > 0) refuse(countWaitsRefusal(locked.bundle.code))
    if (bad) {
      if (!counted || onBehalf || context.deviceId === null) return refuse(countStandsRefusal(locked.bundle.code))
      // Behind the final check no count gets worse: the release is taken back first (as at the first Done), or nobody could say yes.
      const checked = await checkStopsParting(tx, { id: locked.bundle.id, code: locked.bundle.code, workOrderId: workOrder.id })
      if (checked) return refuse(checked)
      const found = cameBackCounts({ basket: locked.bundle, route: basket.route, stepId: doneAt!, flow, standing: counted, standingLines: (await readDefects(tx, [counted.id])).get(counted.id) ?? [], found: work.lines })
      const counts = { good: found.good, scrap: found.scrap, rework: found.rework }
      const no = correctionAskRefusal({ workOrder, bundle: { code: locked.bundle.code, quantity: flow.quantity }, standing: flow.standing, target: counted, operations, scans, counts, lines: found.lines, targetLines: [], viewer: { scanSubject, workerId: person, stationId: work.stationId }, pending: false, forOther: true, guarded: true })
      if (no) refuse(no)
      await work.callToCount?.(tools, found.left, work.lines)
      return { asked: await writeAsk(tools, { workOrder, target: counted, counts, lines: found.lines, reason: CAME_BACK_REASON, askedById: scanSubject === 'WORKER' ? context.actorId : null, stationId: work.stationId, deviceId: context.deviceId, clientRequestId: work.input.clientScanId, deviceTime: work.deviceTime, note: { cameBack: true } }) }
    }
    // owb-fl-lm16: the office's move names the person it counts for (the floor's, as before, its signed-in worker).
    // Its steps are asked as at the first Done: at packing the hang tag, the paper for the user and the bag of a basket that came again.
    await checklistHoldInCommand(tools, { bundleId: locked.bundle.id, bundleCode: locked.bundle.code, operationId: doneAt!, workOrder, route: basket.route, moves: basket.moves, hand: onBehalf ? { override: work.input.handOverride } : null, good: work.counts.good, inspected: work.inspected })
    if (work.input.ownTeam) await passChecks(tools, work.input.ownTeam.checks, work.input.ownTeam.override) // S5 N25 (G8)
    const moved = await secondDone(tools, { by: { workerId: context.deviceId === null ? (onBehalf?.workerId ?? null) : context.actorId, deviceId: context.deviceId, userId: work.officeCheck ? context.actorId : null }, workOrder, bundleId: locked.bundle.id, bundleCode: locked.bundle.code, basket, from: doneAt!, stationId: work.stationId, clientScanId: work.input.clientScanId, deviceTime: work.deviceTime })
    // S5 N26: a second Done entered for a person is a hand act: DONE_FOR, its source the move it wrote.
    if (onBehalf) {
      const move = await tx.basketMove.findFirst({ where: { groupId: moved.groupId, bundleId: locked.bundle.id }, select: { id: true } })
      await trackDoneFor(tools, onBehalf, { siteId: workOrder.siteId, workOrderId: workOrder.id, bundleId: locked.bundle.id, operationId: doneAt!, source: { type: 'BasketMove', id: move!.id }, track: work.track, deviceTime: work.deviceTime })
    }
    return moved
  }

  const decision = reportDecision({
    workOrder,
    bundleId: locked.bundle.id,
    bundle: bundleFacts,
    scanned: work.scanned,
    operations: basket.route,
    operationId: named,
    station: station ? { code: station.code, kind: station.kind } : null,
    kindReason: work.input.kindReason?.trim() || null,
    standing: flow.standing,
    counts: work.counts,
    viewer: { scanSubject, workerId: person, stationId: work.stationId },
    stationCodes: new Map([...stations.values()].map((row) => [row.id, row.code])),
    timeZone: work.timeZone,
    guarded: true,
    holdPassed, // owr-s5-c15-fold (C13)
  })
  if (!decision.ok) return refuse(decision.refusal)
  if (work.officeCheck && decision.operation.workCentreKind !== 'INSPECTION') throw new NotFoundError('Not a quality step of this basket.', 'Non è una fase di controllo di questo cesto.')
  // A garment found bad behind the final check: the check (and its release) speaks of every garment of the basket, so it is taken back first.
  if (work.counts.scrap + work.counts.rework > 0) {
    const checked = await checkStopsParting(tx, { id: locked.bundle.id, code: locked.bundle.code, workOrderId: workOrder.id })
    if (checked) refuse(checked)
  }
  // B-W2b-99 hooks (terminal/first-piece.ts; QHS-039, MES-127): a run waiting for its first piece takes no other bundle's
  // report; a defect is charged to an operation of this work order only. owr-s5-c15-fold (C19): a passed run declares its passes.
  // Queued work that was done before the first piece was asked is taken: only work after it waits.
  const firstPiece = await firstPieceAt(tx, { workOrderId: workOrder.id, bundleId: locked.bundle.id, workOrderOperationId: decision.operation.id, workedAt: work.input.workedAt })
  if (firstPiece.refusal) refuse(firstPiece.refusal)
  await declarePasses(tools, firstPiece.covering)
  const charged = chargedOperationRefusal(work.lines, operations.map((operation) => operation.id))
  if (charged) refuse(charged)
  // B-W2b-46 hook (production/guards): the site's checks hold the report (or a team leader's override lifts them); the lots at the operation.
  // owb-fl2: the guards read the basket's route; a basket moved INTO this step by hand is capped by its own garments.
  const guard = await guardReportInCommand(tools, { workOrder, bundle: { id: locked.bundle.id, code: locked.bundle.code, workOrderSizeId: work.bundle.workOrderSizeId }, quantity: flow.quantity, operations: basket.route, operation: decision.operation, standing: flow.standing, counts: work.counts, stationId: work.stationId, components: work.input.components, override: work.input.override, movedInto: movedHere === decision.operation.id })
  // B-W2b-47 hook (hooks/checklist.ts; MES-102): Finish waits for the operation's required steps.
  await checklistHoldInCommand(tools, { bundleId: locked.bundle.id, bundleCode: locked.bundle.code, operationId: decision.operation.id, workOrder, route: basket.route, moves: basket.moves, hand: onBehalf ? { override: work.input.handOverride } : null, good: work.counts.good, inspected: work.inspected })
  // S5 N25 (G8): a team leader's entry for another team's basket or person, passed with a reason (after every hard stop above).
  if (work.input.ownTeam) await passChecks(tools, work.input.ownTeam.checks, work.input.ownTeam.override)
  // Who it names: the site's floor rules (the trigger checks the same).
  const subject = work.officeCheck ? { workerId: null, stationId: null } : await floorRecordSubjectFor(tx, { siteId: workOrder.siteId, workerId: person, stationId: work.stationId })
  const createdById = subject.workerId || work.officeCheck ? context.actorId : null
  const otherKind = station !== null && station.kind !== decision.operation.workCentreKind
  const id = newId()
  await tx.operationScan.create({
    data: {
      id,
      siteId: workOrder.siteId,
      workOrderId: workOrder.id,
      workOrderOperationId: decision.operation.id,
      bundleId: locked.bundle.id,
      kind: 'REPORT',
      goodQuantity: work.counts.good,
      scrapQuantity: work.counts.scrap,
      reworkQuantity: work.counts.rework,
      scrapReason: scrapReasonColumn(work.lines),
      reason: reportReason(onBehalf, otherKind ? work.input.kindReason!.trim() : null),
      workerId: subject.workerId,
      stationId: subject.stationId,
      deviceId: context.deviceId,
      clientScanId: work.input.clientScanId,
      deviceTime: work.deviceTime,
      workedAt: work.input.workedAt ?? null,
      serverTime: tools.now,
      createdById,
    },
    select: { id: true },
  })
  await writeDefects(tools, { scanId: id, siteId: workOrder.siteId, createdById }, work.lines)
  // A refused send of this action that the device's queue sent again under the same id is resolved by it.
  if (context.deviceId) await resolveRefusals(tx, tools.now, { deviceId: context.deviceId, clientScanId: work.input.clientScanId, scanId: id })
  // W2b B-W2b-29 hook (offstandard/writes.ts; MES-156): scanning a bundle returns to standard work — the subject's running off-standard block ends at the scan.
  if (!onBehalf && !work.officeCheck) await endRunningBlock(tools, { tenantId: context.tenantId, siteId: workOrder.siteId, subject, at: believedTime(work.deviceTime, tools.now), endedBy: 'SCAN' })
  // B-W2b-40 hook (hooks/timing.ts; MES-094, F3): the report ends the running stretch (the database's rule); its team is named on it.
  await timingAfterReportInCommand(tools, { scanId: id, siteId: workOrder.siteId, bundleId: locked.bundle.id, workOrderOperationId: decision.operation.id, subject, createdById })
  const row = (await readScan(tx, id))!
  const after = { workOrderId: workOrder.id, bundleId: locked.bundle.id, operationId: decision.operation.id, operationSeq: decision.operation.seq, goodQuantity: row.goodQuantity, scrapQuantity: row.scrapQuantity, reworkQuantity: row.reworkQuantity, cap: guard.cap, workerId: row.workerId, stationId: row.stationId, clientScanId: row.clientScanId }
  tools.audit({ action: 'production.reportScan', recordType: 'OperationScan', recordId: id, companyId: workOrder.companyId, siteId: workOrder.siteId, after, ...(row.reason ? { reason: row.reason } : {}) })
  tools.audit({ action: 'production.reportScan', recordType: 'WorkOrder', recordId: workOrder.id, companyId: workOrder.companyId, siteId: workOrder.siteId, after: { scanId: id, bundleId: locked.bundle.id, operationId: decision.operation.id, goodQuantity: row.goodQuantity, scrapQuantity: row.scrapQuantity, reworkQuantity: row.reworkQuantity } })
  tools.emit(scanEvent(workOrder, row, decision.operation.seq, context.postedBy))
  // B-W2b-46 hook: what the checks found, the override and the lots, kept and told.
  recordGuardsInCommand(tools, guard, { scan: row, workOrder, bundleId: locked.bundle.id, operation: decision.operation })
  // B-W2b-47 hook: the entry on behalf, kept and told.
  await onBehalfRecordedInCommand(tools, onBehalf, { scanId: id, workOrder, bundleId: locked.bundle.id, operationId: decision.operation.id, track: work.track, deviceTime: work.deviceTime })
  // B-W2b-53 hook: the scrap above the site's limit waits for the team leader before it posts; the tablet is told. B-W2b-81: its ScrapApproval row is written here.
  return { ...scanView(row, operations, locked.bundle.code, work.lines), scrapWaits: await scrapWaitsInCommand(tools, { id, siteId: workOrder.siteId, scrapQuantity: row.scrapQuantity, createdById }) }
}

// B-SA-003 (Sales page plan P17', R7): the scan names its work order's customer (the work order's row read on the server, readHeader:
// WorkOrder.partyId; null for a work order of no customer, one mixed before the rule) for the office's live wall only — never in the
// live fields, so a party id never reaches the browser (a page filters by its own record ids).
export function scanEvent(workOrder: Pick<ScanHeader, 'id' | 'number' | 'companyId' | 'siteId' | 'partyId'>, scan: ScanRow, operationSeq: number, postedBy: 'FLOOR' | 'OFFICE' | 'SYSTEM') {
  return {
    type: 'production.scan_recorded',
    subject: workOrder.id,
    companyId: workOrder.companyId,
    siteId: workOrder.siteId,
    payload: {
      workOrderId: workOrder.id,
      number: workOrder.number,
      bundleId: scan.bundleId,
      scanId: scan.id,
      kind: scan.kind,
      operationId: scan.workOrderOperationId,
      operationSeq,
      correctsId: scan.correctsId,
      goodQuantity: scan.goodQuantity,
      scrapQuantity: scan.scrapQuantity,
      reworkQuantity: scan.reworkQuantity,
      postedBy,
      partyId: workOrder.partyId, // B-SA-003
    },
  }
}

// ---- undo ------------------------------------------------------------------------------------------------------------------------

/** An UNDO of a report INSIDE its command: the caller took the locks and refused what may not be undone; the row, its trail and event. */
export interface UndoneWork {
  readonly sender: Sender
  readonly target: ScanRow
  readonly workOrder: ScanHeader
  readonly operations: readonly OperationRow[]
  readonly bundleCode: string
  readonly clientScanId: string
  readonly deviceTime: Date | null
  /** Why, in fixed words (the row's reason and the audit's). */
  readonly note: string
  /** S5 N26: the report was entered for a person: the history says it is taken back. */
  readonly handEntry?: { readonly track: TrackPrefetch | undefined } | null | undefined
}

export async function undoneInCommand(tools: CommandTools, work: UndoneWork): Promise<ScanView> {
  const { tx } = tools
  const { sender: context, target, workOrder: current, operations, note } = work
  // A report up to the quality step stands as long as the release made after it: the release's own Undo takes both back.
  if ((await releasedBaskets(tx, [target.bundleId])).has(target.bundleId)) {
    const checkedAt = passStepOf(basketRoute(operations, (await readEdits(tx, [target.bundleId])).get(target.bundleId) ?? [])) ?? passStepOf(operations)
    const step = operations.find((entry) => entry.id === target.workOrderOperationId)
    if (checkedAt && step && step.seq <= checkedAt.seq) refuse(undoReleaseInsteadRefusal(work.bundleCode))
  }
  const id = newId()
  await tx.operationScan.create({
    data: {
      id,
      siteId: current.siteId,
      workOrderId: current.id,
      workOrderOperationId: target.workOrderOperationId,
      bundleId: target.bundleId,
      kind: 'UNDO',
      correctsId: target.id,
      reason: note,
      // The undo names the report's own worker and station (the trigger's rule): the person undoing is that worker.
      workerId: target.workerId,
      stationId: target.stationId,
      deviceId: context.deviceId,
      clientScanId: work.clientScanId,
      deviceTime: work.deviceTime,
      serverTime: tools.now,
      createdById: target.workerId || context.deviceId === null ? context.actorId : null,
    },
    select: { id: true },
  })
  if (context.deviceId) await resolveRefusals(tx, tools.now, { deviceId: context.deviceId, clientScanId: work.clientScanId, scanId: id })
  const row = (await readScan(tx, id))!
  const operation = operations.find((entry) => entry.id === target.workOrderOperationId)!
  // owr-s5-16 hook (hooks/timing.ts; look W-14, design core.js undoLast): the work the report closed comes back as it was.
  await timingAfterUndoInCommand(tools, { undoId: id, reportId: target.id, tenantId: context.tenantId, workOrder: current, bundleId: target.bundleId, workOrderOperationId: target.workOrderOperationId, operationSeq: operation.seq, deviceId: context.deviceId, actorId: context.actorId, postedBy: context.postedBy })
  if (work.handEntry) await trackDoneUndone(tools, { siteId: current.siteId, workOrderId: current.id, bundleId: target.bundleId, operationId: operation.id, workerId: target.workerId, reportId: target.id, undoId: id, track: work.handEntry.track, deviceTime: work.deviceTime })
  tools.audit({ action: 'production.undoScan', recordType: 'OperationScan', recordId: id, companyId: current.companyId, siteId: current.siteId, after: { correctsId: target.id, bundleId: target.bundleId, operationId: operation.id, clientScanId: work.clientScanId }, reason: note })
  tools.audit({ action: 'production.undoScan', recordType: 'WorkOrder', recordId: current.id, companyId: current.companyId, siteId: current.siteId, after: { scanId: id, undoneId: target.id, bundleId: target.bundleId, operationId: operation.id }, reason: note })
  tools.emit(scanEvent(current, row, operation.seq, context.postedBy))
  return scanView(row, operations, work.bundleCode, [])
}

/** The sender's scan a request names: by id, or by the client scan id this device sent it under. */
async function namedScan(caller: CommandCaller, session: ReportSession, ref: { readonly scanId?: string | undefined; readonly clientScanId?: string | undefined }): Promise<ScanRow | null> {
  return caller.withClient(async (client) => {
    if (ref.scanId !== undefined) return readScan(client, ref.scanId)
    if (ref.clientScanId !== undefined) return readScanByClient(client, session.sender.deviceId, ref.clientScanId)
    return null
  })
}

async function undoneBefore(caller: CommandCaller, session: ReportSession, input: UndoInput): Promise<Outcome | null> {
  const found = await caller.withClient(async (client) => {
    const scan = await readScanByClient(client, session.sender.deviceId, input.clientScanId)
    if (!scan) return null
    return { scan, bundle: await readBundle(client, scan.bundleId), operations: await readOperations(client, scan.workOrderId), target: scan.correctsId ? await readScan(client, scan.correctsId) : null }
  })
  if (!found) return null
  const sameTarget = input.scanId !== undefined ? input.scanId === found.scan.correctsId : found.target?.clientScanId === input.undoesClientScanId && found.target?.deviceId === session.sender.deviceId
  if (found.scan.kind !== 'UNDO' || !sameTarget) return refused(clientIdReusedRefusal(input.clientScanId))
  return { status: 'duplicate', scan: scanView(found.scan, found.operations, found.bundle?.code ?? '', []) }
}

/** The undo of a report: the floor's own last one, or (S5 N25, `enteredById`: who entered it) a Done for the office takes back. */
async function undo(caller: CommandCaller, session: ReportSession, input: UndoInput, enteredById: string | null = null): Promise<Outcome> {
  const context = session.sender
  const note = context.deviceId ? UNDO_NOTE : OFFICE_UNDO_NOTE
  const before = await undoneBefore(caller, session, input)
  if (before) return before
  const target = await namedScan(caller, session, { scanId: input.scanId, clientScanId: input.undoesClientScanId })
  const workOrder = target ? await workOrderOf(caller, session, target.workOrderId) : null
  if (!target || !workOrder) {
    if (session.mode === 'online') throw new NotFoundError('Scan not found.', 'Scansione non trovata.')
    return refused(unknownScanRefusal())
  }
  const deviceTime = deviceTimeOf(input.occurredAt)
  const stationId = await stationOf(caller, session)
  // S5 N26: an entry for a person is a hand act of the history; taken back, the history says so (what the floor cannot read: now).
  const entered = isHandEntry(target.reason)
  const track = entered ? await prefetchTrack(caller, { workOrderIds: [target.workOrderId], bundleIds: [target.bundleId] }) : undefined
  return judged(
    async () => {
      const { result, replayed } = await command(
        caller,
        { name: 'production.undoScan', idempotencyKey: keyOf(context, input.clientScanId), input: { ...input, scanId: target.id }, ...(deviceTime ? { deviceTime } : {}) },
        async (tools) => {
          const { tx } = tools
          await scanWorkOrderLock(tx, context.tenantId, target.workOrderId)
          const locked = await lockBundleForScan(tx, target.bundleId)
          if (!locked) throw new NotFoundError('Scan not found.', 'Scansione non trovata.')
          await lockBundleScans(tx, context.tenantId, target.siteId, target.bundleId)
          // owr-s5-ov-c1 (BLOCKS.md C15, BUG): an UNDO passes a hold (a quality hold, the work order ON_HOLD), as a PAUSE, a HAND_BACK and
          // the first piece's hold do — a hold stops new work, never the mending of a count (undoRefusal: isMendable; the database's
          // …_production_floor_overrides_guards). Before, refuseIfHeld refused it here.
          const current = (await readHeader(tx, target.workOrderId))!
          const operations = await readOperations(tx, current.id)
          const scans = await readBundleScans(tx, target.bundleId)
          const scanSubject = await scanSubjectFor(tx, current.siteId)
          const refusal = undoRefusal({
            workOrder: current,
            target: scans.find((scan) => scan.id === target.id) ?? null,
            operations,
            scans,
            latestOnDevice: context.deviceId ? await latestOnDevice(tx, context.deviceId) : null,
            deviceId: context.deviceId,
            // S5 N25: in the office the one who entered it, before anything was recorded after it at the step (its timing too).
            office: context.deviceId ? undefined : { enteredById, actorId: context.actorId, last: (await readOperationRows(tx, target.bundleId, target.workOrderOperationId)).at(-1)?.id === target.id },
            // B-W2b-47 hook: the team leader takes back what they entered on someone's behalf, as its person could.
            viewer: undoViewer({ scanSubject, workerId: context.actorId, stationId }, target, mayScan(context.reach, PRODUCTION_SCAN_BEHALF, current)),
            deviceTime,
            now: tools.now,
          })
          if (refusal) refuse(refusal)
          return undoneInCommand(tools, { sender: context, target, workOrder: current, operations, bundleCode: locked.bundle.code, clientScanId: input.clientScanId, deviceTime, note, handEntry: entered ? { track } : null })
        },
      )
      return { status: replayed ? 'duplicate' : 'accepted', scan: result } as Outcome
    },
    () => undoneBefore(caller, session, input),
    input.clientScanId,
  )
}

// ---- ask a correction ------------------------------------------------------------------------------------------------------------

async function askedBefore(caller: CommandCaller, session: Session, input: AskInput): Promise<Outcome | null> {
  const [request] = await caller.withClient((client) => readCorrectionRequests(client, { siteIds: [session.context.siteId], deviceId: session.context.deviceId, clientRequestId: input.clientScanId }))
  if (!request) return null
  if (input.scanId !== undefined && input.scanId !== request.scanId) return refused(clientIdReusedRefusal(input.clientScanId))
  return { status: 'duplicate', request: requestView(request) }
}

/**
 * owr-s5-ov-c3b (BLOCKS.md C37): who asks a correction — the floor (the signed-in worker, or the station, on its device) or the office
 * (production.scan.correct over the work order) for the person who took the report: no device, no worker, no station on the request, the
 * office user as its creator (the request's guard checks the same; four eyes: the asker never decides it).
 */
interface Asker {
  readonly tenantId: string
  readonly actorId: string
  /** null: the office. */
  readonly deviceId: string | null
}

/** One ask's facts, read before its command. */
interface AskWork {
  readonly asker: Asker
  readonly target: ScanRow
  readonly normal: { readonly lines: DefectLine[]; readonly scrap: number; readonly rework: number }
  readonly input: { readonly good: number; readonly reason: string }
  readonly commandInput: Record<string, unknown>
  readonly idempotencyKey: string | undefined
  readonly clientRequestId: string
  readonly stationId: string | null
  readonly deviceTime: Date | null
  /** owr-s5-ov-c3 (C37): the asker may ask for another person's report (NOT_YOURS passed with `override`, after every other check). */
  readonly forOther: boolean
  readonly override: OverrideInput | undefined
}

interface AskRow {
  readonly workOrder: ScanHeader
  /** The scan whose counts it asks to correct. */
  readonly target: Pick<ScanRow, 'id' | 'bundleId' | 'workOrderOperationId'>
  readonly counts: { readonly good: number; readonly scrap: number; readonly rework: number }
  readonly lines: readonly DefectLine[]
  readonly reason: string
  /** The person on the floor who asks, where the site's floor rules name people. */
  readonly askedById: string | null
  /** The office user of an office ask; absent: the asker. */
  readonly createdById?: string | null | undefined
  readonly stationId: string | null
  readonly deviceId: string | null
  readonly clientRequestId: string
  readonly deviceTime: Date | null
  /** What the audit says besides. */
  readonly note: Readonly<Record<string, unknown>>
}

/** Writes a PENDING ask of a correction inside its command, tells the team leaders and closes the device's refused send of it. */
async function writeAsk(tools: CommandTools, ask: AskRow): Promise<RequestView> {
  const { workOrder, target } = ask
  const request: CorrectionRequest = {
    id: newId(),
    companyId: workOrder.companyId,
    siteId: workOrder.siteId,
    workOrderId: workOrder.id,
    bundleId: target.bundleId,
    workOrderOperationId: target.workOrderOperationId,
    scanId: target.id,
    goodQuantity: ask.counts.good,
    scrapQuantity: ask.counts.scrap,
    reworkQuantity: ask.counts.rework,
    defects: [...ask.lines],
    reason: ask.reason,
    status: 'PENDING',
    askedById: ask.askedById,
    stationId: ask.stationId,
    deviceId: ask.deviceId,
    clientRequestId: ask.clientRequestId,
    deviceTime: at(ask.deviceTime),
    serverTime: toUtcIso(tools.now),
    decidedById: null,
    decidedAt: null,
    decisionNote: null,
    correctionScanId: null,
    version: 1,
  }
  await insertCorrectionRequest(tools, request, ask.createdById === undefined ? request.askedById : ask.createdById)
  if (ask.deviceId !== null) await resolveRefusals(tools.tx, tools.now, { deviceId: ask.deviceId, clientScanId: ask.clientRequestId, requestId: request.id })
  tools.audit({ action: 'production.askScanCorrection', recordType: 'WorkOrder', recordId: workOrder.id, companyId: workOrder.companyId, siteId: workOrder.siteId, after: { requestId: request.id, scanId: target.id, bundleId: target.bundleId, ...ask.note }, reason: request.reason })
  tools.emit({
    type: 'production.scan_correction_requested',
    subject: workOrder.id,
    companyId: workOrder.companyId,
    siteId: workOrder.siteId,
    payload: { workOrderId: workOrder.id, number: workOrder.number, requestId: request.id, scanId: target.id, bundleId: target.bundleId, operationId: target.workOrderOperationId },
  })
  return requestView(request)
}

/** The ask's command (the floor's and the office's): the rules read again under the bundle's scan lock, then the request. */
async function askInCommand(caller: CommandCaller, work: AskWork): Promise<{ result: RequestView; replayed: boolean }> {
  const { asker, target, normal } = work
  const office = asker.deviceId === null
  const counts = { good: work.input.good, scrap: normal.scrap, rework: normal.rework }
  return command(caller, { name: 'production.askScanCorrection', idempotencyKey: work.idempotencyKey, input: work.commandInput, ...(work.deviceTime ? { deviceTime: work.deviceTime } : {}) }, async (tools) => {
    const { tx } = tools
    await scanWorkOrderLock(tx, asker.tenantId, target.workOrderId)
    await lockBundleScans(tx, asker.tenantId, target.siteId, target.bundleId)
    const current = (await readHeader(tx, target.workOrderId))!
    const operations = await readOperations(tx, current.id)
    const scans = await readBundleScans(tx, target.bundleId)
    const bundle = (await readBundle(tx, target.bundleId))!
    const scanSubject = await scanSubjectFor(tx, current.siteId)
    if (!office) {
      // The ask names its asker by the site's floor rules, as a scan does (the trigger checks the same).
      const acknowledged = scanSubject === 'WORKER' ? await hasAcknowledgedNotice(tx, current.siteId, asker.actorId) : false
      const notNamed = subjectRefusal({ scanSubject, workerId: asker.actorId, acknowledged, stationId: work.stationId })
      if (notNamed) refuse(notNamed)
    }
    // Under the bundle's scan lock: the target's own lines, and a pending ask of it (two asks of one scan take turns).
    const facts = {
      targetLines: (await readDefects(tx, [target.id])).get(target.id) ?? [],
      pending: (await readCorrectionRequests(tx, { scanIds: [target.id], status: 'PENDING' })).length > 0,
    }
    // W2b B-W2b-10 hook (bundles/flow.ts): a split parent's correction is capped at its live garments.
    const flow = await bundleFlowOf(tx, bundle, operations, standingScans(scans))
    // owr-s5-ov-c3b (C37): the office is nobody's report: every office ask is for the person (or station) who took it.
    const viewer = office ? { scanSubject, workerId: null, stationId: null } : { scanSubject, workerId: asker.actorId, stationId: work.stationId }
    const standingTarget = scans.find((scan) => scan.id === target.id) ?? null
    const refusal = correctionAskRefusal({
      workOrder: current,
      bundle: { code: bundle.code, quantity: flow.quantity },
      standing: flow.standing,
      target: standingTarget,
      operations,
      scans,
      counts,
      lines: normal.lines,
      targetLines: facts.targetLines,
      viewer,
      pending: facts.pending,
      forOther: work.forOther,
      // owr-s5-ov-c3 (BLOCKS.md C38, a BUG): the ask is a request, not a count — W1's strict caps no longer refuse it; the
      // approval judges it by the site's checks over the basket's route (./correction-guards.ts).
      guarded: true,
    })
    if (refusal) refuse(refusal)
    // owr-s5-ov-c3 (C37): another person's report — the warning, passed with a reason, after every other check.
    const onBehalf = office || (standingTarget !== null && !isOwn(standingTarget, viewer))
    if (onBehalf) await passChecks(tools, [notYoursCheck(viewer)], work.override)
    return writeAsk(tools, {
      workOrder: current,
      target,
      counts,
      lines: normal.lines,
      reason: work.input.reason.trim(),
      askedById: !office && scanSubject === 'WORKER' ? asker.actorId : null,
      // owr-s5-ov-c3b (C37): the office ask's creator is the office user (four eyes: the asker never decides it).
      createdById: office ? asker.actorId : undefined,
      stationId: work.stationId,
      deviceId: asker.deviceId,
      clientRequestId: work.clientRequestId,
      deviceTime: work.deviceTime,
      note: { ...(onBehalf ? { onBehalf: true } : {}), ...(office ? { askedOn: 'OFFICE' } : {}) },
    })
  })
}

async function ask(caller: CommandCaller, session: Session, input: AskInput): Promise<Outcome> {
  const { context } = session
  const before = await askedBefore(caller, session, input)
  if (before) return before
  const target = await namedScan(caller, session, { scanId: input.scanId, clientScanId: input.targetClientScanId })
  const workOrder = target ? await workOrderOf(caller, session, target.workOrderId) : null
  if (!target || !workOrder) {
    if (session.mode === 'online') throw new NotFoundError('Scan not found.', 'Scansione non trovata.')
    return refused(unknownScanRefusal())
  }
  const normal = normaliseDefects(linesOf(input), await reasonsOf(caller, session))
  if (!normal.ok) return refused(normal.refusal)
  const deviceTime = deviceTimeOf(input.occurredAt)
  const stationId = await stationOf(caller, session)
  // owr-s5-ov-c3 (BLOCKS.md C37): a team leader (production.scan.behalf at the work order's site: the right to work for someone who
  // could not) asks a correction of ANOTHER person's report, online, with a reason (the override kit, NOT_YOURS). Four eyes stay: the
  // asker and the one who took the scan decide nothing of it (corrections.ts, the request's trigger). Offline: as before.
  const forOther = session.mode === 'online' && can(actorOf(context), PRODUCTION_SCAN_BEHALF, { companyId: workOrder.companyId, siteId: workOrder.siteId })
  const { override: _override, ...asked } = input
  return judged(
    async () => {
      const { result, replayed } = await askInCommand(caller, {
        asker: { tenantId: context.tenantId, actorId: context.actorId, deviceId: context.deviceId },
        target,
        normal,
        input,
        commandInput: { ...asked, scanId: target.id, lines: normal.lines },
        idempotencyKey: keyOf(context, input.clientScanId),
        clientRequestId: input.clientScanId,
        stationId,
        deviceTime,
        forOther,
        override: input.override,
      })
      return { status: replayed ? 'duplicate' : 'accepted', request: result } as Outcome
    },
    () => askedBefore(caller, session, input),
    input.clientScanId,
  )
}

/** The office's ask (POST /production/scans/corrections): the report's counts and lines asked, and why. */
export interface OfficeAskInput {
  readonly scanId: string
  readonly good: number
  readonly scrap?: readonly DefectInput[] | undefined
  readonly rework?: readonly DefectInput[] | undefined
  readonly reason: string
}

/**
 * owr-s5-ov-c3b (BLOCKS.md C37, the office half): the office (production.scan.correct over the work order: its company, site and
 * customer — the brand wall; else 404) asks a correction of a report for the person who took it. Every office ask is on someone's
 * behalf, so the route passes NOT_YOURS with the ask's OWN reason (one reason box; main's answer 3): the override kit all the same —
 * every audit row carries `overridden`, the request's guard reads factory_override_allows('NOT_YOURS'). The rules are the floor's ask's
 * (an undo is not corrected, the work order open, the report still standing, one ask waiting at a time, the counts); FOUR EYES stay
 * hard: the asker (the request's creator) and the one who took the scan decide nothing of it (corrections.ts, the request's guard).
 */
export async function askCorrectionFromOffice(caller: CommandCaller, input: OfficeAskInput, idempotencyKey?: string): Promise<{ request: RequestView; replayed: boolean }> {
  const context = officeOf(caller)
  const { target, workOrder } = await caller.withClient(async (client) => {
    const scan = await readScan(client, input.scanId)
    return { target: scan, workOrder: scan ? await readHeader(client, scan.workOrderId) : null }
  })
  if (!target || !workOrder || !mayScan(context, PRODUCTION_SCAN_CORRECT, workOrder)) throw new NotFoundError('Scan not found.', 'Scansione non trovata.')
  const normal = normaliseDefects(linesOf(input), await caller.withClient((client) => readReasons(client)))
  if (!normal.ok) throw new ScanRefusedError(normal.refusal)
  const reason = input.reason.trim()
  const { result, replayed } = await askInCommand(caller, {
    asker: { tenantId: context.tenantId, actorId: context.actorId, deviceId: null },
    target,
    normal,
    input,
    commandInput: { scanId: target.id, good: input.good, lines: normal.lines, reason, askedOn: 'OFFICE' },
    idempotencyKey,
    // The device's id for the ask is the office's own (no device: the unique key never meets it; the command's receipt answers a resend).
    clientRequestId: `office.${newId()}`,
    stationId: null,
    deviceTime: null,
    forOther: true,
    override: { reason, codes: ['NOT_YOURS'] },
  })
  return { request: result, replayed }
}

// ---- the routes' entry points ------------------------------------------------------------------------------------------------------

/** An online action's outcome as the route answers it: the record (201, or 200 for a resend), or the 409 in words. */
function scanAnswer(outcome: Outcome): { scan: ScanView; replayed: boolean } {
  if (outcome.status === 'refused') throw new ScanRefusedError(outcome.refusal)
  return { scan: outcome.scan!, replayed: outcome.status === 'duplicate' }
}

export async function reportScan(caller: CommandCaller, input: ReportInput) {
  return reportAnswer(await report(caller, sessionOf(caller, 'online'), input))
}

/**
 * owb-fl-lm16 (S5; LF look/S5.md row 30; P/lines.js chainSelBar): the office counts at a chain's cell on someone's behalf through
 * THIS report (modules/production/chains reportOnChainFor checks the right at the chain's site, the person or station, and picks
 * the bundle). The sender is the office: the chain's site, no device, production.scan.behalf (see Sender).
 */
export async function reportFromOffice(caller: CommandCaller, siteId: string, input: ReportInput & { readonly onBehalf: OnBehalf }) {
  return reportAnswer(await report(caller, { sender: officeSender(officeOf(caller), siteId), mode: 'online' }, input))
}

/**
 * S5 N25 (owner round 2026-12-17): the office takes back a Done for it entered, through THIS undo (modules/production/onbehalf
 * undo-report.ts finds who entered it). The same locks, row, work given back, audit and event as the floor's; the sender is the office.
 */
export async function undoFromOffice(caller: CommandCaller, siteId: string, input: UndoInput, enteredById: string | null) {
  return scanAnswer(await undo(caller, { sender: officeSender(officeOf(caller), siteId), mode: 'online' }, input, enteredById))
}

function reportAnswer(outcome: Outcome) {
  // owb-fl2: a second Done moved the basket on (200/201 with no scan; `to`: the next step, null for Ready to ship). `movedGroupId`
  // names the move (the floor queue's on-behalf entry reads it); owr-s5-11: the route answers it too (null: no move), so the phone's
  // Undo takes a second Done back as a move.
  if (outcome.status !== 'refused' && outcome.moved) return { scan: null, replayed: outcome.status === 'duplicate', moved: true, to: outcome.moved.to, movedGroupId: outcome.moved.groupId, countAsked: false, countRequestId: null }
  if (outcome.status !== 'refused' && outcome.request) return { scan: null, replayed: outcome.status === 'duplicate', moved: false, to: null, movedGroupId: null, countAsked: true, countRequestId: outcome.request.id }
  return { ...scanAnswer(outcome), moved: false, to: null, movedGroupId: null, countAsked: false, countRequestId: null }
}

export async function undoScan(caller: CommandCaller, input: UndoInput) {
  return scanAnswer(await undo(caller, sessionOf(caller, 'online'), input))
}

export async function askCorrection(caller: CommandCaller, input: AskInput): Promise<{ request: RequestView; replayed: boolean }> {
  const outcome = await ask(caller, sessionOf(caller, 'online'), input)
  if (outcome.status === 'refused') throw new ScanRefusedError(outcome.refusal)
  return { request: outcome.request!, replayed: outcome.status === 'duplicate' }
}

interface Where {
  readonly workOrderId: string | null
  readonly bundleId: string | null
  readonly workOrderOperationId: string | null
}

/** Where a refused item was about (its bundle's work order, the bundle, the operation), as far as it can be told. */
async function whereOf(caller: CommandCaller, session: Session, item: BatchItem): Promise<Where> {
  if (item.action === 'REPORT') {
    const resolved = await resolveBundle(caller, session, item)
    if (!('bundle' in resolved)) return { workOrderId: null, bundleId: null, workOrderOperationId: item.workOrderOperationId ?? null }
    return { workOrderId: resolved.bundle.workOrderId, bundleId: resolved.bundle.id, workOrderOperationId: item.workOrderOperationId ?? null }
  }
  const target = await namedScan(caller, session, item.action === 'UNDO' ? { scanId: item.scanId, clientScanId: item.undoesClientScanId } : { scanId: item.scanId, clientScanId: item.targetClientScanId })
  return { workOrderId: target?.workOrderId ?? null, bundleId: target?.bundleId ?? null, workOrderOperationId: target?.workOrderOperationId ?? null }
}

/** What a refused item sent, for the refused scans list. */
function refusalDraft(session: Session, item: BatchItem, refusal: ScanRefusal, where: Where, facts: { readonly stationId: string | null; readonly subject: ScanSubject; readonly acknowledged: boolean }) {
  const lines = item.action === 'UNDO' ? [] : linesOf(item)
  const sum = (kind: 'SCRAP' | 'REWORK') => lines.filter((line) => line.kind === kind).reduce((total, line) => total + line.quantity, 0)
  return {
    companyId: null,
    siteId: session.context.siteId,
    deviceId: session.context.deviceId,
    clientScanId: item.clientScanId,
    action: item.action as RefusedAction,
    code: refusal.code,
    message: refusal.message,
    fix: refusal.fix,
    final: refusal.final,
    ...where,
    scanned: item.action === 'REPORT' ? (item.code?.trim().toUpperCase() ?? null) : null,
    goodQuantity: item.action === 'UNDO' ? 0 : item.good,
    scrapQuantity: sum('SCRAP'),
    reworkQuantity: sum('REWORK'),
    // No floor record names a worker before they acknowledged the notice in force (Statuto art. 4 c.3), a refusal neither.
    workerId: facts.subject === 'WORKER' && facts.acknowledged ? session.context.actorId : null,
    stationId: facts.stationId,
    deviceTime: item.occurredAt ? toUtcIso(parseInstant(item.occurredAt)!) : null,
  }
}

const SENT_ON_BY_INSPECTION = 'The inspection sent it on.'

/**
 * The final inspection that wrote the Done of this scan's basket and step (../baskets/passed-lot.ts), or the check signed on the basket's own page (its
 * Done and its signature are one press, so one moment: ../baskets/check-once.ts), when the scan says the very same: all of them good.
 * A scan that counted less, or found a garment bad, says something the inspection did not: it stays refused, for a person to look at. Null: none.
 */
async function sentOnByInspection(caller: CommandCaller, session: Session, item: BatchItem & { readonly action: 'REPORT' }): Promise<string | null> {
  if (linesOf(item).length > 0) return null
  const resolved = await resolveBundle(caller, session, item)
  if (!('bundle' in resolved)) return null
  const { bundle } = resolved
  return caller.withClient(async (client) => {
    const scans = [...standingScans(await readBundleScans(client, bundle.id)).values()].filter((scan) => item.workOrderOperationId === undefined || scan.workOrderOperationId === item.workOrderOperationId)
    const same = scans.filter((scan) => scan.goodQuantity === item.good)
    if (same.length === 0) return null
    const byInspection = { id: { in: same.flatMap((scan) => inspectionOfReport(scan.clientScanId, bundle.id) ?? []) } }
    const byItsCheck = { bundleId: bundle.id, decidedAt: { in: same.map((scan) => scan.serverTime) } }
    const found = await client.inspection.findFirst({ where: { workOrderId: bundle.workOrderId, status: 'PASSED', OR: [byInspection, byItsCheck] }, select: { id: true } })
    return found?.id ?? null
  })
}

/** The device recorded this action already (a scan, or an ask, under its client scan id). */
async function recordedAlready(caller: CommandCaller, session: Session, item: BatchItem): Promise<boolean> {
  if (item.action === 'ASK_CORRECTION') return (await askedBefore(caller, session, item)) !== null
  return (await caller.withClient((client) => readScanByClient(client, session.context.deviceId, item.clientScanId))) !== null
}

/**
 * The offline queue's batch (A1 §3.8): every item judged in the order sent, each its own command, each answered
 * accepted, duplicate or refused (with the refusal kept for the queue and the office). `sentAt`: the device's clock at
 * the send, for the clock check (PLT-240).
 */
export async function sendBatch(caller: CommandCaller, body: { readonly sentAt?: string | undefined; readonly items: readonly BatchItem[] }, /** The queue of all events read it already (platform/floor-sync). */ known?: { readonly workedAt: Date | null }) {
  const session = sessionOf(caller, 'batch')
  const { context } = session
  const subject = await subjectOf(caller, session)
  const stationId = await stationOf(caller, session)
  const acknowledged = subject === 'WORKER' ? await caller.withClient((client) => hasAcknowledgedNotice(client, context.siteId, context.actorId)) : false
  const doneAt = known ? () => known.workedAt : await caller.withClient((client) => workedAtOfSend(client, { deviceId: context.deviceId, sentAt: body.sentAt, occurredAt: body.items.map((item) => item.occurredAt), receivedAt: serverClock.now() }))
  const answers = []
  for (const item of body.items) {
    let outcome: Outcome
    // A scan is recorded only under the name of the person who took it: another person's queued scan waits for them (a
    // resend of one recorded already is still a duplicate).
    if (subject === 'WORKER' && item.workerId !== undefined && item.workerId !== context.actorId && !(await recordedAlready(caller, session, item))) outcome = refused(otherWorkerRefusal())
    else if (item.action === 'REPORT') outcome = await report(caller, session, { ...item, workedAt: doneAt(item.occurredAt) })
    else if (item.action === 'UNDO') outcome = await undo(caller, session, item)
    else outcome = await ask(caller, session, item)
    // Counted while the basket waited for its final inspection, or before anybody knew that it does: the inspection wrote that Done, and there is
    // nothing left to say. The scan is settled by the inspection's.
    if (outcome.status === 'refused' && outcome.refusal.code === 'ALREADY_REPORTED' && item.action === 'REPORT') {
      const sentOn = await sentOnByInspection(caller, session, item)
      if (sentOn) {
        // What was kept of it while it was refused is closed too, with the same words.
        const kept = (await caller.withClient((client) => readRefusals(client, { deviceId: context.deviceId, open: true }))).filter((row) => row.clientScanId === item.clientScanId)
        for (const row of kept) await discardRefusal(caller, row, { discardedById: subject === 'WORKER' && acknowledged ? context.actorId : null, idempotencyKey: newId(), reason: SENT_ON_BY_INSPECTION })
        answers.push({ clientScanId: item.clientScanId, action: item.action, status: 'duplicate' as const, scan: null, request: null, refusal: null, moved: false, movedGroupId: null, inspectionId: sentOn })
        continue
      }
    }
    if (outcome.status !== 'refused') {
      answers.push({ clientScanId: item.clientScanId, action: item.action, status: outcome.status, scan: outcome.scan ?? null, request: outcome.request ?? null, refusal: null, moved: outcome.moved !== undefined, movedGroupId: outcome.moved?.groupId ?? null })
      continue
    }
    const kept = await recordRefusal(caller, refusalDraft(session, item, outcome.refusal, await whereOf(caller, session, item), { stationId, subject, acknowledged }))
    answers.push({ clientScanId: item.clientScanId, action: item.action, status: 'refused' as const, scan: null, request: null, refusal: { ...outcome.refusal, refusalId: kept.id }, moved: false, movedGroupId: null })
  }
  const now = serverClock.now()
  const sentAt = body.sentAt ? parseInstant(body.sentAt) : null
  return { serverTime: toUtcIso(now), clock: sentAt ? { deviceSentAt: toUtcIso(sentAt), ...clockCheck(sentAt, now) } : null, items: answers }
}

