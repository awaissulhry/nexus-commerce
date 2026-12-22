import { partnerLocaleOf } from '../partner/rules'

/**
 * A customer asks for the factory's designer from a portal thread. Pure: apps/factory-api's platform/threads/partner/designer-ask.ts applies
 * these rules (the designer's wall: ./contact.ts).
 *
 *   before the post   the record is of a type the customer writes on; else a 409 in the portal's words and NOTHING is posted (the box
 *                     keeps the text)
 *   the ask           the customer's message is posted as always; then ONE system command writes an office-only INTERNAL NOTE
 *                     "<customer> asks for help with the graphics" that mentions the office people who act on its orders — and the named
 *                     designer, only where the office lets them write to the customer. It never repeats the customer's words: the
 *                     message stands beside it, for who reads those (a designer on the order reads the office's notes); its own shape
 *                     (DESIGNER_ASK_NOTE: a SYSTEM internal note written in the app — the threads guard's only channel for a note —
 *                     whose author is "<customer> (portal)", which nothing else writes) lets the bell say "<customer> asks for help
 *                     with the graphics of <record>" without the note's words
 *   the answer        "We asked <name>." only for a designer the customer may know; else "Our team reads it and asks our designer."
 *   the cap           one ask per message (a flag of the post); at most DESIGNER_ASKS_PER_DAY asks per customer in 24 hours: the
 *                     next message is posted WITHOUT the ask, and the answer says so
 * The customer never sees the note, who read it, or when (no "seen by"; Statuto art. 4).
 */

/** The records a customer writes on whose thread may ask the factory designer (a draft order included). */
export const DESIGNER_ASK_RECORD_TYPES = ['PortalOrderRequest', 'SalesOrder', 'Inquiry', 'SampleRound', 'Project', 'Party', 'ReturnAuthorisation', 'Complaint'] as const
export type DesignerAskRecordType = (typeof DESIGNER_ASK_RECORD_TYPES)[number]
export const mayAskOn = (recordType: string): boolean => (DESIGNER_ASK_RECORD_TYPES as readonly string[]).includes(recordType)

/** At most this many asks per customer within 24 hours (the abuse brake; review F4 says it may be cut). */
export const DESIGNER_ASKS_PER_DAY = 20
export const DESIGNER_ASK_WINDOW_MS = 24 * 60 * 60_000

/** The author's name of the note: the customer, through its portal. */
export const designerAskAuthor = (customer: string): string => `${customer} (portal)`

/** The note's own shape: an office-only SYSTEM note written in the app (the threads guard's channel for every note), by "<customer> (portal)". */
export const DESIGNER_ASK_NOTE = Object.freeze({ direction: 'INTERNAL_NOTE', channel: 'APP', authorKind: 'SYSTEM' } as const)
/** Whether a message is the note of a customer's ask (its customer's name as the thread's party has it now). */
export const isDesignerAskNote = (message: { readonly direction: string; readonly authorKind: string; readonly authorName: string | null }, customer: string): boolean =>
  message.direction === DESIGNER_ASK_NOTE.direction && message.authorKind === DESIGNER_ASK_NOTE.authorKind && message.authorName === designerAskAuthor(customer)

/** The office-only note, in both of the office's languages (as the other system lines: "it · en"). */
export const designerAskNote = (customer: string): string => `${customer} chiede aiuto con la grafica · asks for help with the graphics`

export const DESIGNER_ASK_REFUSALS = ['NOT_HERE'] as const
export type DesignerAskRefusal = (typeof DESIGNER_ASK_REFUSALS)[number]

/** The portal's words ("voi"); {name} the factory designer's display name. Never naming another customer. */
export const DESIGNER_ASK_WORDS = Object.freeze({
  NOT_HERE: { it: 'Qui il designer della fabbrica non si può chiedere: il messaggio arriva al nostro team.', en: 'The factory designer cannot be asked here: your message reaches our team.' },
  TO_OFFICE: { it: 'Messaggio inviato. Il nostro team lo legge e chiede al designer.', en: 'Message sent. Our team reads it and asks our designer.' },
  ASKED: { it: 'Abbiamo chiesto a {name}.', en: 'We asked {name}.' },
  CAPPED: {
    it: `Messaggio inviato. Oggi avete già chiesto ${DESIGNER_ASKS_PER_DAY} volte al designer della fabbrica: questo messaggio arriva al nostro team.`,
    en: `Message sent. You asked the factory designer ${DESIGNER_ASKS_PER_DAY} times today already: this message reaches our team.`,
  },
} satisfies Record<string, { readonly it: string; readonly en: string }>)
export type DesignerAskWord = keyof typeof DESIGNER_ASK_WORDS

/** A word in the person's language, with the designer's name in it. */
export function designerAskWords(word: DesignerAskWord, locale: string | null | undefined, name = ''): string {
  return DESIGNER_ASK_WORDS[word][partnerLocaleOf(locale)].replaceAll('{name}', name)
}
