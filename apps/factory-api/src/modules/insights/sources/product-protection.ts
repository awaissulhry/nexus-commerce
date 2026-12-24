import type { Prisma } from '@nexus/factory-db'
import { NO_ROWS, scopeWhere } from '@nexus/factory-domain/core/permissions'
import type { AttentionCandidate } from '@nexus/factory-domain/insights/attention'
import { productProtectionWords } from '@nexus/factory-domain/insights/words'
import { PRODUCT_STYLES_MANAGE } from '@nexus/factory-domain/product/styles/permissions'
import type { Source } from './common'

/**
 * Products about which nobody said yet if they protect their rider: one row with how many (forty T-shirts are one job, not forty rows), for who
 * edits them. It opens the list of them, where one press answers for many. Where more than one company has some, each has its row, its name and its
 * own list; a product that every company makes stands in each of those lists, so it is counted in each. Archived ones wait for nobody.
 */
export const productProtection: Source = async ({ caller, viewer }) =>
  caller.withClient(async (db) => {
    const reach = scopeWhere(viewer.actor, PRODUCT_STYLES_MANAGE, { company: 'companyId', party: 'brandPartyId' })
    const none = { kind: 'PRODUCT_PROTECTION' as const, candidates: [], complete: true }
    if (reach === NO_ROWS) return none
    const waiting = await db.style.groupBy({ by: ['companyId'], where: { AND: [reach as Prisma.StyleWhereInput, { protectionSaid: false, status: { not: 'ARCHIVED' } }] }, _count: { _all: true }, _min: { createdAt: true } })
    if (waiting.length === 0) return none
    const companies = await db.company.findMany({ select: { id: true, code: true, legalName: true, tradeName: true }, orderBy: { code: 'asc' } })
    const own = companies.filter((company) => waiting.some((row) => row.companyId === company.id))
    const rowsOf = own.length > 0 ? own : companies.slice(0, 1)
    const candidates = rowsOf.map((company): AttentionCandidate => {
      const rows = waiting.filter((row) => row.companyId === company.id || row.companyId === null)
      const several = rowsOf.length > 1
      return {
        kind: 'PRODUCT_PROTECTION',
        state: several ? 'OF_COMPANY' : 'OPEN',
        severity: 'MEDIUM',
        record: { type: 'Company', id: company.id, label: company.code },
        scope: { companyId: company.id, siteId: null, partyId: null },
        ...productProtectionWords({ count: rows.reduce((sum, row) => sum + row._count._all, 0), company: several ? (company.tradeName ?? company.legalName) : null }),
        due: null,
        since: new Date(Math.min(...rows.map((row) => (row._min.createdAt ?? viewer.now).getTime()))),
      }
    })
    return { kind: 'PRODUCT_PROTECTION', candidates, complete: true }
  })
