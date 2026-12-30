import type { BothWords } from '../../core/errors'
import type { CheckResult } from '../../core/overrides'

/**
 * A product may want a choice before anybody makes it ("Lining: at least 1"). When an order is made from a request, the Confirm asks it at the line itself:
 * the office picks, the app never guesses, and nobody passes it. The leather of the line is no such question: it was picked with the line.
 */
export const OPTION_NOT_PICKED = 'OPTION_NOT_PICKED'

/** What the window draws: the customer's line, what is chosen, and from what. */
export interface OptionQuestion {
  readonly lineId: string
  readonly seq: number
  readonly groupId: string
  readonly group: BothWords
  /** How many it wants. */
  readonly atLeast: number
  readonly values: readonly { readonly id: string; readonly name: BothWords }[]
}
/** What was picked for it. */
export interface OptionPick {
  readonly lineId: string
  readonly groupId: string
  readonly valueIds: readonly string[]
}

const sentence = (question: OptionQuestion, locale: 'it' | 'en'): string => {
  const few = question.atLeast === 1
  return locale === 'it' ? `Riga ${question.seq}: scegli ${few ? 'uno' : `almeno ${question.atLeast}`} di “${question.group.it}”.` : `Line ${question.seq}: choose ${few ? 'one' : `at least ${question.atLeast}`} of “${question.group.en}”.`
}

/** The stop of an order whose products still want a choice; null: none does. */
export function optionToPickCheck(questions: readonly OptionQuestion[]): CheckResult | null {
  if (questions.length === 0) return null
  const said = { en: questions.map((question) => sentence(question, 'en')).join(' '), it: questions.map((question) => sentence(question, 'it')).join(' ') }
  return { code: OPTION_NOT_PICKED, words: said.en, said, overridable: false }
}
