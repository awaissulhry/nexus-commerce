'use client'

import { PhoneCall } from 'lucide-react'
import { emergencyLink } from '@nexus/factory-domain/safety/incidents/emergency'
import { useT } from '../../../lib/i18n/provider'
import '../../frame/view/emergency-line.css'

/** The emergency number of the site, on every card of a person hurt: who called and who comes both may need it. One press rings it on a phone. */
export function NumberLine({ number }: { readonly number: string | null }) {
  const t = useT('floor-calls')
  if (number === null)
    return (
      <p className="fw-emergency-line">
        <PhoneCall aria-hidden />
        <span className="fw-emergency-words">{t('ambulanceToo')}</span>
      </p>
    )
  return (
    <a className="fw-emergency-line" href={emergencyLink(number)}>
      <PhoneCall aria-hidden />
      <span className="fw-emergency-words">{t('numberToo', { number })}</span>
    </a>
  )
}
