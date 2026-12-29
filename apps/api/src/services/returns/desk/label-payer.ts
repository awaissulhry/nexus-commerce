/** Returns — who pays the label of the way back (`Return.labelPaidBy`: 'US' | 'BUYER', or nobody wrote it). No imports from the desk: the numbers ask this too. */
import type { Prisma } from '@prisma/client'

/** The labels that cost US money. Nobody wrote who pays: we bought it, so it counts; `not: 'BUYER'` alone skips an empty field. */
export const WE_PAY_THE_LABEL: Prisma.ReturnWhereInput = { OR: [{ labelPaidBy: null }, { labelPaidBy: { not: 'BUYER' } }] }
