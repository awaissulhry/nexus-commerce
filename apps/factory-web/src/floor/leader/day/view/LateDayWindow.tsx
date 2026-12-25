'use client'

import { CircleAlert, CloudOff, Send } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { departmentToneClass } from '../../../../lib/department/model'
import { Modal } from '../../../../lib/i18n/ds-parts'
import { useT } from '../../../../lib/i18n/provider'
import { useFloorWords } from '../../../../lib/floor-words/FloorWords'
import { LATE_ICON } from '../../../basket/leader/LateWindow'
import { basketNameOf } from '../../../basket/model'
import { BASKET_NS } from '../../../basket/parts'
import { DAY_NS, LATE_REASONS, type LateChoice, type LateReason } from '../model'
import '../../../basket/basket.css'
import './day.css'

/** "B-0004K2: when is it ready?": the next day is picked already, one tap says why, one tells the office. View only. */
export interface LateDayModel {
  readonly open: boolean
  readonly code: string
  readonly choices: readonly LateChoice[]
  readonly days: LateChoice['days']
  readonly reason: LateReason | null
  readonly weekday: (day: string) => string
  readonly busy: boolean
  readonly online: boolean
  readonly said: string | null
}
export type LateDayAction = { readonly type: 'close' } | { readonly type: 'days'; readonly days: LateChoice['days'] } | { readonly type: 'reason'; readonly reason: LateReason } | { readonly type: 'send' }

export function LateDayWindow({ model, onAction }: { readonly model: LateDayModel; readonly onAction: (action: LateDayAction) => void }) {
  const t = useT(DAY_NS)
  const tb = useT(BASKET_NS)
  return (
    <Modal
      open={model.open}
      onClose={() => onAction({ type: 'close' })}
      title={t('when.title', { code: basketNameOf(model.code) })}
      size="sm"
      sheet
      className="fw-floor-dialog"
      footer={
        <FloorButton size="lg" variant="primary" block icon={<Send />} heldReason={model.busy ? tb('homePage.loading') : model.reason === null ? t('when.pickWhy') : null} onClick={() => onAction({ type: 'send' })}>
          {t('when.send')}
        </FloorButton>
      }
    >
      <LateDayBody model={model} onAction={onAction} />
    </Modal>
  )
}

export function LateDayBody({ model, onAction }: { readonly model: LateDayModel; readonly onAction: (action: LateDayAction) => void }) {
  const t = useT(DAY_NS)
  const tb = useT(BASKET_NS)
  const fw = useFloorWords(BASKET_NS)
  return (
    <div className="fw-floor-dialog-body">
      <p className="fw-dy-lead">{t('when.lead')}</p>
      <div className="fw-dy-days" role="group" aria-label={t('when.title', { code: basketNameOf(model.code) })}>
        {model.choices.map((choice) => (
          <FloorButton key={choice.days} size="md" variant="secondary" className={`fw-dy-day ${choice.days === model.days ? departmentToneClass('blue') : ''}`} aria-pressed={choice.days === model.days} onClick={() => onAction({ type: 'days', days: choice.days })}>
            {choice.day ? (
              <>
                <span>{model.weekday(choice.day)}</span>
                <b dir="ltr">{`${choice.day.slice(8, 10)}/${choice.day.slice(5, 7)}`}</b>
              </>
            ) : (
              <>
                <b>+{choice.days}</b>
                <span>{tb(choice.days === 1 ? 'late.days_one' : 'late.days_other')}</span>
              </>
            )}
          </FloorButton>
        ))}
      </div>
      <p className="fw-bk-fs-b">{tb('late.why')}</p>
      <div className="fw-bk-two" role="group" aria-label={tb('late.why')}>
        {LATE_REASONS.map((reason) => (
          <FloorButton key={reason} size="md" variant="secondary" className={`fw-bk-tile ${reason === model.reason ? `fw-dy-on ${departmentToneClass('blue')}` : ''}`} data-on={reason === model.reason ? 'true' : undefined} aria-pressed={reason === model.reason} icon={LATE_ICON[reason]} onClick={() => onAction({ type: 'reason', reason })}>
            {fw(`late.reason.${reason}`)}
          </FloorButton>
        ))}
      </div>
      {model.said ? (
        <p role="alert" className="fw-floor-notice" data-tone="danger">
          <span className="fw-floor-inline-icon" aria-hidden="true">
            <CircleAlert />
          </span>
          {model.said}
        </p>
      ) : null}
      {model.online ? null : (
        <p role="status" className="fw-floor-notice" data-tone="warning">
          <span className="fw-floor-inline-icon" aria-hidden="true">
            <CloudOff />
          </span>
          {t('when.offline')}
        </p>
      )}
    </div>
  )
}
