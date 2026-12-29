import { isApiError, issuePath } from '../../../../../../lib/api/errors'
import type { Address, Party } from '../../../../../parties/_shared/api'

/**
 * "Where does it go?", asked in the ship window when the order was taken before anybody knew: the customer's delivery addresses that may be
 * used, or a new one, typed once. It stays with the customer, and the order and its papers take it (the server's own act). Pure.
 */

export interface WhereChoice {
  readonly id: string
  readonly name: string | null
  readonly line: string
}

/** The question as a window draws it. */
export interface WhereModel {
  /** Null: they are being read. */
  readonly choices: readonly WhereChoice[] | null
  /** This person may add an address to a customer. */
  readonly mayAdd: boolean
  /** NO_RIGHT: this person does not read the customer's addresses. LOST: they did not come. */
  readonly failed: 'NO_RIGHT' | 'LOST' | null
}

/** The server says that the order has no delivery address and the shipment names none. */
export const asksWhere = (error: unknown): boolean => isApiError(error) && error.issues.some((issue) => issuePath(issue) === 'body/shipToAddressId')

const mayUse = (address: Address): boolean => address.status === 'ACTIVE' && address.kinds.includes('SHIP_TO') && (!address.approval || address.approval.status === 'APPROVED')

/** The usual one first. An address the customer typed that waits for our look is not offered. */
export const whereChoices = (party: Pick<Party, 'addresses'>): WhereChoice[] =>
  party.addresses
    .filter(mayUse)
    .sort((a, b) => Number(b.isDefaultShipTo) - Number(a.isDefaultShipTo))
    .map((address) => ({ id: address.id, name: address.name, line: [address.line1, [address.postalCode, address.city].filter(Boolean).join(' '), address.country].filter(Boolean).join(', ') }))

/** The address that was just added: the one that was not there before, when goods may go to it. */
export const addedOf = (before: Pick<Party, 'addresses'>, after: Pick<Party, 'addresses'>): string | null => after.addresses.find((address) => mayUse(address) && !before.addresses.some((old) => old.id === address.id))?.id ?? null

/** One address and nothing to choose: it is taken without a question. */
export const onlyOne = (choices: readonly WhereChoice[]): string | null => (choices.length === 1 ? choices[0]!.id : null)
