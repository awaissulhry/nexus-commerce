import { inQuoteMarks } from '../core/quotes'
import type { BothWords } from '../core/take-back'
import type { RefusalCode } from './rules'

/**
 * The sentences the server says about a package, English and Italian. The Italian speaks to the customer ("voi"), who reads most of
 * them; the web has its own words for the states and buttons. A refusal is `refusal/<CODE>` (409): the web finds its words by the code.
 */

/** "Package 7", as the customer counts its own: never a number of the factory's. */
export const packageName = (seq: number | null): BothWords => (seq === null ? { en: 'Your package', it: 'Il vostro pacco' } : { en: `Package ${seq}`, it: `Pacco ${seq}` })

export const PACKAGE_REFUSALS = {
  CLOSED: { en: 'Packages are not open here yet.', it: 'I pacchi non sono ancora attivi qui.' },
  PREVIEW: { en: 'A preview of the portal sends nothing.', it: "Un'anteprima del portale non invia nulla." },
  NOT_FOUND: { en: 'Package not found.', it: 'Il pacco non si trova.' },
  /** The same words for an unknown piece and for one of another customer. */
  NOT_A_PIECE: { en: 'Not a piece of this customer.', it: 'Non è un pezzo di questo cliente.' },
  NOT_ENOUGH: { en: 'So many pieces are not free any more. Look again and pick from what is left.', it: 'Non ci sono più così tanti pezzi liberi. Guardate di nuovo e scegliete tra quelli rimasti.' },
  NOT_NOW: { en: 'The package went on meanwhile. Look at it again.', it: 'Nel frattempo il pacco è andato avanti. Guardatelo di nuovo.' },
  BEING_PACKED: { en: 'A first piece lies in a box already. Ask us to stop it.', it: 'Un primo pezzo è già in una scatola. Chiedeteci di fermarlo.' },
  NOTHING_LEFT: { en: 'Nothing would go: say no to the package instead.', it: 'Non partirebbe nulla: rispondete no al pacco.' },
  NOTHING_PICKED: { en: 'Nothing would go then. Take the package back instead.', it: 'Così non partirebbe nulla. Ritirate invece il pacco.' },
  NEEDS_THEIR_YES: { en: "This change needs the customer's yes: send it to them.", it: 'Questa modifica ha bisogno del sì del cliente: inviatela.' },
  NO_CHANGE: { en: 'Nothing is changed.', it: 'Non è cambiato nulla.' },
  NOT_READY: { en: 'A piece is not ready: say what happens with it.', it: 'Un pezzo non è pronto: dite che cosa farne.' },
  OTHER_KIND: { en: 'Only the same kind of piece can go instead: a jacket for a jacket.', it: 'Al suo posto può andare solo un pezzo dello stesso tipo: una giacca per una giacca.' },
  NOT_OFFERED: { en: 'The factory did not offer this answer.', it: 'La fabbrica non ha offerto questa risposta.' },
  DECLARED: { en: 'A courier label or a delivery note names these goods. Take that back first.', it: "Un'etichetta del corriere o un documento di trasporto nomina questa merce. Prima va annullato quello." },
  LEFT: { en: 'The courier has it: it can not come back.', it: 'Lo ha il corriere: non può tornare indietro.' },
  UNDO_LATE: { en: 'Too late to undo: something happened after it.', it: 'Troppo tardi per annullare: dopo è successo altro.' },
  PRICE_CHANGED: { en: 'The price of the transport changed meanwhile. Look at it and send again.', it: 'Nel frattempo il prezzo del trasporto è cambiato. Guardatelo e inviate di nuovo.' },
  NOT_THE_SAME: { en: 'This is not the same piece: propose it, the office asks.', it: 'Non è lo stesso pezzo: proponetelo, chiede l’ufficio.' },
  NOT_FOR_THIS_BOX: { en: 'This piece is not for this box.', it: 'Questo pezzo non è per questa scatola.' },
  /** A free word that holds the name of another customer. */
  OTHER_NAME: { en: 'Take the name out: it is not for this customer.', it: 'Togliete il nome: non è per questo cliente.' },
  /** Held once, and sent when the writer says so: the words are never repeated here. */
  NAMES_A_PRICE: { en: 'Your words name a price. People of the customer who do not see prices read them too. Send them anyway?', it: 'Le vostre parole indicano un prezzo. Le leggono anche persone del cliente che non vedono i prezzi. Inviarle comunque?' },
  /** Somebody answers the package at the very moment its goods leave. */
  ANSWERED_NOW: { en: 'Somebody works on the package of these goods at this moment. Try again.', it: 'Qualcuno sta lavorando in questo momento sul pacco di questa merce. Riprovate.' },
  PACKED_BY_OTHER: { en: 'Somebody else packs this box now.', it: 'Questa scatola la sta preparando qualcun altro.' },
  STOP_ONLY_PACKING: { en: 'You can take it back yourself: nothing is packed yet.', it: 'Potete ritirarlo voi stessi: non è ancora imballato nulla.' },
  LABEL_FILE: { en: 'Your label is a PDF or a picture of at most 10 MB.', it: "La vostra etichetta è un PDF o un'immagine di al massimo 10 MB." },
  /** Asked while the person still stands there: on the paper it would be found out at the box. */
  LABEL_UNREADABLE: { en: 'This label cannot be read. Save it again as a PDF or a picture, or ask the courier for a new one.', it: 'Questa etichetta non si può leggere. Va salvata di nuovo come PDF o immagine, oppure chiesta nuova al corriere.' },
  NO_SITE: { en: 'The app does not know where this piece is made.', it: 'L’app non sa dove è fatto questo pezzo.' },
} as const satisfies Record<string, BothWords>
export type PackageRefusal = keyof typeof PACKAGE_REFUSALS
export const packageRefusalPath = (code: PackageRefusal): string => `refusal/${code}`

/** The goods of a package leave while our change waits for the customer's yes: a stop one press passes (core/overrides). */
export const PACKAGE_CHANGE_WAITS = 'PACKAGE_CHANGE_WAITS'
export const changeWaitsWords = (seq: number | null): BothWords => ({
  en: `The customer has not answered our change of ${seq === null ? 'its package' : `package ${seq}`} yet. These goods go as you both agreed last: our change ends, and the customer is told.`,
  it: `Il cliente non ha ancora risposto alla nostra modifica del ${seq === null ? 'suo pacco' : `pacco ${seq}`}. Questa merce parte come concordato l'ultima volta: la nostra modifica finisce e il cliente viene avvisato.`,
})
const CHANGE_WAITS_SAID = /^The customer has not answered our change of (?:its package|package (\d+)) yet\./
/** The server says that stop in English: the same in the reader's language; null: not these words. */
export function changeWaitsIn(words: string, locale: 'it' | 'en'): string | null {
  const found = CHANGE_WAITS_SAID.exec(words.trim())
  return found ? changeWaitsWords(found[1] === undefined ? null : Number(found[1]))[locale] : null
}

/** The ready reasons of a no, as the customer reads them. */
export const REFUSAL_WORDS: Readonly<Record<RefusalCode, BothWords>> = Object.freeze({
  NOT_READY: { en: 'We can not make this day.', it: 'Non riusciamo per questo giorno.' },
  ADDRESS_NOT_CLEAR: { en: 'The address is not clear. Please write it again.', it: "L'indirizzo non è chiaro. Scrivetelo di nuovo, per favore." },
  NOT_PAID: { en: 'Please ask us about the payment.', it: 'Chiedeteci del pagamento, per favore.' },
  OTHER: { en: '', it: '' },
})

const dayWords = (day: unknown, locale: 'en' | 'it'): string | null => {
  const at = typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) ? new Date(`${day}T12:00:00.000Z`) : null
  return at && !Number.isNaN(at.getTime()) ? new Intl.DateTimeFormat(locale === 'it' ? 'it-IT' : 'en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' }).format(at) : null
}

/**
 * The parts a notice about a package adds, each empty when it is not known: `leaves` (params.leavesOn), `with` the courier
 * (params.carrier), `comes` (params.comesOn), `why` of a no (params.refusalWords, else the ready reason of params.refusalCode).
 */
export function packageNoticeWords(params: unknown, locale: 'en' | 'it'): { readonly leaves: string; readonly carrier: string; readonly comes: string; readonly why: string } {
  const values = params !== null && typeof params === 'object' ? (params as Record<string, unknown>) : {}
  const leaves = dayWords(values.leavesOn, locale)
  const comes = dayWords(values.comesOn, locale)
  const carrier = typeof values.carrier === 'string' ? values.carrier.trim() : ''
  const own = typeof values.refusalWords === 'string' ? values.refusalWords.trim() : ''
  // What we typed for them stands in quotation marks; a ready reason is said in the reader's language.
  const why = own ? inQuoteMarks(own, locale) : (typeof values.refusalCode === 'string' && Object.hasOwn(REFUSAL_WORDS, values.refusalCode) ? REFUSAL_WORDS[values.refusalCode as RefusalCode][locale] : '')
  return {
    leaves: leaves === null ? '' : locale === 'it' ? `. Parte il ${leaves}` : `. It leaves on ${leaves}`,
    carrier: carrier === '' ? '' : locale === 'it' ? ` con ${carrier}` : ` with ${carrier}`,
    comes: comes === null ? '' : locale === 'it' ? `. Arriva il ${comes}` : `. It comes on ${comes}`,
    why: why === '' ? '' : `: ${why}`,
  }
}

/** The yellow lines of the office's card: none stops the yes. */
export const PACKAGE_WARNINGS = ['NOT_PAID', 'OTHER_COUNTRY', 'ORDER_LATE', 'SEVERAL_BOXES', 'COURIER_NOT_ON_LIST', 'NO_TRANSPORT_PRICE', 'NO_LABEL_YET'] as const
export type PackageWarning = (typeof PACKAGE_WARNINGS)[number]

/**
 * Does a text name another customer? `names`: the names and codes of the others (3 letters or more). The text is compared word for word,
 * without capitals and accents: "Volta Riders" is found in "same as for volta riders", "BRA" is not found in "brand". The answer never
 * says which name it was.
 */
export function namesAnotherCustomer(text: string, names: readonly string[]): boolean {
  const plain = (value: string): string => ` ${value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `
  const words = plain(text)
  return names.some((name) => {
    const wanted = plain(name)
    return wanted.trim().length >= 3 && words.includes(wanted)
  })
}
