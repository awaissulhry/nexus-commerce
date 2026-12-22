'use client'

import { createContext, useContext, type ReactNode } from 'react'
import { PhoneCall } from 'lucide-react'
import { emergencyLink } from '@nexus/factory-domain/safety/incidents/emergency'
import { useT } from '../../../lib/i18n/provider'
import './emergency-line.css'

/**
 * "Someone badly hurt? Call first: 1122": the site's own number, on every page a person comes to when something is wrong (Help, a call that
 * waits or that nobody hears, the card of a person hurt, Help before the sign-in). A call to the colleagues never stands in for the
 * ambulance. One press rings it on a phone; on a tablet it is read. The number comes with the device's own answer, so it stands here with
 * no network too; a device that belongs to no site yet shows none: a wrong number is worse than none.
 */

const SiteNumber = createContext<string | null>(null)

export function EmergencyNumber({ number, children }: { readonly number: string | null; readonly children: ReactNode }) {
  return <SiteNumber.Provider value={number}>{children}</SiteNumber.Provider>
}

export function EmergencyLine() {
  const t = useT('floor-incident')
  const number = useContext(SiteNumber)
  if (number === null) return null
  return (
    <a className="fw-emergency-line" href={emergencyLink(number)} aria-label={t('emergency.lineInjury', { number })}>
      <PhoneCall aria-hidden />
      <span className="fw-emergency-words">
        <span>{t('emergency.title')}</span> <span>{t('emergency.callFirst')}</span>
      </span>
      <strong className="fw-emergency-number" dir="ltr">
        {number}
      </strong>
    </a>
  )
}
