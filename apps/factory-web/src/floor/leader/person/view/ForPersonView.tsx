'use client'

import { Fragment, useId } from 'react'
import { Check, CloudOff, Minus, Play, Plus, ShieldCheck } from 'lucide-react'
import { Field } from '@nexus/ui/components'
import { FloorButton } from '@nexus/ui/floor'
import { ReasonGrid } from '@nexus/ui/floor/ReasonGrid/index'
import { useReasonWords } from '../../../../lib/ds-words/reason-grid'
import { useFloorWords } from '../../../../lib/floor-words/FloorWords'
import { Modal, Textarea } from '../../../../lib/i18n/ds-parts'
import { INTL_LOCALE } from '../../../../lib/i18n/locales'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { HAND_REASON_ICON } from '../../../../lib/team-hand/icons'
import { basketPieces, HAND_NOTE, HAND_REASONS, type HandBasket, type HandReasonKey } from '../../../../lib/team-hand/model'
import { forHeld, goOf, HAND_ACTS_NS, type ForAct } from '../../../../lib/team-hand/words'
import { basketNameOf, deptOf } from '../../../basket/model'
import '../../../basket/basket.css'
import '../../leader.css'
import '../person.css'

/**
 * S5 N25 (owner round 2026-12-17: "Done for / Start for a person, with no scan"; picture floor-donefor) — the sheet of ONE entry: the
 * basket (its code, what it is, its step), the pieces (Done for a basket of more than one: − n of m +), why it is done for them (four
 * tiles, one tap; "Other…" asks a few words), what the record will say, and ONE button that says the whole act. Two taps: a tile, the
 * button. With no network it works the same: the entry is kept on this phone. View only.
 */
export interface ForPersonModel {
  readonly open: boolean
  readonly act: ForAct
  /** The person's short name. */
  readonly name: string
  readonly basket: HandBasket
  readonly good: number
  readonly reason: HandReasonKey | null
  readonly note: string
  readonly online: boolean
  readonly busy: boolean
  readonly said: string | null
  readonly locale: string
}

export type ForPersonAction = { readonly type: 'close' } | { readonly type: 'pieces'; readonly step: -1 | 1 } | { readonly type: 'reason'; readonly key: HandReasonKey } | { readonly type: 'note'; readonly words: string } | { readonly type: 'go' }

export function ForPersonView({ model, onAction }: { readonly model: ForPersonModel; readonly onAction: (action: ForPersonAction) => void }) {
  const t = useT(HAND_ACTS_NS)
  const fw = useFloorWords(HAND_ACTS_NS)
  const locale = useLocale()
  const reasonWords = useReasonWords()
  const id = useId()
  const { act, basket, name } = model
  const pieces = basketPieces(basket)
  const dept = deptOf(basket.department, model.locale)
  const go = goOf(act, name, model.good, pieces)
  const held = model.busy ? t('act.busy') : forHeld(model.reason, model.note, t)
  return (
    <Modal
      open={model.open}
      onClose={() => onAction({ type: 'close' })}
      title={
        <>
          <span className="fw-ld-pw-face fw-ld-pw-icon" aria-hidden="true">
            {act === 'done' ? <Check /> : <Play />}
          </span>
          <bdi>{t(`act.${act}`, { name })}</bdi>
        </>
      }
      subtitle={
        <span className="fw-ld-pw-what">
          {[basketNameOf(basket.code), basket.label, dept ? `${dept.no} ${dept.shortName}` : null]
            .filter((part): part is string => Boolean(part))
            .map((part, index) => (
              <Fragment key={index}>
                {index > 0 ? ' · ' : null}
                <bdi>{part}</bdi>
              </Fragment>
            ))}
        </span>
      }
      size="sm"
      sheet
      className="fw-floor-dialog fw-ld-pw"
    >
      <div className="fw-floor-dialog-body fw-ld-pw-body">
        {model.said ? (
          <p role="alert" className="fw-floor-notice" data-tone="warning">
            <bdi>{model.said}</bdi>
          </p>
        ) : null}
        {act === 'done' && pieces > 1 ? (
          <div className="fw-ld-pw-field" role="group" aria-labelledby={`${id}-pieces`}>
            <span id={`${id}-pieces`} className="fw-ld-pw-label">
              {t('for.pieces')}
            </span>
            <div className="fw-ld-pw-stepper">
              <FloorButton size="md" variant="quiet" className="fw-bk-sq" icon={<Minus />} aria-label={t('for.less')} heldReason={model.good <= 1 ? t('for.piecesOf', { good: model.good, pieces }) : null} onClick={() => onAction({ type: 'pieces', step: -1 })} />
              <span className="fw-ld-pw-n" aria-live="polite">
                {t('for.piecesOf', { good: model.good, pieces })}
              </span>
              <FloorButton size="md" variant="quiet" className="fw-bk-sq" icon={<Plus />} aria-label={t('for.more')} heldReason={model.good >= pieces ? t('for.piecesOf', { good: model.good, pieces }) : null} onClick={() => onAction({ type: 'pieces', step: 1 })} />
            </div>
          </div>
        ) : null}
        <div className="fw-ld-pw-why">
          <ReasonGrid
            label={t(act === 'done' ? 'for.whyDone' : 'for.whyStart', { name })}
            reasons={HAND_REASONS.map((reason) => ({ id: reason.key, label: t(`for.reason.${reason.key}`), icon: HAND_REASON_ICON[reason.key] }))}
            value={model.reason}
            onChange={(key) => onAction({ type: 'reason', key: key as HandReasonKey })}
            words={reasonWords}
            locale={INTL_LOCALE[locale]}
          />
        </div>
        {model.reason === 'other' ? (
          <Field label={t('for.note')} hint={t('for.noteHint')} required htmlFor={`${id}-note`}>
            <Textarea id={`${id}-note`} value={model.note} rows={2} maxLength={HAND_NOTE.max} autoFocus onChange={(event) => onAction({ type: 'note', words: event.target.value })} />
          </Field>
        ) : null}
        <p className="fw-ld-pw-marked">
          <ShieldCheck aria-hidden="true" />
          <span>{t('for.marked')}</span>
        </p>
        {model.online ? null : (
          <p role="status" className="fw-floor-notice" data-tone="warning">
            <span className="fw-floor-inline-icon" aria-hidden="true">
              <CloudOff />
            </span>
            {t('person.offline')}
          </p>
        )}
        <FloorButton size="lg" variant="primary" block icon={act === 'done' ? <Check /> : <Play />} heldReason={held} onClick={() => onAction({ type: 'go' })}>
          {fw(go.key, go.params)}
        </FloorButton>
      </div>
    </Modal>
  )
}
