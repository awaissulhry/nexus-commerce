import { z } from 'zod'
import { countsAfter, type OkWord } from '@nexus/factory-domain/threads/chat/oks'
import type { ApiClient } from '../api/client'
import type { MessageOks } from './card/view/OkPills'

/** One tap under a message, at every door: what the server says of it, the press, and how the pill reads before the answer comes. */
export const oksSchema = z.object({ ok: z.number(), later: z.number(), mine: z.enum(['OK', 'LATER']).nullable(), who: z.array(z.string()).optional() })
const answer = z.object({ messageId: z.string(), oks: oksSchema })

export const sayOk = async (api: ApiClient, door: 'office' | 'portal', messageId: string, word: OkWord | null, idempotencyKey: string): Promise<MessageOks> =>
  (await api.post(`${door === 'portal' ? '/portal' : ''}/chat/messages/${encodeURIComponent(messageId)}/ok`, { body: { word }, schema: answer, idempotencyKey })).oks

/** The message list with this one's words changed; nobody said anything any more: none. */
export function withOksOf<T extends { readonly id: string; readonly oks?: MessageOks | undefined }>(messages: readonly T[], messageId: string, oks: MessageOks | null): T[] {
  return messages.map((message) => (message.id === messageId ? { ...message, oks: oks && oks.ok + oks.later > 0 ? oks : undefined } : message))
}
/** How it reads the moment the person taps. */
export const oksAfter = (now: MessageOks | null | undefined, word: OkWord | null): MessageOks => {
  const { who } = now ?? {}
  return { ...countsAfter(now ?? { ok: 0, later: 0, mine: null }, word), ...(who ? { who } : {}) }
}

/** The newest message, when somebody else wrote it and the reader has not said OK or Later: it offers "OK" by itself. */
export function offersOk<T extends { readonly id: string; readonly mine: boolean; readonly quiet: boolean; readonly oks?: MessageOks | null | undefined }>(messages: readonly T[]): string | null {
  const last = messages.filter((message) => !message.quiet).at(-1)
  return last && !last.mine && !last.oks?.mine ? last.id : null
}
