'use client'

import { useState } from 'react'
import { ArrowLeft, CircleCheck, RotateCcw } from 'lucide-react'
import { Modal } from '../../../lib/i18n/ds-parts'
import { FloorButton } from '@nexus/ui/floor'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { useT } from '../../../lib/i18n/provider'
import type { QualityStep } from '../api'
import { BASKET_NS, useFloorWindowLabels } from '../parts'
import { marksOf, pointsOf } from './model'
import './check.css'

/**
 * The points behind one tile of the check (Labels: the CE mark, the class, the size, the care, the fibres, the animal parts). They stand
 * on the screen before the tick, and the tick carries them: the signed record says what the person looked at. A point that does not
 * exist on this garment (a textile suit has no animal parts) is said so, one by one; the others are good. "All good" ticks the tile.
 * A tile ticked already shows what was said, and takes its tick off again until the basket is passed. View only.
 */
export type PointSheetAction = { readonly type: 'pointsTick'; readonly code: string; readonly marks: readonly string[]; readonly notOnIt: readonly string[] } | { readonly type: 'pointsOff'; readonly code: string } | { readonly type: 'pointsClose' }

export function PointSheet({ step, onAction }: { readonly step: QualityStep | null; readonly onAction: (action: PointSheetAction) => void }) {
  const labels = useFloorWindowLabels()
  return (
    <Modal open={step !== null} onClose={() => onAction({ type: 'pointsClose' })} title={step?.words ?? ''} size="md" sheet className="fw-floor-dialog" labels={labels}>
      {step ? <Points key={step.code} step={step} onAction={onAction} /> : null}
    </Modal>
  )
}

function Points({ step, onAction }: { readonly step: QualityStep; readonly onAction: (action: PointSheetAction) => void }) {
  const tb = useT(BASKET_NS)
  const fw = useFloorWords(BASKET_NS)
  const item = useT('floor-final')
  const [notOnIt, setNotOnIt] = useState<readonly string[]>([])
  const points = pointsOf(step)
  const toggle = (code: string) => setNotOnIt((now) => (now.includes(code) ? now.filter((one) => one !== code) : [...now, code]))
  return (
    <div className="fw-floor-dialog-body">
      <p className="fw-floor-dialog-line">{tb(step.done ? 'check.pointsDone' : step.ticked ? 'check.pointsOther' : 'check.pointsLook')}</p>
      <ul className="fw-ck-points">
        {points.map((point) => {
          const absent = step.done ? point.answer === 'NOT_ON_IT' : notOnIt.includes(point.code)
          return (
            <li key={point.code} className="fw-ck-point" data-absent={absent ? 'true' : undefined}>
              <span className="fw-ck-point-words">
                <bdi>{item(`item.${point.code}`)}</bdi>
                {step.done && absent ? <span className="fw-ck-point-sub">{tb('check.notOnIt')}</span> : null}
              </span>
              {step.done ? null : (
                <FloorButton size="md" variant="secondary" className="fw-bk-inl" aria-pressed={absent} icon={absent ? <CircleCheck /> : undefined} aria-label={tb('check.notOnItFor', { point: item(`item.${point.code}`) })} onClick={() => toggle(point.code)}>
                  {tb('check.notOnIt')}
                </FloorButton>
              )}
            </li>
          )
        })}
      </ul>
      <div className="fw-floor-dialog-actions">
        <FloorButton size="lg" variant="secondary" icon={<ArrowLeft className="fw-bk-mirror" />} onClick={() => onAction({ type: 'pointsClose' })}>
          {fw('check.back')}
        </FloorButton>
        {step.done ? (
          <FloorButton size="lg" variant="secondary" icon={<RotateCcw className="fw-bk-mirror" />} onClick={() => onAction({ type: 'pointsOff', code: step.code })}>
            {fw('check.takeOff')}
          </FloorButton>
        ) : (
          <FloorButton size="lg" variant="success" icon={<CircleCheck />} onClick={() => onAction({ type: 'pointsTick', code: step.code, marks: marksOf(step, notOnIt), notOnIt })}>
            {fw('check.allGood')}
          </FloorButton>
        )}
      </div>
    </div>
  )
}
