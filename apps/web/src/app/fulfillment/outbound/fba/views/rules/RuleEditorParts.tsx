/**
 * FBA home › Rules › the rule window's parts that hold no state (board F02): the test panel — "Test on today's data ·
 * nothing saved" with the would-be proposal in words, or why there is none yet. Exported for the markup test.
 */
import { RULE_COPY, testWords, type TestAnswer } from './ruleEditorModel'
import s from './rules.module.css'

export function RuleTestPanel({ answer, market, isNew, dirty, busy }: { answer: TestAnswer | null; market: string; isNew: boolean; dirty: boolean; busy: boolean }) {
  const words = answer ? testWords(answer, market) : null
  return (
    <div className={s.testPanel} aria-live="polite">
      <span className={s.h3}>{RULE_COPY.testTitle}</span>
      <p className={s.sub}>
        {busy ? 'Testing on today’s numbers…'
          : words ? (words.head ? <>Would propose <b>{words.head}</b> {words.text}</> : words.text)
          : isNew ? RULE_COPY.testNew : RULE_COPY.testIdle}
      </p>
      {!isNew && dirty && <p className={s.sub}>{RULE_COPY.testDirty}</p>}
    </div>
  )
}
