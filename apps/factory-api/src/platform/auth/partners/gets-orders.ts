import type { PartnerKind } from '@nexus/factory-domain/auth/partners/kinds'
import { checkContact } from '@nexus/factory-domain/parties/contacts'
import { PARTIES_MANAGE } from '@nexus/factory-domain/parties/permissions'
import { ValidationError } from '@nexus/factory-domain/core/errors'
import { contactFieldsOf, insertContact } from '../../../modules/parties/store'
import type { CommandTools } from '../../../core/command'

/**
 * The person of a supplier or a workshop who gets a login also gets our orders by e-mail, when the office says so in the same window: their contact
 * with this address takes the role Orders, or is made. Nobody types a name twice, and the window "Order from …" can send at once.
 */

/** We order from these: a supplier, a workshop. */
export const buysFrom = (kinds: readonly PartnerKind[]): boolean => kinds.some((kind) => kind === 'SUPPLIER' || kind === 'SUBCONTRACTOR')

export async function getsOrdersInCommand(tools: CommandTools, party: { readonly id: string; readonly companyId: string | null }, person: { readonly name: string; readonly email: string; readonly language: 'it' | 'en' }): Promise<void> {
  const { tx, now } = tools
  const theirs = await tx.partyContact.findFirst({ where: { partyId: party.id, status: 'ACTIVE', email: { equals: person.email, mode: 'insensitive' } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  if (theirs?.roles.includes('ORDERS')) return
  if (!theirs) {
    const made = checkContact({ name: person.name, email: person.email, roles: ['ORDERS'], language: person.language })
    if (!made.ok) throw new ValidationError('The contact is not valid.', [...made.issues], 'Il contatto non è giusto.')
    await insertContact(tools, party, made.contact, PARTIES_MANAGE)
    return
  }
  const before = contactFieldsOf(theirs)
  const after = { ...before, roles: [...before.roles, 'ORDERS' as const] }
  await tx.partyContact.update({ where: { id: theirs.id }, data: { roles: after.roles, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
  tools.audit({ action: PARTIES_MANAGE, recordType: 'PartyContact', recordId: theirs.id, companyId: party.companyId, before: { roles: [...before.roles] }, after: { roles: after.roles } })
}
