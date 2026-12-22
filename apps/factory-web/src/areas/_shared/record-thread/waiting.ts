import { z } from 'zod'
import type { ApiClient } from '../../../lib/api/client'
import type { CardMessage } from '../../../lib/record-thread/card/model'
import { aboutOf, type ComposerDraft, type DraftLink } from '../../../lib/record-thread/composer/model'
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

/** The message a kept answer or correction is linked to, as this page has it. */
export interface LinkedMessage {
  readonly at: string
  readonly who: string | null
  readonly quote?: DraftLink['quote']
}

/**
 * What stands in the box again when the page that wrote it is gone (opened anew): the words, what they answer or correct, and what they are about. The
 * part of the order has no words of its own then: the box says its kind (empty words).
 */
export function draftOfTaken(taken: WaitingRead, linked: LinkedMessage | null): ComposerDraft {
  const linkedId = taken.correctsMessageId ?? taken.replyToMessageId
  const at = linked?.at ?? taken.at
  const link: DraftLink | undefined =
    linkedId === null || linkedId === undefined
      ? undefined
      : taken.correctsMessageId
        ? { kind: 'correct', messageId: linkedId, who: null, at, way: 'portal' }
        : { kind: 'reply', messageId: linkedId, who: linked?.who ?? null, at, audience: 'shared', ...(linked?.quote ? { quote: linked.quote } : {}) }
  const about = taken.about ? { ref: { kind: taken.about.kind, id: taken.about.id }, office: '', customer: '' } : undefined
  return { mode: 'portal', body: taken.body, forFloor: false, ...(link ? { link } : {}), ...(about ? { about: aboutOf(about) } : {}) }
}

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
