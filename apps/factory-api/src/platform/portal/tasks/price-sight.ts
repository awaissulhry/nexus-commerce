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

/** As many logins of one customer as the portal's own lists read. */
const MAX_LOGINS = 200
const addressOf = (email: string): string => email.trim().toLowerCase()

/** The addresses of the customer's logins that show no prices, with the name of each. */
export async function loginsWithoutPrices(client: Client, at: CustomerAt): Promise<ReadonlyMap<string, string>> {
  // Invited ones too: their role is chosen already. An ended or resting access keeps what its role says.
  const people = await client.user.findMany({ where: { partyId: at.partyId, audience: 'PARTNER', partnerKind: 'CUSTOMER', status: { in: ['INVITED', 'ACTIVE'] } }, orderBy: [{ displayName: 'asc' }, { id: 'asc' }], take: MAX_LOGINS, select: { id: true, email: true, displayName: true } })
  if (people.length === 0) return new Map()
  // A right counts only inside its tenant: without it everybody would read as one without prices.
  const { tenantId } = await client.company.findUniqueOrThrow({ where: { id: at.companyId }, select: { tenantId: true } })
  const now = serverClock.now()
  const held = new Map<string, string>()
  for (const person of people) {
    const grants = partnerGrants(await partnerRoles(client, person.id, now), at, { termsAcknowledged: true })
    if (!heldGrains({ audience: 'partner', tenantId, partyId: at.partyId, grants }).has('price')) held.set(addressOf(person.email), person.displayName)
  }
  return held
}

/** The contacts of a list who read prices, in their order. */
export async function whoMayReadPrices<Contact extends { readonly email: string | null }>(client: Client, at: CustomerAt, contacts: readonly Contact[]): Promise<Contact[]> {
  if (contacts.length === 0) return []
  const held = await loginsWithoutPrices(client, at)
  return contacts.filter((contact) => !contact.email || !held.has(addressOf(contact.email)))
}

/** One address of the customer that gets a sum by itself: it reads prices. */
export const mayReadPrices = async (client: Client, at: CustomerAt, email: string): Promise<boolean> => (await whoMayReadPrices(client, at, [{ email }])).length === 1

/** The readers a person named: each of them reads prices, else nothing goes and it is said who and why. */
export async function assertReadPrices(client: Client, at: CustomerAt, emails: readonly string[]): Promise<void> {
  if (emails.length === 0) return
  const held = await loginsWithoutPrices(client, at)
  const names = [...new Set(emails.map(addressOf))].flatMap((email) => held.get(email) ?? [])
  if (names.length === 0) return
  throw new DomainError('conflict', `The login of ${names.join(', ')} shows no prices, and this shows prices. Choose another person.`, [{ path: NO_PRICES_PATH, message: names.join(', ') }])
}
