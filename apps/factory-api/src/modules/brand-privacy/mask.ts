import type { Actor } from '@nexus/factory-domain/core/permissions'
import { contactStepFor, isFactoryDesigner } from '@nexus/factory-domain/threads/designer/contact'
import { answerWithoutContacts, withoutContacts } from '@nexus/factory-domain/threads/designer/no-contacts'
import { addressFor, HIDDEN_ADDRESS, withoutPerson, type DesignerSees } from '@nexus/factory-domain/brand-privacy/rules'

/**
 * N22 (owner round 2026-12-17, session 6): an answer without its addresses, for a reader who does not see them (./facts.ts says who).
 * Applied to the finished view, at its one way out, so a field added to a view later is masked in one place. Two forms:
 *   an ORDER's addresses   the marker `{ hidden: true }` in their place: the page says "Hidden by …" (none stays none: "to follow")
 *   a LINE's own address   the same marker in its place, and its address-book id left out: the lines' grid says "Hidden by …" in that
 *                          line's "Deliver to" cell; a line as the order stays null; an address ASKED for a line or an order reads as
 *                          not asked. A write that holds the marker is refused by its contract (grid-schemas lineShipToInput).
 */

type Sees = Pick<DesignerSees, 'address' | 'people'>
/** Nothing to leave out: the addresses whole. */
const whole = (sees: Sees): boolean => sees.address && sees.people !== false

/** A line (a draft's, an order's) with the marker in place of its own delivery address, and without the one asked for it. */
export function lineAddressFor<T extends object>(typed: T, sees: Sees): T {
  if (whole(sees)) return typed
  const line = sees.people === false ? answerWithoutContacts(typed) : typed // the designer's wall: no way to a person in what was typed
  if (sees.address) return 'shipTo' in line ? { ...line, shipTo: withoutPerson((line as { shipTo?: unknown }).shipTo) } : line // the designer's wall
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
  if (whole(sees)) return order
  return { ...order, billTo: addressFor(order.billTo, sees), shipTo: addressFor(order.shipTo, sees), lines: order.lines.map((line) => lineAddressFor(line, sees)) }
}

/** A new line asked after Confirm (line-asks/store.ts askView). */
export function lineAskFor<T extends { shipTo: unknown; shipToAddressId: string | null }>(asked: T, sees: Sees): T {
  if (whole(sees)) return asked
  const ask = sees.people === false ? answerWithoutContacts(asked) : asked // the designer's wall: no way to a person in what was typed
  return sees.address ? { ...ask, shipTo: withoutPerson(ask.shipTo) } : { ...ask, shipTo: null, shipToAddressId: null }
}

/** A change asked for an order (change-requests/store.ts requestView). */
export const changeRequestFor = <T extends { shipTo: unknown; lineFields: readonly { shipTo: unknown }[] }>(row: T, sees: Sees): T =>
  whole(sees)
    ? row
    : sees.address
      ? { ...row, shipTo: withoutPerson(row.shipTo), lineFields: row.lineFields.map((field) => ({ ...field, shipTo: withoutPerson(field.shipTo) })) }
      : { ...row, shipTo: null, lineFields: row.lineFields.map((field) => ({ ...field, shipTo: null })) }

interface OfCustomer {
  readonly companyId: string
  readonly partyId: string
}

/**
 * What a customer typed over its order, for a person of the office: the order's name, the first words of its message. The factory's
 * designer reads the words and no way to a person in them, in every list as on the page; everybody else reads them as they were typed.
 */
export const typedFor = (actor: Actor, at: OfCustomer, text: string | null): string | null => (text !== null && isFactoryDesigner(actor, at) ? withoutContacts(text) : text)

/** The customer's own number of its order: read so too, but one unbroken run of digits is that number and stays. */
export const refFor = (actor: Actor, at: OfCustomer, ref: string | null): string | null => (ref !== null && isFactoryDesigner(actor, at) ? withoutContacts(ref, true) : ref)

/** The same for a finished part of an answer: every text in it. */
export const typedIn = <T>(actor: Actor, at: OfCustomer, part: T): T => (isFactoryDesigner(actor, at) ? answerWithoutContacts(part) : part)

/** A person of the customer has no name for a designer who may not write to the customer here (`recordId`: the order, or the sent order): the customer's stands for it. */
export const personHidden = (actor: Actor, at: OfCustomer, recordId: string): boolean => isFactoryDesigner(actor, at) && contactStepFor(actor, at.partyId, recordId) !== 'WRITE'

export { HIDDEN_ADDRESS }
