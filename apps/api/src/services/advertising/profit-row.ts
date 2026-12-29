/**
 * THE one way to write what is counted from a row of ProductProfitDaily. Four jobs do it (the fees, the ads cost twice, and the repair of the
 * costs in true-profit-rollup.service.ts `putCostsInMarketMoney`), and two of them can meet on one row. A job that had read the row before the
 * other one wrote would bring the old amounts back, and with them take away the mark that a cost is in the money of its market: the next
 * night would change that cost a second time. So a row is written only while the amounts still stand that were read; else it is read and
 * counted again.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'

const AMOUNTS = {
  id: true, date: true, unitsSold: true, grossRevenueCents: true, cogsCents: true, referralFeesCents: true, fbaFulfillmentFeesCents: true, fbaStorageFeesCents: true,
  advertisingSpendCents: true, returnsRefundsCents: true, otherFeesCents: true, coverage: true,
} satisfies Prisma.ProductProfitDailySelect
export type ProfitRow = Prisma.ProductProfitDailyGetPayload<{ select: typeof AMOUNTS }>
const MOST_TRIES = 5

/** `count` gets the row as it stands now. null: there is nothing to write. False: there is no such row, or nothing was written. */
export async function countInto(where: Prisma.ProductProfitDailyWhereUniqueInput, count: (row: ProfitRow) => Prisma.ProductProfitDailyUpdateManyMutationInput | null): Promise<boolean> {
  for (let n = 0; n < MOST_TRIES; n++) {
    const row = await prisma.productProfitDaily.findUnique({ where, select: AMOUNTS }), data = row && count(row)
    if (!row || !data) return false
    const { coverage: _says, ...stood } = row
    if ((await prisma.productProfitDaily.updateMany({ where: stood, data })).count) return true
  }
  throw new Error(`the row of a day changed ${MOST_TRIES} times while it was counted`)
}
