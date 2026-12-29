'use client'

import { FloorButton } from '@nexus/ui/floor'
import { useT } from '../../../lib/i18n/provider'
import type { DeviceHurt } from '../use-device-hurt'
import { nobodyCame } from './DeviceHurtCard'
import '../calls.css'

/**
 * How the device's own call for a person hurt stands, in a few words for the bar over a PIN pad: the card itself is in Help's window, and one tap on
 * the words opens it. Red: it did not go, nobody has it on a screen, nobody came, or somebody else closed it (the person may still be hurt). "Where?": the call is
 * out and nobody knows the place yet.
 */
export function DeviceHurtSaid({ hurt, onOpen }: { readonly hurt: DeviceHurt; readonly onOpen?: () => void }) {
  const t = useT('floor-calls')
  const waits = hurt.unsent !== null || hurt.failed
  const calls = hurt.state?.calls ?? []
  const closed = calls.length === 0 && Boolean(hurt.state?.closed)
  if (!waits && calls.length === 0 && !closed) return null
  const nobody = calls.some((call) => !call.heard && call.comers.length === 0)
  const waited = calls.some((call) => nobodyCame(call.comers))
  const asks = calls.some((call) => call.asksPlace)
  const key = waits ? 'notSent.title' : nobody ? 'alone.nobody' : waited ? 'alone.nobodyCame' : closed ? 'alone.closed' : asks ? 'alone.where' : 'alone.called'
  return (
    <span role="status" className="fw-call-said" data-tone={waits || nobody || waited || closed ? 'danger' : asks ? 'warning' : 'success'}>
      <FloorButton size="sm" variant="quiet" onClick={onOpen}>
        {t(key)}
      </FloorButton>
    </span>
  )
}
