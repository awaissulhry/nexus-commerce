import type { FactoryClient } from '@nexus/factory-db'
import { heldGrains } from '@nexus/factory-domain/auth/grains/grains'
import { partnerGrants } from '@nexus/factory-domain/auth/portal/access'
import { DomainError } from '@nexus/factory-domain/core/errors'
import type { CommandTx } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { partnerRoles } from '../../auth/portal/store'

/**
 * Who of a customer reads prices. A person with a login of the portal has a role, and a role shows prices or it does not: that holds for a mail as
 * well as for a page. A contact without a login has no such role: they are not here. Suppliers and workshops are not here either: none of their roles
 * is about our prices.
 *
 * Asked wherever a paper, a mail or a page to pay shows sums: the app picks the next contact by itself (`whoMayReadPrices`), and a person who names
 * the reader hears it (`assertReadPrices`; the windows say it before the press).
 */

type Client = FactoryClient | CommandTx
export interface CustomerAt {
  readonly partyId: string
  readonly companyId: string
}

export const NO_PRICES_PATH = 'refusal/NO_PRICES'

const addressOf = (email: string): string => email.trim().toLowerCase()

/**
 * Those of these addresses that belong to a login of the customer whose role shows no prices. Everybody who is still theirs counts: invited (the role
 * is chosen already), active, resting, or with an access that ended by its day. Who left (their login taken away) is a plain contact again.
 */
export async function withoutPrices(client: Client, at: CustomerAt, emails: readonly string[]): Promise<ReadonlySet<string>> {
  const asked = [...new Set(emails.map(addressOf))].filter((email) => email !== '')
  if (asked.length === 0) return new Set()
  const people = await client.user.findMany({
    where: { partyId: at.partyId, audience: 'PARTNER', partnerKind: 'CUSTOMER', status: { in: ['INVITED', 'ACTIVE', 'SUSPENDED'] }, email: { in: asked, mode: 'insensitive' } },
    select: { id: true, email: true },
  })
  if (people.length === 0) return new Set()
  // A right counts only inside its tenant: without it everybody would read as one without prices.
  const { tenantId } = await client.company.findUniqueOrThrow({ where: { id: at.companyId }, select: { tenantId: true } })
  const now = serverClock.now()
  const held = new Set<string>()
  for (const person of people) {
    const grants = partnerGrants(await partnerRoles(client, person.id, now), at, { termsAcknowledged: true })
    if (!heldGrains({ audience: 'partner', tenantId, partyId: at.partyId, grants }).has('price')) held.add(addressOf(person.email))
  }
  return held
}

/** The contacts of a list who read prices, in their order. */
export async function whoMayReadPrices<Contact extends { readonly email: string | null }>(client: Client, at: CustomerAt, contacts: readonly Contact[]): Promise<Contact[]> {
  const held = await withoutPrices(client, at, contacts.flatMap((contact) => contact.email ?? []))
  return contacts.filter((contact) => !contact.email || !held.has(addressOf(contact.email)))
}

/** One address of the customer that gets a sum by itself: it reads prices. */
export const mayReadPrices = async (client: Client, at: CustomerAt, email: string): Promise<boolean> => (await withoutPrices(client, at, [email])).size === 0

/** The readers a person named: each of them reads prices, else nothing goes and it is said who: the contact's name, else the address as it was given. */
export async function assertReadPrices(client: Client, at: CustomerAt, emails: readonly string[]): Promise<void> {
  const held = await withoutPrices(client, at, emails)
  if (held.size === 0) return
  const contacts = await client.partyContact.findMany({ where: { partyId: at.partyId, status: 'ACTIVE', email: { in: [...held], mode: 'insensitive' } }, select: { name: true, email: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }] })
  const who = [...held].map((email) => contacts.find((contact) => addressOf(contact.email!) === email)?.name ?? email).join(', ')
  throw new DomainError('conflict', `The login of ${who} shows no prices, and this shows prices. Choose another person.`, [{ path: NO_PRICES_PATH, message: who }], { en: `The login of ${who} shows no prices, and this shows prices. Choose another person.`, it: `L’accesso di ${who} non mostra prezzi, e qui ci sono prezzi. Serve un’altra persona.` })
}
