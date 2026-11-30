'use client'

import type { ReactNode } from 'react'
import { Check, ChevronLeft, Ellipsis, Info, Lock, Plus, RotateCcw, Route, User, X } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { departmentToneClass, type Department } from '../../../../lib/department/model'
import { departmentIconOf } from '../../../../lib/department/icons'
import { useFloorWords } from '../../../../lib/floor-words/FloorWords'
import { useT } from '../../../../lib/i18n/provider'
import { BASKET_NS, StepDot } from '../../parts'
import { ROUTE_WHY, type RouteDraft, type RouteView, type RouteWhy } from '../../steps/model'
import '../../basket.css'

/**
 * owb-fl6 step 2 (design § 5zg B "Change the route — on the floor, by the team leader"; P/fsteps.js fsEditModal) — inside the Steps
 * window: Why? (one tap, above the list so a 360 × 780 phone shows it) · for whom (Only this basket · All baskets of the order · the
 * chosen ones) · what is still to come (Skip: grey and struck through; Put back) · Add a step (pick a department; it goes before the last)
 * · the last step, locked · Back to the normal route (an own route). Back and Save the route stand in the window's foot (they never
 * scroll away): `RouteEditorFoot`. A route with no quality check left is warned after Save, never stopped. owb-fl-lm2b (look match,
 * P/fsteps.js fsEditModal): for whom as two chips side by side; Why? as four low chips with their icons (the chosen one orange with a
 * tick); each step a row with its number disc; Skip outlined red; "Add a step" stands BEFORE the last step (where it goes); the last
 * step greyed with "Last step"; the foot is a short Back and a wide Save the route. View only.
 * owb-fl-lm7 (P/fsteps.js fsEditModal): "All baskets of the order (2)" — the count of the order's baskets beside the words.
 */

export interface RouteEditorModel {
  readonly view: RouteView
  readonly draft: RouteDraft
  /** The "for whom" choices offered (one basket alone offers none). */
  readonly scopes: readonly RouteDraft['scope'][]
  /** How many baskets were chosen (Change all). */
  readonly chosen: number
  /** owb-fl-lm7: how many baskets of the team the order has ("All baskets of the order (2)"); null: not known (no count). */
  readonly orderCount?: number | null
  readonly addOpen: boolean
  /** The departments a step may be added from (open ones the site can do: steps/model.ts addableOf). owr-s5-16: none → no Add a step. */
  readonly departments: readonly Department[]
  /** Names of the added departments, in the draft's order. */
  readonly added: readonly (Department | null)[]
  /** The route was changed before (own route): "Back to the normal route" is offered. */
  readonly own: boolean
  readonly busy: boolean
}

export type RouteEditorAction =
  | { readonly type: 'turn'; readonly operationId: string }
  | { readonly type: 'addOpen' }
  | { readonly type: 'add'; readonly departmentId: string }
  | { readonly type: 'takeOut'; readonly index: number }
  | { readonly type: 'why'; readonly why: RouteWhy }
  | { readonly type: 'scope'; readonly scope: RouteDraft['scope'] }
  | { readonly type: 'normal' }
  | { readonly type: 'save' }
  | { readonly type: 'back' }

const WHY_ICON: Readonly<Record<RouteWhy, ReactNode>> = { NOT_NEEDED: <X />, REDO: <RotateCcw className="fw-bk-mirror" />, CUSTOMER: <User />, OTHER: <Ellipsis /> }

/** A step's words in a row: its department's ONE short name (the long one the hint), or its own name. */
function StepWords({ dept, name }: { readonly dept: Department | null; readonly name: string }) {
  return <span className="fw-bk-sr-w">{dept ? <span title={dept.name !== dept.shortName ? dept.name : undefined}>{dept.shortName}</span> : <bdi>{name}</bdi>}</span>
}

export function RouteEditorView({ model, onAction }: { readonly model: RouteEditorModel; readonly onAction: (action: RouteEditorAction) => void }) {
  const tb = useT(BASKET_NS)
  const fw = useFloorWords(BASKET_NS)
  const held = model.busy ? tb('homePage.loading') : null
  const tone = (dept: Department | null) => departmentToneClass(dept ? dept.tone : 'slate')
  return (
    <div className="fw-bk-steps">
      {model.scopes.length > 1 ? (
        <div className="fw-bk-two" role="group" aria-label={tb('route.forWhom')}>
          {model.scopes.map((scope) => (
            <FloorButton key={scope} size="md" variant="secondary" className="fw-bk-inl" aria-pressed={model.draft.scope === scope} onClick={() => onAction({ type: 'scope', scope })}>
              {scope === 'one' ? (
                tb('route.onlyThis')
              ) : scope === 'order' ? (
                <>
                  {tb('route.allOfOrder')}
                  {model.orderCount != null ? (
                    <>
                      {' '}
                      <bdi>{`(${model.orderCount})`}</bdi>
                    </>
                  ) : null}
                </>
              ) : (
                tb('route.chosen', { count: model.chosen })
              )}
            </FloorButton>
          ))}
        </div>
      ) : null}
      {model.own ? (
        <div className="fw-bk-news" data-tone="orange">
          <Route aria-hidden="true" />
          <span className="fw-bk-news-t">{tb('route.own')}</span>
          <FloorButton size="md" variant="secondary" className="fw-bk-inl" icon={<RotateCcw className="fw-bk-mirror" />} heldReason={held} onClick={() => onAction({ type: 'normal' })}>
            {tb('route.normalBack')}
          </FloorButton>
        </div>
      ) : null}
      <p className="fw-bk-fs-b">{tb('route.whyRoute')}</p>
      <div className="fw-bk-two fw-bk-why" role="group" aria-label={tb('route.whyRoute')}>
        {ROUTE_WHY.map((why) => (
          <FloorButton key={why} size="md" variant="secondary" className={model.draft.why === why ? `fw-bk-inl fw-bk-whychip ${departmentToneClass('orange')}` : 'fw-bk-inl fw-bk-whychip'} data-on={model.draft.why === why || undefined} aria-pressed={model.draft.why === why} icon={model.draft.why === why ? <Check /> : WHY_ICON[why]} onClick={() => onAction({ type: 'why', why })}>
            {fw(`route.why.${why}`)}
          </FloorButton>
        ))}
      </div>
      <p className="fw-bk-fs-b">{tb('route.stepsFor')}</p>
      <ul className="fw-bk-srows">
        {model.view.ahead.map((step) => (
          <li key={step.operationId} className={`fw-bk-rrow ${tone(step.dept)}`} data-skipped={step.skipped} data-added={step.added || undefined}>
            <StepDot dept={step.dept} ready={false} />
            <StepWords dept={step.dept} name={step.name} />
            {step.added ? <span className="fw-bk-chip" data-tone="success">{tb('route.newStep')}</span> : null}
            <FloorButton size="md" variant="secondary" className={step.skipped ? 'fw-bk-inl' : 'fw-bk-inl fw-bk-red'} aria-pressed={step.skipped} icon={step.skipped ? <RotateCcw className="fw-bk-mirror" /> : <X />} onClick={() => onAction({ type: 'turn', operationId: step.operationId })}>
              {step.skipped ? fw('route.putBack') : fw('route.skip')}
            </FloorButton>
          </li>
        ))}
        {model.added.map((dept, index) => (
          <li key={`add-${index}`} className={`fw-bk-rrow ${tone(dept)}`} data-added="true">
            <StepDot dept={dept} ready={false} />
            <StepWords dept={dept} name="" />
            <span className="fw-bk-chip" data-tone="success">
              {tb('route.newStep')}
            </span>
            <FloorButton size="md" variant="secondary" className="fw-bk-inl fw-bk-sq" icon={<X />} aria-label={tb('route.takeOut')} onClick={() => onAction({ type: 'takeOut', index })} />
          </li>
        ))}
        {/* Add a step stands where a new step goes: before the last step (settle 6). owr-s5-16 (look W-95): only while the site can do a
            department (never a tile Save would refuse); none: no Add a step. */}
        {model.departments.length === 0 ? null : (
          <li>
            {model.addOpen ? (
              <div className="fw-bk-add">
                <p className="fw-bk-steps-note is-start">
                  <Info aria-hidden="true" />
                  <span>{tb('route.addNote')}</span>
                </p>
                <div className="fw-bk-card">
                  <div className="fw-bk-two" role="group" aria-label={tb('route.addStep')}>
                    {model.departments.map((dept) => {
                      const Icon = departmentIconOf(dept.icon)
                      return (
                        <FloorButton key={dept.id ?? dept.no} size="md" variant="secondary" className={`fw-bk-tile fw-bk-dtile ${tone(dept)}`} title={dept.name} icon={Icon ? <Icon /> : undefined} onClick={() => (dept.id ? onAction({ type: 'add', departmentId: dept.id }) : undefined)}>
                          <bdi>{dept.no}</bdi> · {dept.shortName}
                        </FloorButton>
                      )
                    })}
                  </div>
                </div>
              </div>
            ) : (
              <FloorButton size="md" variant="secondary" block className="fw-bk-inl" icon={<Plus />} onClick={() => onAction({ type: 'addOpen' })}>
                {tb('route.addStep')}
              </FloorButton>
            )}
          </li>
        )}
        {model.view.last ? (
          <li className={`fw-bk-rrow is-last ${tone(model.view.last.dept)}`}>
            <StepDot dept={model.view.last.dept} ready={false} />
            <StepWords dept={model.view.last.dept} name={model.view.last.name} />
            <span className="fw-bk-chip">
              <Lock aria-hidden="true" />
              {tb('route.lastStep')}
            </span>
          </li>
        ) : null}
      </ul>
    </div>
  )
}

/** Back and Save the route: the window's foot, in view whatever the list's length. Save waits for a change and a reason (said on screen). */
export function RouteEditorFoot({ model, onAction }: { readonly model: RouteEditorModel; readonly onAction: (action: RouteEditorAction) => void }) {
  const tb = useT(BASKET_NS)
  const waits = model.busy ? tb('homePage.loading') : !model.view.changed ? tb('route.changeFirst') : !model.draft.why ? tb('route.whyFirst') : null
  return (
    <div className="fw-bk-foot is-route">
      <FloorButton size="md" variant="secondary" className="fw-bk-inl" icon={<ChevronLeft className="fw-bk-mirror" />} onClick={() => onAction({ type: 'back' })}>
        {tb('route.back')}
      </FloorButton>
      <FloorButton size="md" variant="secondary" className="fw-bk-inl fw-bk-save" icon={<Check />} heldReason={waits} onClick={() => onAction({ type: 'save' })}>
        {tb('route.save')}
      </FloorButton>
    </div>
  )
}
