import type { PeriodLockOverride } from '@nexus/factory-domain/accounting/contracts'
import { protects } from '@nexus/factory-domain/product/styles/rules'
import { saidInOne, inWords, InvalidStateError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { SHIPPING_MANAGE } from '@nexus/factory-domain/shipping/permissions'
import { carrierHoldNote, carrierReturnNote, carrierReturnProblems, carrierReturnState, wholeAskedWords } from '@nexus/factory-domain/shipping/shipments/stock'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import { companyDay } from '../../../core/zones'
import { defaultPlaceOf, finishedItemFor, finishedPlaces, readSkus, skuKey, standardCostFor } from '../../inventory/finished/post'
import { postMoves, type MoveDraft } from '../../inventory/ledger/post-moves'
import { defaultPlaceFor } from '../../inventory/locations-depth/defaults'
import { goodsPlaces, type GoodsPlace } from '../../sales/returns/goods-places'
import { readShipment, type ShipmentHeader } from '../store'
import { officeShipment } from './shipments'
import { CARRIER_HOLD_KEY } from './held-back'
import { CARRIER_RETURN_KEY, shippedCells, type ShippedCell } from './stock'

/**
 * A shipment the carrier brought back, back into finished goods (B-W2b-19; the B-W2a-48 gap "a carrier-RETURNED
 * shipment's garments are not put back into finished goods"; factory-domain shipping/shipments/stock). Office only.
 *
 *   GET  /shipping/shipments/:shipmentId/carrier-return   shipping.view: where it stands (NOT_RETURNED, AWAITED once the
 *                                                          carrier's tracking says RETURNED, RECEIVED), its cells and
 *                                                          garments, the site's finished-goods places
 *   POST /shipping/shipments/:shipmentId/carrier-return   shipping.manage: the warehouse has the parcels back; ONE command
 *                                                          on the Shipment (its version bump locks the row): RETURNED and
 *                                                          not received yet (409 in words), a finished-goods place of its
 *                                                          site (400), then per cell ONE ADJUSTMENT INTO that place (the
 *                                                          SKU's FINISHED item, made when the SKU has none; the cell's work
 *                                                          order; reference the shipment's number; the note in words; key
 *                                                          `shipping.carrierReturn:<shipment id>:<n>`; valued at the item's
 *                                                          frozen standard, B-W2a-F7) through postMoves (a SOFT-locked month
 *                                                          takes `periodLockOverride`), the audit row and the event
 *
 * The status RETURNED itself comes from the carrier's tracking (labels/tracking.ts): the person confirms the garments
 * are back at the dock. The shipment's lines stay as they are (its history): see shipments/stock.ts for how the garments
 * then count in stock. B-W2b-F1: the same command writes Shipment.carrierReturnReceivedAt, so the shipment no longer
 * holds its garments against its cells' releases (cells.ts and the …_followups_f1_w2b_guards cap): the same cells ship
 * them again; and its SHIPPED serials go back to RELEASED, unpacked (the audit row names them), to be packed again.
 *
 * `whole`: did the parcel come back closed and whole? Asked when a protective garment is in it. Opened or damaged on its way, nobody knows what
 * was done to that garment: it goes onto a hold place (Today asks Quality), and it is not ready to ship before Quality moved it among the good
 * ones (./held-back.ts). The other garments go back into finished goods as ever.
 */

const RECEIVED_ACTION = 'shipping.carrierReturnReceived'

async function returnMovesOf(db: CommandTx, shipmentId: string) {
  return db.stockMove.findMany({
    where: { reason: 'ADJUSTMENT', OR: [CARRIER_RETURN_KEY, CARRIER_HOLD_KEY].map((key) => ({ idempotencyKey: { startsWith: `${key}:${shipmentId}:` } })), reversalOfId: null },
    select: { id: true, toLocationId: true, createdAt: true, createdById: true, baseQuantity: true, idempotencyKey: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
}

const onHoldMove = (move: { readonly idempotencyKey: string | null }): boolean => move.idempotencyKey?.startsWith(`${CARRIER_HOLD_KEY}:`) === true

/** The cells whose garments protect whoever wears them. A product that nobody called "not protective" counts as one. */
async function protectiveCells(db: CommandTx, cells: readonly ShippedCell[]): Promise<Set<string>> {
  const styles = await db.style.findMany({ where: { id: { in: [...new Set(cells.map((cell) => cell.styleId))] } }, select: { id: true, ppeCategory: true, protectionSaid: true } })
  const plain = new Set(styles.flatMap((style) => (protects(style) ? [] : [style.id])))
  return new Set(cells.flatMap((cell) => (plain.has(cell.styleId) ? [] : [cell.cellId])))
}

/** The hold places of the site, and the one its garments go to when nobody names one. */
async function holdPlacesOf(db: CommandTx, siteId: string): Promise<{ readonly places: GoodsPlace[]; readonly usual: GoodsPlace | null }> {
  const places = await goodsPlaces(db, siteId, 'QUARANTINE')
  const preset = await defaultPlaceFor(db, { siteId, purpose: 'QUALITY', itemKinds: ['FINISHED'] })
  return { places, usual: places.find((place) => place.id === preset?.id) ?? (places.length === 1 ? places[0]! : null) }
}

/** Where a shipment's carrier return stands (also the answer of the write). */
export async function carrierReturnView(db: CommandTx, shipment: ShipmentHeader) {
  const cells = await shippedCells(db, shipment.id)
  const moves = await returnMovesOf(db, shipment.id)
  const places = await finishedPlaces(db, shipment.siteId)
  const garments = cells.reduce((sum, cell) => sum + cell.garments, 0)
  const received = moves.length > 0
  const good = moves.filter((move) => !onHoldMove(move))
  const onHold = moves.filter(onHoldMove)
  const protective = await protectiveCells(db, cells)
  const hold = await holdPlacesOf(db, shipment.siteId)
  return {
    shipmentId: shipment.id,
    number: shipment.number,
    status: shipment.status,
    version: shipment.version,
    returnedAt: shipment.returnedAt ? toUtcIso(shipment.returnedAt) : null,
    state: carrierReturnState(shipment.status, received),
    garments,
    cells: cells.map((cell) => ({ cellId: cell.cellId, label: cell.label, garments: cell.garments })),
    receivedAt: received ? toUtcIso(moves[0]!.createdAt) : null,
    receivedById: received ? moves[0]!.createdById : null,
    locationId: good[0]?.toLocationId ?? null,
    onHold: onHold.length > 0 ? { garments: onHold.reduce((sum, move) => sum + Number(move.baseQuantity), 0), locationId: onHold[0]!.toLocationId! } : null,
    protective: cells.reduce((sum, cell) => sum + (protective.has(cell.cellId) ? cell.garments : 0), 0),
    holdPlaces: hold.places,
    defaultHoldLocationId: hold.usual?.id ?? null,
    moveIds: moves.map((move) => move.id),
    places: places.map((place) => ({ id: place.id, code: place.code, name: place.name })),
    defaultLocationId: defaultPlaceOf(places)?.id ?? null,
  }
}

/** GET /shipping/shipments/:shipmentId/carrier-return */
export async function getCarrierReturn(caller: CommandCaller, shipmentId: string) {
  const shipment = await officeShipment(caller, shipmentId)
  return { carrierReturn: await caller.withClient((client) => carrierReturnView(client, shipment)) }
}

export interface CarrierReturnBody {
  readonly version?: number | undefined
  /** A finished-goods place of the shipment's site; default its one finished-goods location. */
  readonly locationId?: string | undefined
  /** Did the parcel come back closed and whole? Needed when a protective garment is in it. */
  readonly whole?: boolean | undefined
  /** A hold place of the site, for the protective garments of an opened parcel; default the site's usual one. */
  readonly holdLocationId?: string | undefined
  readonly note?: string | null | undefined
  readonly periodLockOverride?: PeriodLockOverride | undefined
}

/** The FINISHED item of each cell's SKU (made now when the SKU has none: a garment that left from the release). */
async function itemsFor(tools: CommandTools, cells: readonly ShippedCell[]): Promise<Map<string, string>> {
  const { tx } = tools
  const items = new Map<string, string>()
  for (const styleId of [...new Set(cells.map((cell) => cell.styleId))]) {
    const ofStyle = cells.filter((cell) => cell.styleId === styleId)
    const style = await tx.style.findUniqueOrThrow({ where: { id: styleId }, select: { code: true, name: true, companyId: true, garmentTracking: true } })
    const skus = await readSkus(tx, styleId, ofStyle)
    for (const [index, cell] of ofStyle.entries()) {
      const sku = skus.get(skuKey(cell.colourwayId, cell.size))
      if (!sku) throw new ValidationError(`${cell.label} has no SKU: generate the style's SKU matrix (Product › Styles) first.`, [{ path: `cells/${index}`, ...inWords(`Style ${style.code} has no SKU for ${cell.label}.`, `Il modello ${style.code} non ha uno SKU per ${cell.label}.`) }], `${cell.label} non ha uno SKU: genera prima gli SKU del modello (Prodotti).`)
      const colourway = await tx.colourway.findUnique({ where: { id: cell.colourwayId }, select: { name: true } })
      items.set(cell.cellId, await finishedItemFor(tools, sku, { styleName: style.name, colourwayName: colourway?.name ?? sku.sku, garmentTracking: style.garmentTracking, companyId: style.companyId }))
    }
  }
  return items
}

async function finishedPlaceFor(db: CommandTx, siteId: string, siteCode: string, locationId: string | undefined): Promise<{ readonly id: string }> {
  const places = await finishedPlaces(db, siteId)
  if (places.length === 0) throw new InvalidStateError(`Site ${siteCode} has no finished-goods location: an administrator adds one (Warehouse › Locations) first.`, `Lo stabilimento ${siteCode} non ha un’ubicazione per i prodotti finiti: un amministratore ne aggiunge una (Magazzino › Ubicazioni).`)
  const place = locationId ? places.find((entry) => entry.id === locationId) : defaultPlaceOf(places)
  if (place) return place
  throw new ValidationError(
    locationId ? `Not a finished-goods place of site ${siteCode}.` : `Name the place: site ${siteCode} has several finished-goods locations.`,
    [{ path: 'body/locationId', ...inWords(locationId ? 'Expected a FINISHED_GOODS location of the site, or a place inside one, not archived.' : 'Required: the site has several finished-goods locations.', locationId ? 'Scegli un’ubicazione per i prodotti finiti dello stabilimento, che non sia archiviata.' : 'Serve l’ubicazione: lo stabilimento ne ha più di una.') }], locationId ? `Non è un’ubicazione per i prodotti finiti dello stabilimento ${siteCode}.` : `Indica l’ubicazione: lo stabilimento ${siteCode} ne ha più di una per i prodotti finiti.`,
  )
}

async function holdPlaceFor(db: CommandTx, siteId: string, siteCode: string, locationId: string | undefined): Promise<GoodsPlace> {
  const { places, usual } = await holdPlacesOf(db, siteId)
  if (places.length === 0) throw new InvalidStateError(`Site ${siteCode} has no quarantine place for garments that Quality looks at: an administrator adds one (Warehouse › Locations) first.`, `Lo stabilimento ${siteCode} non ha un’ubicazione di quarantena per i capi che la qualità controlla: un amministratore ne aggiunge una (Magazzino › Ubicazioni).`)
  const place = locationId ? places.find((entry) => entry.id === locationId) : usual
  if (place) return place
  throw new ValidationError(locationId ? `Not a quarantine place of site ${siteCode}.` : `Name the quarantine place: site ${siteCode} has several.`, [{ path: 'body/holdLocationId', ...inWords(locationId ? 'Expected a QUARANTINE location of the site that is in use.' : 'Required: the site has several quarantine places.', locationId ? 'Scegli un’ubicazione di quarantena dello stabilimento che sia in uso.' : 'Serve l’ubicazione: lo stabilimento ne ha più di una.') }], locationId ? `Non è un’ubicazione di quarantena dello stabilimento ${siteCode}.` : `Indica l’ubicazione di quarantena: lo stabilimento ${siteCode} ne ha più di una.`)
}

/** POST /shipping/shipments/:shipmentId/carrier-return: the garments back into finished goods (see the file's comment). */
export async function receiveCarrierReturn(caller: CommandCaller, shipmentId: string, body: CarrierReturnBody, idempotencyKey?: string) {
  const shipment = await officeShipment(caller, shipmentId, SHIPPING_MANAGE)
  const note = body.note?.trim() ? body.note.trim() : null
  const { result } = await command(
    caller,
    { name: RECEIVED_ACTION, idempotencyKey, input: { shipmentId, ...body }, record: { type: 'Shipment', id: shipment.id, expectedVersion: body.version } },
    async (tools) => {
      const { tx } = tools
      const current = await readShipment(tx, shipment.id)
      if (!current) throw new NotFoundError('Shipment not found.')
      const cells = await shippedCells(tx, current.id)
      const garments = cells.reduce((sum, cell) => sum + cell.garments, 0)
      const received = (await returnMovesOf(tx, current.id)).length > 0
      const problems = carrierReturnProblems({ number: current.number, status: current.status, received, garments })
      if (problems.length > 0) throw new InvalidStateError(saidInOne(problems))

      const siteCode = (await tx.site.findUnique({ where: { id: current.siteId }, select: { code: true } }))?.code ?? current.siteId
      const protective = await protectiveCells(tx, cells)
      const inside = cells.filter((cell) => protective.has(cell.cellId)).reduce((sum, cell) => sum + cell.garments, 0)
      if (inside > 0 && body.whole === undefined) throw new ValidationError(wholeAskedWords(current.number, inside), [{ path: 'body/whole', ...inWords('Required: a protective garment is in it.', 'Serve: c’è dentro un capo di protezione.') }])
      const waits = (cell: ShippedCell): boolean => body.whole === false && protective.has(cell.cellId)
      const place = cells.every(waits) ? null : await finishedPlaceFor(tx, current.siteId, siteCode, body.locationId)
      const hold = cells.some(waits) ? await holdPlaceFor(tx, current.siteId, siteCode, body.holdLocationId) : null

      const items = await itemsFor(tools, cells)
      const day = await companyDay(tx, current.companyId, tools.now)
      const serials = new Map<string, string[]>()
      for (const serial of await tx.garmentSerial.findMany({ where: { status: 'SHIPPED', shipmentLine: { shipmentId: current.id } }, select: { serial: true, workOrderSizeId: true }, orderBy: { serial: 'asc' } })) serials.set(serial.workOrderSizeId, [...(serials.get(serial.workOrderSizeId) ?? []), serial.serial])
      const drafts: MoveDraft[] = []
      const held: MoveDraft[] = []
      for (const cell of cells) {
        const itemId = items.get(cell.cellId)!
        const cost = await standardCostFor(tx, current.companyId, itemId, day)
        const holds = waits(cell)
        const draft: MoveDraft = {
          siteId: current.siteId,
          reason: 'ADJUSTMENT',
          itemId,
          itemColourId: null,
          lotId: null,
          hideId: null,
          fromLocationId: null,
          toLocationId: (holds ? hold : place)!.id,
          quantity: String(cell.garments),
          uom: 'PCS',
          workOrderId: cell.workOrderId,
          reference: current.number,
          note: (holds ? carrierHoldNote : carrierReturnNote)(current.number, cell.label, note),
          ...(cost ? { cost } : {}),
        }
        if (!holds) drafts.push(draft)
        else {
          // Garments with a number wait one by one: Quality, and who packs, know which is which.
          const numbers = (serials.get(cell.cellId) ?? []).slice(0, cell.garments)
          for (const garmentSerial of numbers) held.push({ ...draft, quantity: '1', garmentSerial })
          if (cell.garments > numbers.length) held.push({ ...draft, quantity: String(cell.garments - numbers.length) })
        }
      }
      const post = (rows: readonly MoveDraft[], key: string) => (rows.length > 0 ? postMoves(tools, rows, { key: `${key}:${current.id}`, issuePath: () => 'shipment', periodLockOverride: body.periodLockOverride }) : [])
      const moves = [...(await post(drafts, CARRIER_RETURN_KEY)), ...(await post(held, CARRIER_HOLD_KEY))]
      const onHold = held.reduce((sum, draft) => sum + Number(draft.quantity), 0)
      // B-W2b-F1: received back (first: the serial trigger reads it), then its serials released again, unpacked.
      await tx.shipment.update({ where: { id: current.id }, data: { carrierReturnReceivedAt: tools.now }, select: { id: true } })
      const serialIds = (await tx.garmentSerial.findMany({ where: { status: 'SHIPPED', shipmentLine: { shipmentId: current.id } }, select: { id: true }, orderBy: { id: 'asc' } })).map((serial) => serial.id)
      if (serialIds.length > 0) await tx.garmentSerial.updateMany({ where: { id: { in: serialIds } }, data: { status: 'RELEASED', shipmentLineId: null, version: { increment: 1 } } })
      tools.audit({
        action: RECEIVED_ACTION,
        recordType: 'Shipment',
        recordId: current.id,
        companyId: current.companyId,
        siteId: current.siteId,
        after: { locationId: place?.id ?? null, ...(inside > 0 ? { whole: body.whole } : {}), ...(hold ? { holdLocationId: hold.id, onHold } : {}), garments, cells: cells.map((cell) => ({ cellId: cell.cellId, label: cell.label, garments: cell.garments })), moveIds: moves.map((move) => move.id), serialIds },
        ...(note ? { reason: note } : {}),
      })
      tools.emit({ type: 'shipment.carrier_return_received', subject: current.id, companyId: current.companyId, siteId: current.siteId, payload: { shipmentId: current.id, number: current.number, garments, locationId: (place ?? hold)!.id, ...(onHold > 0 ? { onHold } : {}), partyId: current.partyId /* B-SA-004 */ } })
      return { carrierReturn: await carrierReturnView(tx, (await readShipment(tx, current.id))!), valued: moves.every((move) => move.valued) }
    },
  )
  return result
}
