'use client'

import type { ReactElement } from 'react'
import { useT } from '../../../../../../lib/i18n/provider'
import { useProductionWords } from '../../../../../../lib/production/words'
import { HealthPill } from '../../../../../../lib/production/view/HealthPill'
import { DeptStrip } from '../../../../../../lib/department/view/DeptStrip'
import { Avatar } from '../../../../../../lib/record-thread/parts/Avatar'
import type { Order } from '../../../api'
import type { OrderRecordModel } from '../../record-model'
import { healthInputOf, readOf } from '../../overview/model'
import { nowStateOf, piecesOf } from '../../production/now'
import { nowSentenceOf, onItOf as onItNamesOf, readyOfBaskets } from '../../production/flow-now'
import { useFlowWords } from '../../flow-words'

/**
 * owr-s2-4 step 4 (O11; prototype rec.js productionTab "Production now") — the design's body of Production now, on the real page: ONE
 * sentence ("Stitching → Quality next." · "No basket yet. Print and start the work: …" · "Every piece is ready." · before the yes "Not
 * followed yet: …") with the stored health word beside it, the departments as tiles (S5's baskets per department), "Passed:" (the
 * order's own pieces per step — the production read's counts, never guessed — and "Ready k of n" baskets) and "On it:" (the workers S5's
 * office read names). Draws its model; fetches nothing.
 */
export function FlowNow({ order, model }: { readonly order: Order; readonly model: OrderRecordModel }): ReactElement | null {
  const t = useT('orders')
  const w = useProductionWords()
  const f = useFlowWords()
  if (!model.flow) return null
  const read = readOf(model.production)
  const headline = read?.headline ?? null
  const kept = nowStateOf(order, headline) === 'kept'
  const baskets = model.flow.baskets
  const sentence = nowSentenceOf({ status: order.status, baskets, next: headline?.stage?.next?.code ?? null })
  const pieces = piecesOf(order, read?.lines)
  const ready = readyOfBaskets(baskets)
  const onIt = onItNamesOf(baskets)
  const said = (() => {
    switch (sentence.kind) {
      case 'before':
        return f('owr.now.before')
      case 'noBasket':
        return f('owr.now.noBasket')
      case 'allReady':
        return f('owr.now.allReady')
      case 'lead':
        return sentence.next ? f('owr.now.lead', { now: sentence.dept, next: w.t(`parts.stage.${sentence.next}`) }) : f('owr.now.leadOnly', { now: sentence.dept })
      default:
        return null
    }
  })()
  return (
    <div className="fw-pt-flownow">
      <p className="fw-pt-flownow-say">
        {said ? <b>{said}</b> : null} {kept ? <HealthPill face="office" {...healthInputOf(order, headline, read?.dates ?? null)} /> : null}
      </p>
      {model.flow.departments && model.flow.departments.length > 0 ? <DeptStrip tiles={model.flow.departments} kind="baskets" /> : null}
      {pieces || ready ? (
        <p className="fw-pt-passed">
          <b>{f('owr.now.passed')}</b>{' '}
          {[
            ...(pieces ? pieces.steps.filter((entry) => entry.value !== null).map((entry) => `${t(`productionTab.now.step.${entry.step}`)} ${entry.value}`) : []),
            ...(ready ? [f('owr.now.ready', { k: ready.ready, n: ready.of })] : []),
          ].join(' · ')}
        </p>
      ) : null}
      {onIt.length > 0 ? (
        <p className="fw-pt-onit">
          <span className="fw-pt-label">{f('owr.now.onIt')}</span>
          {onIt.map((name) => (
            <span key={name} className="fw-pt-onit-who">
              <Avatar name={name} size="sm" /> {name}
            </span>
          ))}
        </p>
      ) : null}
    </div>
  )
}
