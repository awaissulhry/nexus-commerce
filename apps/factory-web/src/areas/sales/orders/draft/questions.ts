import { OVERRIDE_REASON, type OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { SizePick } from '@nexus/factory-domain/sales/other-products/planned-sizes'
import type { OptionPick } from '@nexus/factory-domain/sales/portal-ordering/option-picks'
import type { Locale } from '../../../../lib/i18n/locales'
import type { Translate } from '../../../../lib/i18n/messages'
import { warningWordsIn } from '../../../../lib/window-shell/override'
import type { ChoiceAsked, ConfirmLook, Question, SizeAsked } from './look-api'

/**
 * What the Confirm window asks before the press, pure. The server's look says the questions; here: which are answered, what the press sends for
 * them, and their words. A size in words is picked at its line; every other stop has its tick (a normal thing needs no reason); only a stop that
 * is somebody's decision (a blocked customer, a hold, a minimum) asks for words. A price that is missing is said, never asked.
 */
export type Pick = SizePick['pick']
export interface ConfirmAnswers {
  /** By `sizeKey`. */
  readonly picks: Readonly<Record<string, Pick>>
  /** The values picked where a product wants a choice first, by `choiceKey`. */
  readonly chosen?: Readonly<Record<string, readonly string[]>>
  readonly ticks: Readonly<Record<string, boolean>>
  /** The words for the stops that need some. */
  readonly words: string
  /** The customer's own order number, typed at its question. */
  readonly number: string
}
export const PO_NUMBER = 'PO_NUMBER_REQUIRED'
/** Pressing "Confirm the order" IS the yes to an order of made-to-measure pieces: its tick is on, and may be taken off for a quote. */
export const NO_ANSWERS: ConfirmAnswers = Object.freeze({ picks: {}, ticks: { MTM_AS_ORDER: true }, words: '', number: '' })

/**
 * Stops that are only good to know: the person picked that very product, which is the yes. Said, never asked; the press passes them, and the
 * history keeps it with the person's name.
 */
export const JUST_SAID: ReadonlySet<string> = new Set(['STYLE_NOT_SOLD'])
const justSaid = (question: Question): boolean => JUST_SAID.has(question.code) && question.answer === 'TICK'
/**
 * What the window says about the price before the press: each line's price with where it comes from (equal lines once), whether the customer read
 * none yet, and the deposit. A line without a price is said by its own note. Null: nothing to say.
 */
export interface PriceSaid {
  readonly rows: readonly { readonly seqs: readonly number[]; readonly from: 'AGREED' | 'OFFER' | 'LIST' | 'HAND'; readonly price: string | null }[]
  readonly unread: boolean
  readonly deposit: number | null
  readonly currency: string
  /** A private customer: the prices of the order stand with their VAT. */
  readonly withVat?: true
}
export function priceSaidOf(look: ConfirmLook | null): PriceSaid | null {
  const prices = look?.prices
  if (!prices) return null
  const rows: { seqs: number[]; from: 'AGREED' | 'OFFER' | 'LIST' | 'HAND'; price: string | null }[] = []
  for (const line of prices.lines) {
    if (line.from === 'NONE' || line.from === 'COLOUR') continue
    const { from } = line
    const price = line.price ?? null
    const same = rows.find((row) => row.from === from && row.price === price)
    if (!same) rows.push({ seqs: [line.seq], from, price })
    else if (!same.seqs.includes(line.seq)) same.seqs.push(line.seq)
  }
  return rows.length === 0 ? null : { rows, unread: prices.lines.some((line) => !line.seen), deposit: prices.depositAmount ?? null, currency: prices.currency, ...(look.vatOnTop ? { withVat: true as const } : {}) }
}

/** The lines that go elsewhere than the order, one entry a place. */
export function linesElsewhereOf(look: { readonly lineAddresses: ConfirmLook['lineAddresses'] } | null): { readonly seqs: readonly number[]; readonly words: string }[] {
  const out = new Map<string, number[]>()
  for (const { seq, words } of look?.lineAddresses ?? []) out.set(words, [...(out.get(words) ?? []), seq])
  return [...out].map(([words, seqs]) => ({ seqs, words }))
}

export const saidOnly = (look: ConfirmLook | null): Question[] => (look?.questions ?? []).filter(justSaid)

export const sizeKey = (asked: { readonly lineId: string; readonly words: string }): string => `${asked.lineId}|${asked.words.trim().toLowerCase()}`

/** The size questions the window draws: every one asked of this order so far (an answered one stays, with its pick), in line order. */
export function sizesShown(before: readonly SizeAsked[], look: ConfirmLook | null): SizeAsked[] {
  const all = new Map(before.map((asked) => [sizeKey(asked), asked]))
  for (const asked of look?.sizes ?? []) all.set(sizeKey(asked), asked)
  return [...all.values()].sort((a, b) => a.seq - b.seq || a.words.localeCompare(b.words))
}

export const choiceKey = (asked: { readonly lineId: string; readonly groupId: string }): string => `${asked.lineId}|${asked.groupId}`

/** A choice as the window holds it: `after` are the ones of its line that were picked when it was first asked (a warm lining wants a membrane). */
export type ChoiceShown = ChoiceAsked & { readonly after?: readonly string[] }
const chosenOf = (asked: ChoiceAsked, answers: ConfirmAnswers): readonly string[] => answers.chosen?.[choiceKey(asked)] ?? []
export const choiceMade = (asked: ChoiceAsked, answers: ConfirmAnswers): boolean => chosenOf(asked, answers).length >= asked.atLeast

/** The choices the window draws: what the server asks now, and what is picked already. One that is asked no more and was never picked goes away. */
export function choicesShown(before: readonly ChoiceShown[], look: ConfirmLook | null, answers: ConfirmAnswers): ChoiceShown[] {
  const asked = look?.choices ?? []
  const kept = before.filter((own) => choiceMade(own, answers) || asked.some((now) => choiceKey(now) === choiceKey(own)))
  const all = new Map<string, ChoiceShown>(kept.map((own) => [choiceKey(own), own]))
  for (const now of asked) {
    const after = all.has(choiceKey(now)) ? all.get(choiceKey(now))!.after : kept.filter((own) => own.lineId === now.lineId && choiceMade(own, answers)).map(choiceKey)
    all.set(choiceKey(now), { ...now, ...(after && after.length > 0 ? { after } : {}) })
  }
  return [...all.values()].sort((a, b) => a.seq - b.seq)
}

/**
 * A value pressed. One is wanted: another press takes its place. More: each press puts one in or takes it out. What was asked only after this one was
 * picked is asked anew: with another lining nobody may need that membrane.
 */
export function pressedChoice(asked: ChoiceAsked, answers: ConfirmAnswers, valueId: string, shown: readonly ChoiceShown[]): NonNullable<ConfirmAnswers['chosen']> {
  const key = choiceKey(asked)
  const now = chosenOf(asked, answers)
  const next = asked.atLeast === 1 ? [valueId] : now.includes(valueId) ? now.filter((id) => id !== valueId) : [...now, valueId]
  const later = new Set(shown.filter((other) => other.after?.includes(key)).map(choiceKey))
  return { ...Object.fromEntries(Object.entries(answers.chosen ?? {}).filter(([own]) => !later.has(own))), [key]: next }
}

const wordsReady = (words: string): boolean => words.trim().length >= OVERRIDE_REASON.min

/** The questions of the look that are the person's to answer. What a pick answered ("Comes later") is not asked a second time. */
export function questionsShown(look: ConfirmLook | null, answers: ConfirmAnswers, sizes: readonly SizeAsked[]): Question[] {
  const later = sizes.some((asked) => answers.picks[sizeKey(asked)] === 'LATER')
  return (look?.questions ?? []).filter((question) => !justSaid(question) && !(question.code === 'SIZES_TO_FOLLOW' && later && linesOf(question.words).every((seq) => sizes.some((asked) => asked.seq === seq && answers.picks[sizeKey(asked)] === 'LATER'))))
}

/** Whether a question has its yes. The only stop with words ticks itself once they are written. */
export function answered(question: Question, answers: ConfirmAnswers): boolean {
  if (question.answer === 'STOP') return false
  if (justSaid(question)) return true
  if (question.code === PO_NUMBER && answers.number.trim() !== '') return true
  if (question.answer === 'WORDS') return wordsReady(answers.words) && answers.ticks[question.code] !== false
  return answers.ticks[question.code] === true
}

/** How many things are still open; 0: the press may go. */
export const openCount = (sizes: readonly SizeAsked[], questions: readonly Question[], answers: ConfirmAnswers, choices: readonly ChoiceAsked[] = []): number =>
  sizes.filter((asked) => answers.picks[sizeKey(asked)] === undefined).length +
  choices.filter((asked) => !choiceMade(asked, answers)).length +
  questions.filter((question) => !answered(question, answers)).length

/** What the body says of the answers: the picks, the ticks and the words, the number, "the price comes later". */
export function answersBody(look: ConfirmLook | null, sizes: readonly SizeAsked[], answers: ConfirmAnswers, choices: readonly ChoiceAsked[] = []): { sizePicks?: SizePick[]; optionPicks?: OptionPick[]; override?: OverrideInput; priceLater?: true; customerRef?: string } {
  const sizePicks = sizes.flatMap((asked): SizePick[] => {
    const pick = answers.picks[sizeKey(asked)]
    return pick === undefined ? [] : [{ lineId: asked.lineId, words: asked.words, pick }]
  })
  const optionPicks = choices.filter((asked) => choiceMade(asked, answers)).map((asked): OptionPick => ({ lineId: asked.lineId, groupId: asked.groupId, valueIds: chosenOf(asked, answers) }))
  const number = answers.number.trim()
  const typedNumber = number !== '' && (look?.questions ?? []).some((question) => question.code === PO_NUMBER)
  const passed = (look?.questions ?? []).filter((question) => answered(question, answers) && !(question.code === PO_NUMBER && typedNumber))
  const ticked = passed.filter((question) => question.answer === 'TICK').map((question) => question.code)
  if (sizePicks.some((pick) => pick.pick === 'LATER') && !ticked.includes('SIZES_TO_FOLLOW')) ticked.push('SIZES_TO_FOLLOW')
  const worded = passed.filter((question) => question.answer === 'WORDS').map((question) => question.code)
  const codes = [...worded, ...ticked]
  return {
    ...(sizePicks.length > 0 ? { sizePicks } : {}),
    ...(optionPicks.length > 0 ? { optionPicks } : {}),
    ...(codes.length > 0 ? { override: { reason: worded.length > 0 ? answers.words.trim() : '', codes, ...(ticked.length > 0 ? { ticked } : {}) } } : {}),
    ...(look?.notes.some((note) => note.code === 'PRICE_LATER') ? { priceLater: true as const } : {}),
    ...(typedNumber ? { customerRef: number } : {}),
  }
}

/** The same for an offer: the sizes picked, and what was passed (a stop that only an order has is not met there). No order number and no "price later". */
export const offerAnswers = ({ sizePicks, override }: ReturnType<typeof answersBody>): { sizePicks?: SizePick[]; override?: OverrideInput } => ({
  ...(sizePicks ? { sizePicks } : {}),
  ...(override ? { override } : {}),
})

/** Stops that came only with the press (somebody changed something meanwhile): asked in the same window, beside the others. */
export const withLate = (look: ConfirmLook | null, late: readonly Question[]): ConfirmLook | null =>
  look === null || late.length === 0 ? look : { ...look, questions: [...look.questions, ...late.filter((question) => !look.questions.some((own) => own.code === question.code))] }

// ---- the words ---------------------------------------------------------------------------------------------------------------------------

/** The lines a stop names ("Lines 2, 5: …"). */
export const linesOf = (words: string): number[] => (/^Lines? (\d+(?:, \d+)*)/.exec(words)?.[1] ?? '').split(', ').filter(Boolean).map(Number)

const TITLED: ReadonlySet<string> = new Set([PO_NUMBER, 'SIZES_TO_FOLLOW', 'ADDRESS_LATER', 'INVOICE_ADDRESS_LATER', 'ADDRESSES_LATER', 'MTM_AS_ORDER', 'OWN_DESIGN_COMPLETED', 'STYLE_ARCHIVED', 'COLOURWAY_NOT_ACTIVE', 'SIZE_NOT_IN_RANGE', 'SIZE_NOT_OFFERED', 'SIZE_ON_LINE_ONLY', 'STYLE_NOT_SOLD', 'SIZES_NOT_TOTAL', 'SHIP_TO_ARCHIVED', 'PARTY_BLOCKED', 'PARTY_ARCHIVED', 'ACCOUNT_ON_HOLD', 'BELOW_MINIMUM'])
/** Those whose sentence the window has in both languages itself; the others say the server's own words under the title. */
const OWN_WORDS: ReadonlySet<string> = new Set([PO_NUMBER, 'SIZES_TO_FOLLOW', 'ADDRESS_LATER', 'INVOICE_ADDRESS_LATER', 'ADDRESSES_LATER', 'MTM_AS_ORDER', 'SHIP_TO_ARCHIVED', 'STYLE_NOT_SOLD', 'SIZES_NOT_TOTAL'])

/** A question as the window says it: a title in the reader's language, and one line under it. */
export function questionSaid(question: Question, answers: ConfirmAnswers, f: Translate, locale: Locale, customer: string | null): { readonly title: string | null; readonly words: string } {
  const named = linesOf(question.words)
  const params = { customer: customer ?? f('cf.q.thisCustomer'), lines: named.join(', '), count: named.length }
  const title = TITLED.has(question.code) ? f(`cf.q.${question.code}.title`, params) : null
  if (question.code === PO_NUMBER && answers.ticks[PO_NUMBER] === true && answers.number.trim() === '') return { title, words: f('cf.q.PO_NUMBER_REQUIRED.without') }
  return { title, words: OWN_WORDS.has(question.code) ? f(`cf.q.${question.code}.words`, params) : warningWordsIn(question, locale) }
}

/** The names of who does the missing thing: "Otto Owner", "Otto Owner or Ada Admin"; none: the words without a name. */
export const whoSaid = (who: readonly string[], f: Translate): string | null => (who.length === 0 ? null : who.length === 1 ? who[0]! : f('cf.or', { one: who[0]!, other: who[1]! }))
