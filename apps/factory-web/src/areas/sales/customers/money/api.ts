import { z } from 'zod'
import type { ApiClient } from '../../../../lib/api/client'
import { getAgeing, type Ageing } from '../../../finance/receivables/api'

/**
 * The calls behind the customer's Overdue and Returns numbers (B-W2a-81; design sales.customers "Overdue (price, W2a)"
 * on the list, "Overdue" and "Returns this year" key numbers and "Open returns and claims" on the record): what the
 * customers owe late (receivables' ageing, B-W2a-55), the customer's returns (B-W2a-43) and open complaints (B-W2a-65).
 * The shapes keep what the screens draw (zod drops the rest); the enum lists mirror factory-domain (the test holds them).
 */

export const RETURN_STATUSES = ['REQUESTED', 'AUTHORISED', 'RECEIVED', 'INSPECTED', 'CLOSED', 'REJECTED', 'CANCELLED'] as const
export type ReturnStatus = (typeof RETURN_STATUSES)[number]
export const OPEN_RETURN_STATUSES: readonly ReturnStatus[] = ['REQUESTED', 'AUTHORISED', 'RECEIVED', 'INSPECTED']
export const COMPLAINT_STATUSES = ['NEW', 'TRIAGED', 'INVESTIGATING', 'ANSWERED', 'CLOSED'] as const
export type ComplaintStatus = (typeof COMPLAINT_STATUSES)[number]

export const customerReturnSchema = z.object({
  id: z.string(),
  number: z.string(),
  companyId: z.string(),
  status: z.enum(RETURN_STATUSES),
  units: z.number(),
  requestedAt: z.string(),
  late: z.boolean(),
  // F-CM-303 (customer MONEY tab, E52): the credit value of the return (the API's `creditTotal`: price grain, absent without it) and
  // its currency — the field the web dropped; additive, optional.
  creditTotal: z.number().optional(),
  currency: z.string().nullable().optional(),
})
export type CustomerReturn = z.infer<typeof customerReturnSchema>

export const customerComplaintSchema = z.object({
  id: z.string(),
  number: z.string(),
  companyId: z.string(),
  status: z.enum(COMPLAINT_STATUSES),
  receivedAt: z.string(),
  answerDueOn: z.string().nullable(),
  summary: z.string(),
})
export type CustomerComplaint = z.infer<typeof customerComplaintSchema>

// ── F-CL-202 (customers list C1-B1): Overdue read whole — every company the reader reaches (no company term) and every page (`next`),
// at most 5 pages of 500; beyond them the column says it holds the first 2 500 (a partyIds term on the ageing read is a later job) ──
/** Pages of the ageing read the list's Overdue column follows at most. */
export const OVERDUE_PAGES = 5
export const OVERDUE_PAGE = 500

/** GET /receivables/ageing?bucket=OVERDUE, page after page: every customer with money late; `complete` false beyond 5 pages. */
export async function getOverdueCustomers(api: ApiClient, signal?: AbortSignal): Promise<{ readonly customers: Ageing['customers']; readonly complete: boolean }> {
  const customers: Ageing['customers'] = []
  let cursor: number | null = null
  for (let page = 0; page < OVERDUE_PAGES; page += 1) {
    const answer: Ageing = await getAgeing(api, { bucket: 'OVERDUE', limit: OVERDUE_PAGE, cursor }, signal)
    customers.push(...answer.customers)
    if (answer.next === null) return { customers, complete: true }
    cursor = answer.next
  }
  return { customers, complete: false }
}
// ── end F-CL-202 ──

/** GET /receivables/ageing?partyId=: what one customer owes in the company (one row per currency). */
export function getCustomerAgeing(api: ApiClient, partyId: string, companyId: string | null, signal?: AbortSignal): Promise<Ageing> {
  return getAgeing(api, { companyId, partyId, limit: 20 }, signal)
}

/** GET /sales/returns?partyId=: the customer's returns (every state; the API caps the list and says so). */
export async function listCustomerReturns(api: ApiClient, partyId: string, signal?: AbortSignal): Promise<{ returns: CustomerReturn[]; truncated: boolean }> {
  return api.get('/sales/returns', { query: { partyId }, schema: z.object({ returns: z.array(customerReturnSchema), truncated: z.boolean() }), signal })
}

/** GET /quality/complaints?partyId=&view=open: the customer's open complaints. */
export async function listCustomerComplaints(api: ApiClient, partyId: string, signal?: AbortSignal): Promise<CustomerComplaint[]> {
  return (await api.get('/quality/complaints', { query: { partyId, view: 'open', limit: 50 }, schema: z.object({ complaints: z.array(customerComplaintSchema) }), signal })).complaints
}

// ── F-SA-273 (sales page plan N5, pick P10; 11-customer-page §5): the Money tab's reads beside the ageing ──
export const DEPOSIT_STATES = ['NOT_NEEDED', 'MISSING', 'OPEN', 'PAID', 'WAIVED'] as const
export type DepositState = (typeof DEPOSIT_STATES)[number]

/** An open order of the customer as the Money tab reads it (GET /sales/orders?partyId&open=true): its deposit and balance. */
export const openOrderMoneySchema = z.object({
  id: z.string(),
  number: z.string(),
  currency: z.string(),
  // F-CM-103 (cm-w1): + `extraOpenDue` (the API's B-CW-012) — the due day of an EXTRA deposit still open on an order that needs none:
  // the customer's Money tab tells that request apart (To collect: "Extra deposit", production does not wait for it). Optional.
  deposit: z.object({ state: z.enum(DEPOSIT_STATES), dueDate: z.string().nullable(), extraOpenDue: z.string().nullable().optional() }).nullable(),
  /** The price grain: absent without it. */
  paid: z.number().optional(),
  balance: z.number().optional(),
})
export type OpenOrderMoney = z.infer<typeof openOrderMoneySchema>

/** The customer's open orders (the newest 200; `more`: there are others). */
export async function listOpenOrderMoney(api: ApiClient, partyId: string, signal?: AbortSignal): Promise<{ orders: OpenOrderMoney[]; more: boolean }> {
  const answer = await api.get('/sales/orders', { query: { partyId, open: 'true', limit: 200 }, schema: z.object({ orders: z.array(openOrderMoneySchema), nextCursor: z.string().nullable() }), signal })
  return { orders: answer.orders, more: answer.nextCursor !== null }
}
// ── end F-SA-273 ──
