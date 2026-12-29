import { type BusinessDate, businessDate } from '@nexus/factory-domain/core/time'
import { usabilityOf } from '@nexus/factory-domain/planning/usable'
import { sizeFitsStyle } from '@nexus/factory-domain/product/styles/to-measure'
import { COMMITTED_STATUSES } from '@nexus/factory-domain/production/work-orders/machine'
import {
  batchCheck,
  bomCheck,
  cellsCheck,
  certificateCheck,
  labelCheck,
  materialLines,
  releaseChecklist,
  revisionCheck,
  type CellGate,
  type MaterialFacts as MaterialNeedFacts,
  type MaterialLine,
  type ReleaseChecklist,
} from '@nexus/factory-domain/production/work-orders/release'
import { planMaterials, planOperations, type BomGap, type MissingWorkCentre, type PlannedMaterial, type PlannedOperation, type SpecCell } from '@nexus/factory-domain/production/work-orders/spec'
import { repairNotRequired, repairWorkCentreCheck } from '@nexus/factory-domain/production/work-orders/repair'
// B-W2a-46 (MES-004): the release's W2a blockers, holds and the plan's readiness.
import { holdsCheck, materialReadinessCheck } from '@nexus/factory-domain/production/work-orders/blockers'
import { materialReadinessOf, readReleaseBlockers, type PlanCache, type ReleaseBlockerFacts } from './release/blockers'
// B-W2b-231 (PRD-191): a cell outside what the revision is released for waits for a later release of it.
import { scopedCellsCheck, type WorkOrderScope } from '@nexus/factory-domain/product/release/work-orders'
import { ownLabelOf } from '../../compliance/labels/own-label'
import { labelRoomOf } from '../../compliance/labels/room'
import { workOrderScopeOf } from '../../product/release/scope'
// B-W2b-368 (XF1:01): a made-to-measure unit is released once its measures are confirmed (the factory review), made-to-measure on.
import { readUnitCells, unitCellsCheck, type UnitCell } from './mtm-cells'
// owr-ov-b1 (BLOCKS B11): W1's certificate check honours the compliance gate's own override in force.
import { certificateOverridden, type CertificateOverride } from '@nexus/factory-domain/production/work-orders/release-overrides'
import { isCertificateCoverage } from '@nexus/factory-domain/compliance/requirements/rules'
import { overridesFor } from '../../compliance/gates/facts'
import { gateRequirements } from '../../compliance/requirements/store'
import type { UnusableReason } from '@nexus/factory-domain/planning/usable'
import { decimalOf, decimalText } from '@nexus/factory-domain/product/units/units'
import { ZERO, type Decimal } from '@nexus/factory-domain/tax/decimal'
import { certificatesOfCells } from '../../compliance/certificates/of-cell'
// B-W2b-254: W1's CERTIFICATE check follows the certificate-coverage requirement (the company may lift its release block).
import { certificateBlocksRelease, RELEASE_NOT_GATED } from '../../compliance/gates/at-steps'
import { uncountedItems } from '../../planning/counted'
import { withQualityHolds } from '../../planning/inputs'
import { atWorkshopsFor, lotFactsOf, readLots, readStock } from '../../planning/store'
import { readLines, readMaterials, type LineRecord, type MaterialFacts } from '../../product/bom/store'
import { readSteps, type StepRecord } from '../../product/routing/read'
// B-W2b-225 (PRD-128): a step only for some cells is copied when a cell needs it.
import type { StepVariants } from '@nexus/factory-domain/product/routing-depth/rules'
import { readStepVariants, stepsForWorkOrder, workCentresCheck } from './routing-copy'
import { companyDay } from '../../../core/zones'
import {
  cellLabel,
  dec,
  hasSeries,
  readCells,
  readLabel,
  readOrders,
  readReleasedRevision,
  readRevision,
  SITE_COLUMNS,
  STYLE_COLUMNS,
  type CellRow,
  type Header,
  type LabelRow,
  type OrderRow,
  type Reader,
  type RevisionRow,
  type SiteRow,
  type StyleRow,
} from './store'

/**
 * What the record, the release check and the release read about a work order (B-W1-38), with one reader: a scoped
 * client for the screens, the release command's transaction for the release (so the check and the write see the same
 * rows). Queries run one after another (one connection runs one query at a time).
 */

// ---- the work order and its spec ------------------------------------------------------------------------------------

export interface Basics {
  readonly workOrder: Header
  readonly style: StyleRow
  readonly site: SiteRow
  readonly cells: CellRow[]
  readonly orders: OrderRow[]
  readonly revision: RevisionRow | null
  readonly label: LabelRow | null
  /** The product's own label, read when neither the work order nor its revision names one (compliance/labels/own-label). */
  readonly ownLabel: LabelRow | null
}

export async function readBasics(db: Reader, workOrder: Header): Promise<Basics> {
  const style = await db.style.findUniqueOrThrow({ where: { id: workOrder.styleId }, select: STYLE_COLUMNS })
  const site = await db.site.findUniqueOrThrow({ where: { id: workOrder.siteId }, select: SITE_COLUMNS })
  const cells = await readCells(db, workOrder.id, style.sizes)
  // B-W2b-284: a SAMPLE cell of an internal or uncharged round names no order.
  const orders = await readOrders(db, cells.flatMap((cell) => (cell.salesOrderId === null ? [] : [cell.salesOrderId])))
  const revision = await readRevision(db, workOrder.styleRevisionId)
  // A released work order carries its frozen label template; a draft shows its revision's.
  const label = await readLabel(db, workOrder.labelTemplateId ?? revision?.labelTemplateId ?? null)
  const ownLabel = revision && !label ? await ownLabelOf(db, workOrder.styleId, revision.id) : null
  return { workOrder, style, site, cells, orders, revision, label, ownLabel }
}

export interface WorkCentreRow {
  readonly id: string
  readonly code: string
  readonly name: string
  readonly kind: PlannedOperation['workCentreKind']
  readonly status: string
}

/** The revision's routing, BOM and materials, and the site's work centres: what the spec is built from. */
export interface SpecParts {
  readonly steps: StepRecord[]
  readonly lines: LineRecord[]
  readonly materials: Map<string, MaterialFacts>
  readonly itemColours: Map<string, { id: string; itemId: string; code: string; name: string }>
  readonly centres: WorkCentreRow[]
  /** B-W2b-225: what each step is for, by step id (none read: every step for every cell). */
  readonly variants?: ReadonlyMap<string, StepVariants>
}

export async function readSpecParts(db: Reader, revisionId: string | null, siteId: string, extraItemIds: readonly string[] = []): Promise<SpecParts> {
  const steps = revisionId ? await readSteps(db, revisionId) : []
  const lines = revisionId ? await readLines(db, revisionId) : []
  const { materials, colours } = await readMaterials(db, [...lines.map((line) => line.itemId), ...extraItemIds])
  const centres = await db.workCentre.findMany({ where: { siteId }, select: { id: true, code: true, name: true, kind: true, status: true }, orderBy: { code: 'asc' } })
  const variants = await readStepVariants(db, revisionId)
  return { steps, lines, materials, itemColours: colours, centres, variants }
}

export const specCellsOf = (cells: readonly CellRow[]): SpecCell[] =>
  cells.map((cell) => ({ id: cell.id, colourwayId: cell.colourwayId, colourwayCode: cell.colourwayCode, size: cell.size, quantity: cell.quantity }))

/** The frozen spec the release would write now: operations at the site's work centres, BOM line × cell. */
export interface SpecPlan {
  readonly operations: PlannedOperation[]
  readonly missing: MissingWorkCentre[]
  readonly materials: PlannedMaterial[]
  readonly gaps: BomGap[]
}

export function planSpec(parts: SpecParts, cells: readonly CellRow[]): SpecPlan {
  const { operations, missing } = planOperations(stepsForWorkOrder(parts.steps, parts.variants, cells).kept, parts.centres)
  const { materials, gaps } = planMaterials(
    parts.lines,
    specCellsOf(cells),
    (itemId) => parts.materials.get(itemId)?.units,
    (itemId) => parts.materials.get(itemId)?.code ?? itemId,
  )
  return { operations, missing, materials, gaps }
}

// ---- material: needed, issued, usable, promised -------------------------------------------------------------------------

const keyOf = (itemId: string, itemColourId: string | null): string => `${itemId}|${itemColourId ?? '-'}`

/** Net issued per work order, material and colour: moves out of a location to the work order, less moves back. */
export async function readIssued(db: Reader, siteId: string, workOrderIds: readonly string[]): Promise<Map<string, Decimal>> {
  const net = new Map<string, Decimal>()
  if (workOrderIds.length === 0) return net
  const by = ['workOrderId', 'itemId', 'itemColourId'] as const
  const out = await db.stockMove.groupBy({ by: [...by], where: { siteId, workOrderId: { in: [...workOrderIds] }, fromLocationId: { not: null }, toLocationId: null }, _sum: { baseQuantity: true } })
  const back = await db.stockMove.groupBy({ by: [...by], where: { siteId, workOrderId: { in: [...workOrderIds] }, fromLocationId: null, toLocationId: { not: null } }, _sum: { baseQuantity: true } })
  const add = (row: (typeof out)[number], sign: 1 | -1) => {
    const key = `${row.workOrderId}|${keyOf(row.itemId, row.itemColourId)}`
    const quantity = dec(row._sum.baseQuantity)
    net.set(key, (net.get(key) ?? ZERO).plus(sign === 1 ? quantity : quantity.negated()))
  }
  for (const row of out) add(row, 1)
  for (const row of back) add(row, -1)
  return net
}

/**
 * For each material and colour the work order plans: planned, already issued to it, usable on hand at the site, held
 * there (not usable, per reason), and still to issue to the site's other released work orders.
 */
export async function readMaterialNeeds(db: Reader, workOrder: Pick<Header, 'id' | 'siteId' | 'partyId'>, planned: readonly PlannedMaterial[], parts: SpecParts): Promise<MaterialNeedFacts[]> {
  const plannedBy = new Map<string, { itemId: string; itemColourId: string | null; baseUom: string; quantity: Decimal }>()
  for (const row of planned) {
    const key = keyOf(row.itemId, row.itemColourId)
    const entry = plannedBy.get(key) ?? { itemId: row.itemId, itemColourId: row.itemColourId, baseUom: row.baseUom, quantity: ZERO }
    plannedBy.set(key, { ...entry, quantity: entry.quantity.plus(row.baseQuantity) })
  }
  if (plannedBy.size === 0) return []
  // What no order can be short of (sewing thread, tape by the metre) stops no release either.
  const uncounted = await uncountedItems(db, workOrder.siteId, [...plannedBy.values()].map((entry) => entry.itemId))
  for (const [key, entry] of plannedBy) if (uncounted.has(entry.itemId)) plannedBy.delete(key)
  const itemIds = [...new Set([...plannedBy.values()].map((entry) => entry.itemId))]

  const issued = await readIssued(db, workOrder.siteId, [workOrder.id])
  // This customer's own goods may be used for it, another's never; what its kit has at a workshop is there for it and for no other work.
  // What is on hold, or lies on the hold shelf, is here and not to be used, as the plan counts it (planning/inputs).
  const read = await readStock(db, workOrder.siteId, itemIds, workOrder.partyId)
  const { stock, lots: known } = await withQualityHolds(db, workOrder.siteId, read, (await readLots(db, read.flatMap((row) => (row.lotId ? [row.lotId] : [])))).map(lotFactsOf))
  const atWorkshops = new Map<string, Decimal>()
  for (const row of await atWorkshopsFor(db, workOrder.siteId)) {
    const key = `${row.workOrderId}|${keyOf(row.itemId, row.itemColourId)}`
    atWorkshops.set(key, (atWorkshops.get(key) ?? ZERO).plus(row.quantity))
  }
  const lots = new Map(known.map((lot) => [lot.id, lot]))
  const usable = new Map<string, Decimal>()
  const held = new Map<string, Map<UnusableReason, Decimal>>()
  for (const row of stock) {
    const key = keyOf(row.itemId, row.itemColourId)
    const lot = row.lotId ? lots.get(row.lotId) : null
    // A lot without facts stands for goods on hold.
    const usability = lot === undefined ? ({ usable: false, reason: 'QUALITY_HOLD' } as const) : usabilityOf(lot)
    if (usability.usable) usable.set(key, (usable.get(key) ?? ZERO).plus(row.quantity))
    else {
      const reasons = held.get(key) ?? new Map<UnusableReason, Decimal>()
      reasons.set(usability.reason, (reasons.get(usability.reason) ?? ZERO).plus(row.quantity))
      held.set(key, reasons)
    }
  }

  // The site's other released work orders: what each still needs of these materials (planned less issued, from 0).
  const others = await db.workOrderMaterial.groupBy({
    by: ['workOrderId', 'itemId', 'itemColourId'],
    where: { siteId: workOrder.siteId, itemId: { in: itemIds }, workOrderId: { not: workOrder.id }, workOrder: { status: { in: [...COMMITTED_STATUSES] } } },
    _sum: { baseQuantity: true },
  })
  const othersIssued = await readIssued(db, workOrder.siteId, [...new Set(others.map((row) => row.workOrderId))])
  const committed = new Map<string, Decimal>()
  for (const row of others) {
    const key = keyOf(row.itemId, row.itemColourId)
    const still = dec(row._sum.baseQuantity).minus(othersIssued.get(`${row.workOrderId}|${key}`) ?? ZERO).minus(atWorkshops.get(`${row.workOrderId}|${key}`) ?? ZERO)
    if (still.gt(0)) committed.set(key, (committed.get(key) ?? ZERO).plus(still))
  }

  return [...plannedBy.entries()].map(([key, entry]) => {
    const material = parts.materials.get(entry.itemId)
    const colour = entry.itemColourId ? parts.itemColours.get(entry.itemColourId) : undefined
    return {
      itemId: entry.itemId,
      itemColourId: entry.itemColourId,
      label: `${material?.code ?? entry.itemId}${colour ? ` ${colour.code}` : ''}`,
      baseUom: entry.baseUom,
      planned: decimalText(entry.quantity),
      issued: decimalText(issued.get(`${workOrder.id}|${key}`) ?? ZERO),
      usable: decimalText((usable.get(key) ?? ZERO).plus(atWorkshops.get(`${workOrder.id}|${key}`) ?? ZERO)),
      committed: decimalText(committed.get(key) ?? ZERO),
      held: [...(held.get(key) ?? new Map<UnusableReason, Decimal>()).entries()].map(([reason, quantity]) => ({ reason, quantity: decimalText(quantity) })),
    }
  })
}

// ---- certificate and deposit --------------------------------------------------------------------------------------------

/** The certificate gate for every cell on the day (compliance/certificates/of-cell: one read of the style's coverages). */
export async function readGates(db: Reader, styleId: string, cells: readonly CellRow[], date: BusinessDate): Promise<CellGate[]> {
  const answers = await certificatesOfCells(db, new Map(cells.map((cell) => [cell.id, { ...cell, styleId }])), date)
  return cells.map((cell) => {
    const result = answers.get(cell.id)!
    return {
      cellId: cell.id,
      label: cellLabel(cell),
      outcome: result.outcome,
      certificateNumber: result.certificate?.number ?? null,
      validTo: result.certificate?.validTo ?? null,
      reasons: result.reasons.map((reason) => reason.message),
      message: result.message,
    }
  })
}

// ---- the release check --------------------------------------------------------------------------------------------------

export interface ReleaseFacts extends Basics {
  readonly current: RevisionRow | null
  readonly parts: SpecParts
  readonly spec: SpecPlan
  readonly gates: CellGate[]
  readonly material: MaterialLine[]
  readonly batchSeries: boolean
  /** B-W2a-46: the holds naming the work order and the plan's readiness (./release/blockers). */
  readonly blockers: ReleaseBlockerFacts
  /** B-W2b-231: what its revision is released for (null: every colourway and size). */
  readonly scope: WorkOrderScope | null
  /** B-W2b-368: a MADE_TO_MEASURE work order's cell with its revision and review (null for any other kind). */
  readonly units?: UnitCell[] | null
  /** owr-ov-b1 (BLOCKS B11): the compliance gate's certificate override of this release in force (null: none). */
  readonly certificateOverride?: CertificateOverride | null
}

/**
 * A repair DRAFT's spec (B-W2a-12, MES-019): the steps stored on it when it was made (./repairs), at the work centres they
 * name, and no material. The release freezes them as they are.
 */
export async function repairSpecOf(db: Reader, workOrderId: string, parts: SpecParts): Promise<SpecPlan> {
  const rows = await db.workOrderOperation.findMany({
    where: { workOrderId },
    select: { seq: true, routingSeq: true, code: true, name: true, standardMinutes: true, scanRequired: true, workCentreId: true },
    orderBy: { seq: 'asc' },
  })
  const centreOf = new Map(parts.centres.map((centre) => [centre.id, centre]))
  const stepOf = new Map(parts.steps.map((step) => [step.seq, step]))
  // A DRAFT holds only its routing's steps (…_followups_floor_w2b_guards: an unplanned operation comes after the release).
  const operations: PlannedOperation[] = rows.map((row) => ({
    seq: row.seq,
    routingSeq: row.routingSeq!,
    stepId: stepOf.get(row.routingSeq!)?.id ?? '',
    code: row.code,
    name: row.name,
    standardMinutes: decimalText(row.standardMinutes.toString()),
    scanRequired: row.scanRequired,
    // The site's work centres are read whatever their status, so the operation's own is always there.
    workCentreKind: centreOf.get(row.workCentreId)!.kind,
    workCentreId: row.workCentreId,
    workCentreCode: centreOf.get(row.workCentreId)?.code ?? null,
  }))
  return { operations, missing: [], materials: [], gaps: [] }
}

/**
 * Everything the release check reads, for a DRAFT, on the day it is `now` at its plant. B-W2a-46: `plans` shares a site's live plan between
 * many drafts; the plan's readiness is read when a material is short (it decides MATERIAL then), always for the record,
 * never for a reader of many drafts that cannot afford a site netting each (Today's held source: W1's material check).
 */
export async function readReleaseFacts(db: Reader, basics: Basics, now: Date, plans?: PlanCache, readiness: 'always' | 'whenShort' | 'never' = 'whenShort'): Promise<ReleaseFacts> {
  const date = businessDate(now, basics.site.timezone)
  const { workOrder, style, cells, revision, label, ownLabel } = basics
  const current = await readReleasedRevision(db, style.id)
  const parts = await readSpecParts(db, revision?.styleId === style.id ? revision.id : null, workOrder.siteId)
  // The label it would freeze: can it print the number of these garments at all? The garments of a repair are made and have theirs.
  const named = revision?.labelTemplateId ? label : null
  const noRoom = workOrder.kind === 'REPAIR' ? null : await labelRoomOf(db, style.id, (named ?? ownLabel)?.id ?? null, { companyId: workOrder.companyId, frozen: named !== null && revision?.status !== 'DRAFT' ? 'version' : null })
  const roomed = { ...basics, label: label && named ? { ...label, noRoom } : label, ownLabel: ownLabel && !named ? { ...ownLabel, noRoom } : ownLabel }
  if (workOrder.kind === 'REPAIR') {
    // B-W2a-12: a repair checks no certificate, BOM or material (factory-domain production/work-orders/repair).
    const spec = await repairSpecOf(db, workOrder.id, parts)
    const batchSeries = await hasSeries(db, workOrder.companyId, 'BATCH')
    return { ...roomed, current, parts, spec, gates: [], material: [], batchSeries, blockers: await readReleaseBlockers(db, workOrder, date, { cache: plans, readiness: 'whenShort', short: false }), scope: null }
  }
  const spec = planSpec(parts, cells)
  // A certificate is a paper: every door that asks it (this one, the print of the order) asks it on the company's day; the work itself on the plant's.
  const papers = await companyDay(db, workOrder.companyId, now)
  const gates = (await certificateBlocksRelease(db, style.id, papers))
    ? await readGates(db, style.id, cells, papers)
    : cells.map((cell): CellGate => ({ cellId: cell.id, label: cellLabel(cell), outcome: 'not_required', certificateNumber: null, validTo: null, reasons: [], message: RELEASE_NOT_GATED }))
  const material = materialLines(await readMaterialNeeds(db, workOrder, spec.materials, parts))
  const batchSeries = await hasSeries(db, workOrder.companyId, 'BATCH')
  const short = material.some((line) => decimalOf(line.short).gt(0))
  const blockers = await readReleaseBlockers(db, workOrder, date, { cache: plans, readiness, short })
  const scope = await workOrderScopeOf(db, revision?.styleId === style.id ? revision : null, style.sizes)
  const units = await readUnitCells(db, workOrder, cells) // B-W2b-368
  // owr-ov-b1 (BLOCKS B11): read only when the certificate refuses a cell.
  const certificateOverride = gates.some((gate) => gate.outcome === 'refused') ? await certificateOverrideOf(db, workOrder.id, now) : null
  return { ...roomed, current, parts, spec, gates, material, batchSeries, blockers, scope, units, certificateOverride }
}

/**
 * THE release check: the record's checklist and the release's refusal are this one answer. owr-ov-b1: the stops a person may pass
 * with a reason stay BLOCKED here (factory-domain work-orders/release-overrides sorts them; the release passes them with the kit);
 * B11: the compliance gate's override in force passes CERTIFICATE (OVERRIDDEN).
 */
export function checklistOf(facts: ReleaseFacts, override: { readonly reason: string } | null): ReleaseChecklist {
  const { style, site, cells, revision, label, current, parts, spec } = facts
  const product = { serial: style.garmentTracking === 'SERIAL', own: facts.ownLabel }
  if (facts.workOrder.kind === 'REPAIR') {
    // B-W2a-12 (MES-019): a repair's own answers; its steps at active work centres of the site.
    const centreOf = new Map(parts.centres.map((centre) => [centre.id, centre]))
    return releaseChecklist([
      revisionCheck(style.id, revision, current),
      labelCheck(revision, revision?.labelTemplateId ? label : null, product),
      repairNotRequired('CERTIFICATE'),
      repairWorkCentreCheck(
        site.code,
        spec.operations.map((op) => ({ seq: op.seq, code: op.code, name: op.name, workCentreKind: op.workCentreKind, workCentreCode: op.workCentreCode, workCentreStatus: op.workCentreId ? (centreOf.get(op.workCentreId)?.status ?? null) : null })),
      ),
      repairNotRequired('BOM'),
      cellsCheck(cells.map((cell) => ({ id: cell.id, label: cellLabel(cell), inRange: sizeFitsStyle(cell.size, style) }))),
      repairNotRequired('MATERIAL'),
      batchCheck(facts.batchSeries),
      holdsCheck(facts.workOrder.number, facts.blockers.holds),
    ])
  }
  return releaseChecklist([
    revisionCheck(style.id, revision, current),
    labelCheck(revision, revision?.labelTemplateId ? label : null, product),
    certificateOverridden(certificateCheck(facts.gates), facts.certificateOverride ?? null), // owr-ov-b1 (BLOCKS B11)
    workCentresCheck(site.code, parts.steps, parts.variants, cells.map((cell) => ({ colourwayId: cell.colourwayId, size: cell.size, /* B-W2b-340 */ optionValueIds: cell.optionValueIds, label: cellLabel(cell) })), spec.missing),
    bomCheck(revision, spec.gaps),
    // B-W2b-368: a unit's measures confirmed by the factory review and made-to-measure on, as problems of CELLS.
    unitCellsCheck(
      scopedCellsCheck(
        cellsCheck(cells.map((cell) => ({ id: cell.id, label: cellLabel(cell), inRange: sizeFitsStyle(cell.size, style) }))),
        facts.scope,
        cells.map((cell) => ({ id: cell.id, label: cellLabel(cell), colourwayId: cell.colourwayId, size: cell.size })),
      ),
      facts.units ?? null,
    ),
    materialReadinessCheck(facts.material, materialReadinessOf(facts.blockers.readiness), override),
    batchCheck(facts.batchSeries),
    holdsCheck(facts.workOrder.number, facts.blockers.holds),
  ])
}

/**
 * owr-ov-b1 (BLOCKS B11): the compliance gate's override of this work order's release, in force now, for a certificate-coverage
 * requirement (a GateEvent OVERRIDDEN: Compliance › the refused release › Override — the requirement's role, a reason, an end). The
 * gate itself lets the work order pass while it is in force (compliance/gates decide); W1's CERTIFICATE check now does too.
 */
export async function certificateOverrideOf(db: Reader, workOrderId: string, now: Date): Promise<CertificateOverride | null> {
  const overrides = await overridesFor(db, 'WORK_ORDER_RELEASE', 'WorkOrder', workOrderId, now)
  if (overrides.length === 0) return null
  const certificate = new Set((await gateRequirements(db)).flatMap((requirement) => (requirement.id !== null && isCertificateCoverage(requirement) && !requirement.lockedBlocks.includes('WORK_ORDER_RELEASE') ? [requirement.id] : [])))
  const found = overrides.find((entry) => certificate.has(entry.requirementId))
  return found ? { until: found.until, reason: found.reason } : null
}
