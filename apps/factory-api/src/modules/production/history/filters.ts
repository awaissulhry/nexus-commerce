import type { Prisma } from '@nexus/factory-db'
import { scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { PRODUCTION_DISPATCH_VIEW } from '@nexus/factory-domain/production/dispatch/permissions'
import { choicesOf, orderChoices, partyChoices, type ChoicesCaller, type ChoicesRead } from '../../../platform/list-filters/source'
import { basketNameOfCode, codeSearchOf } from '../baskets/name'
import { HISTORY_SCOPE_COLUMNS, siteNaming } from './read'

/**
 * Who had what (S5 N26) — the choices of its filter bar (N33, views/filters/lists/production HISTORY_FILTERS): only what the history's
 * own rows name, inside the reader's walls (company, site, customer), the newest first. The order and the people keep no reference to
 * the history (baskets.prisma BasketTrack), so their ids are read from its rows first. A worker is a choice only where their site
 * names its workers (read.ts siteNaming); an office user always. Never a count of a person's acts.
 */

const rowsOf = (actor: Actor): Prisma.BasketTrackWhereInput => scopeWhere(actor, PRODUCTION_DISPATCH_VIEW, HISTORY_SCOPE_COLUMNS) as Prisma.BasketTrackWhereInput

/** The most records of one kind the bar looks through (the ones with the newest acts). */
const REACH = 2000

type NamedColumn = 'partyId' | 'salesOrderId' | 'teamId' | 'siteId' | 'workerId' | 'fromWorkerId' | 'byWorkerId' | 'byUserId'

/** The records a column of the caller's rows names, newest act first. */
async function idsIn({ db, actor }: ChoicesCaller, column: NamedColumn, where: Prisma.BasketTrackWhereInput = {}): Promise<string[]> {
  const rows = await db.basketTrack.groupBy({ by: [column], where: { AND: [rowsOf(actor), where] }, _max: { at: true }, orderBy: { _max: { at: 'desc' } }, take: REACH })
  return (rows as unknown as readonly Readonly<Partial<Record<NamedColumn, string | null>>>[]).flatMap((row) => row[column] ?? [])
}

const has = (search: string) => ({ contains: search, mode: 'insensitive' as const })

export const historyCustomers: ChoicesRead = async (caller, ask) => {
  const ids = await idsIn(caller, 'partyId')
  return partyChoices(() => ({ id: { in: ids } }))(caller, ask)
}

export const historyOrders: ChoicesRead = async (caller, ask) => {
  const ids = await idsIn(caller, 'salesOrderId')
  return orderChoices(() => ({ id: { in: ids } }))(caller, ask)
}

export const historyTeams: ChoicesRead = async (caller, ask) => {
  const reached = await idsIn(caller, 'teamId')
  return choicesOf(
    ask,
    ({ search, ids }, take) => caller.db.team.findMany({ where: { AND: [{ id: { in: reached } }, ids ? { id: { in: [...ids] } } : {}, search ? { OR: [{ code: has(search) }, { name: has(search) }] } : {}] }, orderBy: { name: 'asc' }, take, select: { id: true, name: true } }),
    (row) => row.name,
  )
}

export const historyBaskets: ChoicesRead = ({ db, actor }, ask) =>
  choicesOf(
    ask,
    ({ search, ids }, take) =>
      db.bundle.findMany({ where: { AND: [{ basketTracks: { some: rowsOf(actor) } }, ids ? { id: { in: [...ids] } } : {}, search ? { code: has(codeSearchOf(search)) } : {}] }, orderBy: { id: 'desc' }, take, select: { id: true, code: true } }),
    (row) => basketNameOfCode(row.code),
  )

/** The people the rows name: the workers of the sites that name theirs, and the office users. */
export const historyPeople: ChoicesRead = async (caller, ask) => {
  const { db } = caller
  const sites = await idsIn(caller, 'siteId')
  const named = await siteNaming(db, sites)
  const shown: Prisma.BasketTrackWhereInput = { siteId: { in: sites.filter(named) } }
  const workers = [...new Set([...(await idsIn(caller, 'workerId', shown)), ...(await idsIn(caller, 'fromWorkerId', shown)), ...(await idsIn(caller, 'byWorkerId', shown))])]
  const users = await idsIn(caller, 'byUserId')
  return choicesOf(
    ask,
    async ({ search, ids }, take) => {
      const of = (reached: readonly string[]) => ({ AND: [{ id: { in: [...reached] } }, ids ? { id: { in: [...ids] } } : {}, search ? { displayName: has(search) } : {}] })
      const read = { orderBy: { displayName: 'asc' as const }, take, select: { id: true, displayName: true } }
      const found = [...(await db.worker.findMany({ where: of(workers), ...read })), ...(await db.user.findMany({ where: of(users), ...read }))]
      return found.sort((a, b) => a.displayName.localeCompare(b.displayName)).slice(0, take)
    },
    (row) => row.displayName,
  )
}
