/**
 * EquationStrip — the "why this number" line (ISR v2): parts, operators and a result, read left to right and wrapping
 * on a phone. The look of boards S03 / S03b / S03P (`st-calc`): small text, each value bold after its label, the result
 * value first ("= 9 to sell"), an optional note after a "·" (S03b: "drift Shopify −1" in the warning text).
 *
 *   <EquationStrip
 *     terms={[{ label: 'On hand', value: 13 }, { label: 'reserved', value: 3, op: '−' }, { label: 'buffer', value: 1, op: '−' }]}
 *     result={{ value: 9, label: 'to sell' }}
 *     note="drift Shopify −1" noteTone="warning" />
 *
 * - A term breaks to the next line as a whole, with its operator (never "13 −" at a line's end).
 * - The drawn line is hidden from a screen reader, which hears one sentence instead (operators in words, `labels`);
 *   the note is read after it as it stands.
 * - Tones colour a term's words (`--nds-<tone>-text`); the words carry the meaning. No hook: a Server Component may use it.
 * - For a tall ledger with bars (Why 168, Why 7) use `BarList` / `Waterfall`; this is the one-line form.
 */
import type { ReactNode } from 'react'

import { mergeLabels } from '../../lib/labels'
import { EQUATION_STRIP_LABELS, type EquationStripLabels } from './EquationStripLabels'
import { equationParts, equationSentence, equationValueText, isEquationTone, type EquationResult, type EquationTerm, type EquationTone } from './equationStripModel'
import './equationStrip.css'

export interface EquationStripProps {
  terms: readonly EquationTerm[]
  result: EquationResult
  /** After the result, behind a "·" ("drift Shopify −1"). */
  note?: ReactNode
  noteTone?: EquationTone
  /** The operators in words for the screen-reader sentence. Default English. */
  labels?: Partial<EquationStripLabels>
  className?: string
  id?: string
}

export function EquationStrip({ terms, result, note, noteTone = 'neutral', labels, className, id }: EquationStripProps) {
  const words = mergeLabels(EQUATION_STRIP_LABELS, labels)
  const parts = equationParts(terms)
  const resultTone = isEquationTone(result.tone) ? result.tone : 'neutral'
  const hasNote = note !== undefined && note !== null && note !== false && note !== ''
  return (
    <p id={id} className={['nds-eqstrip', className ?? ''].filter(Boolean).join(' ')}>
      <span className="nds-eqstrip-sr">{equationSentence(terms, result, words)}</span>
      {parts.map((part, at) => (
        <span key={at} className="nds-eqstrip-term" data-tone={part.tone} aria-hidden>
          {part.op ? <span className="nds-eqstrip-op">{part.op}</span> : null}
          {part.label ? <span className="nds-eqstrip-label">{part.label}</span> : null}
          <b className="nds-eqstrip-value">{part.value}</b>
        </span>
      ))}
      <span className="nds-eqstrip-term is-result" data-tone={resultTone} aria-hidden>
        <span className="nds-eqstrip-op">=</span>
        <b className="nds-eqstrip-value">{equationValueText(result.value)}</b>
        {result.label ? <span className="nds-eqstrip-label">{result.label}</span> : null}
      </span>
      {hasNote ? (
        <span className="nds-eqstrip-note" data-tone={noteTone}>
          <span className="nds-eqstrip-op" aria-hidden>
            ·
          </span>
          {note}
        </span>
      ) : null}
    </p>
  )
}
