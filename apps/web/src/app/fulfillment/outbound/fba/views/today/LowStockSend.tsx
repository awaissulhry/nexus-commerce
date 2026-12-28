'use client'

/** "Send 36 units" on Today (Easy Send): the SKUs low at Amazon that can go now, in one press; a refusal is said here. */
import { useState } from 'react'

import { SendNeedButton } from '../../send/SendNeedButton'
import type { LowLine, lowPress } from './todayModel'
import s from './today.module.css'

export interface LowStockSendProps {
  low: NonNullable<LowLine['send']>
  press: ReturnType<typeof lowPress>
  phone: boolean
  /** Why this person may change nothing here, else null. */
  heldReason: string | null
}

export function LowStockSend({ low, press, phone, heldReason }: LowStockSendProps) {
  const [failed, setFailed] = useState<string | null>(null)
  const words = failed ?? press.joins
  return (
    <>
      <SendNeedButton productIds={low.productIds} shown={press.shown} label={press.label} heldReason={heldReason} phone={phone} onFailed={setFailed} />
      {words && <span className={`${s.said} ${failed ? s.error : s.muted}`} role={failed ? 'alert' : undefined}>{words}</span>}
    </>
  )
}
