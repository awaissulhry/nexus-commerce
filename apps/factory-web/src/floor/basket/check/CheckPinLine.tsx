'use client'

import { KeyRound } from 'lucide-react'
import { useT } from '../../../lib/i18n/provider'
import { BASKET_NS } from '../parts'
import { useCheckPin } from './check-pin'

/** "Quality: Ines Inspector, 7 minutes left": in whose name a check is signed now with no PIN. Nothing while the PIN is asked. */
export function CheckPinLine() {
  const tb = useT(BASKET_NS)
  const pin = useCheckPin()
  if (!pin) return null
  return (
    <p className="fw-ck-pin" role="status">
      <KeyRound aria-hidden="true" />
      <span>{tb('check.pinHolds', { name: pin.name, count: pin.minutes })}</span>
    </p>
  )
}
