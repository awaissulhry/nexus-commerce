import { ConflictError, type Issue } from '@nexus/factory-domain/core/errors'
import { holds } from '@nexus/factory-domain/core/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf, type FloorContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { giveDays, givesToday } from '../../production/dispatch/gives'
import { systemView } from '../../production/scans/access'
import { scanSubjectFor } from '../../production/settings/subject'
import type { Reader } from './store'

/**
 * Need to know at the final check, on the floor: a work order of a restricted order (SalesOrder.floorRestricted) is checked by the team leader and by who
 * was given one of its baskets by name today: the basket page's own rule (production/baskets/read.ts), asked of the whole work order here. One question for
 * the list, the page, an inspection and its signature (./access.ts finalWorkOrder). The office is asked by its rights and the brand wall, as before.
 * A site whose floor records name the station gives nothing to a person, so nobody can be named there: its orders are checked by whoever holds the right.
 */

const WORDS = 'This order is restricted: only who the team leader names today checks it.'
const FIX = 'Ask the team leader: they name you from their own page.'

/** The same in both languages of the office's catalogue, where an answer carries its words. */
export const NAMED_ONLY_WORDS = Object.freeze({ it: 'Ordine riservato: lo controlla solo chi il capo squadra ha scelto oggi. Chiedi al capo squadra.', en: `${WORDS} Ask the team leader.` })

export class NamedOnlyError extends ConflictError {
  override name = 'NamedOnlyError'
  override readonly issues: readonly Issue[] = [
    { path: 'refusal/NAMED_ONLY', message: WORDS },
    { path: 'fix', message: FIX },
  ]
  constructor() {
    super(WORDS)
  }
}

/** Which of these work orders are closed to this person. The restriction is read with the tenant's system view: the floor's role reads no order. */
export async function closedWorkOrders(caller: CommandCaller, floor: FloorContext, workOrderIds: readonly string[]): Promise<ReadonlySet<string>> {
  if (workOrderIds.length === 0 || holds(actorOf(floor), 'floor.lead')) return new Set()
  const restricted = await systemView(caller).withClient(async (db: Reader) =>
    db.workOrderSize.findMany({ where: { workOrderId: { in: [...workOrderIds] }, salesOrderLine: { is: { order: { is: { floorRestricted: true } } } } }, distinct: ['workOrderId'], select: { workOrderId: true } }),
  )
  if (restricted.length === 0 || (await caller.withClient((db: Reader) => scanSubjectFor(db, floor.siteId))) !== 'WORKER') return new Set()
  const days = await giveDays(caller, floor.siteId, serverClock.now())
  const named = new Set((await caller.withClient((db: Reader) => givesToday(db, floor.siteId, days, floor.actorId))).map((row) => row.workOrderId))
  return new Set(restricted.map((row) => row.workOrderId).filter((id) => !named.has(id)))
}
