import type { AddressKind } from '../../../../parties/_shared/api'
import type { PartyContact, PartyDetail } from '../../api'

/** What a quote waits for that its customer's record does not have yet: an invoice address, a delivery address, a person with an e-mail. */
export type MissingAt = 'bill' | 'ship' | 'contact'

interface QuotePlaces {
  readonly contactId: string | null
  readonly current: { readonly billToAddressId: string | null; readonly shipToAddressId: string | null }
}

type Kinds = readonly string[]
/** What an address may be on a quote, as the server asks it: the invoice goes to a billing or registered address, the goods to a delivery one. */
export const fitsAt = (at: 'bill' | 'ship', kinds: Kinds): boolean => (at === 'bill' ? kinds.includes('BILL_TO') || kinds.includes('REGISTERED') : kinds.includes('SHIP_TO'))

/**
 * What the quote takes of what was just added: the field that asked for it, and the other address too while it has none; each only where the address
 * is made for it (`kinds`), so the quote never refuses one of the two and loses both.
 */
export function placedOnQuote(at: MissingAt, id: string, quote: QuotePlaces, kinds: Kinds = []): { contactId?: string; billToAddressId?: string; shipToAddressId?: string } {
  if (at === 'contact') return quote.contactId === id ? {} : { contactId: id }
  return {
    ...((at === 'bill' || quote.current.billToAddressId === null) && fitsAt('bill', kinds) ? { billToAddressId: id } : {}),
    ...((at === 'ship' || quote.current.shipToAddressId === null) && fitsAt('ship', kinds) ? { shipToAddressId: id } : {}),
  }
}

/** The person the e-mail is asked of: the quote's contact when they have none, else the customer's only person without one; else a new person. */
export function withoutEmail<C extends Pick<PartyContact, 'id' | 'email' | 'status'>>(contacts: readonly C[], contactId: string | null): C | null {
  const active = contacts.filter((contact) => contact.status === 'ACTIVE')
  const chosen = active.find((contact) => contact.id === contactId)
  if (chosen) return chosen.email ? null : chosen
  return active.length === 1 && !active[0]!.email ? active[0]! : null
}

/** The customer has nothing to choose from for this field: adding it is the way on (else the field itself is). */
export function nothingToChoose(at: MissingAt, party: Pick<PartyDetail, 'addresses' | 'contacts'> | null): boolean {
  if (!party) return false
  if (at === 'contact') return !party.contacts.some((contact) => contact.status === 'ACTIVE' && contact.email)
  return !party.addresses.some((address) => address.status === 'ACTIVE' && fitsAt(at, address.kinds))
}

/** What a new address is for, ticked before the window opens: everything for the customer's first one, else what the field asks. */
export const kindsFor = (at: MissingAt, first: boolean): AddressKind[] => (first ? ['REGISTERED', 'BILL_TO', 'SHIP_TO'] : at === 'bill' ? ['BILL_TO'] : ['SHIP_TO'])

/** The row an answer added: the one that was not there before. */
export function addedIn<Row extends { readonly id: string }>(before: readonly Row[], after: readonly Row[]): Row | null {
  const known = new Set(before.map((row) => row.id))
  return after.find((row) => !known.has(row.id)) ?? null
}

