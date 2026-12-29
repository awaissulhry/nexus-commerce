/** Messages › mail — what a parser says about a mail (amazon.ts, etsy.ts, shop.ts). Data only: no parser does anything. */
import type { ReceivedMail } from './resend-read.js'
import type { MailPerson, Proof } from './sender-check.js'

export interface ParsedMail {
  channel: 'AMAZON' | 'ETSY' | 'SHOPIFY'
  /** BUYER a person wrote · SYSTEM a notice of the channel, an automatic mail · SPAM not from who it says. */
  kind: 'BUYER' | 'SYSTEM' | 'SPAM'
  body: string
  /** Who the chat is with: the same text = the same chat. It is hashed, never stored. */
  sender: string
  buyerName: string | null
  replyTo: string | null
  /** The channel's order number, from the channel's own words. */
  orderNumber: string | null
  /** Order numbers a buyer typed: only believed when the order is theirs. */
  namedOrders?: string[]
  marketplace: string | null
  externalThreadId?: string | null
  /** Lines Nexus puts beside the words ("did not understand fully"). */
  notes: string[]
  /** Amazon did not deliver an answer of ours: its words. Only from a proven mail. */
  refused?: string
}
export interface MailInput { mail: ReceivedMail; from: MailPerson; proof: Proof; plain: string; /** Our own addresses, in small letters. */ own: ReadonlySet<string> }

export const notUnderstood = (channel: string) => `Nexus did not understand this mail fully, so it shows all of it. Open it on ${channel}.`
export const NOT_CHECKED = 'Nexus could not check who really sent this mail. Look at it on the channel before you act on it.'
