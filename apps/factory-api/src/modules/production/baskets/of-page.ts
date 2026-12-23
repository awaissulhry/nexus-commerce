import type { Prisma } from '@nexus/factory-db'
import { rowOpens } from '@nexus/factory-domain/production/dispatch/hand'
import { pageLineOf } from '@nexus/factory-domain/production/print-start/page-code'
import type { CommandCaller } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { giveDaysOf, givesToday } from '../dispatch/gives'
import { floorOf, systemView } from '../scans/access'
import { workerNames, type Reader } from '../scans/store'
import { scanSubjectFor } from '../settings/subject'
import { rowOf } from './board'
import { basketFacts } from './board-store'
import { leadsOf } from './need-to-know'
import { shownPictures } from './pictures'
import { readingRight } from './read'
import { departmentLooks, hereOfDevice, orderTeamsOf } from './store'

/**
 * GET /production/baskets/of-page?number= — the baskets of a printed design page, or of a garment's label. The page of a line with ONE basket carries that basket's
 * own code (its card's: the phone opens it with no question here). Every other page, each page printed before that rule and the traveller
 * carry the WORK ORDER NUMBER, with the line's number after it where the work order makes several lines (factory-domain
 * print-start/page-code): the phone asks which baskets are made from it, opens the one there is, or lets the person tap the one in their hands.
 *
 *   batch  a garment's label carries the BATCH number of its work order: the same baskets, found by it
 *   who    the floor that may read a basket (./read.ts readingRight), at its device's own site
 *   what   the live baskets of the work order that are not ready to ship, each as a row of the phone's lists: the reader's own first, then
 *          the ones at the phone's department, then the others, by code. A number of no work order here: none.
 *   walls  a restricted order's basket (need to know) only for the team leader and the person it was given to today, as its card opens;
 *          a name only where the site names workers; no money, the customer's code only
 *
 * Read in the tenant's system view after the floor's checks (the floor role reads no order).
 */
export async function basketsOfPage(caller: CommandCaller, query: { readonly number: string }) {
  const context = floorOf(caller)
  readingRight(context)
  const now = serverClock.now()
  const number = query.number.trim().toUpperCase()
  // Typed on a phone without its hyphens (`WO202603942`): also as the usual form prints it.
  const bare = /^([A-Z]{2,4})(20\d{2})(\d{4,})$/.exec(number)
  const numbers = bare ? [number, `${bare[1]}-${bare[2]}-${bare[3]}`] : [number]
  const here = await caller.withClient(async (db: Reader) => hereOfDevice(db, context.deviceId, await departmentLooks(db)))
  const leads = await leadsOf(caller, context)
  return systemView(caller).withClient(async (db: Reader) => {
    const named = (wanted: readonly string[]): Prisma.BundleWhereInput => ({ siteId: context.siteId, workOrder: { is: { OR: wanted.flatMap((one) => [{ number: { equals: one, mode: 'insensitive' as const } }, { batchNumber: { equals: one, mode: 'insensitive' as const } }]) } } })
    let { facts } = await basketFacts(db, named(numbers), now, { profiles: true })
    const line = facts.length === 0 ? pageLineOf(number) : null
    if (line) facts = (await basketFacts(db, { AND: [named([line.workOrderNumber]), { workOrderSize: { salesOrderLine: { is: { seq: line.seq } } } }] }, now, { profiles: true })).facts
    const gives = await givesToday(db, context.siteId, await giveDaysOf(db, context.siteId, now), context.actorId)
    const given = new Set(facts.filter((fact) => gives.some((row) => rowOpens(row, fact))).map((fact) => fact.bundleId))
    const teamsOf = await orderTeamsOf(db, facts.flatMap((fact) => (fact.restricted ? (fact.salesOrderId ?? []) : [])))
    const open = facts.filter((fact) => !fact.ready && (!fact.restricted || given.has(fact.bundleId) || leads(teamsOf.get(fact.salesOrderId ?? '') ?? [])))
    const names = (await scanSubjectFor(db, context.siteId)) === 'WORKER' ? await workerNames(db, open.map((fact) => fact.workerId)) : new Map<string, string>()
    const pictures = await shownPictures(systemView(caller), db, open.map((fact) => fact.workOrderSizeId), 'floor')
    const mine = (fact: (typeof open)[number]): boolean => given.has(fact.bundleId) || (fact.state !== 'WAITING' && fact.workerId === context.actorId)
    const rank = (fact: (typeof open)[number]): number => (mine(fact) ? 0 : here.departmentId !== null && fact.department?.id === here.departmentId ? 1 : 2)
    return {
      number: line ? number : (open[0]?.workOrderNumber ?? number),
      baskets: open
        .sort((a, b) => rank(a) - rank(b) || a.code.localeCompare(b.code))
        .map((fact) => {
          const name = fact.workerId && fact.state !== 'WAITING' ? (names.get(fact.workerId) ?? null) : null
          return rowOf(fact, pictures, name ? { name, mine: fact.workerId === context.actorId } : null)
        }),
    }
  })
}
