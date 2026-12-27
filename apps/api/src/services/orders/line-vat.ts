/**
 * The Italian VAT rate of one order line, set by a person: 22, 10, 4 or 0 %, or back to the usual one (null). With 0 % goes the
 * reason ("Natura", @nexus/shared/vat-reasons): the electronic invoice cannot be made without it, and Nexus never guesses it.
 *
 * Once the order has an invoice the rate stands: a paper with a number never changes. The reason stands on the electronic
 * invoice alone, so it can still be said until that one is sent.
 */
import { VAT_REASONS, vatReason } from '@nexus/shared/vat-reasons'
import prisma from '../../db.js'
import { takesLineVat } from '../fiscal-place.js'

const RATES = [0, 4, 10, 22] as const
export type SetLineVat = { ok: true; line: { id: string; itVatRatePct: number | null; itVatNature: string | null } } | { ok: false; status: 400 | 404 | 409; error: string }
const no = (status: 400 | 404 | 409, error: string): SetLineVat => ({ ok: false, status, error })

export async function setLineVat(orderId: string, itemId: string, body: { rate?: unknown; nature?: unknown } | null | undefined): Promise<SetLineVat> {
  const rate = body?.rate ?? null
  if (rate !== null && !RATES.some((r) => r === rate)) return no(400, 'rate must be 0, 4, 10, 22, or null')
  const nature = body?.nature ?? null
  if (nature !== null && (typeof nature !== 'string' || !vatReason(nature))) return no(400, `The reason for 0 % VAT must be one of ${VAT_REASONS.map((r) => r.code).join(', ')}.`)
  if (nature !== null && rate !== 0) return no(400, 'Only a line with 0 % VAT has a reason.')
  const item = await prisma.orderItem.findFirst({
    where: { id: itemId, orderId },
    select: { itVatRatePct: true, itVatNature: true, order: { select: { channel: true, marketplace: true, fiscalKind: true, fiscalInvoice: { select: { invoiceNumber: true, sdiStatus: true } } } } },
  })
  if (!item) return no(404, 'Order item not found')
  if (!takesLineVat(item.order)) return no(400, 'This order is from a foreign market, and nobody marked its buyer as private or as a company. It gets no invoice, so its lines take no VAT rate.')
  const now = item.itVatRatePct === null ? null : Number(item.itVatRatePct)
  const invoice = item.order.fiscalInvoice
  if (invoice && now !== rate) return no(409, `This order has the invoice ${invoice.invoiceNumber}. A paper with a number never changes, so its VAT stays.`)
  if (invoice && (invoice.sdiStatus === 'SENT' || invoice.sdiStatus === 'ACCEPTED')) return no(409, `The electronic invoice ${invoice.invoiceNumber} is sent. Nothing on it can change any more.`)
  const line = await prisma.orderItem.update({ where: { id: itemId }, data: { itVatRatePct: rate as number | null, itVatNature: nature as string | null }, select: { id: true, itVatRatePct: true, itVatNature: true } })
  return { ok: true, line: { id: line.id, itVatRatePct: line.itVatRatePct === null ? null : Number(line.itVatRatePct), itVatNature: line.itVatNature } }
}
