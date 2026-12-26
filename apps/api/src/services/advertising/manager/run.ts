/** One read of the lists: a single statement, so that the page, the totals and the count speak of the same moment. */
import prisma from '../../../db.js'

export const read = <T>(text: string, values: unknown[]): Promise<T[]> => prisma.$queryRawUnsafe<T[]>(text, ...values)
