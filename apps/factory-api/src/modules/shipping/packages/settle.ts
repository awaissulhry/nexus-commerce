import type { Prisma } from '@nexus/factory-db'
import { countOf, pieceKeyOf, piecesOf, type Comes } from '@nexus/factory-domain/shipping/holds/covers'
import { joinProblems, joinShipmentOf, shippable, type CellCount } from '@nexus/factory-domain/shipping/shipments'
import { pieceKey, sendsNow, waitsFor, type PackageLineFacts, type PieceRef, type PieceShare } from '@nexus/factory-domain/shipping-packages/rules'
import { carrierNameFor } from '@nexus/factory-domain/shipping/labels/labels'
import { courierCodeOf, transportByOf } from '@nexus/factory-domain/shipping-packages/transport'
import { markMoney } from '@nexus/factory-domain/money/marked'
import type { CommandTools, CommandTx } from '../../../core/command'
import { movedLabelsDue } from '../mark-values/store'
import { cellCounts, lockCells, tenantOf } from '../cells'
import { joinOrderOf, joinOrdersOf, ordersChanged, ordersOfShipment, type JoinOrderRow } from '../shipments/orders-of'
import { addGarments, cancelInCommand, cellsFor, draftInCommand, packingChanged } from '../shipments/shipments'
import { putOnInCommand, takenOffInCommand, waitedElsewhereInCommand, type CameFrom } from '../holds/more-goods'
import { readShipment, shipmentFacts } from '../store'
import { customerPieces, heldByQuality } from './pieces'
import { agreedOf, asIn, boxesOfPackages, lineFacts, readPackage, refused, shipToOfPackage, stepsOf, type BoxRow, type Locale, type PackageRow, type StepRow } from './store'

/**
 * A package's shipments follow the package: ONE function, run inside every command that changes it, makes them agree. A confirmed package
 * has its pieces on DRAFT shipments (so nobody else can send them): as few as can be, one for each site, currency and tax kind of its
 * orders. A piece it waits for joins when quality has released it. A package that is no longer confirmed gives its pieces back: its
 * shipments are cancelled. While a change waits for the customer's yes the shipments stay as they are: the rest can be packed.
 *
 * The work of a new shipment, its lines, its number and its cancelling is the shipments module's own (draftInCommand, addGarments,
 * cancelInCommand): the same caps, locks, audit rows and events as for a shipment planned by hand.
 *
 * Locks, always in this order: the package's row (the command), the customer (lockCustomer, the caller), the shipments' rows by id, the
 * cells by id.
 */

export interface SettleOptions {
  /** Every piece that goes now must be there (the office presses Yes): else NOT_ENOUGH. False: what is not there yet joins later. */
  readonly strict: boolean
  readonly locale?: Locale
  /** The address or the courier may have changed: its open shipments take them too. */
  readonly align?: boolean
  /**
   * A change that waits for the customer's yes again after an undo: the step both sides agreed on last. A yes: its shipments are as they were
   * agreed then, pieces, address, courier and price; an ask, or none: it has no shipment. Without it the shipments of a changed package are
   * left alone.
   */
  readonly agreed?: StepRow | null
  /** Nobody sends anything: pieces it waited for came. A yes to its credit covers the ones it was waiting for then (../holds/more-goods.ts). */
  readonly joins?: boolean
}

export interface Settled {
  readonly pack: PackageRow
  /** Pieces that were waited for and lie on a shipment now. */
  readonly joined: number
  /** Pieces that go but are not on a shipment yet. */
  readonly short: number
}

const lockRow = (tx: CommandTx, shipmentId: string) => tx.shipment.update({ where: { id: shipmentId }, data: { version: { increment: 1 } }, select: { id: true } })

/** What a package says of who carries it; null: the factory picks and has not said: the site's own default. */
export function carriageOf(pack: Pick<PackageRow, 'courier' | 'courierName'>): { transportBy: 'SENDER' | 'RECIPIENT' | 'CARRIER'; carrierCode: string | null; carrierName: string | null } | null {
  if (pack.courierName) return { transportBy: 'CARRIER', carrierCode: courierCodeOf(pack.courierName), carrierName: pack.courierName }
  const by = transportByOf(pack.courier)
  return by === null ? null : { transportBy: by, carrierCode: null, carrierName: null }
}

/** Labels bought or a delivery note issued tie the goods to what was declared: that goes back first. */
async function assertNotDeclared(tx: CommandTx, shipmentId: string, locale: Locale): Promise<void> {
  const facts = await shipmentFacts(tx, shipmentId)
  if (facts.liveDdts > 0 || facts.parcels.some((parcel) => parcel.labelled)) refused('DECLARED', locale)
}

export async function settleShipments(tools: CommandTools, packageId: string, options: SettleOptions): Promise<Settled> {
  const { tx } = tools
  const locale = options.locale ?? 'en'
  const stored = (await readPackage(tx, packageId))!
  if (stored.state === 'CHANGED' && options.agreed === undefined) return { pack: stored, joined: 0, short: 0 }
  // Never by what is only offered: the customer has not said yes to that address, courier or price.
  const last = stored.state === 'CHANGED' && options.agreed?.toState === 'CONFIRMED' ? options.agreed : null
  const pack = last ? asIn(stored, last) : stored
  const boxes = ((await boxesOfPackages(tx, [pack])).get(pack.id) ?? []).filter((box) => box.place === 'FACTORY')
  const basis: readonly PackageLineFacts[] = pack.state === 'CONFIRMED' ? pack.lines.map(lineFacts) : (last?.picture?.lines ?? [])
  const lines = basis.filter((line) => line.place === 'FACTORY')
  if (lines.length === 0) {
    for (const box of boxes) {
      if (box.status !== 'DRAFT' && box.status !== 'PACKED') refused('LEFT', locale)
      await lockRow(tx, box.shipmentId)
      await assertNotDeclared(tx, box.shipmentId, locale)
      await cancelInCommand(tools, box.shipmentId, `Package ${pack.customerSeq ?? ''} of the customer was taken back.`.replace('  ', ' '))
    }
    return { pack, joined: 0, short: 0 }
  }

  const target = new Map<string, number>()
  const want = (piece: PieceRef, quantity: number) => target.set(pieceKey(piece), (target.get(pieceKey(piece)) ?? 0) + quantity)
  for (const line of lines) {
    for (const piece of sendsNow(line)) want(piece, piece.quantity)
    want(line, waitsFor(line))
  }
  const open = boxes.filter((box) => box.status === 'DRAFT' || box.status === 'PACKED')
  for (const box of open) await lockRow(tx, box.shipmentId)
  if (options.align) await alignHeaders(tools, pack, open, locale)
  const gone = await takeOff(tools, pack, open, boxes, target, locale)

  // Read again after the take-off: what lies on the shipments now, and what of the customer's pieces is ready for this package.
  const now = ((await boxesOfPackages(tx, [pack])).get(pack.id) ?? []).filter((box) => box.place === 'FACTORY')
  const on = new Map<string, number>()
  for (const box of now) for (const line of box.lines) on.set(pieceKey(line), (on.get(pieceKey(line)) ?? 0) + line.quantity)
  const pieces = await customerPieces(tx, { companyId: pack.companyId, partyId: pack.partyId, packageId: pack.id })

  const budget = new Map(on)
  const take = (key: string, quantity: number): number => {
    const taken = Math.min(budget.get(key) ?? 0, quantity)
    budget.set(key, (budget.get(key) ?? 0) - taken)
    return taken
  }
  // The same product, colour and size of another order in the place of a piece that just came off (a swap at the bench, and its Undo) is nothing new.
  const goodsOf = (piece: PieceRef): string => {
    const row = pieces.byKey.get(pieceKey(piece))
    return row && !row.madeToMeasure ? `${row.styleId}|${row.colourwayId}|${row.size}` : pieceKey(piece)
  }
  // First the ones a yes covered (SAME), then the others (SWAP): those come from somewhere, with who stood behind them there.
  const off = gone.map((piece) => ({ ...piece, goods: goodsOf(piece), left: piece.quantity }))
  const needs: Need[] = []
  for (const line of lines) for (const piece of sendsNow(line)) {
    const lacking = piece.quantity - take(pieceKey(piece), piece.quantity)
    let rest = lacking
    for (const comes of ['SAME', 'SWAP'] as const) for (const came of off) {
      const some = came.comes === comes && came.goods === goodsOf(piece) ? Math.min(rest, came.left) : 0
      if (some <= 0) continue
      came.left -= some
      needs.push({ piece, quantity: some, waitsLineId: null, comes, from: came.from })
      rest -= some
    }
    if (rest > 0) needs.push({ piece, quantity: rest, waitsLineId: null, comes: options.joins ? 'WAITED' : 'HAND' })
  }
  for (const line of lines) {
    const waiting = waitsFor(line)
    const lacking = waiting - take(pieceKey(line), waiting)
    if (lacking > 0) needs.push({ piece: line, quantity: lacking, waitsLineId: line.id, comes: 'WAITED' })
  }

  const placed = await place(tools, pack, needs, now, pieces.readyFor, on)
  await chargeOnce(tools, pack)
  let joined = 0
  let short = 0
  for (const [index, need] of needs.entries()) {
    const got = placed[index] ?? 0
    if (need.waitsLineId === null) {
      if (got < need.quantity) {
        if (options.strict) refused('NOT_ENOUGH', locale)
        short += need.quantity - got
      }
      continue
    }
    if (got === 0) continue
    joined += got
    if (pack.state !== 'CONFIRMED') continue
    const line = lines.find((entry) => entry.id === need.waitsLineId)!
    const keeps = (line.keeps ?? 0) + got
    // Nothing of it waits any more: the asked pieces all go.
    await tx.packageLine.update({ where: { id: line.id }, data: keeps >= line.quantity ? { answer: 'KEEP', keeps: line.quantity, waitUntil: null } : { keeps }, select: { id: true } })
  }
  return { pack: (await readPackage(tx, pack.id))!, joined, short }
}

/**
 * The price of the transport was agreed once, for the whole package, and each shipment that leaves is billed its own: so what its live
 * shipments charge together is that price. What a shipment that left charges stands; the rest is on the first one that is still here in the
 * currency of the price. Shared by hand over several, with the right sum, it stays so.
 */
export async function chargeOnce(tools: CommandTools, pack: PackageRow): Promise<void> {
  const { tx } = tools
  const rows = await tx.shipment.findMany({ where: { packageId: pack.id, status: { not: 'CANCELLED' } }, select: { id: true, number: true, siteId: true, status: true, freightCharge: true, freightBasis: true, salesOrder: { select: { currency: true } } }, orderBy: { id: 'asc' } })
  const open = rows.filter((row) => row.status === 'DRAFT' || row.status === 'PACKED')
  const sum = (some: readonly { readonly freightCharge: number | null }[]) => some.reduce((total, row) => total + (row.freightCharge ?? 0), 0)
  const rest = Math.max(0, (pack.payer === 'CUSTOMER' ? (pack.transportPrice ?? 0) : 0) - sum(rows.filter((row) => !open.includes(row))))
  const typed = (row: (typeof rows)[number]) => row.freightCharge !== null && row.freightBasis === 'MANUAL' // else the site's own freight rule would add its price when it leaves
  if (open.length === 0 || (open.every(typed) && sum(open) === rest)) return
  const carries = open.find((row) => row.salesOrder.currency === pack.transportCurrency) ?? open[0]!
  for (const row of open) {
    const charge = row.id === carries.id ? rest : 0
    if (typed(row) && row.freightCharge === charge) continue
    await tx.shipment.update({ where: { id: row.id }, data: { freightCharge: charge, freightBasis: 'MANUAL' }, select: { id: true } })
    tools.audit({ recordType: 'Shipment', recordId: row.id, companyId: pack.companyId, siteId: row.siteId, before: { freightCharge: markMoney('price', row.freightCharge) }, after: { freightCharge: markMoney('price', charge), packageId: pack.id } })
    packingChanged(tools, { id: row.id, number: row.number, companyId: pack.companyId, siteId: row.siteId, partyId: pack.partyId }, row.status, 'details')
  }
}

/** The garments of its shipments were moved by hand (merged, moved): the agreed price is still charged once. */
export async function chargeOnceOf(tools: CommandTools, packageId: string): Promise<void> {
  const pack = await readPackage(tools.tx, packageId)
  if (!pack) return
  const last = pack.state === 'CHANGED' ? agreedOf((await stepsOf(tools.tx, [pack.id])).get(pack.id) ?? []) : null
  await chargeOnce(tools, last?.picture ? asIn(pack, last) : pack)
}

/** The address and the courier of its shipments that have not left, as the package says them now. */
async function alignHeaders(tools: CommandTools, pack: PackageRow, open: readonly BoxRow[], locale: Locale): Promise<void> {
  const { tx } = tools
  const shipTo = shipToOfPackage(pack)
  const carriage = carriageOf(pack)
  for (const box of open) {
    const row = await tx.shipment.findUniqueOrThrow({ where: { id: box.shipmentId }, select: { shipTo: true, shipToAddressId: true, transportBy: true, carrierCode: true, carrierName: true, serviceCode: true } })
    const moves = shipTo !== null && JSON.stringify(sorted(row.shipTo)) !== JSON.stringify(sorted(shipTo))
    const other = carriage !== null && (row.transportBy !== carriage.transportBy || row.carrierCode !== carriage.carrierCode || row.carrierName !== carriage.carrierName)
    if (!moves && !other) continue
    await assertNotDeclared(tx, box.shipmentId, locale)
    await tx.shipment.update({
      where: { id: box.shipmentId },
      data: {
        ...(moves ? { shipTo: shipTo as Prisma.InputJsonValue, shipToAddressId: null } : {}),
        ...(other ? { ...carriage, serviceCode: null } : {}),
      },
      select: { id: true },
    })
    if (moves) await movedLabelsDue(tx, { id: box.shipmentId }, 'SHIP_TO') // the box label says where it goes
    tools.audit({
      recordType: 'Shipment',
      recordId: box.shipmentId,
      companyId: pack.companyId,
      siteId: box.siteId,
      before: { transportBy: row.transportBy, carrierName: row.carrierName },
      after: { ...(moves ? { shipTo: 'the address of its package' } : {}), ...(other ? { transportBy: carriage!.transportBy, carrierName: carriage!.carrierName } : {}), packageId: pack.id },
    })
    packingChanged(tools, { id: box.shipmentId, number: box.number, companyId: pack.companyId, siteId: box.siteId, partyId: pack.partyId }, box.status, 'details')
  }
}

const sorted = (value: unknown): unknown => (value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1))) : value)

/** Pieces that no longer go come off its DRAFT shipments; a shipment with nothing left is cancelled. A piece in a box is taken out first. Answers them, and who stood behind them. */
async function takeOff(tools: CommandTools, pack: PackageRow, open: readonly BoxRow[], all: readonly BoxRow[], target: ReadonlyMap<string, number>, locale: Locale): Promise<Gone[]> {
  const { tx } = tools
  const pieces: Gone[] = []
  const on = new Map<string, number>()
  for (const box of all) for (const line of box.lines) on.set(pieceKey(line), (on.get(pieceKey(line)) ?? 0) + line.quantity)
  const surplus = new Map([...on].flatMap(([key, quantity]) => (quantity > (target.get(key) ?? 0) ? [[key, quantity - (target.get(key) ?? 0)] as const] : [])))
  if (surplus.size === 0) return pieces
  const drafts = open.filter((box) => box.status === 'DRAFT')
  await lockCells(tx, tenantOf(tools.context), drafts.flatMap((box) => box.lines.flatMap((line) => (surplus.has(pieceKey(line)) ? [line.workOrderSizeId] : []))))
  for (const box of drafts) {
    const scope = { id: box.shipmentId, number: box.number, companyId: pack.companyId, siteId: box.siteId, partyId: pack.partyId }
    const before = await ordersOfShipment(tx, { id: box.shipmentId, salesOrderId: box.salesOrderId })
    let left = box.lines.reduce((sum, line) => sum + line.quantity, 0)
    let touched = false
    const gone: { readonly salesOrderLineId: string; readonly size: string; readonly quantity: number }[] = []
    for (const line of box.lines) {
      const key = pieceKey(line)
      const much = Math.min(surplus.get(key) ?? 0, line.quantity)
      if (much === 0 || line.parcelId !== null) continue
      if (much === line.quantity) await tx.shipmentLine.delete({ where: { id: line.id }, select: { id: true } })
      else await tx.shipmentLine.update({ where: { id: line.id }, data: { quantity: line.quantity - much, version: { increment: 1 } }, select: { id: true } })
      tools.audit({ action: 'shipping.changeLine', recordType: 'ShipmentLine', recordId: line.id, companyId: pack.companyId, siteId: box.siteId, before: { quantity: line.quantity }, after: { quantity: line.quantity - much, packageId: pack.id } })
      gone.push({ ...line, quantity: much })
      surplus.set(key, surplus.get(key)! - much)
      left -= much
      touched = true
    }
    if (!touched) continue
    // They left the package: sent again later, they are new to a yes to its credit. The ones it covered may be replaced by the same goods.
    const all = piecesOf(gone)
    const { covered: kept, ...behind } = await takenOffInCommand(tools, box.shipmentId, all, true)
    const from = { ...behind, shipmentId: box.shipmentId }
    for (const piece of new Map(gone.map((entry) => [pieceKeyOf(entry), { salesOrderLineId: entry.salesOrderLineId, size: entry.size }])).values()) {
      const [many, covered] = [all[pieceKeyOf(piece)] ?? 0, kept[pieceKeyOf(piece)] ?? 0]
      if (covered > 0) pieces.push({ ...piece, quantity: covered, comes: 'SAME', from })
      if (many > covered) pieces.push({ ...piece, quantity: many - covered, comes: 'SWAP', from })
    }
    if (left === 0) {
      await cancelInCommand(tools, box.shipmentId, 'Nothing of the package goes in it any more.')
      continue
    }
    packingChanged(tools, scope, 'DRAFT', 'lines')
    ordersChanged(tools, scope, before, await ordersOfShipment(tx, { id: box.shipmentId, salesOrderId: box.salesOrderId }))
  }
  if ([...surplus.values()].some((quantity) => quantity > 0)) refused('BEING_PACKED', locale)
  return pieces
}

/** Where a piece came off, and who stood behind it there. */
type Origin = CameFrom & { readonly shipmentId: string }

/** What came off: SAME, a yes covered it; SWAP, none did. */
type Gone = PieceShare & { readonly comes: 'SAME' | 'SWAP'; readonly from: Origin }

interface Need {
  readonly piece: PieceRef
  readonly quantity: number
  readonly waitsLineId: string | null
  readonly comes: Comes
  readonly from?: Origin
}

interface Group {
  readonly siteId: string
  readonly first: JoinOrderRow
  readonly box: BoxRow | null
  readonly orders: Set<string>
  readonly byCell: Map<string, { quantity: number; index: number }>
  /** The same pieces, and how each comes: what a yes to its credit covers hangs on it (../holds/more-goods.ts). */
  readonly comes: (PieceShare & Pick<Need, 'comes' | 'from'>)[]
}

/** The same goods in the place of ones that no yes covered are nothing new where those came off; on another shipment it is a move. */
const movedTo = (shipmentId: string, piece: Pick<Need, 'comes' | 'from'>): boolean => piece.comes === 'SWAP' && piece.from !== undefined && piece.from.shipmentId !== shipmentId

/** Such a move brings along who stood behind the pieces, and the no that was said to them. */
async function cameElsewhere(tools: CommandTools, shipmentId: string, group: Group): Promise<void> {
  const moved = group.comes.filter((piece) => movedTo(shipmentId, piece))
  for (const from of new Map(moved.map((piece) => [piece.from!.shipmentId, piece.from!])).values()) await putOnInCommand(tools, shipmentId, piecesOf(moved.filter((piece) => piece.from!.shipmentId === from.shipmentId)), 'HAND', from)
}

/** Puts the needed pieces on shipments: the package's own DRAFTs first, then new ones. Answers how many of each need were placed. */
async function place(tools: CommandTools, pack: PackageRow, needs: readonly Need[], boxes: readonly BoxRow[], readyFor: (packageId: string, piece: PieceRef) => number, on: ReadonlyMap<string, number>): Promise<number[]> {
  const { tx } = tools
  if (needs.length === 0) return []
  const lineIds = [...new Set(needs.map((need) => need.piece.salesOrderLineId))]
  const cells = await tx.workOrderSize.findMany({
    where: { salesOrderLineId: { in: lineIds }, partyId: pack.partyId, workOrder: { kind: { not: 'REPAIR' } } },
    select: { id: true, siteId: true, size: true, workOrderId: true, salesOrderLineId: true, salesOrderLine: { select: { orderId: true } } },
    orderBy: { id: 'asc' },
  })
  await lockCells(tx, tenantOf(tools.context), cells.map((cell) => cell.id))
  const free = new Map([...(await cellCounts(tx, cells.map((cell) => cell.id)))].map(([id, count]: [string, CellCount]) => [id, shippable(count)]))
  // A piece quality holds again would never be packed: another one of the same goes.
  for (const [id, quantity] of await heldByQuality(tx, cells)) free.set(id, Math.max(0, (free.get(id) ?? 0) - quantity))
  const orders = await joinOrdersOf(tx, [...cells.flatMap((cell) => (cell.salesOrderLine ? [cell.salesOrderLine.orderId] : [])), ...boxes.map((box) => box.salesOrderId)])
  const siteCompanies = new Map((await tx.site.findMany({ where: { id: { in: [...new Set(cells.map((cell) => cell.siteId))] } }, select: { id: true, companyId: true } })).map((site) => [site.id, site.companyId]))

  const joins = (group: Group, order: JoinOrderRow): boolean =>
    group.first.id === order.id ||
    joinProblems({ ...joinShipmentOf(joinOrderOf(group.first), { number: null, status: 'DRAFT', siteId: group.siteId, siteCompanyId: siteCompanies.get(group.siteId) ?? '' }), oneAddressGiven: true }, joinOrderOf(order)).length === 0
  const groups: Group[] = boxes.flatMap((box) => {
    const first = orders.get(box.salesOrderId)
    return box.status === 'DRAFT' && first ? [{ siteId: box.siteId, first, box, orders: new Set<string>([first.id]), byCell: new Map(), comes: [] }] : []
  })
  const used = new Map<string, number>()
  const placed = needs.map((need) => {
    const key = pieceKey(need.piece)
    // Never more than what is ready for THIS package: others asked before it.
    let left = Math.min(need.quantity, Math.max(0, readyFor(pack.id, need.piece) - (on.get(key) ?? 0) - (used.get(key) ?? 0)))
    const start = left
    // A site it already sends from first: as few boxes as can be.
    const own = cells
      .filter((cell) => cell.salesOrderLineId === need.piece.salesOrderLineId && cell.size === need.piece.size)
      .sort((a, b) => Number(groups.some((group) => group.siteId === b.siteId)) - Number(groups.some((group) => group.siteId === a.siteId)))
    for (const cell of own) {
      const order = cell.salesOrderLine ? orders.get(cell.salesOrderLine.orderId) : undefined
      const take = Math.min(left, free.get(cell.id) ?? 0)
      if (!order || take <= 0) continue
      let group = groups.find((entry) => entry.siteId === cell.siteId && joins(entry, order))
      if (!group) {
        group = { siteId: cell.siteId, first: order, box: null, orders: new Set<string>(), byCell: new Map(), comes: [] }
        groups.push(group)
      }
      group.orders.add(order.id)
      group.byCell.set(cell.id, { quantity: (group.byCell.get(cell.id)?.quantity ?? 0) + take, index: group.byCell.get(cell.id)?.index ?? group.byCell.size })
      group.comes.push({ ...need.piece, quantity: take, comes: need.comes, ...(need.from ? { from: need.from } : {}) })
      free.set(cell.id, (free.get(cell.id) ?? 0) - take)
      left -= take
    }
    used.set(key, (used.get(key) ?? 0) + start - left)
    return start - left
  })

  for (const group of groups) {
    if (group.byCell.size === 0) continue
    const salesOrderIds = [group.first.id, ...[...group.orders].filter((id) => id !== group.first.id)]
    const join = { ...joinShipmentOf(joinOrderOf(group.first), { number: group.box?.number ?? null, status: 'DRAFT' as const, siteId: group.siteId, siteCompanyId: siteCompanies.get(group.siteId) ?? '' }), oneAddressGiven: true }
    if (group.box) {
      const current = (await readShipment(tx, group.box.shipmentId))!
      const before = await ordersOfShipment(tx, current)
      const found = await cellsFor(tx, { siteId: current.siteId, partyId: current.partyId, salesOrderId: current.salesOrderId, status: 'DRAFT', salesOrderIds: before, join }, group.byCell, 'body/lines')
      await addGarments(tools, current, group.byCell, found)
      await cameElsewhere(tools, current.id, group)
      for (const comes of ['SAME', 'WAITED', 'SWAP', 'HAND'] as const) {
        const some = group.comes.filter((piece) => piece.comes === comes && !movedTo(current.id, piece))
        // Who said to wait for them sends them, when they come by themselves; behind a swap stands who stood behind what it replaces.
        const from = comes === 'WAITED' ? { people: [pack.answeredById], no: null } : comes === 'SWAP' ? some[0]?.from : undefined
        const came = await putOnInCommand(tools, current.id, piecesOf(some), comes, from)
        if (countOf(came) > 0) for (const other of groups) if (other.box && other.box.shipmentId !== current.id) await waitedElsewhereInCommand(tools, other.box.shipmentId, came)
      }
      packingChanged(tools, current, 'DRAFT', 'lines')
      ordersChanged(tools, current, before, await ordersOfShipment(tx, current))
      continue
    }
    const found = await cellsFor(tx, { siteId: group.siteId, partyId: pack.partyId, salesOrderId: group.first.id, status: 'DRAFT', salesOrderIds, join }, group.byCell, 'body/lines')
    const settings = await tx.shippingSettings.findUnique({ where: { id: group.siteId }, select: { defaultTransportBy: true, defaultCarrierCode: true, defaultServiceCode: true, integrationAccountId: true } })
    const said = carriageOf(pack)
    const carriage = said ?? { transportBy: settings?.defaultTransportBy ?? ('CARRIER' as const), carrierCode: settings?.defaultCarrierCode ?? null, carrierName: null }
    const made = await draftInCommand(
      tools,
      {
        order: { id: group.first.id, companyId: pack.companyId, partyId: pack.partyId },
        siteId: group.siteId,
        shipToAddressId: null,
        shipTo: (shipToOfPackage(pack) ?? group.first.shipTo ?? { name: '' }) as Prisma.InputJsonValue,
        transportBy: carriage.transportBy,
        carrierCode: carriage.carrierCode,
        carrierName: carriage.carrierName ?? carrierNameFor(carriage.transportBy, carriage.carrierCode),
        serviceCode: said === null ? (settings?.defaultServiceCode ?? null) : null,
        // The customer's own label: nothing is bought for it.
        integrationAccountId: carriage.transportBy === 'CARRIER' && pack.courier !== 'OWN_LABEL' ? (settings?.integrationAccountId ?? null) : null,
        internalNote: null,
        severalOrders: salesOrderIds.length > 1,
        packageId: pack.id,
        // chargeOnce puts the agreed price on one of them when all pieces lie where they go.
        freightCharge: 0,
      },
      group.byCell,
      found,
    )
    await cameElsewhere(tools, made.id, group)
  }
  return placed
}
