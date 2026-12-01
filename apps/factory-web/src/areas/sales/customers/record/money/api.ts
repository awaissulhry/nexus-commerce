import { z } from 'zod'
import { COLLECT_STATES, COLLECT_STEP_KINDS } from '@nexus/factory-domain/sales/orders/customer-worth' // owr-s2-32 step 5c
import type { ApiClient } from '../../../../../lib/api/client'
import type { ShippedNotInvoiced } from './model'

/**
 * F-CM-103 (customer page › MONEY tab, 13-backend §1.1) — the one call of the tab that no other screen makes in this shape: what of
 * THIS customer shipped and is not invoiced yet (GET /invoicing/shipped-not-invoiced?companyId&partyId: invoices.view; the value with
 * the price grain). Finance's queue reads every customer (finance/_shared/api.ts shippedNotInvoiced); this one names the customer and
 * keeps only what the tab says (zod drops the rest). Every other read of the tab is an existing call (finance/**, orders/api.ts).
 */

const deadline = z.object({ dueBy: z.string() }).nullable().optional()
const shippedSchema = z.object({
  customers: z.array(
    z.object({
      partyId: z.string(),
      valueAmount: z.number().optional(),
      months: z.array(z.object({ deadline })).default([]),
      ddts: z.array(z.object({ ddtId: z.string() })).default([]),
      // B-W2b-GB02 (G148): the shipments that left without a DDT, not invoiced (an older API answers none).
      shipments: z.array(z.object({ id: z.string().optional(), deadline })).optional(),
    }),
  ),
})

/** One customer's shipped goods not invoiced yet (null: nothing), its value (price grain) and the nearest legal deadline. */
export async function shippedOfCustomer(api: ApiClient, input: { readonly companyId: string | null; readonly partyId: string; readonly currency: string | null }, signal?: AbortSignal): Promise<ShippedNotInvoiced | null> {
  const answer = await api.get('/invoicing/shipped-not-invoiced', { query: { companyId: input.companyId ?? undefined, partyId: input.partyId }, schema: shippedSchema, signal })
  // The read names this customer: its one row (a row per company when no company term is sent — their counts are summed, never amounts).
  const rows = answer.customers
  if (rows.length === 0) return null
  const days = rows.flatMap((row) => [...row.months.map((month) => month.deadline?.dueBy ?? null), ...(row.shipments ?? []).map((shipment) => shipment.deadline?.dueBy ?? null)]).filter((day): day is string => !!day)
  const shipments = rows.reduce((total, row) => total + row.ddts.length + (row.shipments?.length ?? 0), 0)
  if (shipments === 0) return null
  const values = rows.map((row) => row.valueAmount)
  return {
    shipments,
    value: rows.length === 1 && typeof values[0] === 'number' ? values[0] : null,
    currency: input.currency,
    invoiceBy: days.sort()[0] ?? null,
    ddtIds: rows.flatMap((row) => row.ddts.map((ddt) => ddt.ddtId)), // F-CM-202
  }
}

// ── F-CM-203 (cm-w2 W2.3; 13-backend §1.1): the payments that hold the money on account (GET /payments/credit-balance: payments.view,
// amounts with the price grain) — the "On account" box says which payment it comes from and how long it waits. ──
const creditBalanceSchema = z.object({
  balances: z.array(z.object({ currency: z.string(), amount: z.number().optional() })),
  payments: z.array(z.object({ id: z.string(), receivedOn: z.string(), externalRef: z.string(), currency: z.string(), amount: z.number().optional(), unplacedAmount: z.number().optional() })),
})
export type CreditBalanceRead = z.infer<typeof creditBalanceSchema>

/** This customer's money on account in a company and the payments that hold it. */
export function creditBalanceOf(api: ApiClient, input: { readonly companyId: string; readonly partyId: string }, signal?: AbortSignal): Promise<CreditBalanceRead> {
  return api.get('/payments/credit-balance', { query: { companyId: input.companyId, partyId: input.partyId }, schema: creditBalanceSchema, signal })
}

// ── owr-s2-32 (C-O10c; prototype rec.js:223-224): what THIS customer's orders are worth — in work and delivered, per currency (GET
// /sales/customers/:partyId/order-worth?companyId: orders.view; the counts for every reader, each amount only with the price grain —
// absent without it, never 0). The green line "Orders in work: € … Delivered: € …" and Balance's In work · Delivered · Orders. ──
const worthFigure = z.object({ orders: z.number(), amount: z.number().optional() })
const orderWorthSchema = z.object({
  orders: z.number(),
  currencies: z.array(z.object({ currency: z.string(), inWork: worthFigure, delivered: worthFigure })),
  linesNotEqual: z.number().optional(),
  // owr-s2-32 step 5c (To collect, prototype rec.js:225): each order in work, its payment steps and their state; amounts: price grain.
  collect: z.array(z.object({ orderId: z.string(), number: z.string(), currency: z.string(), steps: z.array(z.object({ kind: z.enum(COLLECT_STEP_KINDS), state: z.enum(COLLECT_STATES), amount: z.number().optional() })) })),
})
export type OrderWorth = z.infer<typeof orderWorthSchema>

/** This customer's orders' worth in the page's company (in work, delivered; amounts with the price grain only). */
export function orderWorthOf(api: ApiClient, input: { readonly companyId: string | null; readonly partyId: string }, signal?: AbortSignal): Promise<OrderWorth> {
  return api.get(`/sales/customers/${encodeURIComponent(input.partyId)}/order-worth`, { query: { companyId: input.companyId ?? undefined }, schema: orderWorthSchema, signal })
}
