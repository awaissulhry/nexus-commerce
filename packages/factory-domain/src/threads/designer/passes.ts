import { officeFirstName } from '../chat/floor-chat'
import { twoLanguages } from '../two-languages'
import type { ContactStep, ContactWords } from './contact'

/**
 * What goes between a factory designer and a customer through the office (./contact.ts, THE rule; apps/factory-api threads/designer/passes).
 * Pure: which thing may be handed over at which step, and how it moves.
 *
 *   MESSAGE   words (and pictures) for the customer; at PASS alone: at NONE the designer asks first, at WRITE they write themselves
 *   DESIGN    a finished design: it waits at NONE and PASS; at WRITE it goes to the customer at once
 *   ASK       "may I write to the customer?"; at NONE and PASS, one at a time
 *   SHOWN     the customer's words the office passed on to the designer
 *
 *   WAITS → SENT (the office sent it, or allowed it) · DECLINED (it did not) · TAKEN_BACK (by the designer); back to WAITS: the undo of the
 *   office's press. A word passed on is SENT until the office takes it back.
 */
export const DESIGNER_PASS_KINDS = ['MESSAGE', 'DESIGN', 'ASK', 'SHOWN'] as const
export type DesignerPassKind = (typeof DESIGNER_PASS_KINDS)[number]
export const DESIGNER_PASS_STATES = ['WAITS', 'SENT', 'DECLINED', 'TAKEN_BACK'] as const
export type DesignerPassState = (typeof DESIGNER_PASS_STATES)[number]

/** What the customer reads beside the office person who sent it: whose work it is, never the name. */
export const FROM_DESIGNER_WORDS = Object.freeze({ en: 'from our designer', it: 'dal nostro designer' })

/** Whether a designer at this step may hand this over. */
export function mayHandOver(kind: DesignerPassKind, step: ContactStep): boolean {
  if (kind === 'MESSAGE') return step === 'PASS'
  if (kind === 'ASK' || kind === 'DESIGN') return step !== 'WRITE'
  return false
}

/** The office may take its own press back for this long (a message the customer has read by then stays said). */
export const PASS_UNDO_MS = 10 * 60_000

/** Whether the press on a thing may be taken back now. */
export const mayUndoPass = (pass: { readonly kind: DesignerPassKind; readonly state: DesignerPassState; readonly movedAt: Date | null }, now: Date): boolean => {
  if (pass.kind === 'SHOWN') return pass.state === 'SENT'
  if (pass.kind !== 'MESSAGE' && pass.kind !== 'ASK' && pass.kind !== 'DESIGN') return false
  const open = pass.state === 'DECLINED' || (pass.state === 'SENT' && pass.kind === 'MESSAGE')
  return open && pass.movedAt !== null && now.getTime() - pass.movedAt.getTime() <= PASS_UNDO_MS
}

/** The words of a refusal, for the office and the designer. They name no customer. */
export const PASS_WORDS = Object.freeze({
  CHANGED: { en: 'This was answered or taken back in the meantime. Read it again.', it: 'Nel frattempo è già stata data una risposta, o è stato ripreso. Rileggi.' },
  ASKED_ALREADY: { en: 'You asked already: the office answers you.', it: 'Hai già chiesto: l’ufficio ti risponde.' },
  WRITES_ALREADY: { en: 'You may write to the customer here: write in the chat.', it: 'Qui puoi già scrivere al cliente: scrivi nella chat.' },
  APPROVED_ALREADY: { en: 'The design is approved already: pick a last day, or no end.', it: 'La grafica è già approvata: scegli un ultimo giorno, o nessuna fine.' },
  NO_UNDO: { en: 'This can no longer be taken back.', it: 'Non si può più riprendere.' },
  NOT_A_DESIGNER: { en: 'This person is no factory designer for this customer: nothing to allow.', it: 'Questa persona non è un designer della fabbrica per questo cliente: non c’è nulla da permettere.' },
  NOT_A_CUSTOMER_WORD: { en: 'Only a word of the customer is passed on.', it: 'Si passa solo una parola del cliente.' },
} satisfies Record<string, ContactWords>)

/** The line the office reads when a designer who may write sent a design to the customer. */
export const designSentLine = (name: string): string => twoLanguages({ it: `${firstOf(name)} ha mandato la grafica al cliente`, en: `${firstOf(name)} sent the design to the customer` })

const firstOf = (name: string): string => officeFirstName(name) ?? name
const MONTHS = { it: ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'], en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] } as const
const dayIn = (day: string | null, locale: 'it' | 'en'): string => (day ? `${Number(day.slice(8, 10))} ${MONTHS[locale][Number(day.slice(5, 7)) - 1] ?? ''}` : '')

/**
 * The line the office and the designer read in the conversation when the contact changes: one short line for a pick, each reader in their own
 * language (../two-languages) — who did it (`by` null: it ended by itself, the design was approved), whose contact, what it is now, until when.
 */
export function contactLine(by: string | null, name: string, choice: { readonly step: ContactStep; readonly until: 'DESIGN_APPROVED' | 'DAY' | 'NO_END'; readonly untilDay: string | null }): string {
  const who = firstOf(name)
  if (by === null) return twoLanguages({ it: `Grafica approvata: ${who} non ha più contatto con il cliente`, en: `Design approved: ${who} has no contact with the customer now` })
  const from = firstOf(by)
  if (choice.step === 'NONE') return twoLanguages({ it: `${from}: ${who} non ha contatto con il cliente`, en: `${from}: ${who} has no contact with the customer` })
  const words = choice.step === 'PASS' ? { it: 'scrive, l’ufficio invia', en: 'writes, the office sends' } : { it: 'può scrivere al cliente', en: 'may write to the customer' }
  const until = choice.until === 'DESIGN_APPROVED' ? { it: ', fino all’approvazione', en: ', until the approval' } : choice.until === 'DAY' ? { it: `, fino al ${dayIn(choice.untilDay, 'it')}`, en: `, until ${dayIn(choice.untilDay, 'en')}` } : { it: '', en: '' }
  return twoLanguages({ it: `${from}: ${who} ${words.it}${until.it}`, en: `${from}: ${who} ${words.en}${until.en}` })
}
