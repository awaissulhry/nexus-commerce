/**
 * A parcel of a removal on its way back to our own warehouse, and Inbound. Nexus books no stock for it: a person asks for the
 * arrival with one press, Inbound gets a DRAFT with the pieces Amazon says it sent, and stock rises only when somebody receives
 * them there. One parcel, one arrival: a second press opens the first one, and a parcel that somebody typed into Inbound already
 * (the same number of the carrier) is joined with that arrival instead of making another.
 */
import type { FbaRemovalShipmentLine } from '@nexus/shared/fba-removal'
import prisma from '../../db.js'
import { createInboundShipment } from '../supply/inbound-create.js'

export class RemovalArrivalError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); this.name = 'RemovalArrivalError' }
}

const spaceless = (v: string) => v.replace(/\s+/g, '')

/** Amazon's carrier in the words Inbound's list knows ("UPS_GROUND" → UPS); another carrier as Amazon names it. */
const CARRIERS = ['BRT', 'POSTE', 'GLS', 'SDA', 'TNT', 'DHL', 'UPS', 'FEDEX', 'DSV', 'DPD'] as const
export const carrierCodeOf = (carrier: string | null): string | undefined => {
  const words = (carrier ?? '').toUpperCase().split(/[^A-Z]+/)
  return CARRIERS.find((c) => words.includes(c)) ?? (carrier?.trim() || undefined)
}

export const linesOf = (value: unknown): FbaRemovalShipmentLine[] =>
  (Array.isArray(value) ? value : []).filter((l): l is FbaRemovalShipmentLine => !!l && typeof l.sku === 'string' && Number.isInteger(l.qty))

/** The arrival in Inbound that carries this number of a carrier; null = none. */
export async function arrivalByTracking(trackingNumber: string | null): Promise<{ id: string } | null> {
  const number = spaceless(trackingNumber ?? '')
  if (number.length < 6) return null
  return prisma.inboundShipment.findFirst({
    where: { deletedAt: null, status: { not: 'CANCELLED' }, type: { in: ['SUPPLIER', 'MANUFACTURING'] },
      OR: [...new Set([number, trackingNumber!.trim()])].map((n) => ({ trackingNumber: { equals: n, mode: 'insensitive' as const } })) },
    orderBy: { createdAt: 'desc' }, select: { id: true },
  })
}

export interface RemovalArrival { shipmentId: string; made: boolean }

/** "Expect it in Inbound": one press for one parcel. */
export async function expectParcel(parcelId: string, actor: string | undefined): Promise<RemovalArrival> {
  const parcel = await prisma.fbaRemovalShipment.findFirst({
    where: { id: parcelId }, include: { removal: { select: { merchantOrderId: true, disposition: true, deletedAt: true, lines: { select: { sku: true, productId: true } } } } },
  })
  if (!parcel || parcel.removal.deletedAt) throw new RemovalArrivalError(404, 'not_found', 'This parcel is not in Nexus any more. Read the page again.')
  if (parcel.inboundShipmentId) {
    const there = await prisma.inboundShipment.findFirst({ where: { id: parcel.inboundShipmentId, deletedAt: null, status: { not: 'CANCELLED' } }, select: { id: true } })
    if (there) return { shipmentId: there.id, made: false }
  }
  const lines = linesOf(parcel.lines).filter((l) => l.qty > 0)
  if (!lines.length) throw new RemovalArrivalError(409, 'no_pieces', 'Amazon names no pieces for this parcel yet. Nothing was made.')
  const typed = await arrivalByTracking(parcel.trackingNumber)
  const join = async (shipmentId: string) => { await prisma.fbaRemovalShipment.update({ where: { id: parcel.id }, data: { inboundShipmentId: shipmentId } }) }
  if (typed) { await join(typed.id); return { shipmentId: typed.id, made: false } }

  const products = new Map(parcel.removal.lines.map((l) => [l.sku, l.productId]))
  const skus = [...new Set(lines.map((l) => l.sku))]
  const names = new Map((await prisma.product.findMany({ where: { id: { in: [...products.values()].filter((id): id is string => !!id) } }, select: { id: true, sku: true } })).map((p) => [p.id, p.sku]))
  const bad = lines.filter((l) => l.condition === 'UNSELLABLE').reduce((n, l) => n + l.qty, 0)
  const made = await createInboundShipment({
    type: 'SUPPLIER',
    reference: `Back from Amazon FBA ${parcel.removal.merchantOrderId}`,
    carrierCode: carrierCodeOf(parcel.carrier),
    trackingNumber: parcel.trackingNumber ? spaceless(parcel.trackingNumber) : undefined,
    notes: `Pieces Amazon sent back (removal ${parcel.removal.merchantOrderId}).${bad ? ` Amazon calls ${bad} of them not sellable: check them before they go to stock.` : ''}`,
    items: skus.map((sku) => {
      const productId = products.get(sku) ?? undefined
      return { productId, sku: (productId && names.get(productId)) || sku, quantityExpected: lines.filter((l) => l.sku === sku).reduce((n, l) => n + l.qty, 0) }
    }),
    // One parcel, one arrival: a second press at the same moment gets the first one. A cancelled one may be made again.
    idempotencyKey: `fba-removal:${parcel.id}${parcel.inboundShipmentId ? `:${parcel.inboundShipmentId}` : ''}`,
  }, actor ?? null)
  await join(made.id)
  return { shipmentId: made.id, made: true }
}
