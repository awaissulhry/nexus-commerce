/** Messages — what a way out needs and answers. An adapter never throws and calls the wire at most once. */
import type { MessageRoute } from '@nexus/shared/messages'
import type { SendResult } from '../send-outcome.js'

export interface OutgoingMessage {
  id: string
  /** The number of the try. A try whose end nobody knows keeps its number when it is sent again: a mail can then never leave twice. */
  attempt: number
  body: string
  subject: string | null
  language: string
  orderId: string | null
  connectionId: string | null
  /** The order's number and market on the channel, and the number the buyer knows. */
  order: { number: string; forBuyer: string; marketplace: string | null } | null
  /** The masked Amazon address, the eBay name, the person's id at Meta, or the buyer's e-mail address. */
  to: string | null
  externalThreadId: string | null
  externalListingId: string | null
  /** Our approved sending address (Amazon), and where an answer should come back to. */
  sendingAddress: string | null
  readingAddress: string | null
  /** The newest incoming mail's own id, so that mail programs keep the thread together. */
  inReplyTo: string | null
  /** When the buyer wrote last; null = never. */
  lastInAt: Date | null
  /** Did a person press Send? False = Nexus sends it by itself (messages/automation): Meta takes such a one only inside 24 hours. */
  byPerson: boolean
  /** The files that go with it; their bytes stand in the private store (file-store.ts). */
  files: OutgoingFile[]
}
export interface OutgoingFile { name: string; mime: string; storageKey: string }
export interface ChannelAdapter { route: MessageRoute; send(message: OutgoingMessage): Promise<SendResult> }
export const failed = (errorCode: string, words: string): SendResult => ({ outcome: 'FAILED', errorCode, words })
export const unsure = (words: string): SendResult => ({ outcome: 'UNKNOWN', errorCode: 'NO_ANSWER', words })
