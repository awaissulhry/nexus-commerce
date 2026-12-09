/**
 * Stock W2-4 — the cutover of old Inbound TRANSFER shipments into Stock transfers (plan docs/fulfillment-redesign/stock/
 * plan.md §4; research.md breach #4: an Inbound TRANSFER added units at the destination and took none from a source).
 *
 * W1-1 refuses new TRANSFER shipments and any receive on an old one. The old open rows stay; a person converts each one
 * here and picks the source warehouse (the inbound row never had one):
 *
 *   listOpenInboundTransfers   the TRANSFER rows that can still be cancelled (not binned), with their destination and,
 *                              per line, expected / received / held / failed and what is left (expected − received).
 *   convertInboundTransfer     in ONE transaction: the inbound row is closed exactly as Inbound closes one (status CLOSED,
 *                              closedAt, version + 1, compare-and-swap on the version read: a stale or already closed row
 *                              is refused with 409 before anything is written), its notes get "Moved to Stock › Transfers
 *                              on <date>; nothing was booked here." and a DRAFT StockTransfer is made from it: destination
 *                              = the row's destination location, one line per product with what is left. Units already
 *                              received are NOT on the transfer, so they are never added twice. The person then makes the
 *                              transfer Ready and Ships it through the normal flow (that is where the source goes down).
 *
 * The new transfer is DRAFT: nothing is held, nothing moves here, so this file writes no StockLevel and no movement.
 * Lines without a product (an inbound line may carry only a SKU) never moved stock and cannot be transferred; they are
 * answered as `skipped`. Inbound received at product level (variationId null), so the transfer lines are too.
 *
 * Own WAREHOUSE locations only, source ≠ destination (refuseUnlessOwnWarehouses, as every transfer).
 */
import { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { publishEvent } from '../../lib/events/publish.js'
import { defaultStockLocation } from '../default-stock-location.js'
import { nextNumber, refuseUnlessOwnWarehouses } from './stock-transfer.service.js'

/** The statuses from which Inbound's own state machine still allows a cancel: the row is open, nothing finished it. */
export const OPEN_INBOUND_STATUSES = ['DRAFT', 'SUBMITTED', 'IN_TRANSIT', 'ARRIVED', 'RECEIVING', 'PARTIALLY_RECEIVED'] as const

export const CUTOVER_NOTE = (day: string) => `Moved to Stock › Transfers on ${day}; nothing was booked here.`

/** A cutover refused before anything was written; `status` is the HTTP answer. */
export class CutoverRefusal extends Error {
  constructor(
    readonly code: 'NOT_FOUND' | 'BAD_INPUT' | 'NOT_A_TRANSFER' | 'NOT_OPEN' | 'STALE_VERSION' | 'NO_DESTINATION' | 'NOTHING_LEFT',
    readonly status: number,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'CutoverRefusal'
  }
}

type Db = Pick<Prisma.TransactionClient, 'stockLocation'>

/** Where the inbound row would have booked its units: the warehouse's location, else the business's default warehouse. */
async function destinationOf(db: Db, warehouseId: string | null) {
  if (warehouseId) {
    const location = await db.stockLocation.findUnique({ where: { warehouseId }, select: { id: true, code: true, name: true, type: true } })
    if (location) return location
  }
  const fallback = await defaultStockLocation(db).catch(() => null)
  if (!fallback) return null
  return db.stockLocation.findUnique({ where: { id: fallback.id }, select: { id: true, code: true, name: true, type: true } })
}

const inboundInclude = {
  warehouse: { select: { id: true, code: true, name: true } },
  items: {
    orderBy: { id: 'asc' as const },
    select: { id: true, productId: true, sku: true, quantityExpected: true, quantityReceived: true, quantityHeld: true, quantityFailed: true },
  },
}

type InboundRow = Prisma.InboundShipmentGetPayload<{ include: typeof inboundInclude }>

function linesOf(row: InboundRow) {
  return row.items.map((item) => ({
    itemId: item.id,
    productId: item.productId,
    variationId: null as string | null,
    sku: item.sku,
    expected: item.quantityExpected,
    received: item.quantityReceived,
    held: item.quantityHeld,
    failed: item.quantityFailed,
    left: Math.max(0, item.quantityExpected - item.quantityReceived),
  }))
}

/** The open Inbound TRANSFER rows of the business, oldest first. */
export async function listOpenInboundTransfers() {
  const rows = await prisma.inboundShipment.findMany({
    where: { type: 'TRANSFER', status: { in: [...OPEN_INBOUND_STATUSES] }, deletedAt: null },
    include: inboundInclude,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: 500,
  })
  const items = []
  for (const row of rows) {
    const destination = await destinationOf(prisma, row.warehouseId)
    const lines = linesOf(row)
    items.push({
      id: row.id,
      reference: row.reference,
      status: row.status,
      version: row.version,
      expectedAt: row.expectedAt,
      createdAt: row.createdAt,
      warehouse: row.warehouse,
      destination,
      lines,
      left: lines.reduce((sum, l) => sum + (l.productId ? l.left : 0), 0),
    })
  }
  return { items }
}

/**
 * Close one open Inbound TRANSFER row and make a DRAFT Stock transfer of what is left, in one transaction.
 * `version` (optional) is the inbound row's version as the person last read it.
 */
export async function convertInboundTransfer(inboundId: string, input: { sourceLocationId?: unknown; version?: unknown; actor: string }) {
  const sourceLocationId = typeof input.sourceLocationId === 'string' ? input.sourceLocationId.trim() : ''
  if (!sourceLocationId) throw new CutoverRefusal('BAD_INPUT', 400, 'sourceLocationId is required: the warehouse the units leave from.')
  let askedVersion: number | undefined
  if (input.version !== undefined && input.version !== null) {
    const n = typeof input.version === 'string' ? Number(input.version) : input.version
    if (!Number.isInteger(n) || (n as number) < 1) throw new CutoverRefusal('BAD_INPUT', 400, 'version must be a whole number (the version you last read).')
    askedVersion = n as number
  }

  // Two transfers created at once may pick the same number: the unique key refuses one, which then takes the next.
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(async (tx) => {
        const row = await tx.inboundShipment.findUnique({ where: { id: inboundId }, include: inboundInclude })
        if (!row || row.deletedAt) throw new CutoverRefusal('NOT_FOUND', 404, 'This inbound shipment does not exist.')
        if (row.type !== 'TRANSFER') throw new CutoverRefusal('NOT_A_TRANSFER', 409, 'Only an inbound TRANSFER shipment is converted into a stock transfer.', { type: row.type })
        if (!(OPEN_INBOUND_STATUSES as readonly string[]).includes(row.status)) {
          throw new CutoverRefusal('NOT_OPEN', 409, `This inbound shipment is ${row.status.toLowerCase().replace('_', ' ')}: it is no longer open, so it cannot be converted (again).`, { status: row.status })
        }
        const version = askedVersion ?? row.version
        if (version !== row.version) throw new CutoverRefusal('STALE_VERSION', 409, 'This inbound shipment was changed by someone else. Reload it and try again.', { version: row.version, status: row.status })

        const destination = await destinationOf(tx, row.warehouseId)
        if (!destination) throw new CutoverRefusal('NO_DESTINATION', 409, 'This inbound shipment names no warehouse and the business has no default warehouse.')
        await refuseUnlessOwnWarehouses(tx, sourceLocationId, destination.id)

        const lines = linesOf(row)
        const skipped = lines.filter((l) => !l.productId && l.left > 0)
        const perProduct = new Map<string, number>()
        for (const l of lines) if (l.productId && l.left > 0) perProduct.set(l.productId, (perProduct.get(l.productId) ?? 0) + l.left)
        if (perProduct.size === 0) {
          throw new CutoverRefusal('NOTHING_LEFT', 409, 'Nothing of this inbound shipment is left to transfer. Close or cancel it in Inbound.', { skipped })
        }

        const number = await nextNumber(tx)
        const day = new Date().toISOString().slice(0, 10)
        const note = `${CUTOVER_NOTE(day)} Converted to stock transfer ${number}.`

        // Inbound's own close (transitionShipmentStatus): status CLOSED, closedAt, version + 1 — here as a compare-and-swap
        // on the version read, so a change meanwhile (or a second conversion) is refused before the transfer is made.
        const closed = await tx.inboundShipment.updateMany({
          where: { id: inboundId, type: 'TRANSFER', version, status: { in: [...OPEN_INBOUND_STATUSES] }, deletedAt: null },
          data: { status: 'CLOSED', closedAt: new Date(), version: { increment: 1 }, notes: row.notes ? `${row.notes}\n${note}` : note },
        })
        if (closed.count !== 1) {
          const now = await tx.inboundShipment.findUnique({ where: { id: inboundId }, select: { version: true, status: true } })
          throw new CutoverRefusal('STALE_VERSION', 409, 'This inbound shipment was changed by someone else. Reload it and try again.', { version: now?.version, status: now?.status })
        }

        const transfer = await tx.stockTransfer.create({
          data: {
            number,
            sourceLocationId,
            destinationLocationId: destination.id,
            reference: (row.reference ?? `Inbound ${row.id}`).slice(0, 200),
            notes: `Converted from inbound transfer shipment ${row.id}${row.reference ? ` (${row.reference})` : ''}. Units already received there are not on this transfer.`,
            createdBy: input.actor,
            lines: { create: [...perProduct].map(([productId, quantity]) => ({ productId, variationId: null, quantity })) },
          },
          include: {
            lines: { orderBy: { createdAt: 'asc' } },
            sourceLocation: { select: { id: true, code: true, name: true, type: true } },
            destinationLocation: { select: { id: true, code: true, name: true, type: true } },
          },
        })
        await publishEvent(tx, 'inventory.transfer_changed', { transferId: transfer.id, status: 'DRAFT', workspaceId: transfer.workspaceId })
        return { transfer, inbound: { id: row.id, status: 'CLOSED' as const, version: row.version + 1 }, skipped }
      })
    } catch (error) {
      if (attempt < 4 && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') continue
      throw error
    }
  }
}
