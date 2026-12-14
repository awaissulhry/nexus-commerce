/**
 * EquationStrip (ISR v2, the "why this number" line) — an entry point of its own, NOT re-exported by the components
 * barrel (it brings its own stylesheet). Import this folder (`@/design-system/components/EquationStrip` in the web,
 * `@nexus/ui/components/EquationStrip/index` by package path).
 */
export { EquationStrip, type EquationStripProps } from './EquationStrip'
export { EQUATION_STRIP_LABELS, type EquationStripLabels } from './EquationStripLabels'
export {
  EQUATION_TONES,
  OP_WORD,
  equationParts,
  equationSentence,
  equationValueText,
  isEquationTone,
  type EquationOp,
  type EquationPart,
  type EquationResult,
  type EquationTerm,
  type EquationTone,
  type EquationValue,
  type EquationWords,
} from './equationStripModel'
