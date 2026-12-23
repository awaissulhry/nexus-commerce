'use client'

import { ArrowRight, ChevronRight, Package, Route } from 'lucide-react'
import { departmentToneClass } from '../../../../lib/department/model'
import { useT } from '../../../../lib/i18n/provider'
import type { StepBarModel, StepBarStep } from '../../model'
import { BASKET_NS, Flag, useDeptNumberWords } from '../../parts'
import '../../../../lib/department/department.css'
import '../../basket.css'

/**
 * owb-fl5 step 2 (design § 5zg "ONE way": 1. the step bar; P/fsteps.js stepBar) — on every basket, on the first screen: "Step 3 / 6",
 * a line of the route's steps ("Ready to ship" is the small round mark at its end), "3 Patch & print → 4 Stitching", "Own route" after
 * a change, and the word Change. The whole bar is ONE button that opens the Steps window (fl6); until that window is built (`onChange`
 * absent) the bar only shows and says no "Change" (never a dead button). owb-fl-lm2a (look match): the bar is framed in the colour of
 * the department it is at, Change is a pill in that colour, a done step's part is its own department's colour and the rest grey, and
 * the step line says each step as a number disc and its name (filled for now, outlined grey for next). Never colour alone: the number
 * and the name say each step; the parts are a picture of the same words. The arrow and the chevron carry `fw-bk-mirror` (they turn
 * right to left in Urdu, fl7); the digits never do.
 */
export function StepBar({ bar, code, readyWords, onChange }: { readonly bar: StepBarModel; readonly code: string; /** What the end of the line is called; absent: "Ready to ship". */ readonly readyWords?: string; readonly onChange?: (() => void) | null }) {
  const tb = useT(BASKET_NS)
  const tone = bar.now?.dept ? departmentToneClass(bar.now.dept.tone) : departmentToneClass(bar.ready ? 'emerald' : 'slate')
  const body = (
    <>
      <span className="fw-bk-sb-top">
        <span className="fw-bk-sb-k">{bar.at !== null ? <bdi>{tb('stepBar.step', { at: bar.at, total: bar.total })}</bdi> : null}</span>
        {bar.own ? (
          <Flag tone="warning" icon={<Route />}>
            {tb('stepBar.own')}
          </Flag>
        ) : null}
        {onChange ? (
          <span className="fw-bk-sb-go">
            {tb('stepBar.change')}
            <ChevronRight className="fw-bk-mirror" aria-hidden="true" />
          </span>
        ) : null}
      </span>
      <span className="fw-bk-seg" aria-hidden="true">
        {bar.steps.map((step) => (
          <span key={step.key} className={step.dept ? departmentToneClass(step.dept.tone) : undefined} data-state={step.state} />
        ))}
        <span className="is-end" data-state={bar.ready ? 'HERE' : 'TODO'} />
      </span>
      <span className="fw-bk-sb-now">
        <StepDisc step={bar.now} ready={readyWords ?? tb('stepBar.ready')} now />
        {bar.now ? (
          <span className="fw-bk-sb-next">
            <ArrowRight className="fw-bk-mirror fw-bk-sb-arrow" aria-hidden="true" />
            <StepDisc step={bar.next} ready={readyWords ?? tb('stepBar.ready')} />
          </span>
        ) : null}
      </span>
    </>
  )
  return onChange ? (
    <button type="button" className={`fw-bk-stepbar ${tone}`} onClick={onChange} title={tb('stepBar.changeLabel', { code })}>
      {body}
    </button>
  ) : (
    <div className={`fw-bk-stepbar ${tone}`} role="group" aria-label={tb('stepBar.label', { count: bar.total })}>
      {body}
    </div>
  )
}

/** One step of the line: its number in a disc (a box for "Ready to ship") and its ONE short name; `now` fills the disc in its colour. */
function StepDisc({ step, ready, now = false }: { readonly step: StepBarStep | null; readonly ready: string; readonly now?: boolean }) {
  // owr-s5-n1 (look17b L17b-2 (2)): the hidden "Department 4:" in the floor's language (Urdu: the floor's word)
  const numberWords = useDeptNumberWords()
  const tone = step?.dept ? departmentToneClass(step.dept.tone) : departmentToneClass(step ? 'slate' : 'emerald')
  return (
    <span className={`fw-bk-sb-step ${tone}`} data-now={now || undefined} title={step?.dept && step.dept.name !== step.dept.shortName ? step.dept.name : undefined}>
      <span className="fw-bk-sb-dn" aria-hidden="true">
        {step?.dept ? step.dept.no : step ? <span className="fw-bk-sb-dot" /> : <Package />}
      </span>
      {step?.dept ? <span className="nds-vh">{numberWords(step.dept.no)}</span> : null}
      <span className="fw-bk-sb-w">{step ? (step.dept ? step.dept.shortName : step.name) : ready}</span>
    </span>
  )
}
