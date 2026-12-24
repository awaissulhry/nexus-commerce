import type { Prisma } from '@nexus/factory-db'
import { scopeWhere } from '@nexus/factory-domain/core/permissions'
import { BUSINESS_TIME_ZONE, businessDate } from '@nexus/factory-domain/core/time'
import type { AttentionCandidate } from '@nexus/factory-domain/insights/attention'
import { quoteOrderWaitsWords } from '@nexus/factory-domain/insights/words'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import { QUOTES_VIEW } from '@nexus/factory-domain/sales/quotes/permissions'
import { ACCEPTED_WITHOUT_ORDER, orderWaitReason } from '../../sales/quotes/order-wait'
import { capped, partyNames, SOURCE_LIMIT, type Source } from './common'

/**
 * A customer said yes to our quote and no order was made (sales/quotes/order-wait.ts): a row for everybody who may make that order and reads the
 * quote, until the order is there or the yes is no more. One quote of a customer: its number, what the order waits for, and the quote opens, where
 * the order is made. Several: one row with how many, and the customer's list of them opens. Never an amount. The customer believes that we have
 * begun, so one from before today is urgent.
 */

/** The order follows the yes in the same breath: a yes younger than this, held back by nothing, is on its way and is no news. */
const ON_ITS_WAY_MS = 60_000

export const quoteOrderWaits: Source = async ({ caller, viewer }) => {
  const scope = { company: 'companyId', party: 'partyId' }
  const mine = [scopeWhere(viewer.actor, QUOTES_VIEW, scope), scopeWhere(viewer.actor, ORDERS_MANAGE, scope)] as Prisma.QuoteWhereInput[]
  return caller.withClient(async (db) => {
    const found = await db.quote.findMany({
      where: { AND: [...mine, ACCEPTED_WITHOUT_ORDER] },
      orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
      take: SOURCE_LIMIT + 1,
      select: { id: true, number: true, companyId: true, partyId: true, customerRef: true, updatedAt: true },
    })
    const { rows, complete } = capped(found, SOURCE_LIMIT)
    if (rows.length === 0) return { kind: 'QUOTE_ORDER_WAITS', candidates: [], complete }
    const said = new Map<string, Date>()
    for (const yes of await db.quoteAcceptance.findMany({ where: { quoteVersion: { quoteId: { in: rows.map((row) => row.id) }, status: 'ACCEPTED' } }, orderBy: { acceptedAt: 'desc' }, select: { acceptedAt: true, quoteVersion: { select: { quoteId: true } } } })) said.set(yes.quoteVersion.quoteId, yes.acceptedAt)
    const names = await partyNames(db, rows.map((row) => row.partyId))
    const zones = new Map((await db.company.findMany({ where: { id: { in: [...new Set(rows.map((row) => row.companyId))] } }, select: { id: true, timezone: true } })).map((company) => [company.id, company.timezone]))

    const groups = new Map<string, { readonly row: (typeof rows)[number]; readonly since: Date }[]>()
    for (const row of rows) {
      const since = said.get(row.id) ?? row.updatedAt
      if (viewer.now.getTime() - since.getTime() < ON_ITS_WAY_MS && (await orderWaitReason(db, row)) === 'NOT_MADE') continue
      const key = `${row.companyId}:${row.partyId}`
      groups.set(key, [...(groups.get(key) ?? []), { row, since }])
    }
    const candidates: AttentionCandidate[] = []
    for (const group of groups.values()) {
      const { row } = group[0]!
      const since = group.reduce((first, one) => (one.since < first ? one.since : first), group[0]!.since)
      const zone = zones.get(row.companyId) ?? BUSINESS_TIME_ZONE
      const customer = names.get(row.partyId) ?? 'A customer'
      const several = group.length > 1
      const reason = several ? 'SEVERAL' : await orderWaitReason(db, row)
      candidates.push({
        kind: 'QUOTE_ORDER_WAITS',
        state: reason,
        severity: businessDate(since, zone) < businessDate(viewer.now, zone) ? 'HIGH' : 'MEDIUM',
        record: several ? { type: 'Party', id: row.partyId, label: customer } : { type: 'Quote', id: row.id, label: row.number },
        scope: { companyId: row.companyId, siteId: null, partyId: row.partyId },
        ...quoteOrderWaitsWords({ customer, number: row.number, count: group.length, reason }),
        due: null,
        since,
        notBy: [],
        ...(several ? { subKey: row.companyId, condition: group.map((one) => one.row.id).sort() } : {}),
      })
    }
    return { kind: 'QUOTE_ORDER_WAITS', candidates, complete }
  })
}
