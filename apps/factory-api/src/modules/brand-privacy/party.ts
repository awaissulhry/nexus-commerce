import type { FactoryClient } from '@nexus/factory-db'
import { withoutPerson } from '@nexus/factory-domain/brand-privacy/rules'
import type { PartyRow, PartyView } from '@nexus/factory-domain/parties/contracts'
import type { PartyRole } from '@nexus/factory-domain/parties/rules'
import { ORDERS_VIEW, ORDERS_VIEW_OWN } from '@nexus/factory-domain/sales/orders/permissions'
import { can } from '@nexus/factory-domain/core/permissions'
import { actorOf, type RequestContext } from '../../core/context'
import { designersSeeAlways } from './facts'

/**
 * N22 (owner round 2026-12-17, session 6): a customer's record for a factory person who reads its orders only while on them (the Factory
 * designer). The customer's addresses are its own: hidden, until its Admin shares the addresses with designers always. A rider or a team
 * member under a brand (Party.teamPartyId) is that brand's end customer: hidden until the brand's Admin shares its customers' contact
 * details. Names stay. A supplier's record is the factory's own: unchanged.
 * The designer's wall (factory-domain threads/designer/contact): a way to reach a person of the customer — an e-mail address, a phone
 * number, the certified mail of its tax identity, its web address — is never the factory designer's, whatever is shared.
 *
 *   partyFor    the record (GET /parties/:partyId)
 *   partyRowFor a row of the list: never the city for such a reader (the record says what is shared)
 */

const isCustomer = (party: { readonly roles: readonly PartyRole[] }): boolean => party.roles.includes('CUSTOMER') || party.roles.includes('BRAND')

type Customer = { readonly id: string; readonly companyId: string | null; readonly roles: readonly PartyRole[] }

/** This reader is the factory's designer for this customer (a tenant-wide customer: by the customer alone). */
function readsAsDesignerOf(context: RequestContext, party: Customer): boolean {
  if (context.audience !== 'office' || !isCustomer(party)) return false
  const scope = { partyId: party.id, ...(party.companyId === null ? {} : { companyId: party.companyId }) }
  return !can(actorOf(context), ORDERS_VIEW, scope) && can(actorOf(context), ORDERS_VIEW_OWN, scope)
}

export const partyRowFor = (context: RequestContext, row: PartyRow): PartyRow => (readsAsDesignerOf(context, row) ? { ...row, city: null } : row)

export async function partyFor(client: FactoryClient, context: RequestContext, party: PartyView): Promise<PartyView> {
  if (!readsAsDesignerOf(context, party)) return party
  const { teamPartyId } = await client.party.findUniqueOrThrow({ where: { id: party.id }, select: { teamPartyId: true } })
  const sees = await designersSeeAlways(client, teamPartyId ?? party.id)
  const addresses = teamPartyId === null ? sees.address : sees.endCustomer
  const reached = {
    ...party,
    website: null,
    contacts: party.contacts.map((contact) => ({ ...contact, email: null, phone: null })),
    addresses: party.addresses.map(withoutPerson),
    taxIdentities: party.taxIdentities.map((identity) => ({ ...identity, pec: null })),
    detailsHidden: true,
  }
  return addresses ? reached : { ...reached, city: null, addresses: [], viesChecks: party.viesChecks.map((check) => ({ ...check, traderAddress: null })) }
}
