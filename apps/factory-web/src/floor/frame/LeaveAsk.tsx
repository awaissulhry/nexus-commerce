'use client'

import { useEffect, useState } from 'react'
import { guardGround } from './window-ground'
import { LeaveAskView } from './view/LeaveAskView'

/** The question before a window with something typed or picked goes away by its dark ground or by Escape (./window-ground.ts). */
export function LeaveAsk() {
  const [close, setClose] = useState<{ readonly now: () => void } | null>(null)
  useEffect(() => guardGround((now) => setClose({ now })), [])
  return (
    <LeaveAskView
      open={close !== null}
      onStay={() => setClose(null)}
      onClose={() => {
        setClose(null)
        close?.now()
      }}
    />
  )
}
