import type { FactoryClient } from '@nexus/factory-db'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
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
export async function ownWithoutList(db: FactoryClient | CommandTx, input: { readonly companyId: string; readonly partyId: string; readonly day: BusinessDate; readonly styleIds?: readonly string[] | undefined }): Promise<ReadonlySet<string>> {
  if (await everHadList(db, input.companyId, input.day)) return new Set()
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

/**
 * Whether a price list was ever in force for this company, on the day or before it: a version keeps that state when its days are over, and
 * when its list is archived. One made ready for a later day is not in force yet, and closes nothing before that day.
 */
export const everHadList = async (db: FactoryClient | CommandTx, companyId: string, day: BusinessDate): Promise<boolean> =>
  (await db.priceListVersion.findFirst({ where: { status: 'ACTIVE', validFrom: { lte: new Date(`${day}T00:00:00.000Z`) }, list: { OR: [{ companyId: null }, { companyId }] } }, select: { id: true } })) !== null

/**
 * The products the factory ticked "For every customer": each customer finds them and may ask for them, a price only where its list or its agreed
 * price gives one. Never one made for a brand (the database refuses the tick; asked here too).
 */
export async function forEveryCustomer(db: FactoryClient | CommandTx, input: { readonly companyId: string; readonly styleIds?: readonly string[] | undefined }): Promise<ReadonlySet<string>> {
  const rows = await db.style.findMany({
    where: { forEveryCustomer: true, brandPartyId: null, status: 'ACTIVE', OR: [{ companyId: null }, { companyId: input.companyId }], ...(input.styleIds ? { id: { in: [...input.styleIds] } } : {}) },
    select: { id: true },
  })
  return new Set(rows.map((row) => row.id))
}
