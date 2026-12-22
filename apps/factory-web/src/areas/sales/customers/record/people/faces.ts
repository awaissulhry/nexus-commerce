import { peopleRows, type PeopleInput, type PersonRow } from './people' // owr-s2-32 step 3: + peopleRows, PeopleInput (the tab's count)

/**
 * owr-s2-10 step 2 (O12; prototype rec.js custBody people `.ppl`): ONE People section of faces — the customer's people and the factory's
 * people given to this customer, together. Pure: who has a face (an active person: not archived, not left, not erased), its words, and
 * what its small card says (the e-mail door, the portal login). The full table stays one press away (the section's "More").
 */

export interface PersonFace {
  readonly key: string
  readonly side: 'customer' | 'factory'
  readonly name: string
  /** The role in words (a portal role, else none: the host says "Contact"); null for a factory person (the host says "Factory office"). */
  readonly role: string | null
  readonly email: string | null
  /** The portal login: ACTIVE (has a login), another state, or none. */
  readonly portal: { readonly status: string; readonly role: string | null } | null
}

/** The faces: the customer's active people first (the table's order), then the factory's people given to this customer. */
export function facesOf(rows: readonly PersonRow[], factory: readonly { readonly userId: string; readonly name: string }[] | null | undefined): PersonFace[] {
  const customer = rows
    .filter((row) => !row.archived && !row.left && !row.erased)
    .map((row): PersonFace => ({
      key: row.id,
      side: 'customer',
      name: row.contact?.name ?? row.portal?.displayName ?? '',
      role: row.portal?.roleName ?? null,
      email: row.contact?.email ?? row.portal?.email ?? null,
      portal: row.portal ? { status: row.portal.status, role: row.portal.roleName ?? null } : null,
    }))
    .filter((face) => face.name.trim() !== '')
  const office = (factory ?? []).map((person): PersonFace => ({ key: `f-${person.userId}`, side: 'factory', name: person.name, role: null, email: null, portal: null }))
  return [...customer, ...office]
}

/**
 * The faces of the tab's People section: whoever stands in a card of their own above it does not stand here again — the factory's people
 * (`factory`), and everybody of the customer who has a login (`logins`). null: they all stand above, so there is no section ("No person
 * yet." would not be true); a customer with no person at all keeps it, with the button for the first one.
 */
export function sectionFacesOf(faces: readonly PersonFace[], above: { readonly factory: boolean; readonly logins: boolean }): PersonFace[] | null {
  const here = faces.filter((face) => !(above.factory && face.side === 'factory') && !(above.logins && face.portal !== null))
  return here.length === 0 && faces.some((face) => face.side === 'customer') ? null : here
}

/**
 * owr-s2-32 step 3 (look C-O9 / C-O12; prototype rec.js:187 custTabsOf — "People & addresses" + `pickList(c).length || null`) — the
 * tab's count: every face the tab's answer line counts, the customer's people and the factory's added up (ONE number for one thing);
 * none: null (a zero is not shown). The same join as the tab (peopleRows: a contact and a portal person with one e-mail are one).
 */
export function peopleCountOf(input: { readonly contacts: PeopleInput['contacts']; readonly portal: PeopleInput['portal']; readonly factory: readonly { readonly userId: string; readonly name: string }[] | null }): number | null {
  const count = peopleFacesOf(input).length
  return count > 0 ? count : null
}

/**
 * owr-s2-39b step 6 (look round 7 C-O10b; prototype rec.js:216 Overview › People `pickList(c)` — the same faces as People & addresses): the
 * faces the tab's count counts, from the same join (ONE rule for the count and the Overview's chips).
 */
export function peopleFacesOf(input: { readonly contacts: PeopleInput['contacts']; readonly portal: PeopleInput['portal']; readonly factory: readonly { readonly userId: string; readonly name: string }[] | null }): PersonFace[] {
  const rows = peopleRows({ contacts: input.contacts, portal: input.portal, privacy: null, mails: NO_MAILS, usage: null, approverId: null, now: COUNT_NOW })
  return facesOf(rows, input.factory)
}
const NO_MAILS: PeopleInput['mails'] = new Map()
/** The count reads no time-bound fact (the end of access, an expired invitation): any instant joins the rows the same. */
const COUNT_NOW = '1970-01-01T00:00:00.000Z'

/** How many of each side (the section's line: "4 people of the customer, 3 of the factory work for this customer."). */
export const faceCountsOf = (faces: readonly PersonFace[]): { readonly customer: number; readonly factory: number } => ({
  customer: faces.filter((face) => face.side === 'customer').length,
  factory: faces.filter((face) => face.side === 'factory').length,
})
