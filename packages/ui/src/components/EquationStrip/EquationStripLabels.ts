import type { EquationWords } from './equationStripModel'

/**
 * `EquationStrip`'s words: the operators and "not known" in words, for the screen-reader sentence. English by default;
 * a host passes the words it translates ("più", "meno", "uguale a").
 */
export type EquationStripLabels = EquationWords

export const EQUATION_STRIP_LABELS: EquationStripLabels = {
  plus: 'plus',
  minus: 'minus',
  times: 'times',
  divide: 'divided by',
  equals: 'equals',
  unknown: 'not known',
}
