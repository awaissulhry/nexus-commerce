import { z } from 'zod'
import { VIES_STATES } from '@nexus/factory-domain/parties/vies'
import { ORDER_VAT_STANDS } from '@nexus/factory-domain/invoicing/order-vat'
import type { ApiClient } from '../../../lib/api/client'

/** Whether the VAT an order says still holds (`GET /invoicing/orders/:id/vat`), the check of the customer's number, and the deposit's invoice by a person's word. */
export const orderVatSchema = z.object({
  order: z.object({ id: z.string(), number: z.string() }),
  companyId: z.string(),
  party: z.object({ id: z.string(), name: z.string() }),
  stand: z.enum(ORDER_VAT_STANDS),
  words: z.object({ en: z.string(), it: z.string() }).nullable(),
  zero: z.boolean(),
  number: z.string().nullable(),
  vies: z.object({ state: z.enum(VIES_STATES), checkedAt: z.string().nullable(), validUntil: z.string().nullable() }),
  waiting: z.array(z.object({ depositRequestId: z.string(), amount: z.number().optional(), currency: z.string() })),
  may: z.object({ check: z.boolean(), invoice: z.boolean() }),
})
export type OrderVat = z.infer<typeof orderVatSchema>

const enc = encodeURIComponent
export const readOrderVat = (api: ApiClient, orderId: string, signal?: AbortSignal): Promise<OrderVat> => api.get(`/invoicing/orders/${enc(orderId)}/vat`, { schema: orderVatSchema, signal })
/** VIES asked now; the answer is kept with the customer. */
export const checkNumber = async (api: ApiClient, vat: Pick<OrderVat, 'party' | 'companyId'>, idempotencyKey: string): Promise<'VALID' | 'INVALID' | 'ERROR'> =>
  (await api.post(`/parties/${enc(vat.party.id)}/vies-checks`, { body: { companyId: vat.companyId }, schema: z.object({ check: z.object({ result: z.enum(['VALID', 'INVALID', 'ERROR']) }) }), idempotencyKey })).check.result
/** The deposit's own invoice with the VAT of today: a number for good (a fresh code). */
export const makeDepositInvoice = async (api: ApiClient, depositRequestId: string, idempotencyKey: string, /** The month of today is closed: why it goes there all the same. */ reason: string | null = null): Promise<{ id: string; number: string }[]> =>
  (await api.post(`/payments/deposit-requests/${enc(depositRequestId)}/invoice`, { body: reason ? { periodLockOverride: { reason: reason.trim() } } : {}, schema: z.object({ invoices: z.array(z.object({ id: z.string(), number: z.string() })) }), idempotencyKey })).invoices
