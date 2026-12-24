import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { businessDate } from '@nexus/factory-domain/core/time'
import { lookFor } from '@nexus/factory-domain/documents/look/in-use'
import { ownWordKeys, paperOf } from '@nexus/factory-domain/documents/look/papers'
import type { DocumentLine, PostalAddress } from '@nexus/factory-domain/documents/model'
import { isSelfInvoiceDocType } from '@nexus/factory-domain/invoicing/self-invoices/self-invoices'
import { customerOrderRefOf } from '@nexus/factory-domain/sales/customer-numbers'
import { usedLooks } from '../../platform/documents/looks/in-use'
import type { InvoiceRow, LineRow, Reader } from './store'
import { companyZones } from '../../core/zones'

/**
 * What an invoice's paper knows beside what the invoice itself keeps, for the columns and the words of a look (factory-domain
 * documents/look): of each line its size, colour, customs code, the customer's own name of its order and the delivery note; of the
 * bill where the goods went, when and with whom; and a person's own words, kept with the invoice (Invoice.paperWords). None of it
 * goes into the e-invoice, and none of it is an amount.
 */
export interface PaperFacts {
  readonly lines: readonly Pick<DocumentLine, 'size' | 'colour' | 'hsCode' | 'ddtNumber' | 'orderNumber' | 'own' | 'counts'>[]
  readonly deliverTo: (PostalAddress & { readonly name?: string | null }) | null
  readonly sent: { readonly day: BusinessDate | null; readonly courier: string | null; readonly tracking: string | null } | null
}

/** A person's own words by column, then line (Invoice.paperWords), read back; anything else is nothing. */
export function paperWordsOf(value: unknown): Record<string, Record<string, string>> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return {}
  return Object.fromEntries(
    Object.entries(value).flatMap(([column, lines]) =>
      lines !== null && typeof lines === 'object' && !Array.isArray(lines) ? [[column, Object.fromEntries(Object.entries(lines).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))]] : [],
    ),
  )
}

/** Each line by what it bills, as a person's own words and what was kept of it know it again. */
export const lineKeysOf = (lines: readonly LineRow[]): string[] => ownWordKeys(lines.map((line) => ({ code: line.itemCode, description: line.description, size: line.size })))

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null)

function placeOf(value: unknown): (PostalAddress & { readonly name?: string | null }) | null {
  if (value === null || typeof value !== 'object') return null
  const place = value as Record<string, unknown>
  const [line1, city, country] = [text(place.line1), text(place.city), text(place.country)]
  if (!line1 || !city || !country) return null
  return { name: text(place.name), line1, line2: text(place.line2), postalCode: text(place.postalCode) ?? '', city, province: text(place.province), country }
}

const samePlace = (a: PostalAddress, b: PostalAddress): boolean => [a.line1, a.postalCode, a.city].join('|').toLowerCase().replace(/\s+/g, '') === [b.line1, b.postalCode, b.city].join('|').toLowerCase().replace(/\s+/g, '')

/** Reads them, one query after the other (a scoped client has one connection). `seat`: the buyer's address the paper prints already. `abroad`: a company outside Italy, whose lines keep the size apart. */
export async function paperFactsOf(db: Reader, invoiceId: string, lines: readonly LineRow[], seat: PostalAddress | null, abroad = false): Promise<PaperFacts> {
  const orderLineIds = [...new Set(lines.flatMap((line) => (line.salesOrderLineId ? [line.salesOrderLineId] : [])))]
  const orderLines = orderLineIds.length > 0 ? await db.salesOrderLine.findMany({ where: { id: { in: orderLineIds } }, select: { id: true, orderId: true, kind: true, colourway: { select: { name: true } }, style: { select: { hsCode: true } } } }) : []
  const orderIds = [...new Set(orderLines.map((line) => line.orderId))]
  const orders = orderIds.length > 0 ? await db.salesOrder.findMany({ where: { id: { in: orderIds } }, select: { id: true, customerRef: true, customerSeq: true } }) : []
  const ddtIds = [...new Set(lines.flatMap((line) => (line.ddtId ? [line.ddtId] : [])))]
  const ddts = ddtIds.length > 0 ? await db.ddt.findMany({ where: { id: { in: ddtIds } }, select: { id: true, number: true, shipmentId: true } }) : []
  const shipmentIds = [...new Set(ddts.flatMap((ddt) => (ddt.shipmentId ? [ddt.shipmentId] : [])))]
  const shipments = shipmentIds.length > 0 ? await db.shipment.findMany({ where: { id: { in: shipmentIds } }, select: { shippedAt: true, companyId: true, carrierName: true, manualTrackingNumber: true, shipTo: true, parcels: { select: { trackingNumber: true }, orderBy: { seq: 'asc' } } }, orderBy: { shippedAt: 'asc' } }) : []
  const kept = paperWordsOf((await db.invoice.findUnique({ where: { id: invoiceId }, select: { paperWords: true } }))?.paperWords)
  const keys = lineKeysOf(lines)
  // One place, one courier, one day: said only when every delivery of the bill says the same.
  const one = <T>(values: readonly (T | null)[]): T | null => (values.length > 0 && values.every((value) => value === values[0]) ? values[0]! : null)
  const zoneOf = await companyZones(db)
  const places = shipments.map((shipment) => placeOf(shipment.shipTo))
  const place = places.length > 0 && places[0] && places.every((other) => other && samePlace(other, places[0]!)) ? places[0] : null
  const numbers = shipments.flatMap((shipment) => [text(shipment.manualTrackingNumber), ...shipment.parcels.map((parcel) => text(parcel.trackingNumber))]).filter((number): number is string => number !== null)
  return {
    lines: lines.map((line, index) => {
      const orderLine = orderLines.find((entry) => entry.id === line.salesOrderLineId)
      const order = orders.find((entry) => entry.id === orderLine?.orderId)
      const own = Object.fromEntries(Object.entries(kept).flatMap(([column, words]) => (words[keys[index]!] ? [[column, words[keys[index]!]!]] : [])))
      return {
        size: line.size,
        ...(abroad ? { sizeApart: line.kind === 'GOODS', madeToMeasure: orderLine?.kind === 'MADE_TO_MEASURE' } : {}),
        colour: orderLine?.colourway.name ?? null,
        hsCode: orderLine?.style.hsCode ?? null,
        ddtNumber: ddts.find((ddt) => ddt.id === line.ddtId)?.number ?? null,
        orderNumber: order ? customerOrderRefOf(order) : null,
        own: Object.keys(own).length > 0 ? own : null,
        counts: line.kind === 'GOODS',
      }
    }),
    deliverTo: place && !(seat && samePlace(place, seat)) ? place : null,
    sent: shipments.length > 0 ? { day: one(shipments.map((shipment) => (shipment.shippedAt ? businessDate(shipment.shippedAt, zoneOf(shipment.companyId)) : null))), courier: one(shipments.map((shipment) => text(shipment.carrierName))), tracking: numbers.length > 0 ? [...new Set(numbers)].slice(0, 5).join(', ') : null } : null,
  }
}

/** The look an invoice is issued with: its own, else its customer's or everybody's now; null: the paper as before, as every self-invoice (no paper to a customer). */
export async function lookAtIssue(db: Reader, invoice: Pick<InvoiceRow, 'id' | 'companyId' | 'buyerPartyId' | 'docType'>): Promise<string | null> {
  if (isSelfInvoiceDocType(invoice.docType)) return null
  const own = (await db.invoice.findUnique({ where: { id: invoice.id }, select: { documentLookId: true } }))?.documentLookId ?? null
  if (own) return own
  return lookFor(await usedLooks(db, invoice.companyId, invoice.buyerPartyId), paperOf({ type: 'INVOICE_COPY', invoice: { kind: invoice.docType } }), invoice.buyerPartyId)?.id ?? null
}
