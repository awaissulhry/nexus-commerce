import { addressFor, HIDDEN_ADDRESS, type DesignerSees } from '@nexus/factory-domain/brand-privacy/rules'

/**
 * N22 (owner round 2026-12-17, session 6): an answer without its addresses, for a reader who does not see them (./facts.ts says who).
 * Applied to the finished view, at its one way out, so a field added to a view later is masked in one place. Two forms:
 *   an ORDER's addresses   the marker `{ hidden: true }` in their place: the page says "Hidden by …" (none stays none: "to follow")
 *   a LINE's own address   the same marker in its place, and its address-book id left out: the lines' grid says "Hidden by …" in that
 *                          line's "Deliver to" cell; a line as the order stays null; an address ASKED for a line or an order reads as
 *                          not asked. A write that holds the marker is refused by its contract (grid-schemas lineShipToInput).
 */

type Sees = Pick<DesignerSees, 'address'>

/** A line (a draft's, an order's) with the marker in place of its own delivery address, and without the one asked for it. */
export function lineAddressFor<T extends object>(line: T, sees: Sees): T {
  if (sees.address) return line
  const { shipTo, shipToAddressId, ...rest } = line as T & { shipTo?: unknown; shipToAddressId?: unknown; status?: unknown }
  // Its own address: a copy, or the address-book entry it came from. None (as the order) stays none; a field not read stays out.
  const own = (shipTo !== null && shipTo !== undefined) || (shipToAddressId !== null && shipToAddressId !== undefined)
  const deliver = own ? { shipTo: HIDDEN_ADDRESS } : shipTo === undefined ? {} : { shipTo }
  return { ...('status' in rest ? { ...rest, status: withoutAskedAddress(rest.status) } : rest), ...deliver } as T
}

/** A line's Status cell (orders/line-states.ts) without the address it asks. */
function withoutAskedAddress(status: unknown): unknown {
  const asked = status !== null && typeof status === 'object' ? (status as { asked?: unknown }).asked : null
  return asked !== null && typeof asked === 'object' ? { ...(status as object), asked: { ...asked, shipTo: null } } : status
}

/** An order's delivery and billing addresses and its lines'. */
export function orderAddressesFor<T extends { readonly billTo: unknown; readonly shipTo: unknown; readonly lines: readonly object[] }>(order: T, sees: Sees): T {
  if (sees.address) return order
  return { ...order, billTo: addressFor(order.billTo, sees), shipTo: addressFor(order.shipTo, sees), lines: order.lines.map((line) => lineAddressFor(line, sees)) }
}

/** A new line asked after Confirm (line-asks/store.ts askView). */
export const lineAskFor = <T extends { shipTo: unknown; shipToAddressId: string | null }>(ask: T, sees: Sees): T => (sees.address ? ask : { ...ask, shipTo: null, shipToAddressId: null })

/** A change asked for an order (change-requests/store.ts requestView). */
export const changeRequestFor = <T extends { shipTo: unknown; lineFields: readonly { shipTo: unknown }[] }>(row: T, sees: Sees): T =>
  sees.address ? row : { ...row, shipTo: null, lineFields: row.lineFields.map((field) => ({ ...field, shipTo: null })) }

export { HIDDEN_ADDRESS }
