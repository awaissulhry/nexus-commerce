'use client'

import { useId } from 'react'
import { Check, Minus, Play, Plus, ShieldCheck } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { departmentOfAnswer } from '../../../../lib/department/model'
import { Textarea } from '../../../../lib/i18n/ds-parts'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { basketNameOf } from '../../../../lib/production/basket-name'
import { HAND_REASON_ICON } from '../../../../lib/team-hand/icons'
import { basketPieces, HAND_NOTE, HAND_REASONS, type HandBasket, type HandReasonKey } from '../../../../lib/team-hand/model'
import { forHeld, goOf, HAND_ACTS_NS, type ForAct } from '../../../../lib/team-hand/words'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import { HAND_NS } from '../model'
import '../hand.css'

/**
 * S5 N25 — "Start for Omar" / "Done for Omar" in the office: the leader's sheet (picture floor-donefor) on the office's window. The basket
 * under the name, the pieces (Done for a basket of more than one), why it is entered for them (four choices; "Other…" asks a few words),
 * what the record says ("Entered in the office"), and ONE act. Draws one model; sends nothing.
 */
export interface ForWindowModel {
  readonly open: boolean
  readonly act: ForAct
  readonly name: string
  readonly basket: Pick<HandBasket, 'code' | 'label' | 'pieces' | 'department'>
  readonly good: number
  readonly reason: HandReasonKey | null
  readonly note: string
  readonly busy: boolean
  readonly problem: string | null
}
export interface ForWindowActions {
  readonly onClose: () => void
  readonly onPieces: (step: -1 | 1) => void
  readonly onReason: (key: HandReasonKey) => void
  readonly onNote: (words: string) => void
  readonly onGo: () => void
}

export function ForWindow({ model, actions }: { readonly model: ForWindowModel; readonly actions: ForWindowActions }) {
  const t = useT(HAND_ACTS_NS)
  const to = useT(HAND_NS)
  const locale = useLocale()
  const id = useId()
  const { act, basket, good, name } = model
  const pieces = basketPieces(basket)
  const dept = basket.department ? departmentOfAnswer(basket.department, locale) : null
  const go = goOf(act, name, good, pieces)
  const Icon = act === 'done' ? Check : Play
  return (
    <WindowShell
      open={model.open}
      onClose={actions.onClose}
      icon={Icon}
      tone={act === 'done' ? 'emerald' : 'cyan'}
      title={t(`act.${act}`, { name })}
      subtitle={[basketNameOf(basket.code), basket.label, dept ? `${dept.no} ${dept.shortName}` : null].filter(Boolean).join(' · ')}
      closeHeld={model.busy ? t('act.busy') : null}
      act={{ words: t(go.key, go.params), onAct: actions.onGo, held: forHeld(model.reason, model.note, t), busy: model.busy, icon: <Icon /> }}
    >
      {model.problem ? <Banner tone="danger" title={model.problem} /> : null}
      {act === 'done' && pieces > 1 ? (
        <div className="fw-handw-field" role="group" aria-labelledby={`${id}-pieces`}>
          <span id={`${id}-pieces`} className="fw-handw-h">
            {t('for.pieces')}
          </span>
          <span className="fw-handw-stepper">
            <Button size="sm" aria-label={t('for.less')} heldReason={good <= 1 ? t('for.piecesOf', { good, pieces }) : null} onClick={() => actions.onPieces(-1)}>
              <Minus size={14} aria-hidden />
            </Button>
            <b aria-live="polite">{t('for.piecesOf', { good, pieces })}</b>
            <Button size="sm" aria-label={t('for.more')} heldReason={good >= pieces ? t('for.piecesOf', { good, pieces }) : null} onClick={() => actions.onPieces(1)}>
              <Plus size={14} aria-hidden />
            </Button>
          </span>
        </div>
      ) : null}
      <div className="fw-handw-field" role="group" aria-labelledby={`${id}-why`}>
        <span id={`${id}-why`} className="fw-handw-h">
          {t(act === 'done' ? 'for.whyDone' : 'for.whyStart', { name })}
        </span>
        <div className="fw-handw-four">
          {HAND_REASONS.map((reason) => (
            <Button key={reason.key} variant={model.reason === reason.key ? 'tonal' : 'secondary'} aria-pressed={model.reason === reason.key} onClick={() => actions.onReason(reason.key)}>
              <span className="fw-handw-i" aria-hidden>
                {HAND_REASON_ICON[reason.key]}
              </span>
              {t(`for.reason.${reason.key}`)}
            </Button>
          ))}
        </div>
      </div>
      {model.reason === 'other' ? (
        <Field label={t('for.note')} hint={t('for.noteHint')} required htmlFor={`${id}-note`}>
          <Textarea id={`${id}-note`} rows={2} maxLength={HAND_NOTE.max} value={model.note} autoFocus onChange={(event) => actions.onNote(event.target.value)} />
        </Field>
      ) : null}
      <p className="fw-handw-marked">
        <ShieldCheck size={16} aria-hidden /> {to('for.marked')}
      </p>
    </WindowShell>
  )
}
