import type { FactoryClient } from '@nexus/factory-db'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { inForceOn } from '@nexus/factory-domain/sales/pricelists/pricelists'
import type { CommandTx } from '../../../core/command'
import { VERSION_COLUMNS, versionFactsOf } from '../pricelists/store'

/**
 * What a company sells before it has any price list: what it released, with the price to follow. Asked in the tenant's scope, for ONE customer.
 *
 *   no list    is asked of the COMPANY. Once a list is in force that day, whoever it is for, the lists say what is sold and to whom: a customer
 *              without one, or whose own one ended, then buys nothing by itself
 *   whose      never a product another customer has to do with, labelled for it or not (ordered, quoted, asked for, sampled, a price agreed): the
 *              label can have been forgotten, and nothing here may tell a brand what another one has made
 */
export async function releasedWithoutList(db: FactoryClient | CommandTx, input: { readonly companyId: string; readonly partyId: string; readonly day: BusinessDate; readonly styleIds?: readonly string[] | undefined }): Promise<ReadonlySet<string>> {
  const ofCompany = { OR: [{ companyId: null }, { companyId: input.companyId }] }
  const versions = await db.priceListVersion.findMany({ where: { list: { status: 'ACTIVE', ...ofCompany } }, select: VERSION_COLUMNS })
  if (inForceOn(versions.map(versionFactsOf), input.day) !== null) return new Set()

  const nobodyElse = { none: { partyId: { not: input.partyId } } }
  const rows = await db.style.findMany({
    where: {
      ...(input.styleIds ? { id: { in: [...input.styleIds] } } : {}),
      status: 'ACTIVE',
      revisions: { some: { status: 'RELEASED' } },
      AND: [
        ofCompany,
        {
          OR: [
            { brandPartyId: input.partyId },
            { brandPartyId: null, salesOrderLines: nobodyElse, quoteLines: nobodyElse, portalRequestLines: nobodyElse, orderLineAsks: nobodyElse, inquiryLines: nobodyElse, agreedPrices: nobodyElse, agreedPriceAsks: nobodyElse, sampleRounds: nobodyElse, workOrders: nobodyElse },
          ],
        },
      ],
    },
    select: { id: true },
  })
  return new Set(rows.map((row) => row.id))
}
