import type { FloorSyncKind } from '@nexus/factory-domain/floor-sync/kinds'
import { newIdempotencyKey } from '../../lib/api/client'
import type { SentNote } from '../me/sent-log'
import type { QueueItem } from './model'
import type { FloorQueue } from './queue'

/**
 * One floor action, online first (B-W2b-77; the gaps B-W2b-67 and -69 left). A screen that wants the office's answer at once
 * tries the route; only a network failure keeps the action on the tablet. But a network failure says nothing of the office:
 * the request may have arrived and only its answer died on the way back. So the try and the queued retry are ONE action under
 * ONE client id: the office answers the retry `duplicate` with the record it holds (one clock-in, one Start, no ALREADY_RUNNING
 * on the strip), and records it if the try never arrived. A refusal is an answer: it is shown, never queued.
 */

/**
 * What a screen needs of the queue (owr-s5-20 step 14: `remember` keeps an action that went at once for Me's My record, on the device).
 * `getSnapshot` and `sync`: an act that must follow actions kept on the phone (`after`) sends them first; the app's queue has both.
 */
export type KeepsActions = Pick<FloorQueue, 'enqueue'> & Partial<Pick<FloorQueue, 'remember' | 'getSnapshot' | 'sync'>>

/** A try's answer: a value, or a problem of some kind (`offline`: the network failed, whatever became of the request). */
type Outcome = { readonly ok: true } | { readonly ok: false; readonly problem: { readonly kind: string } }

export type OnlineFirst<Answer> = { readonly kept: QueueItem; readonly answer: null } | { readonly kept: null; readonly answer: Answer }

export interface OnlineFirstAction<Answer> {
  readonly online: boolean
  /** How the action queues: the same action as the try. */
  readonly kind: FloorSyncKind
  readonly payload: Readonly<Record<string, unknown>>
  /** The try, under the action's client id. */
  readonly attempt: (clientEventId: string) => Promise<Answer>
  /**
   * owr-s5-24 step 7: what My record keeps beside the payload when it went at once (a help call's basket code and type code); never sent.
   * owr-s5-26 step 12: or what it keeps once the office answered (a move: the departments only when every basket moved).
   */
  readonly note?: SentNote | ((answer: Answer) => SentNote)
  /**
   * owr-s5-ov-c2a (C35): the action's client id when the screen made it (the phone's basket page keeps a refused Start or Done under
   * it, and the team leader's override sends that act again under the same id); absent: a new one.
   */
  readonly clientEventId?: string
  /**
   * The actions kept on the phone that this act must follow (a basket's Done follows what the phone kept for that basket: its quality
   * ticks, which the office checks the report against). Video build PR-4, 2026-12-20: a tick goes by the queue and "Passed" went online at
   * once, so a quick worker's Passed reached the office before the ticks and was refused CHECKLIST_OPEN. Now, online, they are sent first
   * and answered, then the try goes; one the office has still not answered (no network, the office out of reach) keeps this act on the
   * phone behind them, and the queue sends them in order. Absent: the try goes at once.
   */
  readonly after?: (item: QueueItem) => boolean
  /**
   * A call for help: also kept when the office answers that it is busy or that something failed there, and sent again under the same id.
   * Nobody presses twice for help because a server had a bad moment. Every other act shows such an answer (absent).
   */
  readonly keepsWhenBusy?: boolean
}

/** The office gave no answer to the act itself: the network failed, or (a call for help) it is busy or failed. */
const unanswered = (kind: string, keepsWhenBusy: boolean | undefined): boolean => kind === 'offline' || (keepsWhenBusy === true && (kind === 'unavailable' || kind === 'rateLimited'))

/**
 * True when nothing the act follows waits on the phone unanswered — after one send of the queue when something did. An action the office
 * answered "waiting" (another person's: its refusal says so) was answered: it holds nothing. A queue that cannot send holds nothing.
 */
export async function followed(queue: KeepsActions, after: ((item: QueueItem) => boolean) | undefined): Promise<boolean> {
  if (!after || !queue.getSnapshot || !queue.sync) return true
  const unanswered = (items: readonly QueueItem[]) => items.some((item) => item.state === 'waiting' && item.refusal === null && after(item))
  if (!unanswered(queue.getSnapshot().items)) return true
  await queue.sync().catch(() => undefined)
  return !unanswered(queue.getSnapshot().items)
}

/** The office's answer to the try, or the item kept on the tablet under the same id. */
export async function onlineFirst<Answer extends Outcome>(queue: KeepsActions, action: OnlineFirstAction<Answer>): Promise<OnlineFirst<Answer>> {
  const clientEventId = action.clientEventId ?? newIdempotencyKey()
  if (action.online && (await followed(queue, action.after))) {
    const answer = await action.attempt(clientEventId)
    // owr-s5-20 step 14 (look F6): an action the office took at once stays in this person's My record on this device ("✓✓ At the office").
    if (answer.ok) queue.remember?.(action.kind, action.payload, clientEventId, typeof action.note === 'function' ? action.note(answer) : action.note)
    if (answer.ok || !unanswered(answer.problem.kind, action.keepsWhenBusy)) return { kept: null, answer }
  }
  return { kept: await queue.enqueue(action.kind, action.payload, clientEventId), answer: null }
}
