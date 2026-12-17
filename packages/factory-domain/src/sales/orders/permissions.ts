import type { Permission } from '../../core/permissions'
import { definePermissions } from '../../auth/permissions/registry'

/**
 * The sales orders' permissions (apps/factory-api modules/sales/orders; B-W1-25; SAL-200, SAL-203, SAL-204, SAL-206,
 * SAL-214; A2 SCR-038 "Orders", SCR-039 "Order record"), in the orders area. Each is checked with can() against the
 * order's company AND its party, so a role limited to some customers sees and acts on only their orders. Office only:
 * the floor reads work orders, never orders; a portal sees its own orders through its own screens (W2b).
 *
 *   view     the orders list, the board's counts by state and the tiles, and the record: lines with their size grids and
 *            per-size progress (ordered, in work orders, made, released, shipped, invoiced), dates, the record chain (quote
 *            → order → deposit → work orders → shipments → invoices) and whether the order is settled; prices only with
 *            the price grain, costs with the cost grain
 *   manage   make the order of an accepted quote version when the acceptance could not (no number series then), change
 *            the promise date (a reason; the first promise stays), mark it ready by hand (a reason, while quality release
 *            is not in use), cancel it (a reason, only before any work order is released), close a SETTLED order
 *   close    close an order that is shipped but not settled (not every line invoiced and paid): with a reason, kept in its
 *            history. A settled order closes by itself when the money module says so (order.fully_settled)
 *   waive    B-W2b-16 (design orders.depositRequest "Waive… (Owner)", quote.docs.deposit "Waive (Owner, reason)"): waive
 *            an order's deposit or a payment step before shipping (its deposit request too, while nothing is paid on
 *            it): the customer need not pay it in advance (a waived deposit lets production start; a waived balance is
 *            billed on the goods' invoice). A reason and a fresh step-up; no role template holds it (the owner holds
 *            every permission)
 */
export const ORDERS_DEFINITIONS = definePermissions('orders', {
  view: { risk: 'read', description: 'See sales orders: lines and size grids with per-size progress, dates and promises, the record chain and whether an order is settled (prices and costs only with their grains).' },
  // owb- (order workflow, plan.md § 5 D R20; S2 ask 22:41): the Factory designer sees only the orders it is on. Every orders read
  // accepts orders.view, OR this one AND the caller is on the order (put on it, or asked for design help: S2 of1).
  'view.own': { risk: 'read', description: 'See the orders the person is on: put on the order, or asked for design help.' },
  manage: { risk: 'write', description: "Work on sales orders: make an accepted quote's order, change a promise date with a reason, mark an order ready, cancel one before production starts, close a settled one." },
  close: { risk: 'write', description: 'Close a shipped order that is not settled (not every line invoiced and paid), with a reason kept in its history.' },
  waive: { risk: 'stepUp', description: "Waive an order's deposit or a payment step before shipping (and its deposit request while nothing is paid on it), with a reason and a fresh step-up." },
  // owr-ov-b2 (design/finish-audit-2026-12-03 BLOCKS B45; the Owner 2026-12-04: "everything should be able to be overridden").
  'freeze.override': { risk: 'write', description: "Change an order anyway where a freeze rule locks it for good at the stage production reached (BLOCKED), with a reason kept in the history; the work orders follow the change as they do today." },
  // B-OM-010 (order money tab D6): the Owner (every permission) and Finance (ORDERS_MONEY_PLAN_ADDS); Sales sees no money.
  // N16 (owner round 2026-12-17, Session 3 PR 3; D4): the Owner (every permission) only for now — the Administrator template holds no
  // orders.view (it could move an order it cannot open), and no admin-like template does; more roles later in Admin › Roles. It
  // bypasses the one-writer rule of the order's step, so it is a right of its own.
  step: { risk: 'write', description: 'Move an order to any step by hand (the step shown, with a reason, Undo and history): nothing else moves — no stock, work order, shipment or invoice.' },
  moneyPlan: {
    risk: 'write',
    description: "Change an order's money plan by hand: replace the deposit, move a due day, ask again after a waive, accept a short deposit, add, change, rename or remove a payment step, open a step for payment or undo the opening, change the payment terms; a reason each time, kept in the history.",
  },
})

export const ORDERS_VIEW = 'orders.view' satisfies Permission
export const ORDERS_VIEW_OWN = 'orders.view.own' satisfies Permission // owb- (R20)
export const ORDERS_MANAGE = 'orders.manage' satisfies Permission
export const ORDERS_CLOSE = 'orders.close' satisfies Permission
export const ORDERS_WAIVE = 'orders.waive' satisfies Permission
export const ORDERS_MONEY_PLAN = 'orders.moneyPlan' satisfies Permission // B-OM-010
export const ORDERS_FREEZE_OVERRIDE = 'orders.freeze.override' satisfies Permission // owr-ov-b2 (BLOCKS B45)
export const ORDERS_STEP = 'orders.step' satisfies Permission // N16 (D4)

export const ORDERS_PERMISSIONS: readonly Permission[] = Object.freeze([ORDERS_VIEW, ORDERS_VIEW_OWN, ORDERS_MANAGE, ORDERS_CLOSE, ORDERS_WAIVE, ORDERS_MONEY_PLAN, ORDERS_FREEZE_OVERRIDE, ORDERS_STEP])

/**
 * B-OM-010 (order money tab D6, lead L9): who changes an order's money plan by hand (auth/roles/templates; the Owner from every()):
 * Finance. Sales does not (it sees no amount: "Open for payment" moved from orders.manage to this right, B-OM-018), nor Production,
 * nor Read-only (a write). A custom copy of the Finance role does not get it by itself (its templateAdds say so).
 */
export const ORDERS_MONEY_PLAN_ADDS: Readonly<Record<string, readonly Permission[]>> = Object.freeze({
  finance: [ORDERS_MONEY_PLAN],
})
