import type { Prisma } from '@nexus/factory-db'
import { NO_ROWS, scopeWhere } from '@nexus/factory-domain/core/permissions'
import type { AttentionCandidate } from '@nexus/factory-domain/insights/attention'
import { productProtectionWords, productSaidNoWords } from '@nexus/factory-domain/insights/words'
import { PRODUCT_STYLES_MANAGE } from '@nexus/factory-domain/product/styles/permissions'
import { DECLARATIONS_MANAGE } from '@nexus/factory-domain/product/compliance/permissions'
import { unsureNoes } from '../../product/styles/protection'
import type { Source } from './common'

/**
 * Products about which nobody said yet if they protect their rider: one row with how many (forty T-shirts are one job, not forty rows), for who
 * edits them. It opens the list of them, where one press answers for many. Where more than one company has some, each has its row, its name and its
 * own list; a product that every company makes stands in each of those lists, so it is counted in each. Archived ones wait for nobody.
 *
 * Beside it, for who also keeps the declarations of conformity: those somebody said "no" about without a reason, though they can protect. Nothing of
 * them stops meanwhile.
 */
export const productProtection: Source = async ({ caller, viewer }) =>
  caller.withClient(async (db) => {
    const reach = scopeWhere(viewer.actor, PRODUCT_STYLES_MANAGE, { company: 'companyId', party: 'brandPartyId' })
    const none = { kind: 'PRODUCT_PROTECTION' as const, candidates: [], complete: true }
    if (reach === NO_ROWS) return none
    const waiting = await db.style.groupBy({ by: ['companyId'], where: { AND: [reach as Prisma.StyleWhereInput, { protectionSaid: false, status: { not: 'ARCHIVED' } }] }, _count: { _all: true }, _min: { createdAt: true } })
    const declares = scopeWhere(viewer.actor, DECLARATIONS_MANAGE, { company: 'companyId' })
    const noes = declares === NO_ROWS ? [] : await unsureNoes(db, { AND: [reach as Prisma.StyleWhereInput, declares as Prisma.StyleWhereInput] })
    if (waiting.length + noes.length === 0) return none
    const companies = await db.company.findMany({ select: { id: true, code: true, legalName: true, tradeName: true }, orderBy: { code: 'asc' } })
    const of = <Row extends { readonly companyId: string | null }>(all: readonly Row[]) => {
      const own = companies.filter((company) => all.some((row) => row.companyId === company.id))
      const rowsOf = all.length === 0 ? [] : own.length > 0 ? own : companies.slice(0, 1)
      return rowsOf.map((company) => ({ company, rows: all.filter((row) => row.companyId === company.id || row.companyId === null), several: rowsOf.length > 1 }))
    }
    const again = of(noes).map(({ company, rows, several }): AttentionCandidate => ({
      kind: 'PRODUCT_PROTECTION',
      state: several ? 'SAID_NO_OF_COMPANY' : 'SAID_NO',
      subKey: 'SAID_NO',
      severity: 'MEDIUM',
      record: { type: 'Company', id: company.id, label: company.code },
      scope: { companyId: company.id, siteId: null, partyId: null },
      ...productSaidNoWords({ count: rows.length, company: several ? (company.tradeName ?? company.legalName) : null }),
      due: null,
      since: new Date(Math.min(...rows.map((row) => row.updatedAt.getTime()))),
    }))
    const candidates = of(waiting).map(({ company, rows, several }): AttentionCandidate => {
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
    return { kind: 'PRODUCT_PROTECTION', candidates: [...candidates, ...again], complete: true }
  })
