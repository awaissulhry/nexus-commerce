import type { Prisma } from '@nexus/factory-db'
import { scopeWhere } from '@nexus/factory-domain/core/permissions'
import { BUSINESS_TIME_ZONE, businessDate } from '@nexus/factory-domain/core/time'
import { isResolved } from '@nexus/factory-domain/insights/actions'
import { rowKeyOf, type AttentionCandidate } from '@nexus/factory-domain/insights/attention'
import { quoteOrderWaitsWords } from '@nexus/factory-domain/insights/words'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import { QUOTES_VIEW } from '@nexus/factory-domain/sales/quotes/permissions'
import { ACCEPTED_WITHOUT_ORDER, orderWaitReason, type QuoteOrderWait } from '../../sales/quotes/order-wait'
import type { Reader } from '../../sales/quotes/store'
import { readActions, storedOf } from '../actions-store'
import { capped, partyNames, SOURCE_LIMIT, type Source } from './common'

/**
 * A customer said yes to our quote and no order was made (sales/quotes/order-wait.ts): a row for everybody who may make that order and reads the
 * quote, with what the order waits for; the quote opens, where the order is made. It goes when the order is there, or when somebody says with a note
 * that no order comes of it (../actions.ts: a yes is never taken out of the quote). Those stay "accepted without an order" for ever, so they are passed
 * over while reading: however many there are, they never push a new yes off Today. Never an amount. The customer believes that we have begun, so one from
 * before today is urgent.
 */
export const quoteOrderWaits: Source = async ({ caller, viewer, record }) => {
  const scope = { company: 'companyId', party: 'partyId' }
  const mine = [scopeWhere(viewer.actor, QUOTES_VIEW, scope), scopeWhere(viewer.actor, ORDERS_MANAGE, scope)] as Prisma.QuoteWhereInput[]
  return caller.withClient(async (db) => {
    const page = (after: string | undefined) =>
      db.quote.findMany({
        where: { AND: [...mine, ACCEPTED_WITHOUT_ORDER, ...(record ? [{ id: record }] : [])] },
        orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
        take: SOURCE_LIMIT + 1,
        ...(after ? { cursor: { id: after }, skip: 1 } : {}),
        select: { id: true, number: true, companyId: true, partyId: true, customerRef: true, updatedAt: true },
      })
    const found: Awaited<ReturnType<typeof page>> = []
    for (let after: string | undefined, more = true; more && found.length <= SOURCE_LIMIT; ) {
      const read = await page(after)
      const away = record ? new Set<string>() : await putAway(db, read.map((row) => row.id))
      found.push(...read.filter((row) => !away.has(row.id)))
      more = read.length > SOURCE_LIMIT
      after = read.at(-1)?.id
    }
    const { rows, complete } = capped(found, SOURCE_LIMIT)
    if (rows.length === 0) return { kind: 'QUOTE_ORDER_WAITS', candidates: [], complete }
    const said = new Map<string, Date>()
    for (const yes of await db.quoteAcceptance.findMany({ where: { quoteVersion: { quoteId: { in: rows.map((row) => row.id) }, status: 'ACCEPTED' } }, orderBy: { acceptedAt: 'desc' }, select: { acceptedAt: true, quoteVersion: { select: { quoteId: true } } } })) said.set(yes.quoteVersion.quoteId, yes.acceptedAt)
    const names = await partyNames(db, rows.map((row) => row.partyId))
    const zones = new Map((await db.company.findMany({ where: { id: { in: [...new Set(rows.map((row) => row.companyId))] } }, select: { id: true, timezone: true } })).map((company) => [company.id, company.timezone]))
    // What holds back one quote of a customer holds back the next one too, but for the number that one of them has.
    const reasons = new Map<string, QuoteOrderWait>()
    const candidates: AttentionCandidate[] = []
    for (const row of rows) {
      const like = `${row.companyId}:${row.partyId}:${row.customerRef?.trim() ? 'numbered' : ''}`
      const reason = reasons.get(like) ?? (await orderWaitReason(db, row))
      reasons.set(like, reason)
      const since = said.get(row.id) ?? row.updatedAt
      const zone = zones.get(row.companyId) ?? BUSINESS_TIME_ZONE
      candidates.push({
        kind: 'QUOTE_ORDER_WAITS',
        state: reason,
        severity: businessDate(since, zone) < businessDate(viewer.now, zone) ? 'HIGH' : 'MEDIUM',
        record: { type: 'Quote', id: row.id, label: row.number },
        scope: { companyId: row.companyId, siteId: null, partyId: row.partyId },
        ...quoteOrderWaitsWords({ customer: names.get(row.partyId) ?? 'A customer', number: row.number, count: 1, reason }),
        due: null,
        since,
        notBy: [],
      })
    }
    return { kind: 'QUOTE_ORDER_WAITS', candidates, complete }
  })
}

/** Those of these quotes of which somebody said that no order comes: the same rule as Today's own (isResolved). */
async function putAway(db: Reader, quoteIds: readonly string[]): Promise<ReadonlySet<string>> {
  const keys = new Map(quoteIds.map((id) => [rowKeyOf({ kind: 'QUOTE_ORDER_WAITS', record: { type: 'Quote', id, label: '' } }), id]))
  const stored = await readActions(db, [...keys.keys()])
  return new Set([...stored].filter(([, row]) => isResolved({ kind: 'QUOTE_ORDER_WAITS', condition: '' }, storedOf(row))).map(([key]) => keys.get(key)!))
}

/**
 * Several of one customer, as Today draws them: one row with how many, which opens the customer's list of them (`gathered`: the rows it stands for).
 * Made of the rows that are still open, so one that was put away is not counted.
 */
export function severalOfOneCustomer(open: readonly AttentionCandidate[]): { readonly rows: AttentionCandidate[]; readonly gathered: ReadonlySet<string> } {
  const groups = new Map<string, AttentionCandidate[]>()
  for (const row of open) if (row.kind === 'QUOTE_ORDER_WAITS') groups.set(`${row.scope.companyId}:${row.scope.partyId}`, [...(groups.get(`${row.scope.companyId}:${row.scope.partyId}`) ?? []), row])
  const rows: AttentionCandidate[] = []
  const gathered = new Set<string>()
  for (const group of groups.values()) {
    if (group.length < 2) continue
    const oldest = group.reduce((first, row) => (row.since < first.since ? row : first))
    const customer = String(oldest.sentence.params?.customer ?? '')
    for (const row of group) gathered.add(rowKeyOf(row))
    rows.push({ ...oldest, state: 'SEVERAL', severity: group.some((row) => row.severity === 'HIGH') ? 'HIGH' : 'MEDIUM', record: { type: 'Party', id: oldest.scope.partyId!, label: customer }, subKey: oldest.scope.companyId!, ...quoteOrderWaitsWords({ customer, number: '', count: group.length, reason: 'SEVERAL' }) })
  }
  return { rows, gathered }
}
