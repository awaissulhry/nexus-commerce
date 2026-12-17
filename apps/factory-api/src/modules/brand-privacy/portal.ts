import type { FastifyRequest } from 'fastify'
import type { DesignerSees } from '@nexus/factory-domain/brand-privacy/rules'
import { sharePriceInAnswer } from '../../platform/auth/roles/grain-filter'
import { officeContextOf } from '../sales/orders/access'
import type { PortalReader } from '../sales/portal-orders/access'
import type { DraftWriter } from '../sales/portal-ordering/writer'
import { officeSees, portalSees, type PrivacyRecord } from './facts'

/**
 * N22 (owner round 2026-12-17, session 6): what the reader of ONE order's page sees of it. `seesPrices` = the price grain of the person's
 * role, or a share of the brand's Admin that opens this order's prices to its designer: then THIS answer shows them (grain-filter.ts
 * sharePriceInAnswer). Call it only in a read that answers this one order: the whole answer shows prices.
 *
 *   orderPrivacy   a portal person, an order of its brand
 *   draftPrivacy   a Draft or Sent order's page, from either door (the factory's designer never sees prices through a share)
 */
export interface OrderPrivacy {
  readonly sees: DesignerSees
  readonly seesPrices: boolean
}

function portalPrivacy(request: FastifyRequest, sees: DesignerSees, roleSeesPrices: boolean): OrderPrivacy {
  if (!roleSeesPrices && sees.priceShared) sharePriceInAnswer(request)
  return { sees, seesPrices: roleSeesPrices || sees.priceShared }
}

export async function orderPrivacy(request: FastifyRequest, reader: PortalReader, record: PrivacyRecord): Promise<OrderPrivacy> {
  const { company, partyId } = reader.session
  return portalPrivacy(request, await request.withClient((client) => portalSees(client, { actor: reader.actor, companyId: company.id, partyId }, record)), reader.seesPrices)
}

export async function draftPrivacy(writer: DraftWriter, record: PrivacyRecord): Promise<OrderPrivacy> {
  const { request, actor, companyId, partyId, seesPrices } = writer
  if (writer.door === 'office') return { sees: await writer.scoped((client) => officeSees(client, officeContextOf(request), { companyId, partyId }, record)), seesPrices }
  return portalPrivacy(request, await writer.scoped((client) => portalSees(client, { actor, companyId, partyId }, record)), seesPrices)
}
