'use client'

import { useContext, type ReactNode } from 'react'
import { PhoneCall } from 'lucide-react'
import { emergencyLink } from '@nexus/factory-domain/safety/incidents/emergency'
import { FloorDeviceContext } from '../../../lib/floor-offline/FloorOfflineLine'
import './emergency-line.css'

/**
 * The line of an emergency number. One press rings it. A shared tablet rings nothing, so there it is words and does not look like a button: who presses a
 * button that does nothing loses the seconds that count. A device that is not known keeps the press: it does no harm.
 */
export function RingLine({ number, label, children }: { readonly number: string; readonly label?: string; readonly children: ReactNode }) {
  const words = (
    <>
      <PhoneCall aria-hidden />
      {children}
    </>
  )
  if (useContext(FloorDeviceContext) === 'tablet')
    return (
      <p className="fw-emergency-line" data-read="true">
        {words}
      </p>
    )
  return (
    <a className="fw-emergency-line" href={emergencyLink(number)} aria-label={label}>
      {words}
    </a>
  )
}
