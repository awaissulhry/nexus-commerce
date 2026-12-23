import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTx } from '../../../core/command'

/**
 * What a company sells to ONE customer before it ever had a price list, with the price to follow. Asked in the tenant's scope.
 *
 *   no list   the company never put a list into force, whoever it was for. Once it did, the lists say what is sold, also on a day between two of
 *             them: a gap opens nothing
 *   what      only what is this customer's: the products made for it (its label), and those on an order of its own that was not cancelled (it
 *             orders them again, its drafts keep working). A product without a label is offered to nobody by itself: the label can have been
 *             forgotten, and it may be another brand's. The office puts it on a list, agrees a price, or labels it
 */
export async function ownWithoutList(db: FactoryClient | CommandTx, input: { readonly companyId: string; readonly partyId: string; readonly styleIds?: readonly string[] | undefined }): Promise<ReadonlySet<string>> {
  if (await everHadList(db, input.companyId)) return new Set()
  const rows = await db.style.findMany({
    where: {
      ...(input.styleIds ? { id: { in: [...input.styleIds] } } : {}),
      status: 'ACTIVE',
      AND: [
        { OR: [{ companyId: null }, { companyId: input.companyId }] },
        {
          OR: [
            { brandPartyId: input.partyId, revisions: { some: { status: 'RELEASED' } } },
            { salesOrderLines: { some: { partyId: input.partyId, takenOut: false, order: { companyId: input.companyId, status: { not: 'CANCELLED' } } } } },
          ],
        },
      ],
    },
    select: { id: true },
  })
  return new Set(rows.map((row) => row.id))
}

/** Whether a price list was ever in force for this company: a version keeps that state when its days are over, and when its list is archived. */
export const everHadList = async (db: FactoryClient | CommandTx, companyId: string): Promise<boolean> =>
  (await db.priceListVersion.findFirst({ where: { status: 'ACTIVE', list: { OR: [{ companyId: null }, { companyId }] } }, select: { id: true } })) !== null
