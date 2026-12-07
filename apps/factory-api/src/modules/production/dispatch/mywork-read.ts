import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { defineContract, output } from '@nexus/factory-domain/core/contracts'
import { businessDate } from '@nexus/factory-domain/core/time'
import type { CommandCaller } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { floorOf } from './access'
import { mineContract, stationDispatchContract } from './contract'
import { stationDispatch } from './dispatch'
import { myWork } from './mine'
import { myMessagesContract, myWorkMessages } from './mywork-messages'
import { siteRowOf, type Reader } from './store'
import { dispatchWorld } from './world'

/**
 * GET /production/dispatch/mywork (floor, floor.work) — owr-a-gh-mywork-poll (glitch hunt, lead 43's P1 from S4's speed sweep: the floor's
 * My work poll, every 30 s on every tablet). The tablet read the station's list, the person's list and the open messages on their work
 * orders as THREE reads, two of them building the site's dispatch world of today and the messages read building the station's queue a
 * second time. One read now: the world is built once, the station's queue is read once from it (with its material flags), the person's
 * list and the messages take both. Each part is exactly what its own read answers (`GET …/station`, `GET …/mine`,
 * `GET …/mine/messages`), at the same instant; those reads stay for their other callers.
 */

export const myWorkPollContract = defineContract({
  response: { 200: output({ station: stationDispatchContract.response[200], mine: mineContract.response[200], messages: myMessagesContract.response[200] }) },
})

export async function myWorkPoll(caller: CommandCaller) {
  const context = floorOf(caller)
  const now = serverClock.now()
  const world = await caller.withClient(async (db: Reader) => {
    const site = await siteRowOf(db, context.siteId)
    if (!site) throw new NotFoundError('Site not found.')
    return dispatchWorld(db, site, businessDate(now, site.timezone), now)
  })
  const station = await stationDispatch(caller, { world })
  const mine = await myWork(caller, { world })
  const messages = await myWorkMessages(caller, {}, { world, queue: station })
  return { station, mine, messages }
}
