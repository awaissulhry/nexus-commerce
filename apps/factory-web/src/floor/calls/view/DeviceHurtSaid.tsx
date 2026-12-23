'use client'

import { useT } from '../../../lib/i18n/provider'
import type { DeviceHurt } from '../use-device-hurt'
import '../calls.css'

/**
 * How the device's own call for a person hurt stands, in a few words for the bar over a PIN pad: the card itself is in Help's window. A call
 * that nobody has on a screen is red here too.
 */
export function DeviceHurtSaid({ hurt }: { readonly hurt: DeviceHurt }) {
  const t = useT('floor-calls')
  const waits = hurt.unsent !== null || hurt.failed
  const calls = hurt.state?.calls ?? []
  if (!waits && calls.length === 0) return null
  const nobody = calls.some((call) => !call.heard && call.comers.length === 0)
  return (
    <span role="status" className="fw-call-said" data-tone={waits || nobody ? 'danger' : 'success'}>
      {t(waits ? 'notSent.title' : nobody ? 'alone.nobody' : 'alone.called')}
    </span>
  )
}
