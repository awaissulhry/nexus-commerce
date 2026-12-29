/** Who of a customer has a login that shows no prices: a paper with prices goes to somebody else (GET /parties/:id/contacts/no-prices). */
export interface NoPricesPerson {
  readonly contactId: string
  readonly name: string
  readonly email: string
}

export interface NoPrices {
  readonly people: readonly NoPricesPerson[]
  /** The customer's page with its logins; null: this person gives no login another role. */
  readonly loginsHref: string | null
}

export interface Reader {
  readonly id: string
  readonly name: string
  readonly email: string
}

const plain = (email: string): string => email.trim().toLowerCase()

/** The person named by hand who reads no prices: by their contact, or by an address that was typed. */
export function noPricesFor(noPrices: NoPrices | null | undefined, who: { readonly contactId?: string | null; readonly emails?: readonly (string | null | undefined)[] }): NoPricesPerson | null {
  const emails = (who.emails ?? []).flatMap((email) => (email ? [plain(email)] : []))
  return noPrices?.people.find((person) => person.contactId === who.contactId || emails.includes(plain(person.email))) ?? null
}

/** Everybody a window offers: the readers, then the ones who see no prices (named, so nobody looks for them in vain). */
export const offered = (readers: readonly Reader[], noPrices: NoPrices | null | undefined): readonly { readonly reader: Reader; readonly held: boolean }[] => {
  const held = (noPrices?.people ?? []).map((person) => ({ id: person.contactId, name: person.name, email: person.email }))
  return [...readers.filter((reader) => !held.some((person) => person.id === reader.id)).map((reader) => ({ reader, held: false })), ...held.map((reader) => ({ reader, held: true }))]
}

/** The other people of the customer who can have the paper: active, with an address, who see prices. */
export const readersOf = (contacts: readonly { readonly id: string; readonly name: string; readonly email: string | null; readonly status: string }[], noPrices: NoPrices | null | undefined): Reader[] =>
  contacts.flatMap((contact) => (contact.status === 'ACTIVE' && contact.email && !noPricesFor(noPrices, { contactId: contact.id, emails: [contact.email] }) ? [{ id: contact.id, name: contact.name, email: contact.email }] : []))

/** Where the login of one person gets a role that shows prices: its own window opens there. */
export const letHref = (noPrices: NoPrices | null | undefined, person: Pick<NoPricesPerson, 'email'>): string | null => (noPrices?.loginsHref ? `${noPrices.loginsHref}&login=${encodeURIComponent(person.email)}` : null)

/** How many others stand as one press; more of them are chosen in the list. */
export const ONE_PRESS = 3
