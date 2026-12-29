'use client'

import { BellRing } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { useT } from '../../../lib/i18n/provider'
import '../alarm.css'

/** On Home, once: this phone can ring when its person called for help and nobody comes. It stands beside the work and stops nothing. */
export function AskCard({ onAnswer }: { readonly onAnswer: (yes: boolean) => void }) {
  const t = useT('floor-alarm')
  return (
    <section className="fw-floor-notice fw-floor-notice-card fw-alarm-ask" data-tone="info" aria-label={t('tile.label')}>
      <span className="fw-floor-inline-icon" aria-hidden="true">
        <BellRing />
      </span>
      <strong className="fw-floor-notice-card-text">{t('own.ask')}</strong>
      <span className="fw-alarm-ask-acts">
        <FloorButton size="md" variant="secondary" onClick={() => onAnswer(false)}>
          {t('notNow')}
        </FloorButton>
        <FloorButton size="md" variant="primary" onClick={() => onAnswer(true)}>
          {t('own.yes')}
        </FloorButton>
      </span>
    </section>
  )
}
