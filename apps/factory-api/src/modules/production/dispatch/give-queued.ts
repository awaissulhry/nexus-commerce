import { bothOf, said } from '@nexus/factory-domain/core/errors'
import { OverrideNeededError } from '@nexus/factory-domain/core/overrides'
import { parseInstant } from '@nexus/factory-domain/core/time'
import { badEventRefusal, moduleRefusal } from '@nexus/factory-domain/floor-sync/rules'
import { SharedOutStoppedError } from '@nexus/factory-domain/production/dispatch/share-out'
import type { CommandCaller } from '../../../core/command'
import { serverClock } from '../../../core/time'
import type { Applied, QueuedEvent } from '../../../platform/floor-sync/kinds'
import { onlineTryOf } from '../baskets/online-try'
import { workDayNow } from '../baskets/work-day'
import { floorOf } from './access'
import { giveManyContract } from './contract'
import { giveBaskets } from './give-many'

/**
 * A share-out the team leader pressed with no network (floor-sync `production.dispatch.give`), through the one command every share-out goes
 * through (./give-many.ts), under the queue's key. What it answers names the history group: its one Undo.
 *
 *   of its day      a give is of today: one that arrives on a later day is not done (the baskets stand elsewhere by then). A night shift is
 *                   one day: pressed before midnight and sent after it, it is done
 *   all or nothing  somebody gave one of the baskets out meanwhile, or a person needs a yes with a reason: nothing is given, and the refusal
 *                   says which, so the leader shares out again
 *   the lost answer the try the office wrote answers the replay (baskets/online-try.ts)
 */
export async function applyShareOut(caller: CommandCaller, event: QueuedEvent, key: string): Promise<Applied> {
  const parsed = giveManyContract.body.safeParse(event.payload)
  if (!parsed.success) return { status: 'refused', refusal: badEventRefusal(parsed.error.issues[0]?.message ?? 'the payload is not valid.'), moduleRefusal: null }
  const tried = await onlineTryOf<{ readonly groupId: string }>(caller, 'production.giveBaskets', event.clientEventId)
  if (tried) return { status: 'duplicate', result: { type: 'GiveGroup', id: tried.groupId } }
  const pressedAt = event.occurredAt ? parseInstant(event.occurredAt) : null
  if (pressedAt) {
    const { start } = await workDayNow(caller, floorOf(caller), serverClock.now())
    if (pressedAt < start) return refused('GIVE_OF_ANOTHER_DAY', said('These baskets were shared out on another day: they are not given today.', 'Questi cesti sono stati distribuiti in un altro giorno: oggi non si danno.'))
  }
  try {
    const { groupId } = await giveBaskets(caller, parsed.data, key)
    return { status: 'accepted', result: { type: 'GiveGroup', id: groupId } }
  } catch (error) {
    if (error instanceof SharedOutStoppedError) return refused('SHARE_STOPPED', said(`Nothing was given. ${(error.issues ?? []).map((issue) => issue.message).join(' ')}`, `Non è stato dato nulla. ${(error.issues ?? []).map((issue) => issue.words?.it ?? bothOf(issue.message)?.it ?? issue.message).join(' ')}`))
    if (error instanceof OverrideNeededError) return refused('SHARE_ASKS', said(`Nothing was given. ${(error.issues ?? []).map((issue) => (issue.label ? `${issue.label}: ${issue.message}` : issue.message)).join(' ')}`, `Non è stato dato nulla. ${(error.issues ?? []).map((issue) => { const it = issue.words?.it ?? bothOf(issue.message)?.it ?? issue.message; return issue.label ? `${issue.label}: ${it}` : it }).join(' ')}`))
    throw error
  }
}

const refused = (code: string, message: string): Applied => ({ status: 'refused', refusal: moduleRefusal({ code, message, fix: 'Share out again.', final: true }), moduleRefusal: null })
