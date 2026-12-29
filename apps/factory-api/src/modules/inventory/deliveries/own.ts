import type { Uom } from '@nexus/factory-db'
import { InvalidStateError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { DELIVERY_LIMITS, sharesOf, SUM_NOTE } from '@nexus/factory-domain/inventory/deliveries/came'
import { quantityText } from '@nexus/factory-domain/inventory/ledger/moves'
import { baseQuantityOf } from '@nexus/factory-domain/inventory/ledger/units'
import { lotStart } from '@nexus/factory-domain/inventory/receipts/rules'
import type { CommandTools } from '../../../core/command'
import { companyDay } from '../../../core/zones'
import { allocateScanIds } from '../../../platform/numbering/scan-ids'
import { postedBy, stockContextOf } from '../ledger/access'
import { postMoves, type MoveDraft } from '../ledger/post-moves'
import { lotNumber } from '../receipts/numbers'
import { byId, readItems } from '../receipts/store'
import { materialPlaces, placeKey, STORING_KINDS } from './places'

/**
 * "IT IS OURS": goods without an order of ours put in stock without one (a new factory has no order to name). The caller holds the OPEN
 * receipt with its lines in its command and asked the right to decide (inventory.unplanned.decide); this writes what every receipt writes:
 * a lot for each traced line, each hide with our tag, one RECEIPT move each, the receipt POSTED and inventory.receipt_posted.
 *
 *   the place   the one chosen for the line, else its usual one (./places), else the dock: never a hold shelf by itself
 *   leather     each hide with its own area, or so many hides of so much together (equal shares, said on each hide's record)
 *   the test    a lot that needs its chromium VI result or a certificate starts in quarantine, as at every receipt: nobody can take it
 *   the price   none: nobody said one. The moves take the material's standard cost when it has one, else they wait for a price
 *
 * Lock order as receipts/record.ts: the LOT series, then the HIDE counter, then the ledger.
 */
export interface OwnReceipt {
  readonly id: string
  readonly number: string
  readonly companyId: string
  readonly siteId: string
  readonly supplierId: string
  readonly receivedAt: Date
  readonly paper: string | null
}
export interface OwnLine {
  readonly id: string
  readonly itemId: string
  readonly itemColourId: string | null
  readonly quantity: string
  readonly uom: Uom
  readonly baseQuantity: string
  readonly hideCount: number | null
  /** Each hide's area, in the line's unit; left out: equal shares of the quantity. */
  readonly hideAreas?: readonly string[] | undefined
  readonly theirLot?: string | null | undefined
  readonly locationId?: string | null | undefined
  /** Where the line stands in the request, for a refusal. */
  readonly path: string
}
export interface OwnDone {
  readonly places: string[]
  readonly hides: number
  /** The materials whose goods wait for a test or a certificate before anybody can use them. */
  readonly waitsCheck: string[]
}

export async function putOwnInStock(tools: CommandTools, receipt: OwnReceipt, lines: readonly OwnLine[], key: string): Promise<OwnDone> {
  const { tx, now } = tools
  const by = postedBy(stockContextOf({ factoryContext: tools.context, withClient: () => Promise.reject(new Error('inside a command')) }))
  const items = await readItems(tx, lines.map((line) => line.itemId))
  const places = await placesOf(tools, receipt.siteId, lines, items)

  // The hides first: every problem is said before a number is taken.
  const problems: Issue[] = []
  const hidesOf = new Map<string, { readonly area: string; readonly shared: boolean }[]>()
  for (const line of lines) {
    if (items.get(line.itemId)!.tracking !== 'HIDE') continue
    const own = line.hideAreas ?? []
    const shares = own.length === 0 && line.hideCount !== null ? sharesOf(line.quantity, line.hideCount) : null
    const hides = own.length > 0 ? own.map((area) => ({ area, shared: false })) : (shares ?? []).map((area) => ({ area, shared: true }))
    if (hides.length === 0 || hides.length > DELIVERY_LIMITS.hides) problems.push({ path: `${line.path}/hideCount`, message: `Say how many hides came (at most ${DELIVERY_LIMITS.hides} in one line).` })
    else hidesOf.set(line.id, hides)
  }
  if (problems.length > 0) throw new ValidationError(problems[0]!.message, problems)

  const date = await companyDay(tx, receipt.companyId, receipt.receivedAt)
  const lots = new Map<string, { readonly id: string; readonly code: string }>()
  for (const line of lines) {
    if (items.get(line.itemId)!.tracking === 'NONE') continue
    const id = newId()
    lots.set(line.id, { id, code: await lotNumber(tools, { companyId: receipt.companyId, lotId: id, date }) })
  }
  const hides = [...hidesOf.values()].reduce((sum, own) => sum + own.length, 0)
  const tags = hides > 0 ? (await allocateScanIds(tools, 'HIDE', hides)).codes : []
  let nextTag = 0

  const drafts: MoveDraft[] = []
  const waitsCheck: string[] = []
  for (const line of lines) {
    const item = items.get(line.itemId)!
    const move = (fields: Pick<MoveDraft, 'lotId' | 'hideId' | 'quantity' | 'uom' | 'baseQuantity'>): MoveDraft => ({
      siteId: receipt.siteId,
      reason: 'RECEIPT',
      itemId: item.id,
      itemColourId: line.itemColourId,
      toLocationId: places.get(line.id)!.id,
      receiptLineId: line.id,
      reference: receipt.paper ?? receipt.number,
      occurredAt: receipt.receivedAt,
      cost: null,
      ...fields,
    })
    const lot = lots.get(line.id)
    if (!lot) {
      drafts.push(move({ lotId: null, hideId: null, quantity: line.quantity, uom: line.uom, baseQuantity: line.baseQuantity }))
      continue
    }
    const start = lotStart({ itemRequiresCrViTest: item.requiresCrViTest, itemCrViLimitMgKg: item.crViLimitMgKg?.toString() ?? null, lineRequiresCrViTest: false, isPpeComponent: item.isPpeComponent })
    const released = start.qualityStatus === 'RELEASED'
    if (!released && !waitsCheck.includes(item.name)) waitsCheck.push(item.name)
    const theirLot = line.theirLot?.trim() || null
    await tx.lot.create({
      data: {
        id: lot.id,
        companyId: receipt.companyId,
        siteId: receipt.siteId,
        itemId: item.id,
        itemColourId: line.itemColourId,
        code: lot.code,
        supplierId: receipt.supplierId,
        supplierLotRef: theirLot,
        receiptLineId: line.id,
        receivedAt: receipt.receivedAt,
        qualityStatus: start.qualityStatus,
        qualityNote: released ? 'Released at receipt: no chromium VI test, certificate check or quality hold needed.' : null,
        qualityDecidedAt: released ? now : null,
        qualityDecidedById: released ? by.createdById : null,
        requiresCrViTest: start.requiresCrViTest,
        crViLimitMgKg: start.crViLimitMgKg,
        crViStatus: start.crViStatus,
        createdAt: now,
        updatedAt: now,
        createdById: by.createdById,
      },
      select: { id: true },
    })
    const scope = { companyId: receipt.companyId, siteId: receipt.siteId }
    tools.audit({ action: 'inventory.lotReceived', recordType: 'Lot', recordId: lot.id, ...scope, after: { code: lot.code, receiptId: receipt.id, receiptLineId: line.id, itemId: item.id, itemColourId: line.itemColourId, supplierLotRef: theirLot, ...start } })
    const own = hidesOf.get(line.id)
    if (!own) {
      drafts.push(move({ lotId: lot.id, hideId: null, quantity: line.quantity, uom: line.uom, baseQuantity: line.baseQuantity }))
      continue
    }
    const units = { baseUom: item.baseUom, purchaseUom: item.purchaseUom, purchaseFactor: item.purchaseFactor.toString(), consumptionUom: item.consumptionUom, consumptionFactor: item.consumptionFactor.toString() }
    for (const [index, hide] of own.entries()) {
      const base = baseQuantityOf({ quantity: hide.area, uom: line.uom }, units)
      if (base.problem) throw new ValidationError(base.problem.message, [{ path: `${line.path}/hideAreas/${index}`, message: base.problem.message }])
      const baseArea = quantityText(base.baseQuantity)
      const hideId = newId()
      const code = tags[nextTag++]!
      await tx.hide.create({
        data: { id: hideId, siteId: receipt.siteId, lotId: lot.id, itemId: item.id, code, area: hide.area, areaUom: line.uom, baseArea, defects: hide.shared ? SUM_NOTE : null, createdAt: now, updatedAt: now, createdById: by.createdById },
        select: { id: true },
      })
      tools.audit({ action: 'inventory.hideReceived', recordType: 'Hide', recordId: hideId, ...scope, after: { code, lotId: lot.id, area: hide.area, areaUom: line.uom, baseArea } })
      drafts.push(move({ lotId: lot.id, hideId, quantity: hide.area, uom: line.uom, baseQuantity: baseArea }))
    }
  }
  const moves = await postMoves(tools, drafts, { key, issuePath: (index) => `body/moves/${index}` })
  await tx.goodsReceipt.update({ where: { id: receipt.id }, data: { status: 'POSTED', postedAt: now, postedById: by.createdById, version: { increment: 1 } }, select: { id: true } })
  const lotIds = [...lots.values()].map((lot) => lot.id)
  const waiting = lines.flatMap((line) => (lots.has(line.id) && waitsCheck.includes(items.get(line.itemId)!.name) ? [lots.get(line.id)!.id] : []))
  tools.emit({
    type: 'inventory.receipt_posted',
    subject: receipt.id,
    companyId: receipt.companyId,
    siteId: receipt.siteId,
    payload: { receiptId: receipt.id, number: receipt.number, purchaseOrderId: null, purchaseOrderStatus: null, lotIds, quarantinedLotIds: waiting, hides, moveIds: moves.map((posted) => posted.id), postedBy: by.audience },
  })
  return { places: [...new Set([...places.values()].map((place) => place.name))].sort(), hides, waitsCheck }
}

/** Where each line goes: the place chosen (of this site, one that keeps material), else its usual one, else the dock. */
async function placesOf(tools: CommandTools, siteId: string, lines: readonly OwnLine[], items: Awaited<ReturnType<typeof readItems>>): Promise<Map<string, { readonly id: string; readonly name: string }>> {
  const chosen = byId(await tools.tx.location.findMany({ where: { id: { in: lines.flatMap((line) => (line.locationId ? [line.locationId] : [])) }, siteId, status: 'ACTIVE', blockedAt: null, kind: { in: [...STORING_KINDS, 'RECEIVING'] } }, select: { id: true, name: true } }))
  const usual = await materialPlaces(tools.tx, siteId, lines.map((line) => ({ itemId: line.itemId, itemColourId: line.itemColourId, itemKind: items.get(line.itemId)!.kind })))
  const dock = await tools.tx.location.findFirst({ where: { siteId, kind: 'RECEIVING', status: 'ACTIVE', blockedAt: null }, orderBy: { code: 'asc' }, select: { id: true, name: true } })
  const problems: Issue[] = []
  const places = new Map<string, { readonly id: string; readonly name: string }>()
  for (const line of lines) {
    const place = line.locationId ? chosen.get(line.locationId) : (usual.get(placeKey(line)) ?? dock)
    if (place) places.set(line.id, place)
    else if (line.locationId) problems.push({ path: `${line.path}/locationId`, message: 'Pick a place of this site where material is kept.' })
    else throw new InvalidStateError('This site has no place for material yet.')
  }
  if (problems.length > 0) throw new ValidationError(problems[0]!.message, problems)
  return places
}
