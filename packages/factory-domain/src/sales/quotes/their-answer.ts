import { inWords, type Issue } from '../../core/errors'
import { isBusinessDate, type BusinessDate } from '../../core/time'
import { linkQuoteState, type LinkQuoteFacts } from './acceptance'
import { termsKindOf } from './terms'

/**
 * The customer's answer to a sent offer, written down by the office: they said it on the phone or in person, they wrote it, or they signed the copy. It is
 * THEIR answer and not ours: it names who gave it, how, and on what day. A yes makes the order as the yes of their own link does, and it stays
 * (it is the proof of the contract): the way back is the order's own cancel. A no stays too: a new version opens the talk again.
 *
 * What counts as a yes. A business says it as it likes. A private person is bound only by what they wrote or signed (Codice del Consumo
 * art. 51 c.6), and a garment made to their measure takes a yes only with their word that it does not come back (art. 59(c)).
 */

export const ANSWER_WAYS = ['PHONE', 'IN_PERSON', 'MAIL', 'SIGNED'] as const
export type AnswerWay = (typeof ANSWER_WAYS)[number]

export const THEIR_ANSWERS = ['ACCEPTED', 'DECLINED'] as const
export type TheirAnswer = (typeof THEIR_ANSWERS)[number]

export const THEIR_ANSWER_LIMITS = Object.freeze({ name: 200, reason: 1000 })

/** A private person buys: by the VAT they are charged, or, where that does not tell (no tax details yet, a customer outside the EU), as they stand in our book. */
export const buysAsPerson = (input: { readonly taxMode: Parameters<typeof termsKindOf>[0]; readonly partyKind: 'ORGANISATION' | 'PERSON' }): boolean =>
  termsKindOf(input.taxMode) === 'CONSUMER' || ((input.taxMode === null || input.taxMode === 'EXTRA_EU') && input.partyKind === 'PERSON')

/** The ways this customer's answer may have come: a private person's yes is written or signed; a no counts however it is said. */
export const waysOf = (answer: TheirAnswer, person: boolean): readonly AnswerWay[] => (answer === 'ACCEPTED' && person ? ['MAIL', 'SIGNED'] : ANSWER_WAYS)

export interface TheirAnswerFacts extends LinkQuoteFacts {
  /** The day the version went out. */
  readonly sentOn: BusinessDate
  readonly person: boolean
}

export interface TheirAnswerInput {
  readonly answer: TheirAnswer
  readonly way: AnswerWay
  /** Who said it, as they gave their name. */
  readonly name: string
  /** The day they said it. */
  readonly on: BusinessDate
  readonly askedVersionId: string
  readonly noWithdrawalAccepted: boolean
  readonly reason: string | null
}

const dayWords = (day: BusinessDate): string => day.split('-').reverse().join('/')

/** Why this answer cannot be written down, or null. `state`: the offer itself takes no answer any more (a conflict); else what was typed. */
export function theirAnswerProblem(facts: TheirAnswerFacts, input: TheirAnswerInput): (Issue & { readonly state: boolean }) | null {
  const held = (path: string, en: string, it: string, state = false) => ({ path, ...inWords(en, it), state })
  if (input.askedVersionId !== facts.version.id) return held('body/versionId', 'The offer has another version now: read it again.', "L'offerta ha ora un'altra versione: rileggila.", true)
  if (!isBusinessDate(input.on)) return held('body/on', 'Write the day they answered.', 'Scrivi il giorno in cui ha risposto.')
  if (input.on > facts.today) return held('body/on', 'This day is still to come.', 'Questo giorno deve ancora venire.')
  if (input.on < facts.sentOn) return held('body/on', `The offer went out on ${dayWords(facts.sentOn)}: they cannot have answered before.`, `L'offerta è partita il ${dayWords(facts.sentOn)}: prima non può aver risposto.`)
  // The offer as it stood on the day of the answer: a yes on its last day counts, written down one day later too.
  const { state } = linkQuoteState({ ...facts, today: input.on })
  if (state === 'EXPIRED' && input.answer === 'ACCEPTED') {
    return held('body/on', `The offer ended on ${dayWords(facts.version.validUntil!)}: this yes came after it. Make a new version.`, `L'offerta valeva fino al ${dayWords(facts.version.validUntil!)}: questo sì è arrivato dopo. Crea una nuova versione.`)
  }
  if (state === 'REVISING') return held('body', 'A new version is being made: send it, then write down their answer.', 'Si sta preparando una nuova versione: inviala, poi registra la risposta.', true)
  if (state !== 'OPEN' && state !== 'EXPIRED') return held('body', 'This offer takes no answer any more: it was answered, replaced or withdrawn.', 'Questa offerta non aspetta più una risposta: è già arrivata, oppure è stata sostituita o annullata.', true)
  if (!waysOf(input.answer, facts.person).includes(input.way)) {
    return held('body/way', 'A private person is bound only by a yes in writing or signed. Ask them for an e-mail, or to sign the copy.', 'Un privato è vincolato solo da un sì scritto o firmato. Chiedigli una e-mail, o di firmare la copia.')
  }
  const name = input.name.trim()
  if (name === '' || name.length > THEIR_ANSWER_LIMITS.name) return held('body/name', 'Write who answered.', 'Scrivi chi ha risposto.')
  if (input.answer === 'ACCEPTED' && facts.version.noWithdrawal && !input.noWithdrawalAccepted) {
    return held('body/noWithdrawalAccepted', 'Made to measure for a private person: they must accept that it does not come back.', 'Su misura per un privato: deve accettare che il capo non si può restituire.')
  }
  if ((input.reason ?? '').length > THEIR_ANSWER_LIMITS.reason) return held('body/reason', `At most ${THEIR_ANSWER_LIMITS.reason} characters.`, `Al massimo ${THEIR_ANSWER_LIMITS.reason} caratteri.`)
  return null
}
