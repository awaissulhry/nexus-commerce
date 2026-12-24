import { describe, expect, it } from 'vitest'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import type { OfficeContext } from '../../../core/context'
import { boardAsks, boardWhereAt } from './board-filter'

/** The board's "late" over plants in two zones, at 01:00 on 24 December at a plant in Lahore, while it is 21:00 on the 23rd in Italy. Made-up plants. */
const AT = new Date('2026-12-23T20:00:00.000Z')
const [ITALY, LAHORE] = [{ id: 'site-italy', timezone: 'Europe/Rome' }, { id: 'site-lahore', timezone: 'Asia/Karachi' }]
const office = { audience: 'office', tenantId: 't-1', actorId: 'u-1', grants: [{ permissions: ['workorders.view'] as Permission[], companies: 'all', sites: 'all', parties: 'all' }] } as unknown as OfficeContext
// "Late" asks for a day before today: the last day that is late.
const [ITALY_DAY, LAHORE_DAY] = ['2026-12-22', '2026-12-23']
const dayIn = (where: unknown): string | undefined => /2026-12-\d\d/.exec(text(where))?.[0]
const text = (where: unknown): string => JSON.stringify(where)

describe('the days of the baskets board are the plants’ own', () => {
  it('late: each plant’s baskets before that plant’s day', () => {
    const where = boardWhereAt(boardAsks(office, 'due:late'), AT, [ITALY, LAHORE]) as { OR: { AND: [{ siteId: { in: string[] } }, unknown] }[] }
    expect(where.OR.map(({ AND: [site, due] }) => [site.siteId.in, dayIn(due)])).toEqual([[['site-italy'], ITALY_DAY], [['site-lahore'], LAHORE_DAY]])
  })
  it('plants with one day, or no day asked: one read, as before', () => {
    expect(boardWhereAt(boardAsks(office, 'due:late'), AT, [LAHORE])).not.toHaveProperty('OR')
    expect(text(boardWhereAt(boardAsks(office, 'due:late'), AT, [LAHORE]))).toContain(LAHORE_DAY)
    expect(boardWhereAt(boardAsks(office, 'state:WAITING'), AT, [ITALY, LAHORE])).toEqual(boardWhereAt(boardAsks(office, 'state:WAITING'), AT, [ITALY]))
  })
})
