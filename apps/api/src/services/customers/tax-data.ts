/**
 * The tax data of a buyer for the Italian invoice: one place that checks it, says what is missing, and writes it where the
 * invoice reads it.
 *
 * An invoice reads the ORDER (its own copy, "as of the sale"), not the buyer. So data typed later go to the orders they are
 * meant for, and never to an old one by itself: a private sale of last month stays a private sale in the takings of its day.
 *   typed on an order          that order (and the buyer, for the next time)
 *   typed on the buyer's page  the orders that have not left yet, and the one order the page names ("the invoice of #1481 waits")
 * One with an invoice keeps what the invoice says.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { validateCodiceFiscale, validatePartitaIva } from '../italian-fiscal-validators.service.js'
import { readTypedBuyer } from '../orders/paper-buyer.js'
import { buyerIds, rootBuyerId } from './buyer-decision.js'

export const TAX_SELECT = { codiceFiscale: true, partitaIva: true, fiscalKind: true, pecEmail: true, codiceDestinatario: true } as const
export interface TaxData { codiceFiscale: string | null; partitaIva: string | null; fiscalKind: string | null; pecEmail: string | null; codiceDestinatario: string | null }
export type TaxField = 'partitaIva' | 'invoiceAddress'

/** A VAT number of another country has its two letters in front ("DE123456789"); an Italian one may ("IT…"). */
export const foreignVat = (vat: string | null | undefined): boolean => /^(?!IT)[A-Z]{2}[A-Z0-9+*]{2,13}$/i.test((vat ?? '').replace(/\s/g, ''))
/** What an invoice to a COMPANY still needs: its VAT number, and in Italy one of SDI code or PEC. Nothing for a person. PURE. */
export function taxMissing(tax: Partial<TaxData>, company: boolean): TaxField[] {
  if (!company) return []
  return [...(tax.partitaIva?.trim() ? [] : ['partitaIva' as const]), ...(foreignVat(tax.partitaIva) || tax.codiceDestinatario?.trim() || tax.pecEmail?.trim() ? [] : ['invoiceAddress' as const])]
}

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null)
/** What a person typed, checked field by field; the first problem in words. */
export function readTaxData(body: Record<string, unknown>): TaxData | { error: string; field: string } {
  const codiceFiscale = text(body.codiceFiscale)?.replace(/\s/g, '').toUpperCase() ?? null
  const partitaIva = text(body.partitaIva)?.replace(/\s/g, '').replace(/^IT/i, '').toUpperCase() ?? null
  const codiceDestinatario = text(body.codiceDestinatario)?.toUpperCase() ?? null
  const pecEmail = text(body.pecEmail)
  const fiscalKind = body.fiscalKind ?? null
  if (fiscalKind !== null && fiscalKind !== 'B2B' && fiscalKind !== 'B2C') return { error: "fiscalKind must be 'B2B', 'B2C', or null", field: 'fiscalKind' }
  // A company may have its VAT number as its tax code (11 digits); a person has 16 signs.
  const badCode = codiceFiscale && (/^\d{11}$/.test(codiceFiscale) ? validatePartitaIva(codiceFiscale) : validateCodiceFiscale(codiceFiscale))
  if (badCode) return { error: badCode, field: 'codiceFiscale' }
  const badVat = partitaIva && !foreignVat(partitaIva) && validatePartitaIva(partitaIva)
  if (badVat) return { error: badVat, field: 'partitaIva' }
  if (codiceDestinatario && !/^[A-Z0-9]{7}$/.test(codiceDestinatario)) return { error: 'The SDI code has exactly 7 letters or digits.', field: 'codiceDestinatario' }
  if (pecEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(pecEmail)) return { error: 'The PEC is an e-mail address.', field: 'pecEmail' }
  return { codiceFiscale, partitaIva, fiscalKind: fiscalKind as string | null, pecEmail, codiceDestinatario }
}

export type TaxSaved = { status: 200; body: TaxData & { id: string; orders: number } } | { status: 400 | 404; body: { error: string; field?: string } }
const NOT_LEFT = ['PENDING', 'AWAITING_PAYMENT', 'PROCESSING', 'ON_HOLD'] as const
/** Saves it on the buyer and on their orders without an invoice: see above. `orders` = how many took it. */
export async function saveTaxData(customerId: string, body: Record<string, unknown>, actor: string | null, { orderId = null, alone = false }: { orderId?: string | null; /** Only `orderId`. */ alone?: boolean } = {}): Promise<TaxSaved> {
  const tax = readTaxData(body)
  if ('error' in tax) return { status: 400, body: tax }
  const id = await rootBuyerId(customerId)
  const before = await prisma.customer.findUnique({ where: { id }, select: TAX_SELECT })
  if (!before) return { status: 404, body: { error: 'This buyer is not here.' } }
  const ids = await buyerIds(id)
  const orders = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.customer.update({ where: { id }, data: { ...tax } })
    const { count } = await tx.order.updateMany({ where: { customerId: { in: ids }, fiscalInvoice: null, OR: [...(orderId ? [{ id: orderId }] : []), ...(alone ? [] : [{ status: { in: [...NOT_LEFT] } }])] }, data: { ...tax } })
    // Which fields changed, never the numbers themselves: they name a person.
    await tx.auditLog.create({ data: { userId: actor, entityType: 'Customer', entityId: id, action: 'buyer.tax-data', metadata: { fields: (Object.keys(tax) as (keyof TaxData)[]).filter((key) => tax[key] !== before[key as keyof typeof before]), orders: count } } })
    return count
  })
  return { status: 200, body: { id, ...tax, orders } }
}

export type OrderTaxSaved = TaxSaved | { status: 200; body: { id: string; orders: number } } | { status: 409; body: { error: string } }
/**
 * The same from an order ("Company order, no tax code"), and `buyer`: who stands on ITS invoice (orders/paper-buyer.ts), for this
 * order alone. Either may come without the other; both are checked before one is saved.
 */
export async function saveOrderTaxData(orderId: string, { buyer, ...tax }: Record<string, unknown>, actor: string | null): Promise<OrderTaxSaved> {
  if (buyer === undefined) return saveOrderTax(orderId, tax, actor)
  const typed = readTypedBuyer(buyer)
  if ('error' in typed) return { status: 400, body: typed }
  const order = await prisma.order.findFirst({ where: { id: orderId, deletedAt: null }, select: { fiscalInvoice: { select: { invoiceNumber: true } } } })
  if (!order) return { status: 404, body: { error: 'This order is not here.' } }
  const kept = (number: string): OrderTaxSaved => ({ status: 409, body: { error: `Invoice ${number} is made already. It keeps what it says.` } })
  if (order.fiscalInvoice) return kept(order.fiscalInvoice.invoiceNumber)
  const saved: OrderTaxSaved = Object.keys(tax).length ? await saveOrderTax(orderId, tax, actor) : { status: 200, body: { id: orderId, orders: 1 } }
  if (saved.status !== 200) return saved
  const { count } = await prisma.order.updateMany({ where: { id: orderId, fiscalInvoice: null }, data: { invoiceBuyer: { ...typed } } })
  if (!count) return kept('of this order')
  // That somebody typed it, never the words: they name a person.
  await prisma.auditLog.create({ data: { userId: actor, entityType: 'Order', entityId: orderId, action: 'order.invoice-buyer' } })
  return saved
}

/** The buyer of an Amazon order is nobody Nexus may know: then only this order takes the data, and only while it has no invoice. */
async function saveOrderTax(orderId: string, body: Record<string, unknown>, actor: string | null): Promise<OrderTaxSaved> {
  const order = await prisma.order.findFirst({ where: { id: orderId, deletedAt: null }, select: { channel: true, customerId: true, status: true, fiscalInvoice: { select: { invoiceNumber: true } } } })
  if (!order) return { status: 404, body: { error: 'This order is not here.' } }
  if (order.customerId && order.channel !== 'AMAZON') return saveTaxData(order.customerId, body, actor, { orderId, alone: true })
  const tax = readTaxData(body)
  if ('error' in tax) return { status: 400, body: tax }
  if (order.fiscalInvoice) return { status: 409, body: { error: `Invoice ${order.fiscalInvoice.invoiceNumber} is made already. It keeps what it says.` } }
  await prisma.order.update({ where: { id: orderId }, data: { ...tax } })
  await prisma.auditLog.create({ data: { userId: actor, entityType: 'Order', entityId: orderId, action: 'order.tax-data', metadata: { fields: (Object.keys(tax) as (keyof TaxData)[]).filter((key) => tax[key]) } } })
  return { status: 200, body: { id: orderId, ...tax, orders: 1 } }
}
