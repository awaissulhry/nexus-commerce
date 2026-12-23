'use client'

import { ExternalLink } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { Modal } from '../../../../../lib/i18n/ds-parts'
import { useT } from '../../../../../lib/i18n/provider'
import { COMING_WINDOW } from '../leaving'
import { useShield } from '../use-stray'
import { EmergencyLine } from './EmergencyLine'
import '../hurt-screen.css'

export interface ComingCall {
  readonly id: string
  /** Where the person is; null: nobody knows it yet. */
  readonly place: string | null
  /** Who called, where the site names workers. */
  readonly who: string | null
  /** The emergency number of its site. */
  readonly number: string
  readonly href: string
}

/** After "I am coming", when something is open or typed on the page: it stays as it is, and the call opens in a tab of its own. */
export function ComingView({ calls, onClose }: { calls: readonly ComingCall[]; onClose: () => void }) {
  const t = useT('office-hurt-alarm')
  useShield(onClose)
  return (
    <Modal open size="sm" className={COMING_WINDOW} initialFocus="dialog" title={t('coming.title')} onClose={onClose} footer={<Button variant="primary" onClick={onClose}>{t('coming.back')}</Button>}>
      <ul className="fw-hurt-coming-calls">
        {calls.map((call) => (
          <li key={call.id}>
            <strong>{call.place === null ? t('unknown') : t('where', { place: call.place })}</strong>
            {call.who ? <span>{t('who', { name: call.who })}</span> : null}
            <a href={call.href} target="_blank" rel="noopener">
              {t('coming.open')} <ExternalLink size={14} aria-hidden /> <span className="sr-only">{t('coming.newTab')}</span>
            </a>
          </li>
        ))}
      </ul>
      {[...new Set(calls.map((call) => call.number))].map((number) => (
        <EmergencyLine key={number} number={number} />
      ))}
      <p>{t('coming.here')}</p>
      <p>{t('coming.kept')}</p>
    </Modal>
  )
}
