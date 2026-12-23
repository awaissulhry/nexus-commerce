'use client'

import { StoreImage } from '../../../../lib/store-address/StoreImage' // PR-14 (OFF-08 fix 1): never an expired file address
import { CircleAlert, Shirt } from 'lucide-react'
import { Modal } from '../../../../lib/i18n/ds-parts'
import { useT } from '../../../../lib/i18n/provider'
import { TaskLine } from '../../../tasks/shared/view/TaskParts'
import { SPOTS } from '../model'
// owr-s5-19 step 2 (look rows W-14 (t), W-6, W-97 (1)): a floor window names the basket by its NAME ("B-0001J2"), never its card code.
import { basketNameOf } from '../../model'
import '../help2.css'

/**
 * owb-fl8 step 1 — "Show the place" (design § 5zf B; P/fplus.js fplusModal 'spot'): the basket's picture with nine places (three by
 * three, 48 px or more each); one tap marks the place of the problem and closes. Offered only where the server keeps the place.
 * owr-s5-16 (look W-83; P/fplus.js:160 — the garment is always drawn, `garmentSVG`, and the window has no foot): a basket with no picture
 * shows the floor's no-picture mark (the shirt, as the basket page) behind the nine places; the window closes by its × only.
 */
export interface SpotWindowProps {
  readonly open: boolean
  readonly basketCode: string
  readonly picture: string | null
  readonly value: number | null
  readonly busy: boolean
  readonly failed: string | null
  readonly onPick: (spot: number) => void
  readonly onClose: () => void
}

export function SpotWindow({ open, basketCode, picture, value, busy, failed, onPick, onClose }: SpotWindowProps) {
  const t = useT('floor-help2')
  return (
    <Modal
      help={false}
      open={open}
      onClose={onClose}
      title={t('spot.title', { code: basketNameOf(basketCode) })}
      size="md"
      sheet
      className="fw-floor-dialog"
    >
      <div className="fw-h2-window">
        <p className="fw-floor-lead">{t('spot.lead')}</p>
        <div className="fw-h2-spots">
          {picture ? <StoreImage src={picture} alt="" /> : <Shirt className="fw-h2-nopic" aria-hidden />}
          <div className="fw-h2-spot-grid" role="group" aria-label={t('spot.lead')}>
            {SPOTS.map((spot) => (
              <button key={spot} type="button" aria-pressed={value === spot} aria-label={t('spot.place', { no: spot + 1 })} aria-disabled={busy || undefined} aria-description={busy ? t('window.sending') : undefined} onClick={busy ? undefined : () => onPick(spot)} />
            ))}
          </div>
        </div>
        {failed ? (
          <TaskLine tone="danger" icon={<CircleAlert />} alert>
            {failed}
          </TaskLine>
        ) : null}
      </div>
    </Modal>
  )
}
