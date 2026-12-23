import type { Words } from '../../sales/portal-ordering/rules'

/**
 * "Make one first": of an order that is not started, one piece is made, the customer says yes to it, and one press makes the rest. It speaks for
 * the lines of its own product in its own colour (sameThing): of ten suits made to measure one is made first and nine wait; the trousers of the
 * same order, and the red suit, do not wait for the yes to the black one, and that yes does not start them. Pure:
 * apps/factory-api modules/production/one-first reads the facts and writes, Production › Now shows it.
 *
 *   MAKING     the piece is on the floor; made (its basket is ready), it waits for the customer's answer
 *   SAID_YES   "Make the rest" is one press
 *   CHANGE     the customer wants something changed: the words say what
 *   TAKEN_BACK started by mistake, before anybody worked on it: its work order is cancelled
 *   REPLACED   another first piece of the line is made in its place: after a change, or because it was lost; it keeps the answer it had
 *
 * Making the rest without the yes is a warning a person may pass with a reason (REST_WITHOUT_YES), never a stop: by every door that starts work
 * ("Make the rest", "Print and start the work", a work order released by hand). A yes counts for the version of the piece they saw: when the
 * product was changed since, the same question comes with what is different (product/versions/changed; what only the factory sees takes no
 * yes away). A piece that was changed itself is the new version: who writes the yes says so (whichPieceWords).
 */
export const FIRST_PIECE_STATES = ['MAKING', 'SAID_YES', 'CHANGE', 'TAKEN_BACK', 'REPLACED'] as const
export type FirstPieceState = (typeof FIRST_PIECE_STATES)[number]
/** The states of a piece that is over: another one of its line may be made first. */
export const FIRST_PIECE_OVER = ['TAKEN_BACK', 'REPLACED'] as const satisfies readonly FirstPieceState[]
/** What the office writes: the customer's yes, a change they want, or no answer yet (an answer taken back). */
export const FIRST_ANSWERS = ['SAID_YES', 'CHANGE', 'MAKING'] as const satisfies readonly FirstPieceState[]
export type FirstAnswer = (typeof FIRST_ANSWERS)[number]
export const FIRST_NOTE_MAX = 500

/** The kit's code: the rest is made although the customer did not say yes to the first piece. */
export const REST_WITHOUT_YES = 'REST_WITHOUT_YES'
export const restWithoutYesWords = (state: FirstPieceState): Words =>
  state === 'CHANGE'
    ? { en: 'The customer wants something changed on the first piece: the rest is made as it is.', it: 'Il cliente vuole un cambio sul primo pezzo: il resto si fa com’è.' }
    : { en: 'The customer did not say yes to the first piece yet.', it: 'Il cliente non ha ancora detto di sì al primo pezzo.' }

/** Another first piece was made in place of the one they answered about, and it was taken back: no piece has their yes, and what they said stands. */
export const noPieceWithYesWords = (note: string | null): Words => ({
  en: `No first piece has the customer’s yes.${note ? ` They said: “${note}”` : ''}`,
  it: `Nessun primo pezzo ha il sì del cliente.${note ? ` Ha detto: “${note}”` : ''}`,
})

/** The print's line for what does not start with it: these pieces wait for the yes to their own first piece. */
export const FIRST_YES_WAITS = 'FIRST_YES_WAITS'
export const firstYesWaitsWords = (line: number, count: number): Words => ({
  en: `Line ${line}: ${count} ${count === 1 ? 'piece waits' : 'pieces wait'} for the customer’s yes to the first piece.`,
  it: `Riga ${line}: ${count} ${count === 1 ? 'pezzo aspetta' : 'pezzi aspettano'} il sì del cliente al primo pezzo.`,
})

/** The key of what one first piece speaks for: a product in a colour. */
export const sameThing = (line: { readonly styleId: string; readonly colourwayId: string }): string => `${line.styleId}|${line.colourwayId}`

export interface StartLine {
  readonly id: string
  /** Its product in its colour (sameThing). */
  readonly thing: string
  /** Something of it is still to start. */
  readonly open: boolean
}
/**
 * What one press starts of an order with a first piece. `waits`: the things whose first piece has no yes (or a yes to another version); `asked`: the
 * things whose first piece was made and whose rest is not started. `together`: lines on one prepared work order start together or not at all.
 *
 *   printed: false   everything that does not wait; when nothing else is left to start, what waits, with the question (`ask`)
 *   printed: true    the rest of the first pieces, and the lines that stayed without work when the others were started (`missed`: no size then,
 *                    or a line that came later); every other line was started with that print
 *   anyway: true     what waits too: a person wants it without the yes, and the press asks for the reason
 */
export function linesToStart(facts: { readonly lines: readonly StartLine[]; readonly waits: ReadonlySet<string>; readonly asked: ReadonlySet<string>; readonly missed?: ReadonlySet<string> | undefined; readonly together: readonly (readonly string[])[]; readonly printed: boolean; readonly anyway?: boolean | undefined }): { readonly starts: readonly string[]; readonly left: readonly string[]; readonly ask: readonly string[] } {
  const mine = facts.printed ? facts.lines.filter((line) => facts.asked.has(line.thing) || facts.missed?.has(line.id)) : facts.lines
  const waiting = new Set(mine.filter((line) => line.open && facts.waits.has(line.thing)).map((line) => line.id))
  for (let before = -1; before !== waiting.size; ) {
    before = waiting.size
    for (const group of facts.together) if (group.some((id) => waiting.has(id))) for (const id of group) waiting.add(id)
  }
  const free = mine.filter((line) => !waiting.has(line.id))
  if (!facts.anyway && free.some((line) => line.open)) return { starts: free.map((line) => line.id), left: [...waiting], ask: [] }
  return { starts: mine.map((line) => line.id), left: [], ask: [...waiting] }
}

/** The kit's code: an answer is written although the piece is not made yet (they said it from a picture). */
export const FIRST_NOT_MADE = 'FIRST_NOT_MADE'
export const FIRST_NOT_MADE_WORDS: Words = { en: 'The first piece is not made yet: the customer has not seen it.', it: 'Il primo pezzo non è ancora fatto: il cliente non l’ha visto.' }

/** The changes that the question names; the rest is a count. */
const YES_NAMES = 4

const listed = (changed: readonly Words[], locale: 'en' | 'it'): string => {
  const named = changed.slice(0, YES_NAMES)
  const more = changed.length - named.length
  return named.map((one) => one[locale]).join(', ') + (more > 0 ? (locale === 'en' ? ` and ${more} more` : ` e altri ${more}`) : '')
}

/** The kit's way of asking: the customer says yes, and the order takes another version than the piece was made to. */
export const WHICH_PIECE = 'WHICH_PIECE'
/** Is the piece that they saw changed too? Asked once, when the yes is written. */
export const whichPieceWords = (now: number, changed: readonly Words[]): Words => ({
  en: `The order takes version ${now} now. What is different: ${listed(changed, 'en')}. Is this piece changed too?`,
  it: `L’ordine ora prende la versione ${now}. Che cosa è diverso: ${listed(changed, 'it')}. È cambiato anche questo pezzo?`,
})

/** The yes was for another version: which, and what is different on it now. */
export function yesToAnotherVersionWords(said: number, now: number, changed: readonly Words[]): Words {
  return {
    en: `The customer said yes to version ${said}. This is version ${now}. What changed: ${listed(changed, 'en')}.`,
    it: `Il cliente ha detto di sì alla versione ${said}. Questa è la versione ${now}. Che cosa è cambiato: ${listed(changed, 'it')}.`,
  }
}
/** Where an order's first piece stands, for a list: it is made, it waits for the answer, the answer is there, or everything is started. */
export type FirstStep = 'MAKING' | 'WAITS' | 'YES' | 'CHANGE'
export function firstStepOf(piece: { readonly state: FirstPieceState; readonly ready: boolean; readonly restStarted: boolean } | null): FirstStep | null {
  if (!piece || piece.state === 'TAKEN_BACK' || piece.state === 'REPLACED' || piece.restStarted) return null
  if (piece.state === 'SAID_YES') return 'YES'
  if (piece.state === 'CHANGE') return 'CHANGE'
  return piece.ready ? 'WAITS' : 'MAKING'
}

export type FirstRefusal = 'NOT_CONFIRMED' | 'STARTED' | 'ONE_ALREADY' | 'NOTHING_OPEN' | 'ONLY_ONE'
export const FIRST_REFUSALS: Readonly<Record<FirstRefusal, Words>> = Object.freeze({
  NOT_CONFIRMED: { en: 'Confirm the order first: then one piece can be made.', it: 'Prima conferma l’ordine: poi si può fare un pezzo.' },
  STARTED: { en: 'The work of this order is started already: all its pieces are on their way.', it: 'Il lavoro di questo ordine è già iniziato: tutti i pezzi sono in corso.' },
  ONE_ALREADY: { en: 'One piece of this product in this colour is made first already.', it: 'Un pezzo di questo prodotto in questo colore si fa già per primo.' },
  NOTHING_OPEN: { en: 'No piece of this line and size is still to make.', it: 'Di questa riga e taglia non resta nessun pezzo da fare.' },
  ONLY_ONE: { en: 'Only one piece is left to make: print and start it.', it: 'Resta un solo pezzo da fare: stampa e inizia.' },
})

/** Why no piece can be made first, or null. `open`: the pieces still to make that it would speak for (sameThing); `openHere`: of the line and size asked. */
export function firstRefusal(facts: { readonly status: string; readonly startable: readonly string[]; readonly printed: boolean; readonly live: boolean; readonly open: number; readonly openHere: number }): FirstRefusal | null {
  if (facts.live) return 'ONE_ALREADY'
  if (facts.printed) return 'STARTED'
  if (!facts.startable.includes(facts.status)) return 'NOT_CONFIRMED'
  if (facts.openHere < 1) return 'NOTHING_OPEN'
  return facts.open < 2 ? 'ONLY_ONE' : null
}

/** What becomes of the piece that is there when another one is made first: it is not for the customer, or it counts as one of the order. */
export const OLD_PIECE = ['OUT', 'COUNTS'] as const
export type OldPiece = (typeof OLD_PIECE)[number]
/** Why the piece that is there counts as one of the order whatever the person says; null: it may be left out. */
export function mustCount(piece: { readonly packedOrShipped: boolean; readonly workOver: boolean }): 'WITH_CUSTOMER' | 'WORK_OVER' | null {
  return piece.packedOrShipped ? 'WITH_CUSTOMER' : piece.workOver ? 'WORK_OVER' : null
}
