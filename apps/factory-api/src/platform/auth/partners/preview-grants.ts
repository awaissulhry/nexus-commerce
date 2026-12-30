import type { FactoryClient } from '@nexus/factory-db'
import { PORTAL_ACCOUNTING_VIEW } from '@nexus/factory-domain/accounting/guest/permissions'
import { ACCOUNTING_VIEW } from '@nexus/factory-domain/accounting/permissions'
import { partnerKindsOf } from '@nexus/factory-domain/auth/partners/kinds'
import { previewPermissions } from '@nexus/factory-domain/auth/partners/rules'
import { grantOf } from '@nexus/factory-domain/auth/roles/roles'
import { reachesEveryParty, type Grant } from '@nexus/factory-domain/core/permissions'
import { officePersonNow } from '../../files/priced-send'

/**
 * What an office preview of a party's portal may read (B-W2b-162; design portal.frame notices "previewing this portal as …
 * read-only"): the portal authenticator (auth/portal/authenticator.ts) asks here on every request of a preview session.
 * The read permissions of every main role of the party's kinds as its roles are NOW, over the session's company and the
 * party; never a write (the authenticator refuses a preview's unsafe requests) and never money (no grain).
 *
 * A portal holds what is that party's own; the accountant's room alone holds the whole company's (every customer's invoices by number, day and name), and a
 * customer or a supplier may be the accounting firm too. So a preview shows that room only to who may read the company's books in the office.
 */
export async function previewGrants(client: FactoryClient, place: { readonly tenantId: string; readonly companyId: string; readonly partyId: string }, viewer: { readonly userId: string; readonly now: Date }): Promise<Grant[]> {
  const party = await client.party.findUnique({ where: { id: place.partyId }, select: { roles: true } })
  const all = previewPermissions(partnerKindsOf(party?.roles ?? []))
  const books = !all.includes(PORTAL_ACCOUNTING_VIEW) || reachesEveryParty(await officePersonNow(client, place.tenantId, viewer.userId, viewer.now), ACCOUNTING_VIEW, { companyId: place.companyId })
  const permissions = books ? all : all.filter((permission) => permission !== PORTAL_ACCOUNTING_VIEW)
  if (permissions.length === 0) return []
  return [grantOf({ permissions, grains: [] }, { allCompanies: false, companyIds: [place.companyId], siteIds: [], partyIds: [place.partyId] })]
}
