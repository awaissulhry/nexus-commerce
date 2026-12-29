/**
 * Messages — what a chat's own messages say about it: since when the buyer waits, the last words, whether something did not
 * go out. Pure: thread-store.ts reads the rows, asks this, and writes the answer on the chat.
 */
import { deadlineOf } from '@nexus/shared/message-clock'
import { firstWords } from './thread-rules.js'

export interface FactMessage {
  direction: string
  status: string
  via: string
  body: string
  bodyEn: string | null
  channelAt: Date | null
  sentAt: Date | null
  /** The last try to send it. */
  sendingAt: Date | null
  createdAt: Date
}
/** A notice of the channel inside a buyer's chat ("Return asked"): nobody waits for an answer to it. */
export const NOTICE = 'notice'
/** A draft whose words a person copied to send them on the channel's own page: they still have to say "I sent it". */
export const COPIED = 'COPIED'
/** An automatic message: it is no answer to what the buyer asked before. */
export const RULE = 'rule'

export const messageTime = (m: Pick<FactMessage, 'direction' | 'channelAt' | 'sentAt' | 'sendingAt' | 'createdAt'>): Date =>
  (m.direction === 'IN' ? m.channelAt : m.sentAt ?? m.sendingAt ?? m.channelAt) ?? m.createdAt

const max = (dates: (Date | null)[]): Date | null => dates.reduce<Date | null>((a, b) => (b && (!a || b > a) ? b : a), null)
const min = (dates: Date[]): Date | null => dates.reduce<Date | null>((a, b) => (!a || b < a ? b : a), null)

export interface ThreadFacts {
  firstInAt: Date | null
  lastInAt: Date | null
  lastOutAt: Date | null
  lastAt: Date | null
  lastWords: string | null
  lastWordsEn: string | null
  hasFailed: boolean
  answerSince: Date | null
  answerBy: Date | null
  clockKind: string | null
}

/** `messages` = the chat's messages that are not deleted, in any order. `doneAt` = when a person closed it; null = open. */
export function threadFacts(messages: readonly FactMessage[], thread: { channel: string; doneAt: Date | null; goals?: Partial<Record<string, number>> }): ThreadFacts {
  const incoming = messages.filter((m) => m.direction === 'IN' && m.via !== NOTICE).map(messageTime)
  const sent = messages.filter((m) => m.direction === 'OUT' && m.status === 'SENT')
  const lastOutAt = max(sent.map(messageTime))
  const answeredAt = max([thread.doneAt, ...sent.filter((m) => m.via !== RULE).map(messageTime)])
  const answerSince = min(incoming.filter((at) => !answeredAt || at > answeredAt))
  const firstInAt = min(incoming)
  const lastInAt = max(incoming)
  const spoken = messages.filter((m) => m.status !== 'DRAFT')
  const last = [...(spoken.length ? spoken : messages)].sort((a, b) => messageTime(b).getTime() - messageTime(a).getTime())[0]
  const deadline = deadlineOf({ channel: thread.channel, answerSince, firstInAt, lastInAt, goals: thread.goals })
  const settled = max([lastOutAt, thread.doneAt])
  return {
    firstInAt, lastInAt, lastOutAt, lastAt: last ? messageTime(last) : null, lastWords: firstWords(last?.body), lastWordsEn: firstWords(last?.bodyEn),
    hasFailed: messages.some((m) => m.direction === 'OUT' && (m.status === 'FAILED' || m.status === 'UNKNOWN') && (!settled || messageTime(m) > settled)),
    answerSince, answerBy: deadline?.answerBy ?? null, clockKind: deadline?.kind ?? null,
  }
}
