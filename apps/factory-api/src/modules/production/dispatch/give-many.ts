import { NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { MAX_BASKETS_PER_ACT } from '@nexus/factory-domain/production/baskets/moves'
import { givenBasketsOf, HAND_REFUSALS, orderSteps } from '@nexus/factory-domain/production/dispatch/hand'
import { PRODUCTION_DISPATCH_MANAGE } from '@nexus/factory-domain/production/dispatch/permissions'
import { command, type CommandCaller } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { basketPlacesOf } from '../baskets/board-store'
import { prefetchTrack } from '../history/track'
import type { Reader } from '../scans/store'
import { contextOf, knownSite, refuse, type DispatchContext } from './access'
import { givesToday, todayAt } from './gives'
import { heldBack } from './held-back'
import { giveSteps } from './order-give'
import { ownTeamChecks } from './own-team'
import { workerOf, type Reader as DispatchReader } from './store'
import { bundleFlows } from './world'

/**
 * Baskets given to one person in ONE press (office and team leader; production.dispatch.manage):
 *
 *   POST /production/dispatch/give   { workerId, bundleIds 1..50, overrideReason?, note?, override? }
 *        the baskets named, whatever step they stand at and whatever work order they are of: each is given at the step it stands at,
 *        through the give itself (./assignments.ts), all in ONE command with ONE history group. The answer is a whole order's
 *        (./order-give.ts), so the one Undo is the same: POST /production/dispatch/give-groups/:groupId/undo.
 *
 * Left out, and said by the answer: ready to ship, the person's today already, reported at the step it stands at. Nothing left to give
 * refuses (NOTHING_TO_GIVE). The checks are the give's own: a skill, someone's running work paused for them, and on the floor another team's
 * basket or person. A give of single baskets (POST …/assignments) takes one step of one work order; this one takes them all.
 */

export interface GiveManyBody {
  readonly workerId: string
  readonly bundleIds: readonly string[]
  readonly overrideReason?: string | undefined
  readonly note?: string | undefined
  readonly override?: OverrideInput | undefined
}

/** Where each basket named stands, and what of it can be given to this person now; or the refusal. */
async function toGiveOf(caller: CommandCaller, context: DispatchContext, input: { readonly bundleIds: readonly string[]; readonly workerId: string; readonly siteId: string; readonly now: Date }) {
  const wanted = [...new Set(input.bundleIds)]
  const { placed, doneHere, rows } = await caller.withClient(async (db: Reader) => {
    const bundles = await db.bundle.findMany({ where: { id: { in: wanted }, status: 'ACTIVE' }, select: { id: true, siteId: true, workOrderId: true } })
    // A basket of another site, or one this session cannot see: the same answer as an unknown one.
    if (bundles.length !== wanted.length || bundles.some((bundle) => bundle.siteId !== input.siteId)) throw new NotFoundError('Basket not found.')
    const places = await basketPlacesOf(db, wanted)
    const flows = await bundleFlows(db as unknown as DispatchReader, [...new Set(bundles.map((bundle) => bundle.workOrderId))])
    const all = wanted.map((bundleId) => ({ bundleId, workOrderId: bundles.find((bundle) => bundle.id === bundleId)!.workOrderId, operationId: places.get(bundleId)?.operationId ?? null }))
    const done = all.filter((basket) => basket.operationId !== null && flows.reported(basket.bundleId, basket.operationId)).map((basket) => basket.bundleId)
    return { placed: all, doneHere: done, rows: await givesToday(db, input.siteId, await todayAt(db, input.siteId, input.now), input.workerId) }
  })
  const open = placed.filter((basket) => !doneHere.includes(basket.bundleId))
  const plan = orderSteps(open, givenBasketsOf(rows, input.workerId, open))
  if (plan.steps.size === 0) refuse(HAND_REFUSALS.NOTHING_TO_GIVE)
  const toGive = [...plan.steps.values()].flat()
  const teamChecks = await ownTeamChecks(caller, context, { bundleIds: toGive, personId: input.workerId })
  const track = await prefetchTrack(caller, { workOrderIds: [...new Set(placed.filter((basket) => toGive.includes(basket.bundleId)).map((basket) => basket.workOrderId))], bundleIds: toGive })
  return { plan, teamChecks, track, doneHere }
}

/** POST /production/dispatch/give (see the file's head). */
export async function giveBaskets(caller: CommandCaller, body: GiveManyBody, idempotencyKey?: string) {
  const context = contextOf(caller)
  if (new Set(body.bundleIds).size > MAX_BASKETS_PER_ACT) throw new ValidationError(`At most ${MAX_BASKETS_PER_ACT} baskets at once.`, [{ path: 'body/bundleIds', message: `At most ${MAX_BASKETS_PER_ACT} baskets at once.` }])
  const worker = await caller.withClient((db: Reader) => workerOf(db, body.workerId))
  if (!worker || (context.audience === 'floor' && worker.siteId !== context.siteId)) throw new NotFoundError('Worker not found.')
  const site = await knownSite(caller, context, worker.siteId, PRODUCTION_DISPATCH_MANAGE)
  const now = serverClock.now()
  // Read before the command, said inside it (./held-back.ts): a repeat after a lost answer finds every basket given already, by itself.
  const held = await heldBack(() => toGiveOf(caller, context, { bundleIds: body.bundleIds, workerId: worker.id, siteId: site.id, now }))
  const groupId = newId()
  const { result } = await command(caller, { name: 'production.giveBaskets', idempotencyKey, input: body }, async (tools) => {
    const { plan, teamChecks, track, doneHere } = held()
    const gives = await giveSteps(tools, { context, site, workerId: worker.id, body, steps: plan.steps, teamChecks, track, groupId })
    return { groupId, gives, ready: [...plan.ready], already: [...plan.theirs], doneHere }
  })
  return result
}
