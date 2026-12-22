import { z } from 'zod'
import type { ApiClient } from '../../../lib/api/client'
import type { CardMessage } from '../../../lib/record-thread/card/model'
import { cardOf, type CardSources } from '../../../lib/record-thread/model'
import { WAIT_REASON, waitingCardId } from '../../../lib/record-thread/waiting'
import type { RecordKey } from '../../../record-panels/api'
import { replyBodyOf, threadPath, waitingSchema, type ReplyBody, type WaitingRead } from './api'

/**
 * The reader's own messages for the customer in their ten seconds (the rules of both doors: lib/record-thread/waiting).
 */
export { useWaitingClock, waitingCardId, waitingIdOf, withWaiting } from '../../../lib/record-thread/waiting'

const answer = z.object({ waiting: waitingSchema })

/** One that waits, with the moment it goes by this screen's clock. */
export interface WaitingMessage extends WaitingRead {
  readonly until: number
}
export const waitingFrom = (read: WaitingRead, now: number = Date.now()): WaitingMessage => ({ ...read, until: now + read.inMs })

const enc = encodeURIComponent
/** POST …/replies/waiting: checked as a reply to the customer, then it waits. */
export const writeToCustomer = async (api: ApiClient, record: RecordKey, input: ReplyBody & { readonly remindInDays?: number }, idempotencyKey: string): Promise<WaitingMessage> => waitingFrom((await api.post(`${threadPath(record)}/replies/waiting`, { body: replyBodyOf(input), schema: answer, idempotencyKey })).waiting)
export const takeBackWaiting = async (api: ApiClient, id: string, idempotencyKey: string): Promise<WaitingRead> => (await api.post(`/threads/waiting/${enc(id)}/undo`, { body: {}, schema: answer, idempotencyKey })).waiting
export const sendWaiting = async (api: ApiClient, id: string): Promise<WaitingMessage> => waitingFrom((await api.post(`/threads/waiting/${enc(id)}/send`, { body: {}, schema: answer })).waiting)

/** Its card at the end of the chat: its words and files as the message will have them, and where it stands. */
export function waitingCard(item: WaitingMessage, me: { readonly id: string; readonly name: string }, sources: CardSources): CardMessage {
  const card = cardOf({ id: waitingCardId(item.id), direction: 'OUTBOUND', channel: 'PORTAL', author: { kind: 'USER', id: me.id, name: me.name }, authorHidden: false, forFloor: false, body: item.body, attachments: item.attachments, at: item.at }, sources)
  return { ...card, mine: true, outbox: item.state === 'FAILED' ? { state: 'failed', reason: WAIT_REASON[item.problem ?? 'OTHER'], back: true } : item.state === 'WAITS' ? { state: 'waiting', until: item.until } : { state: 'sending' } }
}
