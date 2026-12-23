import type { FactoryClient } from '@nexus/factory-db'
import { PORTAL_ACCOUNTING_VIEW } from '@nexus/factory-domain/accounting/guest/permissions'
import { can } from '@nexus/factory-domain/core/permissions'
import type { CommandTx } from '../../../core/command'
import { partyReaders, type PartnerReader } from '../../../platform/portal/tasks/people'

/**
 * Who reads a company's handed-over months now: the guest people of its accounting firms (the CONSULTANT parties of the company, or of every
 * company) who could sign in this moment and whose role opens the accountant's room (access.ts asks the same of a session). One answer for the
 * notice of a month that was handed over and for the office's "… sees it on their page now". Read in the office or system scope.
 */

/** The company's accounting firms. */
export async function accountantFirms(client: FactoryClient | CommandTx, companyId: string): Promise<string[]> {
  const firms = await client.party.findMany({ where: { roles: { has: 'CONSULTANT' }, status: { not: 'ARCHIVED' }, OR: [{ companyId }, { companyId: null }] }, orderBy: [{ legalName: 'asc' }, { id: 'asc' }], take: 200, select: { id: true } })
  return firms.map((firm) => firm.id)
}

export const opensTheRoom = (reader: PartnerReader, companyId: string): boolean => reader.guest && can(reader.actor, PORTAL_ACCOUNTING_VIEW, { companyId, partyId: reader.partyId })

/** Their names, as the office knows them. */
export async function accountantsNow(client: FactoryClient | CommandTx, tenantId: string, companyId: string, now: Date): Promise<string[]> {
  const names: string[] = []
  for (const partyId of await accountantFirms(client, companyId)) for (const reader of await partyReaders(client, tenantId, partyId, companyId, now)) if (opensTheRoom(reader, companyId)) names.push(reader.displayName)
  return names
}
