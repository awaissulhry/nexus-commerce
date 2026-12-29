import type { Prisma } from '@nexus/factory-db'
// owr-s5-c15-fold (BLOCKS.md C12, C13): a hold passed for one basket (factory-db HoldPass).
import { passedStops, type PassRow, type StandingStop } from '@nexus/factory-domain/production/baskets/pass'
import { CUSTOMER_PAUSE_REASON, plainHoldWordsOf } from '@nexus/factory-domain/production-brand/accept'
import { blockedWords, blockedWordsIt, workOrderOnHoldWords, workOrderOnHoldWordsIt, type BlockingHold, type HoldSubjectType } from '@nexus/factory-domain/quality/holds/rules'
import { heldByQuality } from '@nexus/factory-domain/inventory/issue/overrides'
import type { CommandTx } from '../../../core/command'
import type { RequestContext } from '../../../core/context'
import { siteDay } from '../../../core/zones'
import { reasonWords } from '../../../platform/reasons/service'
import { scrappedNumbers, waitingNumbers } from '../../shipping/shipments/held-back'

/**
 * What a hold blocks, said in words BEFORE the database's "…_awaits_quality_hold" triggers (and wave 5's work order gate)
 * refuse the same with a check_violation (B-W2a-26; QHS-074, MES-008: "floor devices refuse to start it and show the
 * reason"). One named hook per module, called inside that module's command, after its own locks:
 *
 *   holdOnScan      modules/production/scans: a report of a bundle (and the floor's start, a photo, a ticked step): the work
 *                   order ON_HOLD (its hold reason), a hold of the bundle or of its work order. owr-s5-ov-c1 (C15): an undo and an
 *                   approved correction pass a hold (they mend a count), so they no longer call it.
 *   holdOnIssue     modules/inventory/issue (and a disposition's ISSUE): a hold of the lot, the hide or the work order;
 *                   a work order ON_HOLD.
 *   holdOnPacking   modules/shipping/packing: garments put into a parcel, a serial packed, the shipment PACKED: a hold of
 *                   a line's work order, of the shipment, a parcel or a serial.
 *
 * B-W2a-F1 (the hooks B-W2a-26 left: those inserts reached the database's check_violation, a 500):
 *
 *   holdOnCut        modules/production/cutting: a cut (not its reversal): a hold of the hide, of its lot or of the work
 *                    order (CutLog_awaits_quality_hold); the work order ON_HOLD (wave 5's CutLog_awaits_hold).
 *   holdOnBundles    modules/production/bundles: bundles made for a work order ON_HOLD (Bundle_awaits_hold).
 *   holdOnInspection modules/quality/final: a final inspection opened for a work order ON_HOLD (Inspection_awaits_hold).
 *                    An ACTIVE hold of a COMPLETED work order does not stop it: a passed inspection after the hold is
 *                    what releases an inspection's hold.
 *   holdOnRelease    modules/quality/final: garments released: a hold of the work order or of a serial named
 *                    (QualityRelease_ and GarmentSerial_awaits_quality_hold); the work order ON_HOLD (QualityRelease_awaits_hold).
 *   holdOnLabels     modules/production/serials: garment labels printed or printed again for a work order ON_HOLD
 *                    (GarmentLabelPrint_awaits_hold).
 *
 * B-W2a-64: holdOnWriteOff (modules/inventory/ledger write-off): a hold of the lot or the hide (no trigger: a rule).
 *
 * Each takes the records' hold locks SHARED in id order first ('factory.quality-hold|<tenant>|<id>', the triggers'
 * locks; a scan the work order's gate lock before them, as the triggers' name order does): a hold being placed finishes
 * first and is then seen. Answers null, or the words of the first hold found. Any client the module's command uses: the
 * floor role reads its site's holds, reasons and records.
 */

type Tx = CommandTx

const tenantOf = (context: RequestContext): string => {
  if (!('tenantId' in context) || !context.tenantId) throw new Error('a hold check needs a tenant context')
  return context.tenantId
}

const sorted = (ids: readonly (string | null | undefined)[]): string[] => [...new Set(ids.filter((id): id is string => typeof id === 'string'))].sort()

/** The hold locks of these records, SHARED, in id order (factory_quality_hold_wait's). */
export async function waitForHolds(tx: Tx, tenantId: string, ids: readonly (string | null | undefined)[]): Promise<void> {
  for (const id of sorted(ids)) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended(concat_ws('|', 'factory.quality-hold', ${tenantId}::uuid, ${id}::uuid), 0))`
  }
}

/** The work orders' gate locks, SHARED, in id order (wave 5's factory_work_order_gate). */
async function waitForGates(tx: Tx, tenantId: string, ids: readonly (string | null | undefined)[]): Promise<void> {
  for (const id of sorted(ids)) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended(concat_ws('|', 'factory.work-order-gate', ${tenantId}::uuid, ${id}::uuid), 0))`
  }
}

const HOLD_SELECT = { id: true, siteId: true, subjectType: true, subjectIds: true, reasonCode: true, placedAt: true } as const satisfies Prisma.QualityHoldSelect
export type ActiveHold = Prisma.QualityHoldGetPayload<{ select: typeof HOLD_SELECT }>

/** The ACTIVE holds of these records of one kind (oldest first). */
export async function activeHoldsOf(tx: Pick<Tx, 'qualityHold'>, subjectType: HoldSubjectType, ids: readonly (string | null | undefined)[]): Promise<ActiveHold[]> {
  const wanted = sorted(ids)
  if (wanted.length === 0) return []
  return tx.qualityHold.findMany({ where: { status: 'ACTIVE', subjectType, subjectIds: { hasSome: wanted } }, select: HOLD_SELECT, orderBy: [{ placedAt: 'asc' }, { id: 'asc' }] })
}

/** A hold as a refusal names it; its reason in both languages, else its code. */
async function blocking(tx: Tx, hold: ActiveHold, subjectType: HoldSubjectType, label: string): Promise<BlockingHold> {
  const reason = (await reasonWords(tx, 'HOLD')).get(hold.reasonCode)
  return { holdId: hold.id, subjectType, label, reason: reason?.labelEn ?? hold.reasonCode, reasonIt: reason?.labelIt ?? null, placedOn: await siteDay(tx, hold.siteId, hold.placedAt) }
}

/** A refusal of the scans' shape (factory-domain production/scans/rules ScanRefusal's words and fix). */
export interface HoldRefusal {
  readonly holdId: string | null
  readonly message: string
  readonly fix: string
}

const SCAN_FIX = 'Put the bundle aside and ask quality: the hold is released in the office.'

/** A scan of a bundle (a report; owr-s5-ov-c1: never an undo or an approved correction): its work order ON_HOLD, a hold of the bundle or the work order. */
export async function holdOnScan(tx: Tx, context: RequestContext, subject: { readonly bundleId: string; readonly workOrderId: string }, options: { readonly passes?: boolean } = {}): Promise<HoldRefusal | null> {
  return (await basketHoldsOnScan(tx, context, subject, options)).refusal
}

/**
 * owr-s5-c15-fold (BLOCKS.md C12, C13; factory-domain production/baskets/pass): every hold standing in a basket's way, and the passes
 * of the basket (factory-db HoldPass), read after the same locks as holdOnScan (the gate, then the hold locks SHARED):
 *
 *   stops     each ACTIVE quality hold of the bundle, then of its work order (QUALITY_HOLD), and — the work order ON_HOLD — each ACTIVE
 *             WorkOrderHold (PRODUCTION_HOLD, or BRAND: the customer's pause, never passed), or, with no record behind the ON_HOLD at
 *             all, one PRODUCTION_HOLD stop nothing can pass; each in the words the floor reads
 *   refusal   the first stop no pass covers, in TODAY's words (holdOnScan's: the bundle's hold, the work order's hold, the work order
 *             ON_HOLD with its holdReason); null when every stop is passed (or none stands)
 *   covering  the passes that cover the stops: what the act of work declares (refuseIfHeld → the kit's passChecks)
 *   workOrderPassed  the work order is ON_HOLD and each of its own stops is passed for this basket (the act's ON_HOLD rules let it
 *             work: reportDecision `holdPassed`; the database's factory_work_order_hold_passed)
 */
export interface BasketHolds {
  readonly stops: readonly StandingStop[]
  /** The stops no pass covers (in the order met). */
  readonly open: readonly StandingStop[]
  readonly refusal: HoldRefusal | null
  readonly covering: readonly (PassRow & { readonly givenAt: Date })[]
  readonly workOrderPassed: boolean
}

export async function basketHoldsOnScan(tx: Tx, context: RequestContext, subject: { readonly bundleId: string; readonly workOrderId: string }, options: { readonly passes?: boolean } = {}): Promise<BasketHolds> {
  const tenantId = tenantOf(context)
  await waitForGates(tx, tenantId, [subject.workOrderId])
  await waitForHolds(tx, tenantId, [subject.bundleId, subject.workOrderId])
  const workOrder = await tx.workOrder.findUnique({ where: { id: subject.workOrderId }, select: { number: true, status: true, holdReason: true } })
  const bundleHolds = await activeHoldsOf(tx, 'Bundle', [subject.bundleId])
  const orderHolds = await activeHoldsOf(tx, 'WorkOrder', [subject.workOrderId])
  const bundle = bundleHolds.length > 0 ? await tx.bundle.findUnique({ where: { id: subject.bundleId }, select: { code: true } }) : null
  const number = workOrder?.number ?? ''
  const onHold = workOrder?.status === 'ON_HOLD'
  const heldWords = workOrderOnHoldWords(number, workOrder?.holdReason ?? null, 'its bundles are not scanned')
  const plain = onHold ? await tx.workOrderHold.findMany({ where: { workOrderId: subject.workOrderId, status: 'ACTIVE' }, select: { id: true, kind: true, reasonCode: true }, orderBy: [{ placedAt: 'asc' }, { id: 'asc' }] }) : []
  const plainWords = plain.length > 0 ? await reasonWords(tx, 'PRODUCTION_HOLD') : new Map()
  // Each stop with the refusal it would give (today's words) and the words its pass act shows.
  const standing: { readonly stop: StandingStop; readonly refusal: HoldRefusal; readonly level: 'BUNDLE' | 'WORK_ORDER' }[] = []
  for (const hold of bundleHolds) {
    const held = await blocking(tx, hold, 'Bundle', bundle?.code ?? '')
    const words = blockedWords(held, 'it is not scanned')
    standing.push({ stop: { kind: 'QUALITY_HOLD', recordId: hold.id, words, it: blockedWordsIt(held, 'non si scansiona') }, refusal: { holdId: hold.id, message: words, fix: SCAN_FIX }, level: 'BUNDLE' })
  }
  for (const hold of orderHolds) {
    const held = await blocking(tx, hold, 'WorkOrder', number)
    const words = blockedWords(held, 'its bundles are not scanned')
    standing.push({ stop: { kind: 'QUALITY_HOLD', recordId: hold.id, words, it: blockedWordsIt(held, 'i suoi cesti non si scansionano') }, refusal: { holdId: hold.id, message: words, fix: SCAN_FIX }, level: 'WORK_ORDER' })
  }
  if (onHold) {
    for (const hold of plain) {
      const words = workOrderOnHoldWords(number, plainHoldWordsOf(hold, plainWords.get(hold.reasonCode)?.labelEn), 'its bundles are not scanned')
      const it = workOrderOnHoldWordsIt(number, hold.kind === 'BRAND' ? CUSTOMER_PAUSE_REASON.it : (plainWords.get(hold.reasonCode)?.labelIt ?? hold.reasonCode), 'i suoi cesti non si scansionano')
      standing.push({ stop: { kind: hold.kind === 'BRAND' ? 'BRAND' : 'PRODUCTION_HOLD', recordId: hold.id, words, it }, refusal: { holdId: null, message: heldWords, fix: SCAN_FIX }, level: 'WORK_ORDER' })
    }
    // ON_HOLD with no record behind it (no quality hold of the work order, no WorkOrderHold): nothing names it, nothing passes it.
    if (plain.length === 0 && orderHolds.length === 0) standing.push({ stop: { kind: 'PRODUCTION_HOLD', recordId: null, words: heldWords, it: workOrderOnHoldWordsIt(number, workOrder?.holdReason ?? null, 'i suoi cesti non si scansionano') }, refusal: { holdId: null, message: heldWords, fix: SCAN_FIX }, level: 'WORK_ORDER' })
  }
  if (standing.length === 0) return { stops: [], open: [], refusal: null, covering: [], workOrderPassed: false }
  // `passes: false` (an act no pass is for: the office's outside report): every stop refuses, as before the passes.
  const rows = options.passes === false ? [] : await tx.holdPass.findMany({ where: { bundleId: subject.bundleId, kind: { in: ['QUALITY_HOLD', 'PRODUCTION_HOLD'] } }, select: { kind: true, recordId: true, bundleId: true, reason: true, givenAt: true } })
  // A basket is let on by these two kinds alone (a label's pass is of the whole work order, and of its print only).
  const passes = rows.flatMap((row) => (row.kind === 'QUALITY_HOLD' || row.kind === 'PRODUCTION_HOLD' ? [{ ...row, kind: row.kind }] : []))
  const stops = standing.map((entry) => entry.stop)
  const { open, covering } = passedStops(stops, passes, subject.bundleId)
  const first = standing.find((entry) => open.includes(entry.stop)) ?? null
  // An ON_HOLD whose own stop is open answers in the work order's words (today's), whatever stop of it comes first.
  const refusal = first === null ? null : first.stop.kind === 'QUALITY_HOLD' ? first.refusal : { holdId: null, message: heldWords, fix: SCAN_FIX }
  const workOrderPassed = onHold && !standing.some((entry) => entry.level === 'WORK_ORDER' && open.includes(entry.stop))
  return { stops, open, refusal, covering, workOrderPassed }
}

/** An issue of stock to a work order: a hold of the lot, the hide or the work order; the work order ON_HOLD. */
export async function holdOnIssue(tx: Tx, context: RequestContext, subject: { readonly lotId: string | null; readonly hideId: string | null; readonly workOrderId: string | null }): Promise<string | null> {
  return (await issueHoldOf(tx, context, subject))?.words ?? null
}

/**
 * holdOnIssue's hold with whether a person may issue under it with a reason (owr-ov-f, design/finish-audit-2026-12-03 BLOCKS
 * F23; the override kit, code QUALITY_HOLD, the right quality.holds.release): a quality hold of the lot, the hide or the work
 * order — the hold stays open — but not a work order a production or customer hold put ON_HOLD, nor one a quality hold put on
 * hold from another state than RELEASED or IN_PROGRESS (the database's StockMove_work_order_check refuses those).
 */
export async function issueHoldOf(
  tx: Tx,
  context: RequestContext,
  subject: { readonly lotId: string | null; readonly hideId: string | null; readonly workOrderId: string | null },
): Promise<{ readonly words: string; readonly it: string; readonly passable: boolean } | null> {
  const tenantId = tenantOf(context)
  await waitForHolds(tx, tenantId, [subject.lotId, subject.hideId, subject.workOrderId])
  const workOrder = subject.workOrderId
    ? await tx.workOrder.findUnique({ where: { id: subject.workOrderId }, select: { number: true, status: true, holdReason: true, holdRecordType: true, heldFromStatus: true } })
    : null
  // A work order ON_HOLD is passed only when a quality hold put it there from RELEASED or IN_PROGRESS.
  const orderPassable = !workOrder || workOrder.status !== 'ON_HOLD' || heldByQuality(workOrder)
  const lotHold = (await activeHoldsOf(tx, 'Lot', [subject.lotId]))[0]
  if (lotHold) {
    const lot = await tx.lot.findUnique({ where: { id: subject.lotId! }, select: { code: true } })
    const hold = await blocking(tx, lotHold, 'Lot', lot?.code ?? '')
    return { words: blockedWords(hold, 'its stock is not issued'), it: blockedWordsIt(hold, 'la sua merce non si preleva'), passable: orderPassable }
  }
  const hideHold = (await activeHoldsOf(tx, 'Hide', [subject.hideId]))[0]
  if (hideHold) {
    const hide = await tx.hide.findUnique({ where: { id: subject.hideId! }, select: { code: true } })
    const hold = await blocking(tx, hideHold, 'Hide', hide?.code ?? '')
    return { words: blockedWords(hold, 'it is not issued'), it: blockedWordsIt(hold, 'non si preleva'), passable: orderPassable }
  }
  if (!subject.workOrderId) return null
  const orderHold = (await activeHoldsOf(tx, 'WorkOrder', [subject.workOrderId]))[0]
  if (orderHold) {
    const hold = await blocking(tx, orderHold, 'WorkOrder', workOrder?.number ?? '')
    return { words: blockedWords(hold, 'nothing is issued to it'), it: blockedWordsIt(hold, 'non si preleva niente per lui'), passable: orderPassable }
  }
  if (workOrder?.status === 'ON_HOLD') return { words: workOrderOnHoldWords(workOrder.number, workOrder.holdReason, 'nothing is issued to it'), it: `L’ordine di lavoro ${workOrder.number} è fermo${workOrder.holdReason ? ` (${workOrder.holdReason})` : ''}: non si preleva niente per lui finché il fermo non si toglie.`, passable: heldByQuality(workOrder) }
  return null
}

/**
 * A write-off of stock (B-W2a-64; inventory's POST /inventory/write-offs, design warehouse.moves › Write off and
 * warehouse.hides › Scrap N hides): a hold of the lot or of the hide. No database trigger refuses a SCRAP of held stock:
 * held stock is quality's to decide (its NCR's disposition scraps it), so the warehouse's write-off waits for the hold.
 */
export async function holdOnWriteOff(tx: Tx, context: RequestContext, subject: { readonly lotId: string | null; readonly hideId: string | null }): Promise<string | null> {
  const tenantId = tenantOf(context)
  await waitForHolds(tx, tenantId, [subject.lotId, subject.hideId])
  const hideHold = (await activeHoldsOf(tx, 'Hide', [subject.hideId]))[0]
  if (hideHold) {
    const hide = await tx.hide.findUnique({ where: { id: subject.hideId! }, select: { code: true } })
    return blockedWords(await blocking(tx, hideHold, 'Hide', hide?.code ?? ''), 'it is not written off')
  }
  const lotHold = (await activeHoldsOf(tx, 'Lot', [subject.lotId]))[0]
  if (lotHold) {
    const lot = await tx.lot.findUnique({ where: { id: subject.lotId! }, select: { code: true } })
    return blockedWords(await blocking(tx, lotHold, 'Lot', lot?.code ?? ''), 'its stock is not written off')
  }
  return null
}

/** The words of a work order ON_HOLD (wave 5's gate), read after its gate lock; null when it is not held. */
async function onHoldWords(tx: Tx, tenantId: string, workOrderId: string, what: string): Promise<string | null> {
  await waitForGates(tx, tenantId, [workOrderId])
  const workOrder = await tx.workOrder.findUnique({ where: { id: workOrderId }, select: { number: true, status: true, holdReason: true } })
  return workOrder?.status === 'ON_HOLD' ? workOrderOnHoldWords(workOrder.number, workOrder.holdReason, what) : null
}

/** A cut of a hide for a work order (not a reversal): a hold of the hide, of its lot or of the work order; the work order ON_HOLD. */
export async function holdOnCut(tx: Tx, context: RequestContext, subject: { readonly hideId: string; readonly lotId: string | null; readonly workOrderId: string }): Promise<string | null> {
  const tenantId = tenantOf(context)
  // The triggers' order: the work order's gate (CutLog_awaits_hold), then the hold locks (CutLog_awaits_quality_hold).
  await waitForGates(tx, tenantId, [subject.workOrderId])
  await waitForHolds(tx, tenantId, [subject.lotId, subject.hideId, subject.workOrderId])
  const hideHold = (await activeHoldsOf(tx, 'Hide', [subject.hideId]))[0]
  if (hideHold) {
    const hide = await tx.hide.findUnique({ where: { id: subject.hideId }, select: { code: true } })
    return blockedWords(await blocking(tx, hideHold, 'Hide', hide?.code ?? ''), 'it is not cut')
  }
  const lotHold = (await activeHoldsOf(tx, 'Lot', [subject.lotId]))[0]
  if (lotHold) {
    const lot = await tx.lot.findUnique({ where: { id: subject.lotId! }, select: { code: true } })
    return blockedWords(await blocking(tx, lotHold, 'Lot', lot?.code ?? ''), 'its hides are not cut')
  }
  const orderHold = (await activeHoldsOf(tx, 'WorkOrder', [subject.workOrderId]))[0]
  if (orderHold) {
    const workOrder = await tx.workOrder.findUnique({ where: { id: subject.workOrderId }, select: { number: true } })
    return blockedWords(await blocking(tx, orderHold, 'WorkOrder', workOrder?.number ?? ''), 'nothing is cut for it')
  }
  return onHoldWords(tx, tenantId, subject.workOrderId, 'nothing is cut for it')
}

/** Bundles made for a work order (the make; a split says its own words): the work order ON_HOLD. */
export async function holdOnBundles(tx: Tx, context: RequestContext, subject: { readonly workOrderId: string }): Promise<string | null> {
  return onHoldWords(tx, tenantOf(context), subject.workOrderId, 'no bundle is made for it')
}

/** A final inspection opened for a work order: the work order ON_HOLD. */
export async function holdOnInspection(tx: Tx, context: RequestContext, subject: { readonly workOrderId: string }): Promise<string | null> {
  return onHoldWords(tx, tenantOf(context), subject.workOrderId, 'its garments are not inspected')
}

/** Garment labels printed, or printed again, for a work order: the work order ON_HOLD. */
export async function holdOnLabels(tx: Tx, context: RequestContext, subject: { readonly workOrderId: string }): Promise<string | null> {
  return onHoldWords(tx, tenantOf(context), subject.workOrderId, 'its garment labels are not printed')
}

/** What a release refusal is about: the work order (its hold, or ON_HOLD) or a serial named. */
export interface ReleaseHold {
  readonly subjectType: 'WorkOrder' | 'GarmentSerial'
  readonly message: string
}

/** Garments of a work order released (a cell, its serials named): a hold of the work order or of a serial; the work order ON_HOLD. */
export async function holdOnRelease(tx: Tx, context: RequestContext, subject: { readonly workOrderId: string; readonly serialIds?: readonly string[] }): Promise<ReleaseHold | null> {
  const tenantId = tenantOf(context)
  const serials = sorted(subject.serialIds ?? [])
  // The triggers' order: the work order's gate (QualityRelease_awaits_hold), then the hold locks.
  await waitForGates(tx, tenantId, [subject.workOrderId])
  await waitForHolds(tx, tenantId, [subject.workOrderId, ...serials])
  const workOrder = await tx.workOrder.findUnique({ where: { id: subject.workOrderId }, select: { number: true, status: true, holdReason: true } })
  const orderHold = (await activeHoldsOf(tx, 'WorkOrder', [subject.workOrderId]))[0]
  if (orderHold) return { subjectType: 'WorkOrder', message: blockedWords(await blocking(tx, orderHold, 'WorkOrder', workOrder?.number ?? ''), 'its garments are not released') }
  const serialHold = (await activeHoldsOf(tx, 'GarmentSerial', serials))[0]
  if (serialHold) {
    const serial = await tx.garmentSerial.findFirst({ where: { id: { in: serialHold.subjectIds.filter((id) => serials.includes(id)) } }, select: { serial: true } })
    return { subjectType: 'GarmentSerial', message: blockedWords(await blocking(tx, serialHold, 'GarmentSerial', serial?.serial ?? ''), 'it is not released') }
  }
  if (workOrder?.status === 'ON_HOLD') return { subjectType: 'WorkOrder', message: workOrderOnHoldWords(workOrder.number, workOrder.holdReason, 'its garments are not released') }
  return null
}

const blockedInBoth = (hold: BlockingHold, en: string, it: string) => ({ en: blockedWords(hold, en), it: blockedWordsIt(hold, it) })

/**
 * Packing (garments into a parcel, a serial packed, the shipment PACKED): a hold of a work order of the lines, of the
 * shipment, of the parcel, or of a serial. In both languages.
 */
export async function packingHoldOf(
  tx: Tx,
  context: RequestContext,
  subject: { readonly shipmentId: string; readonly parcelIds?: readonly (string | null)[]; readonly workOrderIds?: readonly string[]; readonly serialIds?: readonly string[] },
): Promise<{ readonly en: string; readonly it: string } | null> {
  const tenantId = tenantOf(context)
  const parcels = sorted(subject.parcelIds ?? [])
  const orders = sorted(subject.workOrderIds ?? [])
  const serials = sorted(subject.serialIds ?? [])
  await waitForHolds(tx, tenantId, [subject.shipmentId, ...parcels, ...orders, ...serials])
  const shipmentHold = (await activeHoldsOf(tx, 'Shipment', [subject.shipmentId]))[0]
  if (shipmentHold) {
    const shipment = await tx.shipment.findUnique({ where: { id: subject.shipmentId }, select: { number: true } })
    return blockedInBoth(await blocking(tx, shipmentHold, 'Shipment', shipment?.number ?? ''), 'it is neither packed nor shipped', 'non si imballa e non parte')
  }
  const parcelHold = (await activeHoldsOf(tx, 'Parcel', parcels))[0]
  if (parcelHold) {
    const parcel = await tx.parcel.findFirst({ where: { id: { in: parcelHold.subjectIds.filter((id) => parcels.includes(id)) } }, select: { seq: true, shipment: { select: { number: true } } } })
    return blockedInBoth(await blocking(tx, parcelHold, 'Parcel', parcel ? `${parcel.shipment.number}/${parcel.seq}` : ''), 'nothing is packed into it', 'niente si imballa lì dentro')
  }
  const orderHold = (await activeHoldsOf(tx, 'WorkOrder', orders))[0]
  if (orderHold) {
    const order = await tx.workOrder.findFirst({ where: { id: { in: orderHold.subjectIds.filter((id) => orders.includes(id)) } }, select: { number: true } })
    return blockedInBoth(await blocking(tx, orderHold, 'WorkOrder', order?.number ?? ''), 'its garments are not packed', 'i suoi capi non si imballano')
  }
  const serialHold = (await activeHoldsOf(tx, 'GarmentSerial', serials))[0]
  if (serialHold) {
    const serial = await tx.garmentSerial.findFirst({ where: { id: { in: serialHold.subjectIds.filter((id) => serials.includes(id)) } }, select: { serial: true } })
    return blockedInBoth(await blocking(tx, serialHold, 'GarmentSerial', serial?.serial ?? ''), 'it is not packed', 'non si imballa')
  }
  // Taken back as ours from a customer's parcel: it lies in quarantine, and Quality has not said yet that it is good.
  const waits = serials.length > 0 ? (await waitingNumbers(tx, { id: { in: [...serials] } }))[0] : undefined
  if (waits)
    return {
      en: `Garment ${waits.serial} came back from a customer, and it or one like it still waits for Quality in quarantine: it is not packed before Quality is done with them.`,
      it: `Il capo ${waits.serial} è tornato da un cliente, e questo o uno uguale aspetta ancora la Qualità in quarantena: non si imballa finché la Qualità non ha finito.`,
    }
  const [scrapped] = serials.length > 0 ? await scrappedNumbers(tx, { id: { in: [...serials] } }) : []
  if (scrapped !== undefined)
    return {
      en: `Garment ${scrapped} came back and was written off: it is not packed. Was that a mistake? Take the write-off back first.`,
      it: `Il capo ${scrapped} è tornato ed è stato scartato: non si imballa. È stato un errore? Prima annulla lo scarto.`,
    }
  return null
}

/** The same refusal as one sentence, as the record and today's answers say it. */
export const holdOnPacking = async (...asked: Parameters<typeof packingHoldOf>): Promise<string | null> => (await packingHoldOf(...asked))?.en ?? null
