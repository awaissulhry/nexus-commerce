/**
 * EquationStrip's rules (ISR v2, the "why this number" line): parts joined by operators and a result —
 * "On hand 13 − reserved 3 − buffer 1 = 9 to sell" (boards S03, S03b, S03P `st-calc`). Framework-free.
 *
 * - A term is a value with its label ("On hand 13": label first, as the board draws it); the result reads value first
 *   ("= 9 to sell"). The first term's operator is not drawn (nothing stands before it).
 * - Values come written by the host (a number is shown as `String(n)`, a string as given: "€42.50", "3.8 a day").
 *   `null` is not known: "—" on screen, the `unknown` word for a screen reader (never a 0).
 * - The screen reader hears one sentence with the operators in words ("… minus reserved 3 … equals 9 to sell").
 */

export type EquationOp = '+' | '−' | '×' | '÷'
export type EquationTone = 'neutral' | 'muted' | 'success' | 'warning' | 'danger' | 'info'

export const EQUATION_TONES: readonly EquationTone[] = ['neutral', 'muted', 'success', 'warning', 'danger', 'info']

export type EquationValue = number | string | null

export interface EquationTerm {
  value: EquationValue
  label: string
  /** The operator before this term. Default `+`; ignored on the first term. */
  op?: EquationOp
  tone?: EquationTone
}

export interface EquationResult {
  value: EquationValue
  label: string
  tone?: EquationTone
}

export interface EquationWords {
  plus: string
  minus: string
  times: string
  divide: string
  equals: string
  unknown: string
}

export const OP_WORD: Readonly<Record<EquationOp, keyof EquationWords>> = { '+': 'plus', '−': 'minus', '×': 'times', '÷': 'divide' }

export const isEquationTone = (tone: unknown): tone is EquationTone => typeof tone === 'string' && (EQUATION_TONES as readonly string[]).includes(tone)

/** The value as drawn: a number as written, a string as given, not known as "—". */
export function equationValueText(value: EquationValue): string {
  if (value == null) return '—'
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '—'
  return value
}

const spoken = (value: EquationValue, words: EquationWords) => {
  const text = equationValueText(value)
  return text === '—' ? words.unknown : text
}

export interface EquationPart {
  /** The operator drawn before the term (null on the first). */
  op: EquationOp | null
  value: string
  label: string
  tone: EquationTone
}

/** What is drawn, in order: the terms with their operators. */
export function equationParts(terms: readonly EquationTerm[]): EquationPart[] {
  return terms.map((term, at) => ({
    op: at === 0 ? null : (term.op ?? '+'),
    value: equationValueText(term.value),
    label: term.label,
    tone: isEquationTone(term.tone) ? term.tone : 'neutral',
  }))
}

/** The whole line as one sentence for a screen reader. */
export function equationSentence(terms: readonly EquationTerm[], result: EquationResult, words: EquationWords): string {
  const parts = equationParts(terms).map((part, at) => {
    const term = `${part.label} ${spoken(terms[at]!.value, words)}`.trim()
    return part.op ? `${words[OP_WORD[part.op]]} ${term}` : term
  })
  const end = `${words.equals} ${spoken(result.value, words)} ${result.label}`.trim()
  return [...parts, end].join(' ')
}
