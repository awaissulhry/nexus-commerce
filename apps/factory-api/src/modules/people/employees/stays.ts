import type { Prisma } from '@nexus/factory-db'

/**
 * Who worked here in a range of days: the time of work that runs now (the record's first and last day), or an earlier one that ended
 * before the person came back (EmployeePastStay, people/everybody/comeback). Every list of an older month asks this one, so a person who
 * came back stays in the months of both times and in none between them.
 */
export const workedBetween = (from: Date, to: Date): Prisma.EmployeeWhereInput => ({
  OR: [
    { startDate: { lte: to }, OR: [{ endDate: null }, { endDate: { gte: from } }] },
    { pastStays: { some: { takenBackAt: null, startDate: { lte: to }, endDate: { gte: from } } } },
  ],
})
