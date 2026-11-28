import { z } from 'zod'
import type { ApiClient } from '../../../../lib/api/client'

/**
 * The balance before shipping (FIN-079): the order's before-shipping step of the payment schedule still open is read from the
 * customer's open items (payments.view, the price grain; no money here). owb- (S3 ss1 step 1.4; settle L2, R39 (a)): the system no
 * longer holds a shipment for it — the payment due is a warning when the goods leave to the customer. What is read here besides is
 * a hold a PERSON placed for the balance (GET /shipping/holds, reason BALANCE_UNPAID, in force, bySystem false: an older system hold
 * is lifted by the sync), and letting one go by hand with the reason (finance: shipping.holds.manage + shipping.holds.release).
 */

export const balanceHoldSchema = z.object({
  id: z.string(),
  inForce: z.boolean(),
  bySystem: z.boolean(),
  placedAt: z.string(),
  mayRelease: z.boolean(),
  shipment: z.object({ id: z.string(), number: z.string(), status: z.string(), salesOrderId: z.string(), salesOrderNumber: z.string() }),
})
export type BalanceHold = z.infer<typeof balanceHoldSchema>

/** The shipments a person held for an unpaid balance, in force (shipping.view; up to 200). The system places none (R39 (a)). */
export async function balanceHolds(api: ApiClient, signal?: AbortSignal): Promise<BalanceHold[]> {
  return (await api.get('/shipping/holds', { query: { reason: 'BALANCE_UNPAID', state: 'IN_FORCE', bySystem: 'false', limit: 200 }, schema: z.object({ holds: z.array(balanceHoldSchema) }), signal })).holds
}

/** Lets a held shipment go with the reason (it may leave; while the balance is open the warehouse is still warned when it leaves). */
export async function releaseHold(api: ApiClient, hold: Pick<BalanceHold, 'id' | 'shipment'>, words: string, idempotencyKey: string): Promise<void> {
  await api.post(`/shipping/shipments/${encodeURIComponent(hold.shipment.id)}/holds/${encodeURIComponent(hold.id)}/release`, { body: { words }, schema: z.object({ holds: z.object({ held: z.boolean() }) }), idempotencyKey })
}

/** A live event that changes the holds or the balance behind them. */
export const balanceTouched = (change: { type: string }): boolean => change.type === 'shipment.hold_placed' || change.type === 'shipment.hold_released' || change.type.startsWith('payment.') || change.type === 'sales_order.schedule_changed'
