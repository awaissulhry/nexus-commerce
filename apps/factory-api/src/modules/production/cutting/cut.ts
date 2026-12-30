import type { Uom } from '@nexus/factory-db'
import { inWords, ConflictError, ForbiddenError, NotFoundError, ValidationError, type Issue, saidOf } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { inBoth, OverrideNeededError, type OverrideInput } from '@nexus/factory-domain/core/overrides'
import { can, type Permission } from '@nexus/factory-domain/core/permissions'
import { QUALITY_LOTS_OVERRIDE } from '@nexus/factory-domain/inventory/overrides/permissions'
import { usabilityOf } from '@nexus/factory-domain/planning/usable'
import { parseInstant, toUtcIso } from '@nexus/factory-domain/core/time'
import type { HideState } from '@nexus/factory-domain/inventory/issue/rules'
import { quantityText, reversalOf } from '@nexus/factory-domain/inventory/ledger/moves'
import { baseQuantityOf } from '@nexus/factory-domain/inventory/ledger/units'
import { PRODUCTION_CUT, PRODUCTION_CUT_CORRECT } from '@nexus/factory-domain/production/cutting/permissions'
import {
  cellLabel,
  closesHide,
  concededLot,
  correctionRefusal,
  cutConcessionCheck,
  cutDecision,
  cuttableRefusal,
  floorReadyRefusal,
  partsOf,
  piecesOf,
  stateAfterReversal,
  undoRefusal,
  type CutCell,
  type CutPiece,
  type CutRefusal,
  type Material,
} from '@nexus/factory-domain/production/cutting/rules'
import { Dec, ZERO } from '@nexus/factory-domain/tax/decimal'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf, type FloorContext, type OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { passChecks } from '../../../platform/overrides/overrides'
import { systemContext } from '../../../platform/outbox/system'
import { floorReadinessFor } from '../../../platform/privacy/read'
import { issueInCommand, type IssueResult } from '../../inventory/issue/issue'
import { lockHideCuts, lockWorkOrderIssues } from '../../inventory/issue/store'
import { reachesWorkOrder, type WorkOrderReach } from '../work-orders/scope' // B-PR-04b
import { LEDGER_SELECT, postMoves, type PostedMove } from '../../inventory/ledger/post-moves'
import { workerGateFor } from '../../people/privacy/worker-gate'
import { stationBlock } from '../../plant/checks'
import { holdOnCut } from '../../quality/holds/checks'
// B-W2b-100 (SCM-254): Hide done's remnant is a REMNANT move with its own tag; the hide's tagged pieces follow the cut.
// B-W2b-219: the site's smallest remnant (ProductionSettings).
import { remnantSizeRefusalAt } from '../../inventory/remnants/size'
import { photoRefusal } from './photo'
import { assertRemnantMoveReversible, remnantsOnClose, remnantsOnMoveReversed, remnantsOnReopen, RemnantRefusedError, tagRemnantInCommand } from '../../inventory/remnants/lifecycle'
import { deviceStationOf, workStationOf } from '../scans/store'
import { floorRecordSubjectFor } from '../settings/subject'
// B-W2b-103 (MES-053, MES-055, MES-060, MES-063, MES-064): the table's leather checks, "Cut anyway" and the hide's photo.
import type { FastifyRequest } from 'fastify'
import {
  cutOverrideReasonText,
  cutOverrideRefusal,
  kindsOf,
  leadPinWrong,
  measuredThicknessProblem,
  warningsRefusal,
  type CutOverrideReasonCode,
  type CutWarning,
  type CutWarningKind,
} from '@nexus/factory-domain/production/cutting/checks'
import { PRODUCTION_CUT_OVERRIDE } from '@nexus/factory-domain/production/cutting/permissions'
import { proveLead, type LeadInput } from '../guards/override'
import { evaluateChecks, readCheckFacts, readShadedPieces } from './checks'
import {
  lastLiveEntryOf,
  latestEntryOf,
  readBundlesOf,
  readCells,
  readCutTotals,
  readElsewhere,
  readEntry,
  readHeader,
  readHideById,
  readHideByCode,
  readHideLedger,
  readItem,
  readLivePieces,
  readLot,
  readPieces,
  readPlannedParts,
  unitsOf,
  type CutHeader,
  type EntryRow,
  type HideRow,
  type ItemRow,
  type LotRow,
  type Reader,
} from './store'
import { madeAlone } from '../../quality/final/alone'
import { markSaidAlone } from '../../../platform/approvals/alone'

/**
 * The cutting log per hide (B-W1-40; MES-051, MES-056, MES-058, SCM-194, SCM-253; PLAN §4.7 stage 11b-cut; A2 SCR-094).
 * Each write is ONE command() on the floor (production.cut, its own site, with an Idempotency-Key) or the office
 * (production.cut.correct), in the lock order of B-W1-39: the work order's issue lock → the hide's cut lock (the
 * …_production_guards trigger's own) → the stock locks (postMoves, sorted; issueInCommand takes the work order's lock
 * again: advisory transaction locks are re-entrant). The rules are factory-domain production/cutting/rules; a refusal is
 * a 409 with its code (`refusal/<CODE>`); the triggers stay the last word.
 *
 *   cut        the floor: a scanned hide (issued to the work order first, in the same command, when it is still in
 *              stock: issueInCommand), the garment sets and parts per cell, the area from the BOM (or typed for single
 *              parts), and with Hide done the rest of the hide: the remnant's REMNANT move (B-W2b-100: RETURN's twin, with
 *              its own RM tag; refused below the minimum remnant) or the hide used up. A tagged remnant cut and closed is
 *              USED (inventory/remnants/lifecycle.ts). Offline-safe: a device's client event id is recorded once (the unique key); a resend
 *              under another Idempotency-Key answers the entry already recorded.
 *   undo       the floor: the cutter's own last entry on this device (and the remnant it returned, back to the work
 *              order), by a mirror entry.
 *   correct    the office: a mirror entry of any live entry, with the reason.
 * Before a cut, the site's floor must be ready (platform/privacy floorReadinessFor: a stored DPIA, a published worker
 * notice, and a legal basis on record where the site names workers), read as the tenant's system caller (the floor
 * reads neither the DPIA nor the legal basis); refused in the gate's words (409 FLOOR_NOT_READY). A cutting station whose
 * machines are all do-not-use cuts nothing until a technician signs one safe (plant/checks.ts stationBlock; Owner answer
 * H1): 409 MACHINE_UNSAFE in the station's words, before anything is issued.
 * Who an entry names is the site's floor rules' (production/settings subject.ts): the signed-in worker who acknowledged
 * the information notice, or only the device's station; at a station site the entry and its pieces name no creator
 * either (the audit row keeps the actor, office only). Every write records an audit row on the entry, one on the work
 * order (and one on the hide when its state moves) and emits production.cut_logged / hide_closed / cut_reversed.
 */

/** A cut refused by its rule (factory-domain production/cutting/rules): a 409 with the refusal's code in `refusal/<CODE>`. */
export class CutRefusedError extends ConflictError {
  override name = 'CutRefusedError'
  override readonly issues: readonly Issue[]
  constructor(readonly refusal: CutRefusal) {
    super(refusal.message, saidOf(refusal).words?.it)
    this.issues = [{ path: `refusal/${refusal.code}`, ...saidOf(refusal) }]
  }
}

const refused = (refusal: CutRefusal): never => {
  throw new CutRefusedError(refusal)
}

/**
 * B-W2b-103: a cut stopped by the table's warnings (factory-domain production/cutting/checks): a 409 `refusal/CUT_WARNING` with
 * one issue per warning (`warnings/<KIND>/<CODE>`, its words). A CutRefusedError, so the floor's queue answers it in words
 * (its refusal carries the fix: a lead signs "Cut anyway" online), never an override from the queue.
 */
export class CutWarningsError extends CutRefusedError {
  override name = 'CutWarningsError'
  override readonly issues: readonly Issue[]
  constructor(
    refusal: CutRefusal & { readonly fix: string; readonly final: boolean },
    readonly warnings: readonly CutWarning[],
  ) {
    super(refusal)
    this.issues = [{ path: `refusal/${refusal.code}`, ...saidOf(refusal) }, ...warnings.map((warning) => ({ path: `warnings/${warning.kind}/${warning.code}`, ...saidOf(warning) }))]
  }
}
const text = (value: { toString(): string }) => quantityText(value.toString())
const at = (value: Date | null) => (value ? toUtcIso(value) : null)

/** owr-ov-ffloor (F22): whether the hide's material is a PPE part (Reg. (EU) 2016/425: never cut under concession). */
async function isPpePart(tx: CommandTools['tx'], itemId: string): Promise<boolean> {
  return (await tx.item.findUnique({ where: { id: itemId }, select: { isPpeComponent: true } }))?.isPpeComponent ?? false
}

export function floorOf(caller: Pick<CommandCaller, 'factoryContext'>): FloorContext {
  const context = caller.factoryContext
  if (!context || context.audience !== 'floor') throw new ForbiddenError()
  return context
}

const floorIn = (tools: Pick<CommandTools, 'context'>): FloorContext => floorOf({ factoryContext: tools.context })

export function officeOf(caller: Pick<CommandCaller, 'factoryContext'>): OfficeContext {
  const context = caller.factoryContext
  if (!context || context.audience !== 'office') throw new ForbiddenError()
  return context
}

/**
 * May the caller work on this work order with the permission? (A floor device: only at its own site.) B-PR-04b (the brand
 * wall, ../work-orders/scope): and over its one customer: another customer's work order, or one of no customer for a person
 * limited to some customers, is not reached (every caller answers it as an unknown one).
 */
export function mayCut(context: FloorContext | OfficeContext, permission: Permission, workOrder: WorkOrderReach): boolean {
  if (context.audience === 'floor' && context.siteId !== workOrder.siteId) return false
  return reachesWorkOrder(actorOf(context), permission, workOrder)
}

/** The work order the caller cuts for or reads: one it may reach with the permission (else not found). */
export async function cuttingWorkOrder(caller: CommandCaller, workOrderId: string, permission: Permission): Promise<CutHeader> {
  const context = caller.factoryContext
  if (!context || (context.audience !== 'floor' && context.audience !== 'office')) throw new ForbiddenError()
  const workOrder = await caller.withClient((client) => readHeader(client, workOrderId))
  if (!workOrder || !mayCut(context, permission, workOrder)) throw new NotFoundError('Work order not found.', 'Ordine di lavoro non trovato.')
  return workOrder
}

// ---- views ------------------------------------------------------------------------------------------------------------------

export function entryView(entry: EntryRow, pieces: readonly CutPiece[]) {
  return {
    id: entry.id,
    workOrderId: entry.workOrderId,
    hideId: entry.hideId,
    lotId: entry.lotId,
    uom: entry.uom,
    areaUsed: text(entry.areaUsed),
    baseAreaUsed: text(entry.baseAreaUsed),
    remnantArea: text(entry.remnantArea),
    baseRemnantArea: text(entry.baseRemnantArea),
    reversalOfId: entry.reversalOfId,
    note: entry.note,
    workerId: entry.workerId,
    stationId: entry.stationId,
    deviceId: entry.deviceId,
    clientEventId: entry.clientEventId,
    deviceTime: at(entry.deviceTime),
    serverTime: toUtcIso(entry.serverTime),
    pieces: pieces.filter((piece) => piece.cutLogId === entry.id).map((piece) => ({ workOrderSizeId: piece.cellId, part: piece.part, pieces: piece.pieces })),
    // B-W2b-103: the table's checks written with it (who signed "Cut anyway" is the office cut log's, behind its gate).
    photoFileId: entry.photoFileId,
    measuredThicknessMm: entry.measuredThicknessMm ? entry.measuredThicknessMm.toFixed(2) : null,
    overrides: [...entry.overrides] as CutWarningKind[],
    overrideReason: entry.overrideReason,
  }
}

/** The cells the cutting table shows after a cut: garments of the hide's material cut and still to cut. */
async function cellsAfter(db: Reader, workOrder: CutHeader, material: Material) {
  const cells = await readCells(db, workOrder.id, workOrder.styleId)
  const planned = await readPlannedParts(db, workOrder.id)
  const pieces = await readLivePieces(db, workOrder.id)
  return cells.flatMap((cell) => {
    const parts = partsOf(planned, cell.id, material)
    if (parts.length === 0) return []
    const cut = piecesOf(pieces, cell.id)
    const sets = Math.min(...parts.map((part) => cut.get(part) ?? 0))
    return [{ workOrderSizeId: cell.id, colourwayCode: cell.colourwayCode, size: cell.size, quantity: cell.quantity, cut: sets, toCut: Math.max(0, cell.quantity - sets) }]
  })
}

// ---- the cut ----------------------------------------------------------------------------------------------------------------

export interface CutLineInput {
  readonly workOrderSizeId: string
  readonly sets?: number | undefined
  readonly parts?: readonly { readonly part: string; readonly pieces: number }[] | undefined
}

export interface AreaInput {
  readonly area: string
  readonly uom?: Uom | undefined
}

export interface CutInput {
  /** The scanned tag, or the hide's id: exactly one. */
  readonly code?: string | undefined
  readonly hideId?: string | undefined
  readonly lines: readonly CutLineInput[]
  /** Single parts without Hide done: the area they used. */
  readonly area?: AreaInput | undefined
  /** Hide done: the remnant set aside (with where it goes), or null (the rest is used: pieces and waste). */
  readonly done?: { readonly remnant: (AreaInput & { readonly toLocationId: string }) | null } | undefined
  /** The device's id for this event (A1 §3.8), unique per device. */
  readonly clientEventId: string
  /** When it happened, by the device's clock. */
  readonly occurredAt?: string | undefined
  readonly note?: string | null | undefined
  /** B-W2b-103 (MES-060): the photo of the hide on the table, uploaded first (POST /production/cutting/hides/:hideId/photos). */
  readonly photoFileId?: string | null | undefined
  /** B-W2b-103 (MES-064): the thickness measured at the table, in mm ("1.25"). */
  readonly measuredThicknessMm?: string | null | undefined
  /** owr-ov-ffloor (BLOCKS F22): the hide's lot cut under concession, with the reason (LOT_QUARANTINE / LOT_BLOCKED). Online only. */
  readonly override?: OverrideInput | undefined
}

/** B-W2b-103: a lead's verified "Cut anyway" (no PIN): who, the reason tile and its words, the warnings they signed for. */
export interface CutOverride {
  readonly leadWorkerId: string
  readonly reasonCode: CutOverrideReasonCode
  readonly reason: string
  readonly signed: readonly CutWarningKind[]
  /** owr-ov-c6 (BLOCKS C58): "Cut extra" — the lead signed more sets than the cell's garments (spares, samples). */
  readonly extra?: boolean
}

export interface CutResult {
  readonly cut: ReturnType<typeof entryView> | null
  /** The hide was issued to the work order by this cut (it was still in stock). */
  readonly issue: IssueResult['issue'] | null
  /** The remnant's REMNANT move (Hide done with a remnant). */
  readonly remnant: PostedMove | null
  /** B-W2b-100: the remnant's new tag (RM-…), when Hide done set one aside. */
  readonly remnantTag?: { readonly id: string; readonly code: string } | null
  readonly hide: { readonly id: string; readonly code: string; readonly state: HideState; readonly left: string; readonly closed: boolean }
  readonly cells: Awaited<ReturnType<typeof cellsAfter>>
  /** True when the device sent this event before (its client event id): the entry recorded then, nothing written now. */
  readonly replayed: boolean
}

/** The hide a request names, at the work order's site (another site's is not found). */
async function resolveHide(db: Reader, body: Pick<CutInput, 'code' | 'hideId'>, siteId: string): Promise<HideRow> {
  const named = [body.code, body.hideId].filter((value) => value !== undefined).length
  if (named !== 1) throw new ValidationError('Name the hide once: its scanned tag or its id.', [{ path: 'body', ...inWords('Exactly one of code, hideId.', 'Solo uno dei due: code o hideId.') }], 'Indica la pelle una volta sola: la sua etichetta scansionata, o la pelle scelta.')
  const hide = body.code !== undefined ? await readHideByCode(db, body.code) : await readHideById(db, body.hideId!)
  if (!hide || hide.siteId !== siteId) throw new ValidationError("Scan the hide's tag: this is not a hide of the work order's site.", [{ path: body.code !== undefined ? 'body/code' : 'body/hideId', ...inWords('Not a hide of this site.', 'Non è una pelle di questo stabilimento.') }], 'Scansiona l’etichetta della pelle: questa non è una pelle dello stabilimento dell’ordine di lavoro.')
  return hide
}

/** An area as the item's base unit (leather counts in an area unit; m², dm² and ft² convert by fixed factors). */
function baseAreaOf(item: ItemRow, area: AreaInput, path: string): string {
  const uom = area.uom ?? item.baseUom
  if (!['M2', 'DM2', 'FT2'].includes(uom)) throw new ValidationError('An area is given in m², dm² or ft².', [{ path: `${path}/uom`, ...inWords('M2, DM2 or FT2.', 'M2, DM2 o FT2.') }], 'Un’area si scrive in m², dm² o ft².')
  const base = baseQuantityOf({ quantity: area.area, uom }, unitsOf(item))
  if (base.problem) throw new ValidationError(base.problem.message, [{ path: `${path}/${base.problem.path}`, message: base.problem.message }])
  return base.baseQuantity
}

const material = (hide: HideRow, lot: LotRow): Material => ({ itemId: hide.itemId, itemColourId: lot.itemColourId })

/** B-W2b-103: the photo a cut names, a photo of this hide shared with the site's floor, stored (or waiting for its virus scan). */
async function assertHidePhoto(tx: CommandTools['tx'], hide: HideRow, photoFileId: string): Promise<void> {
  const file = await tx.storedFile.findFirst({ where: { id: photoFileId, recordType: 'Hide', recordId: hide.id, kind: 'PHOTO', floorSiteId: hide.siteId }, select: { status: true, scanStatus: true } })
  if (!file || !(file.status === 'AVAILABLE' || (file.status === 'QUARANTINED' && file.scanStatus === 'PENDING'))) {
    throw new ValidationError(`This is not a photo of hide ${hide.code} taken at this table: take the photo again.`, [{ path: 'body/photoFileId', ...inWords('Not a stored photo of this hide.', 'Non è una foto salvata di questa pelle.') }], `Questa non è una foto della pelle ${hide.code} fatta a questo tavolo: fai di nuovo la foto.`)
  }
}

/** The cut INSIDE a command: the locks, the issue when needed, the rules, the entry, the remnant, the hide's state. */
async function cutInCommand(tools: CommandTools, workOrderId: string, body: CutInput, key: string, override: CutOverride | null = null): Promise<CutResult> {
  const context = floorIn(tools)
  const { tx } = tools
  await lockWorkOrderIssues(tx, context.tenantId, workOrderId)
  const workOrder = await readHeader(tx, workOrderId)
  if (!workOrder || !mayCut(context, PRODUCTION_CUT, workOrder)) throw new NotFoundError('Work order not found.', 'Ordine di lavoro non trovato.')
  const hide = await resolveHide(tx, body, workOrder.siteId)
  await lockHideCuts(tx, context.tenantId, workOrder.siteId, hide.id)
  const lot = (await readLot(tx, hide.lotId))!
  const item = (await readItem(tx, hide.itemId))!
  // B-W2a-F1 hook (quality/holds checks.ts): a held hide, lot or work order, in words before anything is issued (the
  // database's CutLog_awaits_quality_hold and wave 5's CutLog_awaits_hold refuse the same).
  const held = await holdOnCut(tx, context, { hideId: hide.id, lotId: hide.lotId, workOrderId: workOrder.id })
  if (held) refused({ code: 'QUALITY_HOLD', message: held })
  // owr-ov-ffloor (BLOCKS F22, the floor's "Do it anyway…"): a hide of a lot in plain quarantine or blocked is cut under concession
  // by a person who holds quality.lots.override, with a reason; the hide's issue below and the database's CutLog check read the same
  // override. Anyone else, and a lot the law keeps out (chromium VI not PASS, REJECTED, a PPE part), meet today's refusal.
  const concession = usabilityOf(lot).usable ? null : cutConcessionCheck(lot, await isPpePart(tx, hide.itemId))
  const concedes = concession !== null && can(actorOf(context), QUALITY_LOTS_OVERRIDE, { companyId: workOrder.companyId, siteId: workOrder.siteId })
  const usedLot = concedes ? concededLot(lot) : lot
  const first = cuttableRefusal({ workOrder, hide, lot: usedLot })
  if (first) refused(first)
  const conceded = concedes ? await passChecks(tools, [concession!], body.override) : []
  const stationId = await workStationOf(tx, context.deviceId)
  // W2a B-W2a-35b hook (plant/checks.ts, Owner answer H1): a cutting station whose machines are all do-not-use cuts nothing (before anything is issued).
  const unsafe = await stationBlock(tx, stationId, await deviceStationOf(tx, context.deviceId))
  if (unsafe) refused({ code: 'MACHINE_UNSAFE', message: `${unsafe.message} ${unsafe.fix}`.trim() })
  // Who it names: the site's floor rules (409 in words, before anything is issued; the trigger checks the same).
  const subject = await floorRecordSubjectFor(tx, { siteId: workOrder.siteId, workerId: context.actorId, stationId })
  const createdById = subject.workerId ? context.actorId : null
  const occurredAt = body.occurredAt ? parseInstant(body.occurredAt)! : undefined
  // B-W2b-103: what the table's checks read, BEFORE the scan issues the hide (the issue consumes the hide's own reservation).
  const checkFacts = await readCheckFacts(tx, { workOrder, hide, lot, item })

  // A hide the work order does not hold yet is issued to it by the scan (whole, from wherever it lies: SCM-215, SCM-194).
  let ledger = (await readHideLedger(tx, workOrder.siteId, workOrder.id, [hide.id])).get(hide.id)!
  let issue: IssueResult['issue'] | null = null
  if (ledger.at.lte(0)) {
    // B-W2b-100: the table checks the shade itself (B-W2b-103: a warning a lead may pass), so the issue skips it here.
    // owr-ov-ffloor (F22): a lot cut under concession is issued under the same override (the issue offers it as a warning).
    issue = (
      await issueInCommand(
        tools,
        workOrder.id,
        { hideId: hide.id, ...(body.occurredAt ? { occurredAt: body.occurredAt } : {}), ...(conceded.length > 0 ? { override: body.override } : {}) },
        `${key}:issue`,
        'body',
        { shade: false, permission: PRODUCTION_CUT /* fix-pr-3: the cut's own right */, ...(conceded.length > 0 ? { overrides: true } : {}) },
      )
    ).issue
    ledger = (await readHideLedger(tx, workOrder.siteId, workOrder.id, [hide.id])).get(hide.id)!
  }
  const cut = (await readCutTotals(tx, workOrder.siteId, workOrder.id, [hide.id])).get(hide.id) ?? ZERO

  const leather = material(hide, lot)
  const cells = await readCells(tx, workOrder.id, workOrder.styleId)
  const cellOf = new Map(cells.map((cell) => [cell.id, cell]))
  const planned = await readPlannedParts(tx, workOrder.id)
  const pieces = await readLivePieces(tx, workOrder.id)
  const cutCells = new Map<string, CutCell>()
  for (const [index, line] of body.lines.entries()) {
    const cell = cellOf.get(line.workOrderSizeId)
    if (!cell) throw new ValidationError('This is not a cell of the work order.', [{ path: `body/lines/${index}/workOrderSizeId`, ...inWords('Not a cell of this work order.', 'Questa taglia non è di questo ordine di lavoro.') }], 'Questa taglia non è di questo ordine di lavoro.')
    const need = planned.filter((row) => row.cellId === cell.id && row.itemId === leather.itemId && row.itemColourId === leather.itemColourId).reduce((sum, row) => sum.plus(row.baseQuantity), ZERO)
    cutCells.set(cell.id, { id: cell.id, label: cellLabel(cell.colourwayCode, cell.size), quantity: cell.quantity, parts: partsOf(planned, cell.id, leather), need: need.toFixed(4), cut: piecesOf(pieces, cell.id) })
  }
  const remnantIn = body.done?.remnant ?? null
  const decisionFacts = {
    workOrder,
    hide,
    lot: usedLot,
    baseUom: item.baseUom,
    atWorkOrder: ledger.at.toFixed(4),
    cut: cut.toFixed(4),
    cells: cutCells,
    lines: body.lines.map((line) => ({ cellId: line.workOrderSizeId, sets: line.sets, parts: line.parts })),
    area: body.area && !body.done ? baseAreaOf(item, body.area, 'body/area') : null,
    done: body.done ? { remnant: remnantIn ? baseAreaOf(item, remnantIn, 'body/done/remnant') : '0' } : null,
    elsewhere: (await readElsewhere(tx, workOrder.siteId, hide.id, workOrder.id)).toFixed(4),
  }
  let decision = cutDecision(decisionFacts)
  let cutExtraLead: string | null = null
  // owr-ov-c6 (BLOCKS C58; the override kit): more sets than the cell's garments — "Cut extra" (spares, samples) only with a lead's
  // "Cut anyway" (their PIN, production.cut.override, a reason; never the cutter alone): 409 `override/CELL_ALL_CUT` without it.
  // The kit's note on every audit row of the cut; the lead named on the cut's own row (cutExtraLead).
  if (!decision.ok && decision.refusal.code === 'CELL_ALL_CUT') {
    const extra = { code: 'CELL_ALL_CUT', ...inBoth(decision.refusal.message, decision.refusal.it ?? decision.refusal.message), overridable: true }
    if (!override?.extra) throw new OverrideNeededError([extra])
    await passChecks(tools, [extra], { reason: override.reason, codes: ['CELL_ALL_CUT'] })
    decision = cutDecision({ ...decisionFacts, cutExtra: true })
    cutExtraLead = override.leadWorkerId
  }
  if (!decision.ok) return refused(decision.refusal)
  // B-W2b-100: a piece under the minimum remnant is waste, not stock (refused in words, before anything is written).
  if (remnantIn && new Dec(decision.remnant).gt(0)) {
    const small = await remnantSizeRefusalAt(tx, workOrder.siteId, { hideCode: hide.code, baseArea: decision.remnant, baseUom: item.baseUom })
    if (small) throw new RemnantRefusedError(small.code, small.message)
  }

  // B-W2b-219: the photo of the hide before its first cut, where the site asks it (ProductionSettings.hidePhotoRequired).
  if (decision.entry && decision.entry.pieces.length > 0) {
    const photo = await photoRefusal(tx, { siteId: workOrder.siteId, hideId: hide.id, hideCode: hide.code, photoFileId: body.photoFileId })
    if (photo) refused(photo)
  }

  // B-W2b-103: the table's checks of the pieces this entry cuts (Hide done that cuts nothing more is not checked: nothing is
  // cut). A warning no lead passed for this hide and work order stops the cut; "Cut anyway" passes what the lead signed for.
  const measuredMm = body.measuredThicknessMm?.trim() || null
  let overrides: CutWarningKind[] = []
  let lead: CutOverride | null = null
  if (decision.entry && decision.entry.pieces.length > 0) {
    const sets = [...new Set(body.lines.filter((line) => (line.sets ?? 0) > 0).map((line) => line.workOrderSizeId))]
    const singleParts = body.lines.flatMap((line) => (line.parts ?? []).filter((entry) => entry.pieces > 0 && entry.part.trim() !== '').map((entry) => ({ cellId: line.workOrderSizeId, part: entry.part.trim() })))
    const shaded = checkFacts.rule === 'GARMENT' && singleParts.length > 0 ? await readShadedPieces(tx, workOrder.id) : []
    const checks = evaluateChecks(checkFacts, { sets, singleParts, measuredMm, shaded })
    if (checks.standingWarnings.length > 0) {
      if (!override) throw new CutWarningsError(warningsRefusal(checks.standingWarnings, null), checks.standingWarnings)
      const unsigned = checks.standingWarnings.filter((warning) => !override.signed.includes(warning.kind))
      if (unsigned.length > 0) throw new CutWarningsError(warningsRefusal(unsigned, override.signed), unsigned)
      if (checks.standing.includes('THICKNESS') && measuredMm === null) {
        throw new ValidationError('Measure the hide\'s thickness at the table first: "Cut anyway" on the thickness records the measure the lead saw.', [{ path: 'body/cut/measuredThicknessMm', ...inWords('Required to cut anyway on the thickness.', 'Serve per tagliare comunque con questo spessore.') }], 'Prima misura lo spessore della pelle al tavolo: «Taglia comunque» sullo spessore salva la misura che il capo ha visto.')
      }
      overrides = kindsOf(checks.standingWarnings)
      lead = override
    }
  }
  if (decision.entry && body.photoFileId) await assertHidePhoto(tx, hide, body.photoFileId)

  let entry: EntryRow | null = null
  if (decision.entry) {
    const id = newId()
    const area = decision.entry.areaUsed
    const remnant = decision.entry.remnant
    await tx.cutLog.create({
      data: {
        id,
        siteId: workOrder.siteId,
        workOrderId: workOrder.id,
        lotId: hide.lotId,
        hideId: hide.id,
        // In the material's base unit (an area unit): the areas are their base areas.
        uom: item.baseUom,
        areaUsed: area,
        baseAreaUsed: area,
        remnantArea: remnant,
        baseRemnantArea: remnant,
        note: body.note?.trim() || null,
        workerId: subject.workerId,
        stationId: subject.stationId,
        deviceId: context.deviceId,
        clientEventId: body.clientEventId,
        deviceTime: occurredAt ?? null,
        serverTime: tools.now,
        createdById,
        // B-W2b-103: written with the entry (append-only), as the CutLog_cutting_rules trigger checks them.
        photoFileId: body.photoFileId ?? null,
        measuredThicknessMm: measuredMm,
        overrides,
        overrideLeadWorkerId: lead?.leadWorkerId ?? null,
        overrideReason: lead?.reason ?? null,
      },
      select: { id: true },
    })
    if (decision.entry.pieces.length > 0) {
      await tx.cutLogPiece.createMany({
        data: decision.entry.pieces.map((piece) => ({ id: newId(), siteId: workOrder.siteId, workOrderId: workOrder.id, cutLogId: id, workOrderSizeId: piece.cellId, part: piece.part, pieces: piece.pieces, serverTime: tools.now, createdById })),
      })
    }
    entry = (await readEntry(tx, id))!
    tools.audit({
      action: 'production.cut',
      recordType: 'CutLog',
      recordId: id,
      companyId: workOrder.companyId,
      siteId: workOrder.siteId,
      after: {
        ...(cutExtraLead ? { cutExtraLead } : {}), // owr-ov-c6 (C58): the lead who signed "Cut extra"
        workOrderId: workOrder.id,
        hideId: hide.id,
        lotId: hide.lotId,
        uom: item.baseUom,
        areaUsed: area,
        remnantArea: remnant,
        pattern: decision.entry.pattern,
        pieces: decision.entry.pieces,
        workerId: subject.workerId,
        stationId: subject.stationId,
        clientEventId: body.clientEventId,
        // B-W2b-103: the photo, the thickness measured, and "Cut anyway" (the lead, the tile, the warnings).
        photoFileId: body.photoFileId ?? null,
        measuredThicknessMm: measuredMm,
        ...(lead ? { overrides, overrideLeadWorkerId: lead.leadWorkerId, overrideReasonCode: lead.reasonCode, ...(lead.leadWorkerId === context.actorId ? { alone: true } : {}) } : {}),
      },
      ...(lead ? { reason: lead.reason } : {}),
    })
    // The cutter signed for their own cut: they are alone (cutAnyway asked it), and a second person who comes is told once.
    if (lead && lead.leadWorkerId === context.actorId) await markSaidAlone(tx, workOrder.companyId, context.actorId)
  }

  // The remnant goes back to stock AFTER the entry (the trigger's area check counts it at the work order).
  let remnant: PostedMove | null = null
  if (remnantIn && new Dec(decision.remnant).gt(0)) {
    const posted = await postMoves(
      tools,
      [
        {
          siteId: workOrder.siteId,
          reason: 'REMNANT',
          itemId: hide.itemId,
          itemColourId: lot.itemColourId,
          lotId: hide.lotId,
          hideId: hide.id,
          toLocationId: remnantIn.toLocationId,
          quantity: remnantIn.area,
          uom: remnantIn.uom ?? item.baseUom,
          workOrderId: workOrder.id,
          reference: workOrder.number,
          note: `Remnant of hide ${hide.code} after cutting.`,
          ...(occurredAt ? { occurredAt } : {}),
          // Found again by the undo of this entry.
          idempotencyKey: entry ? remnantKey(entry.id) : `${key}:remnant`,
        },
      ],
      { key, issuePath: () => 'body/done/remnant' },
    )
    remnant = posted[0] ?? null
  }
  // B-W2b-100: Hide done uses the hide's issued pieces; the remnant set aside gets its own tag.
  let remnantTag: { id: string; code: string } | null = null
  if (decision.closes) await remnantsOnClose(tools, hide.id, workOrder.id)
  if (remnant) {
    const row = await tagRemnantInCommand(tools, { move: remnant, hide: { id: hide.id, lotId: hide.lotId, itemId: hide.itemId }, baseUom: item.baseUom, source: 'CUT' })
    remnantTag = { id: row.id, code: row.code }
  }
  if (decision.hideState !== hide.state) {
    // A used-up hide names its closing entry: this one, or (Hide done used nothing more) the last cut that took what was
    // left. Reversing that entry, and only that one, opens the hide again (the …_production_leftovers_guards triggers).
    const closingCutLogId = decision.hideState === 'CONSUMED' ? (entry?.id ?? (await lastLiveEntryOf(tx, workOrder.siteId, workOrder.id, hide.id))) : null
    await tx.hide.update({ where: { id: hide.id }, data: { state: decision.hideState, closingCutLogId, version: { increment: 1 } }, select: { id: true } })
    tools.audit({
      action: 'production.hideState',
      recordType: 'Hide',
      recordId: hide.id,
      companyId: workOrder.companyId,
      siteId: workOrder.siteId,
      before: { state: hide.state },
      after: { state: decision.hideState, ...(closingCutLogId ? { closingCutLogId } : {}) },
    })
  }
  const cellsCut = entry ? cellTotals(decision.entry!.pieces) : []
  tools.audit({
    action: decision.entry ? 'production.cut' : 'production.closeHide',
    recordType: 'WorkOrder',
    recordId: workOrder.id,
    companyId: workOrder.companyId,
    siteId: workOrder.siteId,
    after: { cutLogId: entry?.id ?? null, hideId: hide.id, baseAreaUsed: decision.entry?.areaUsed ?? '0.0000', baseRemnantArea: decision.remnant, cells: cellsCut, issueId: issue?.id ?? null, remnantMoveId: remnant?.id ?? null, hideState: decision.hideState, closesHide: decision.closes },
  })
  const event = { subject: workOrder.id, companyId: workOrder.companyId, siteId: workOrder.siteId }
  if (entry) {
    tools.emit({
      ...event,
      type: 'production.cut_logged',
      payload: {
        workOrderId: workOrder.id,
        number: workOrder.number,
        partyId: workOrder.partyId, // B-PR-09: its one customer, for the office's live wall
        cutLogId: entry.id,
        hideId: hide.id,
        lotId: hide.lotId,
        baseAreaUsed: text(entry.baseAreaUsed),
        baseRemnantArea: text(entry.baseRemnantArea),
        cells: cellsCut,
        issueId: issue?.id ?? null,
        closesHide: decision.closes,
        hideState: decision.hideState,
        postedBy: 'FLOOR',
      },
    })
  }
  if (entry && lead && overrides.length > 0) {
    tools.emit({ ...event, type: 'production.cut_overridden', payload: { workOrderId: workOrder.id, number: workOrder.number, cutLogId: entry.id, hideId: hide.id, lotId: hide.lotId, overrides, reasonCode: lead.reasonCode } })
  }
  if (decision.closes) {
    tools.emit({
      ...event,
      type: 'production.hide_closed',
      payload: { workOrderId: workOrder.id, number: workOrder.number, partyId: workOrder.partyId /* B-PR-09 */, hideId: hide.id, lotId: hide.lotId, cutLogId: entry?.id ?? null, remnantMoveId: remnant?.id ?? null, baseRemnantArea: decision.remnant, hideState: decision.hideState, postedBy: 'FLOOR' },
    })
  }
  return {
    cut: entry ? entryView(entry, await readPieces(tx, [entry.id])) : null,
    issue,
    remnant,
    remnantTag,
    hide: { id: hide.id, code: hide.code, state: decision.hideState, left: decision.left, closed: decision.closes },
    cells: await cellsAfter(tx, workOrder, leather),
    replayed: false,
  }
}

const cellTotals = (pieces: readonly { readonly cellId: string; readonly pieces: number }[]) => {
  const totals = new Map<string, number>()
  for (const piece of pieces) totals.set(piece.cellId, (totals.get(piece.cellId) ?? 0) + piece.pieces)
  return [...totals.entries()].map(([workOrderSizeId, count]) => ({ workOrderSizeId, pieces: count }))
}

/** The idempotency key of the remnant's move of an entry (REMNANT; a RETURN before B-W2b-100): the undo finds it by it. */
export const remnantKey = (cutLogId: string) => `production.cut.remnant:${cutLogId}`

/** The entry a device recorded under this client event id, as the answer to a resent event. */
async function recordedBefore(caller: CommandCaller, context: FloorContext, workOrderId: string, body: CutInput): Promise<CutResult | null> {
  const found = await caller.withClient(async (client) => {
    const row = await client.cutLog.findFirst({ where: { deviceId: context.deviceId, clientEventId: body.clientEventId }, select: { id: true } })
    if (!row) return null
    const entry = (await readEntry(client, row.id))!
    const workOrder = (await readHeader(client, entry.workOrderId))!
    const hide = (await readHideById(client, entry.hideId))!
    const lot = (await readLot(client, hide.lotId))!
    const ledger = (await readHideLedger(client, workOrder.siteId, workOrder.id, [hide.id])).get(hide.id)!
    const cut = (await readCutTotals(client, workOrder.siteId, workOrder.id, [hide.id])).get(hide.id) ?? ZERO
    return { entry, workOrder, hide, pieces: await readPieces(client, [entry.id]), cells: await cellsAfter(client, workOrder, material(hide, lot)), left: Dec.max(ZERO, ledger.at.minus(cut)) }
  })
  if (!found) return null
  const sameHide = body.hideId !== undefined ? body.hideId === found.hide.id : body.code?.trim() === found.hide.code
  if (found.entry.workOrderId !== workOrderId || !sameHide) {
    throw new ConflictError(`This device recorded client event ${body.clientEventId} for another cut; send a new client event id for a new cut.`, 'Questo dispositivo ha già salvato questa azione per un altro taglio: fai una nuova azione per un nuovo taglio.')
  }
  return {
    cut: entryView(found.entry, found.pieces),
    issue: null,
    remnant: null,
    hide: { id: found.hide.id, code: found.hide.code, state: found.hide.state, left: text(found.left), closed: found.left.isZero() && (found.hide.state === 'REMNANT' || found.hide.state === 'CONSUMED') },
    cells: found.cells,
    replayed: true,
  }
}

/**
 * The site's floor is ready for real work (B-W1-36, B-W1-37), or a 409 in the gate's words. The gate reads the DPIA and
 * the legal basis, which the floor role may not: it runs in the tenant's system context, on a view of the request
 * (`withClient` follows the view's context, as platform/privacy's public notice does).
 */
async function assertFloorReady(caller: CommandCaller, context: FloorContext, siteId: string): Promise<void> {
  const system = Object.create(caller) as CommandCaller & { factoryContext: CommandCaller['factoryContext'] }
  system.factoryContext = systemContext(context.tenantId, context.requestId)
  const refusal = floorReadyRefusal(await system.withClient((client) => floorReadinessFor(client, siteId, serverClock.now())))
  if (refusal) refused(refusal)
}

/**
 * The floor's cut (and Hide done): one command, offline-safe by the device's client event id. B-W2b-103: `override` is a lead's
 * verified "Cut anyway" (cutAnyway below; never from the queue): it reaches the command's input without the PIN.
 */
export async function logCut(caller: CommandCaller, workOrderId: string, body: CutInput, idempotencyKey?: string, override: CutOverride | null = null): Promise<CutResult> {
  const context = floorOf(caller)
  const workOrder = await cuttingWorkOrder(caller, workOrderId, PRODUCTION_CUT)
  const problem = measuredThicknessProblem(body.measuredThicknessMm)
  if (problem) throw new ValidationError(problem, [{ path: 'body/measuredThicknessMm', message: problem }])
  const before = await recordedBefore(caller, context, workOrderId, body)
  if (before) return before
  await assertFloorReady(caller, context, workOrder.siteId)
  const occurredAt = body.occurredAt ? parseInstant(body.occurredAt)! : undefined
  try {
    const { result } = await command(
      caller,
      { name: 'production.cut', idempotencyKey, input: { workOrderId, ...body, ...(override ? { override } : {}) }, ...(occurredAt ? { deviceTime: occurredAt } : {}) },
      (tools) => cutInCommand(tools, workOrderId, body, `production.cut:${idempotencyKey ?? `g-${newId()}`}`, override),
    )
    return result
  } catch (error) {
    // The same event sent twice at once under two keys: the first one's entry is the answer (the unique key refused the second).
    const raced = await recordedBefore(caller, context, workOrderId, body).catch(() => null)
    if (raced) return raced
    throw error
  }
}

export interface CutAnywayInput {
  readonly cut: CutInput
  /** The lead: their badge, scanned, or their worker id, picked by name (exactly one); and their own PIN (never stored). */
  readonly lead: LeadInput
  readonly reasonCode: CutOverrideReasonCode
  readonly note?: string | undefined
  /** The warnings the card showed and the lead signed for (factory-domain production/cutting/checks CUT_WARNING_KINDS). */
  readonly warnings: readonly CutWarningKind[]
  /** owr-ov-c6 (BLOCKS C58): "Cut extra" — the lead signs more sets than the cell's garments (spares, samples). */
  readonly extra?: boolean | undefined
}

/**
 * B-W2b-103 (design floor.hidecut pop-up "Cut anyway?": what differs, a reason tile, the lead's PIN): the cut, sent again with
 * the lead who lets it through. The lead is proved first (modules/production/guards proveLead: badge or name, their own PIN,
 * the same refusal for a wrong badge or PIN, a wrong PIN counted on them) with their own floor roles' production.cut.override,
 * never the cutter; then the cut runs as any cut, carrying the verified override, which passes the warnings the lead signed
 * for. A warning that stands and was not signed for refuses it again (CUT_WARNING). The answer says what was overridden, or
 * null when nothing stood any more.
 */
export async function cutAnyway(request: FastifyRequest, workOrderId: string, body: CutAnywayInput, idempotencyKey?: string) {
  const context = floorOf(request)
  if ((body.lead.badgeCode === undefined) === (body.lead.workerId === undefined)) {
    throw new ValidationError('The lead scans their badge or picks their name, then enters their PIN.', [{ path: 'body/lead', ...inWords('Send a badge code or a worker id, not both.', 'Manda il badge o la persona, non tutti e due.') }], 'Il capo scansiona il suo badge o sceglie il suo nome, poi digita il PIN.')
  }
  // owr-ov-c6 (C58): the lead signs a warning, "Cut extra", or both.
  if (body.warnings.length === 0 && body.extra !== true) {
    throw new ValidationError('Name the warnings the lead signs for, or "Cut extra".', [{ path: 'body/warnings', ...inWords('At least one warning, or extra.', 'Almeno un avviso, o il taglio in più.') }], 'Di’ per quali avvisi firma il capo, o «Taglio extra».')
  }
  await cuttingWorkOrder(request, workOrderId, PRODUCTION_CUT)
  const proved = await proveLead(request, context, body.lead, PRODUCTION_CUT_OVERRIDE)
  if (!proved) refused(leadPinWrong())
  const note = body.note?.trim() || null
  const self = proved!.workerId === context.actorId
  const alone = self && (await request.withClient((db) => madeAlone(db, { identity: { workerIds: new Set([context.actorId]), userIds: new Set() }, workOrderIds: [workOrderId], permission: PRODUCTION_CUT_OVERRIDE })))
  const refusal = cutOverrideRefusal({ leadId: proved!.workerId, cutterId: context.actorId, alone, mayOverride: proved!.may, reasonCode: body.reasonCode, note })
  if (refusal) refused(refusal)
  const result = await logCut(request, workOrderId, body.cut, idempotencyKey, { leadWorkerId: proved!.workerId, reasonCode: body.reasonCode, reason: cutOverrideReasonText(body.reasonCode, note), signed: [...new Set(body.warnings)], ...(body.extra ? { extra: true } : {}) /* owr-ov-c6 (C58) */ })
  const overrides = result.cut?.overrides ?? []
  return { ...result, override: overrides.length > 0 ? { overrides, reasonCode: body.reasonCode } : null }
}

// ---- undo and correction ------------------------------------------------------------------------------------------------------

/** Reverses one entry INSIDE the caller's command: the locks, the checks, the mirror entry, and (undo) its remnant's return. */
async function reverseInCommand(tools: CommandTools, original: EntryRow, options: { readonly undo: boolean; readonly reason: string; readonly key: string }) {
  const context = tools.context as FloorContext | OfficeContext
  const { tx } = tools
  await lockWorkOrderIssues(tx, context.tenantId, original.workOrderId)
  const workOrder = (await readHeader(tx, original.workOrderId))!
  await lockHideCuts(tx, context.tenantId, original.siteId, original.hideId)
  const hide = (await readHideById(tx, original.hideId))!
  const reversed = (await tx.cutLog.count({ where: { reversalOfId: original.id } })) > 0
  const facts = { entry: { id: original.id, reversalOfId: original.reversalOfId, reversed }, workOrder, hide, bundles: await readBundlesOf(tx, original.id) }
  // The closing entry of a used-up hide: its reversal opens the hide again (B-W1-40's gap: a wrong closing cut).
  const reopens = closesHide(facts)
  if (options.undo) {
    const floor = context as FloorContext
    const own = original.deviceId === floor.deviceId && (original.createdById === null || original.createdById === floor.actorId)
    const latest = (await latestEntryOf(tx, original.siteId, floor.deviceId)) === original.id
    const refusal = undoRefusal({ ...facts, own, latest })
    if (refusal) refused(refusal)
  } else {
    const refusal = correctionRefusal(facts)
    if (refusal) refused(refusal)
  }
  // The mirror names who the site's rules name: the cutter undoing their own entry, or the entry's own worker or station.
  const subject =
    context.audience === 'floor'
      ? await floorRecordSubjectFor(tx, { siteId: original.siteId, workerId: context.actorId, stationId: await workStationOf(tx, context.deviceId) })
      : await floorRecordSubjectFor(tx, { siteId: original.siteId, workerId: original.workerId, stationId: original.stationId })
  const createdById = context.audience === 'office' ? context.actorId : subject.workerId ? context.actorId : null
  const id = newId()
  await tx.cutLog.create({
    data: {
      id,
      siteId: original.siteId,
      workOrderId: original.workOrderId,
      lotId: original.lotId,
      hideId: original.hideId,
      uom: original.uom,
      areaUsed: original.areaUsed,
      baseAreaUsed: original.baseAreaUsed,
      remnantArea: original.remnantArea,
      baseRemnantArea: original.baseRemnantArea,
      reversalOfId: original.id,
      note: options.reason,
      workerId: subject.workerId,
      stationId: subject.stationId,
      deviceId: context.audience === 'floor' ? context.deviceId : null,
      clientEventId: `${options.undo ? 'undo' : 'correct'}:${original.id}`,
      deviceTime: null,
      serverTime: tools.now,
      createdById,
    },
    select: { id: true },
  })
  // The undo of Hide done takes its remnant back to the work order too (while it is still where it went).
  let remnantReturnReversed = false
  if (options.undo) {
    const move = await tx.stockMove.findFirst({ where: { idempotencyKey: remnantKey(original.id) }, select: LEDGER_SELECT })
    if (move && (await tx.stockMove.count({ where: { reversalOfId: move.id } })) === 0) {
      // B-W2b-100: its tag must still lie where it went (refused in words when it was issued or scrapped since).
      await assertRemnantMoveReversible(tx, [move.id])
      await postMoves(tools, [{ ...reversalOf({ ...move, quantity: move.quantity.toString(), baseQuantity: move.baseQuantity.toString() }, options.reason), uom: move.uom }], { key: `${options.key}:remnant`, issuePath: () => 'body' })
      remnantReturnReversed = true
      await remnantsOnMoveReversed(tools, move)
    }
  }
  // B-W2b-100: the closing entry of a used-up hide reversed gives the pieces that close used back (a remnant's move reversed
  // did it above: remnantsOnMoveReversed).
  if (reopens) await remnantsOnReopen(tools, hide.id, original.workOrderId)
  // After the mirror (the Hide trigger opens a used-up hide only once its closing entry is reversed).
  const hideState: HideState = stateAfterReversal({ state: hide.state, reopens, remnantReturnReversed })
  if (hideState !== hide.state) {
    await tx.hide.update({ where: { id: hide.id }, data: { state: hideState, ...(reopens ? { closingCutLogId: null } : {}), version: { increment: 1 } }, select: { id: true } })
    tools.audit({
      action: 'production.hideState',
      recordType: 'Hide',
      recordId: hide.id,
      companyId: workOrder.companyId,
      siteId: workOrder.siteId,
      before: { state: hide.state, ...(reopens ? { closingCutLogId: original.id } : {}) },
      after: { state: hideState },
    })
  }
  const action = options.undo ? 'production.undoCut' : 'production.correctCut'
  tools.audit({ action, recordType: 'CutLog', recordId: id, companyId: workOrder.companyId, siteId: workOrder.siteId, after: { reversalOfId: original.id, hideId: original.hideId, baseAreaUsed: text(original.baseAreaUsed), remnantReturnReversed }, reason: options.reason })
  tools.audit({ action, recordType: 'WorkOrder', recordId: workOrder.id, companyId: workOrder.companyId, siteId: workOrder.siteId, after: { cutLogId: id, reversedId: original.id, hideId: original.hideId }, reason: options.reason })
  tools.emit({
    type: 'production.cut_reversed',
    subject: workOrder.id,
    companyId: workOrder.companyId,
    siteId: workOrder.siteId,
    payload: {
      workOrderId: workOrder.id,
      number: workOrder.number,
      partyId: workOrder.partyId, // B-PR-09
      cutLogId: id,
      reversedId: original.id,
      undo: options.undo,
      hideId: original.hideId,
      baseAreaUsed: text(original.baseAreaUsed),
      remnantReturnReversed,
      hideState,
      postedBy: context.audience === 'floor' ? 'FLOOR' : 'OFFICE',
    },
  })
  const lot = (await readLot(tx, original.lotId))!
  const ledger = (await readHideLedger(tx, workOrder.siteId, workOrder.id, [hide.id])).get(hide.id)!
  const left = Dec.max(ZERO, ledger.at.minus((await readCutTotals(tx, workOrder.siteId, workOrder.id, [hide.id])).get(hide.id) ?? ZERO))
  return {
    reversal: entryView((await readEntry(tx, id))!, []),
    reversedId: original.id,
    remnantReturnReversed,
    hide: { id: hide.id, code: hide.code, state: hideState, left: text(left), closed: false },
    cells: await cellsAfter(tx, workOrder, material(hide, lot)),
  }
}

const UNDO_NOTE = 'Undone by the cutter before the next cut (logged by mistake).'

/** The entry a reversal names, visible to the caller with the permission (else not found). */
async function namedEntry(caller: CommandCaller, cutLogId: string, permission: Permission): Promise<EntryRow> {
  const entry = await caller.withClient((client) => readEntry(client, cutLogId))
  if (!entry) throw new NotFoundError('Cut log entry not found.', 'Registrazione di taglio non trovata.')
  // B-PR-04b (the brand wall): an entry of a work order the caller does not reach answers as an unknown entry.
  await cuttingWorkOrder(caller, entry.workOrderId, permission).catch((error: unknown) => {
    throw error instanceof NotFoundError ? new NotFoundError('Cut log entry not found.', 'Registrazione di taglio non trovata.') : error
  })
  return entry
}

/** The cutter's own last entry on this device, undone before the next one. */
export async function undoCut(caller: CommandCaller, cutLogId: string, idempotencyKey?: string) {
  floorOf(caller)
  const entry = await namedEntry(caller, cutLogId, PRODUCTION_CUT)
  const { result } = await command(caller, { name: 'production.undoCut', idempotencyKey, input: { cutLogId } }, (tools) =>
    reverseInCommand(tools, entry, { undo: true, reason: UNDO_NOTE, key: `production.undoCut:${idempotencyKey ?? `g-${newId()}`}` }),
  )
  return result
}

/** The office's correction of any live entry: a mirror entry, with the reason. */
export async function correctCut(caller: CommandCaller, cutLogId: string, body: { readonly reason: string }, idempotencyKey?: string) {
  officeOf(caller)
  const entry = await namedEntry(caller, cutLogId, PRODUCTION_CUT_CORRECT)
  const reason = body.reason.trim()
  const { result } = await command(caller, { name: 'production.correctCut', idempotencyKey, input: { cutLogId, reason } }, (tools) =>
    reverseInCommand(tools, entry, { undo: false, reason: `Corrected by the office: ${reason}`, key: `production.correctCut:${idempotencyKey ?? `g-${newId()}`}` }),
  )
  // Read after the command, so a replay of the same request follows the gate as it stands now, not the stored answer (B-W2b-F4).
  const who = await caller.withClient((client) => workerGateFor(client, entry.siteId))
  return { ...result, reversal: { ...result.reversal, workerId: who.id(result.reversal.workerId), workerHidden: who.hidden(result.reversal.workerId) } }
}
