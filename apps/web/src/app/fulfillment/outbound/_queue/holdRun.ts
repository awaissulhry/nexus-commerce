/**
 * Outbound › Ship queue — "Hold" for the ticked orders, or for every matching one. These orders have no parcel yet, so each is held itself
 * (api order-wait.ts): a late one until a person releases it, the others until a time, at the latest 2 hours before their own ship-by. The
 * window is the one of Orders (`orders/_window/HoldWindow.tsx`), and `holdPlan` says before the press which go and which stay.
 *
 *   planOf(orders, now)     the plan of the window
 *   runHold(plan, press)    the calls, at most 200 orders each; an order whose parcel was made meanwhile is held through that parcel
 *   holdWords(run)          the toast: how many are on hold, how many stay, and why
 *   undoHold(ids)           the Undo: it releases what this press held, and nothing else
 */
import { holdOpen, holdUntil, releaseMany, type Held, type Many } from '../../../orders/_window/acts'
import { holdPlan, whyWords, type HoldPlan } from '../../../orders/_window/holdModel'
import { bulkChunks } from './bulkModel'
import { orders as count, type QueueOrder } from './queueModel'

export const planOf = (orders: readonly QueueOrder[], now: Date): HoldPlan =>
  holdPlan(orders.map((o) => ({ id: o.id, number: o.channelOrderId, channel: o.channel, shipBy: o.shipByDate, wait: o.wait ?? null })), now)
/** Amazon counts these as shipped late, hold or not. */
export const amazonLate = (plan: HoldPlan): number => plan.open.filter((o) => o.channel === 'AMAZON').length

export interface HoldRun {
  held: string[]
  /** Of the held ones: how many wait until Release. */
  open: number
  stay: HoldPlan['stay']
  /** Orders whose call did not come through, and why. */
  failed: number
  error: string | null
}
/** What the server says without a sentence of its own. */
const STAYS: Record<string, string> = { ALREADY_HELD: 'On hold already', NOT_FOUND: 'No longer in Nexus', NOT_OPEN: 'No longer open' }

export async function runHold(
  plan: HoldPlan, press: { reason: string; note: string; until: string | null },
  send: { open: typeof holdOpen; until: typeof holdUntil } = { open: holdOpen, until: holdUntil },
): Promise<HoldRun> {
  // The note stands with the reason: the next person reads both in the row, and nobody needs the right to write in the order.
  const reason = [press.reason, press.note].filter(Boolean).join(': ')
  const run: HoldRun = { held: [], open: 0, stay: [...plan.stay], failed: 0, error: null }
  const number = new Map([...plan.timed, ...plan.open].map((o) => [o.id, o.number]))
  const take = (ids: string[], answer: Held) => {
    if (answer.error !== null) { run.failed += ids.length; run.error ??= answer.error; return 0 }
    run.held.push(...answer.ids)
    run.stay.push(...answer.skipped.map((one) => ({ id: one.orderId, number: number.get(one.orderId) ?? one.orderId, why: one.detail ?? STAYS[one.reason] ?? 'It was refused' })))
    return answer.ids.length
  }
  for (const ids of bulkChunks(plan.open.map((o) => o.id))) run.open += take(ids, await send.open(ids, reason))
  for (const ids of bulkChunks(plan.timed.map((o) => o.id))) take(ids, await send.until(ids, reason, press.until))
  return run
}

export function holdWords({ held, open, stay, failed, error }: HoldRun): { tone: 'success' | 'warning'; words: string } {
  const n = held.length
  const them = n === 1 ? 'it' : 'them'
  const words = [
    n === 0 ? 'Nothing was put on hold.'
      : open === n ? `${count(n)} on hold until you release ${them}.`
        : open ? `${count(n)} on hold, ${open} of them until you release ${open === 1 ? 'it' : 'them'}.`
          : `${count(n)} on hold. ${n === 1 ? 'It ends by itself before the ship-by time.' : 'Each ends by itself before its ship-by time.'}`,
    stay.length ? `${count(stay.length)} ${stay.length === 1 ? 'stays as it was' : 'stay as they were'}. ${whyWords(stay)}` : '',
    failed ? `${count(failed)} not changed: ${error ?? 'Nexus did not answer.'}` : '',
  ].filter(Boolean).join(' ')
  return { tone: n > 0 && !stay.length && !failed ? 'success' : 'warning', words }
}

/** null = every one of them is released again; else what did not work. */
export async function undoHold(ids: readonly string[], release: (ids: readonly string[]) => Promise<Many> = releaseMany): Promise<string | null> {
  let done = 0
  let why: string | null = null
  for (const part of bulkChunks(ids)) {
    const answer = await release(part)
    done += answer.done
    why ??= answer.error ?? answer.not[0] ?? null
  }
  return done === ids.length ? null : `${ids.length - done} of ${ids.length} still on hold. ${why ?? 'Release them under On hold.'}`
}
