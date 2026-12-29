import { cleanBody, MAX_BODY_LENGTH } from './rules'

/**
 * "They wrote a mail…": the factory's own mailbox is never read by the app, so what a customer or a supplier writes there is brought in by a person: they
 * paste its words, or drop its file (apps/factory-api platform/threads/brought-mail). It stands in the conversation as the words of the contact who wrote
 * it, at the time of the mail, and says for good who of us put it in.
 *
 *   never a yes      it is a message and nothing else: it confirms no order, says yes to no price and no design. Whoever brings it could have changed a word.
 *   whose            the person who wrote it is a contact of the conversation's own customer; a mail of another customer's contact is refused, and nobody is
 *                    told whose it is; our own mail is refused too (one that somebody forwarded to us counts as the mail inside it)
 *   the wall         words that name another customer, and a file that lies here for somebody else, ask a person first; another customer's own file is never taken
 *   once             the same mail in the same conversation is not put in twice
 */

export const BROUGHT_MAIL_REFUSALS = ['NOT_A_MAIL', 'OUTLOOK_FILE', 'TOO_BIG', 'EMPTY', 'OTHER_PARTY', 'OURS', 'NO_CONTACT', 'NOT_THIS_CONTACT', 'ALREADY_HERE', 'NAMES_OTHER_CUSTOMER', 'SAME_FILE', 'OTHER_FILE', 'FUTURE', 'TOO_OLD'] as const
export type BroughtMailRefusal = (typeof BROUGHT_MAIL_REFUSALS)[number]

/** What only asks: a person looks, and says "It is the right mail". */
export const BROUGHT_MAIL_ASKS = ['NAMES_OTHER_CUSTOMER', 'SAME_FILE'] as const satisfies readonly BroughtMailRefusal[]
export type BroughtMailAsk = (typeof BROUGHT_MAIL_ASKS)[number]

export const BROUGHT_MAIL_WORDS: Readonly<Record<BroughtMailRefusal, { readonly en: string; readonly it: string }>> = Object.freeze({
  NOT_A_MAIL: { en: 'This file is not a mail. In Gmail: the three dots of the mail, then "Download message".', it: 'Questo file non è una mail. In Gmail: i tre puntini della mail, poi "Scarica messaggio".' },
  OUTLOOK_FILE: { en: 'A mail saved by Outlook (.msg) cannot be read here. Copy its words instead, and add its files one by one.', it: 'Una mail salvata da Outlook (.msg) qui non si può leggere. Copia le sue parole e aggiungi i suoi file uno per uno.' },
  TOO_BIG: { en: 'This mail is larger than 25 MB. Copy its words instead, and add its files one by one.', it: 'Questa mail supera i 25 MB. Copia le sue parole e aggiungi i suoi file uno per uno.' },
  EMPTY: { en: 'There are no words in it, and no file that can be kept.', it: 'Non contiene parole, né file che si possano conservare.' },
  OTHER_PARTY: { en: 'The person who wrote this mail belongs to another customer or supplier. It cannot stand here.', it: 'Chi ha scritto questa mail è di un altro cliente o fornitore. Qui non può stare.' },
  OURS: { en: 'This is a mail of ours. Only what they wrote is put in here.', it: 'Questa è una nostra mail. Qui si mette solo quello che hanno scritto loro.' },
  NO_CONTACT: { en: 'Say who of them wrote it.', it: 'Indica chi di loro l’ha scritta.' },
  NOT_THIS_CONTACT: { en: 'This person is not a contact of this customer or supplier any more. Choose who wrote it.', it: 'Questa persona non è più un contatto di questo cliente o fornitore. Scegli chi l’ha scritta.' },
  ALREADY_HERE: { en: 'This mail is in this chat already.', it: 'Questa mail è già in questa chat.' },
  NAMES_OTHER_CUSTOMER: { en: 'The words name another customer. Look if it is the right mail; then tick "It is the right mail".', it: 'Il testo nomina un altro cliente. Controlla se è la mail giusta; poi spunta "È la mail giusta".' },
  SAME_FILE: { en: 'One of its files is in the factory already, for somebody else. Look if it is the right mail; then tick "It is the right mail".', it: 'Uno dei suoi file è già in fabbrica, per qualcun altro. Controlla se è la mail giusta; poi spunta "È la mail giusta".' },
  OTHER_FILE: { en: 'One of its files belongs to another customer, so the mail cannot stand here. If the words are right, copy only them.', it: 'Uno dei suoi file è di un altro cliente, quindi la mail qui non può stare. Se il testo è giusto, copia solo quello.' },
  FUTURE: { en: 'The time of the mail is later than now.', it: 'L’ora della mail è più avanti di adesso.' },
  TOO_OLD: { en: 'The mail is older than two years.', it: 'La mail ha più di due anni.' },
})

/** The largest file of a mail (as any other file: 25 MB). */
export const BROUGHT_MAIL_MAX_BYTES = 25 * 1_048_576
const MINUTE = 60_000
const TWO_YEARS = 731 * 24 * 60 * MINUTE

/** Its time: not later than now (five minutes for two clocks), not older than two years. */
export function broughtTimeProblem(at: Date, now: Date): 'FUTURE' | 'TOO_OLD' | null {
  if (Number.isNaN(at.getTime()) || at.getTime() > now.getTime() + 5 * MINUTE) return 'FUTURE'
  return at.getTime() < now.getTime() - TWO_YEARS ? 'TOO_OLD' : null
}

/** An answer ("Re:", "R:", "AW:"…) says nothing new with its subject: only the first mail of a talk does. */
const ANSWERS = /^\s*(?:re|r|rif|aw|sv|antw|fwd?|i|wg|tr)\s*(?:\[\d+\])?\s*:/i

function wholeOf(mail: { readonly subject?: string | null; readonly text: string }): string {
  const text = cleanBody(mail.text)
  const subject = mail.subject?.replace(/\s+/g, ' ').trim() ?? ''
  const own = subject !== '' && !ANSWERS.test(subject) && !text.toLowerCase().startsWith(subject.toLowerCase()) ? subject : ''
  return [own, text].filter((part) => part !== '').join('\n\n')
}

/** Its words as the message holds them: the subject first where it says something of its own, then the text; one that is too long ends with "…". */
export function broughtBodyOf(mail: { readonly subject?: string | null; readonly text: string }): string {
  const whole = wholeOf(mail)
  return whole.length > MAX_BODY_LENGTH ? `${whole.slice(0, MAX_BODY_LENGTH - 2).trimEnd()}\n…` : whole
}

/** It is longer than a message may be: its end is left out (said before the press). */
export const isCut = (mail: { readonly subject?: string | null; readonly text: string }): boolean => wholeOf(mail).length > MAX_BODY_LENGTH
