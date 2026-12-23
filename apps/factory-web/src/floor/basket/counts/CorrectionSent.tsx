'use client'

import { Check, CircleAlert, Hourglass, WifiOff } from 'lucide-react'
import { useT } from '../../../lib/i18n/provider'
import { FloorState } from '../../frame/view/FloorState'
import type { QueuedView } from '../../tasks/shared/queued'

/** A correction after its press: "sent to your team leader" only once the office has it; before, that it is kept here; refused, that it is. */
export function CorrectionSent({ view, online }: { readonly view: Pick<QueuedView, 'ticks'> | null; readonly online: boolean }) {
  const t = useT('floor-counts')
  const ticks = view?.ticks ?? 'saved'
  if (ticks === 'recorded')
    return (
      <FloorState tone="success" icon={<Check />} title={t('correct.sent')}>
        <p className="fw-floor-state-text">{t('correct.stays')}</p>
      </FloorState>
    )
  if (ticks === 'refused')
    return (
      <FloorState tone="danger" icon={<CircleAlert />} title={t('correct.refused')} alert>
        <p className="fw-floor-state-text">{t('correct.refusedFix')}</p>
      </FloorState>
    )
  return (
    <FloorState tone={online ? 'info' : 'warning'} icon={online ? <Hourglass /> : <WifiOff />} title={t(online ? 'sending' : 'correct.waits')}>
      <p className="fw-floor-state-text">{t(online ? 'correct.stays' : 'correct.kept')}</p>
    </FloorState>
  )
}
