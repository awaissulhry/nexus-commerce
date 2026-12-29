import { EMAIL_SEND } from '@nexus/factory-domain/auth/permissions/catalogue'
import { PARTNERS_MANAGE } from '@nexus/factory-domain/auth/partners/permissions'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { can } from '@nexus/factory-domain/core/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { withoutPrices } from '../../../platform/portal/tasks/price-sight'
import { contextOf } from '../store'

/**
 * GET /parties/:partyId/contacts/no-prices?companyId=: which contacts of a customer have a login that shows no prices, so that a window says it
 * before the press. For who writes mails to this customer from this company; only people who are contacts too (the others the reader does not
 * see here). `mayChange`: they may give the login a role that shows prices, on the customer's page.
 */
export async function noPricesOf(caller: CommandCaller, partyId: string, companyId: string): Promise<{ people: { contactId: string; name: string; email: string }[]; mayChange: boolean }> {
  const actor = actorOf(contextOf(caller))
  return caller.withClient(async (client) => {
    const party = isUuid(partyId) ? await client.party.findUnique({ where: { id: partyId }, select: { companyId: true } }) : null
    const company = await client.company.findUnique({ where: { id: companyId }, select: { id: true } })
    if (!party || !company || (party.companyId !== null && party.companyId !== companyId) || !can(actor, EMAIL_SEND, { companyId, partyId })) throw new NotFoundError('Party not found.')
    const contacts = await client.partyContact.findMany({ where: { partyId, status: 'ACTIVE', email: { not: null } }, select: { id: true, name: true, email: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }] })
    const held = await withoutPrices(client, { companyId, partyId }, contacts.flatMap((row) => row.email ?? []))
    return {
      people: contacts.flatMap((row) => (row.email && held.has(row.email.trim().toLowerCase()) ? [{ contactId: row.id, name: row.name, email: row.email.trim().toLowerCase() }] : [])),
      mayChange: can(actor, PARTNERS_MANAGE, { companyId, partyId }),
    }
  })
}
