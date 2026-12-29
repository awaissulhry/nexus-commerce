import type { PartnerKind } from '@nexus/factory-domain/auth/partners/kinds'
import { ValidationError } from '@nexus/factory-domain/core/errors'
import { checkContact } from '@nexus/factory-domain/parties/contacts'
import { PARTIES_MANAGE } from '@nexus/factory-domain/parties/permissions'
import { takesOrders } from '@nexus/factory-domain/purchasing/suppliers-depth/routing'
import { insertContact } from '../../../modules/parties/store'
import type { CommandTools } from '../../../core/command'

/**
 * The person of a supplier or a workshop who gets a login also gets our orders by e-mail, when the office says so in the same window: their contact
 * with this address takes the role Orders, or is made. Nobody types a name twice, and the window "Order from …" can send at once.
 *
 * An organisation that also buys from us: the role Orders would make them the one who gets our quotes and confirmations too, with what they cost. So
 * there they receive the purchase orders alone (PartyContact.receives), as Purchasing sets it.
 */

/** We order from these: a supplier, a workshop. */
export const buysFrom = (kinds: readonly PartnerKind[]): boolean => kinds.some((kind) => kind === 'SUPPLIER' || kind === 'SUBCONTRACTOR')

/** Whether somebody of these contacts gets our orders by e-mail. */
export const somebodyGetsOrders = (contacts: readonly { readonly email: string | null; readonly roles: readonly string[]; readonly receives: readonly string[] }[]): boolean => contacts.some((row) => row.email !== null && takesOrders(row))

interface Org {
  readonly id: string
  readonly code: string
  readonly companyId: string | null
  readonly kinds: readonly PartnerKind[]
}

/** After the invitation, which holds the organisation's lock. */
export async function getsOrdersInCommand(tools: CommandTools, party: Org, person: { readonly name: string; readonly email: string; readonly language: 'it' | 'en' }): Promise<void> {
  const { tx, now } = tools
  const ordersOnly = party.kinds.some((kind) => kind === 'CUSTOMER')
  let theirs = await tx.partyContact.findFirst({ where: { partyId: party.id, status: 'ACTIVE', email: { equals: person.email, mode: 'insensitive' } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, roles: true, receives: true } })
  if (theirs && takesOrders(theirs)) return
  if (!theirs) {
    const made = checkContact({ name: person.name, email: person.email, roles: ordersOnly ? [] : ['ORDERS'], language: person.language })
    if (!made.ok) throw new ValidationError('The contact is not valid.', [...made.issues], 'Il contatto non è giusto.')
    theirs = { id: await insertContact(tools, party, made.contact, PARTIES_MANAGE), roles: [...made.contact.roles], receives: [] }
  }
  if (!takesOrders(theirs)) {
    const [before, after] = ordersOnly ? [{ receives: theirs.receives }, { receives: [...theirs.receives, 'PO' as const] }] : [{ roles: theirs.roles }, { roles: [...theirs.roles, 'ORDERS' as const] }]
    await tx.partyContact.update({ where: { id: theirs.id }, data: { ...after, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
    tools.audit({ action: PARTIES_MANAGE, recordType: 'PartyContact', recordId: theirs.id, companyId: party.companyId, before, after })
  }
  tools.emit({ type: 'party.contacts_changed', subject: party.id, companyId: party.companyId, payload: { partyId: party.id, code: party.code, contactIds: [theirs.id] } })
}
