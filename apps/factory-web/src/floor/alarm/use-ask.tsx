'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { ApiClient } from '../../lib/api/client'
import { ASKED_AFTER_MS, ASKED_OWN_KEY } from './model'
import { useAlarmOf } from './use-alarm'
import { AlarmWindowView, type AlarmAction } from './view/AlarmView'

export interface AlarmAsk {
  /** The card stands on the page now. */
  readonly shown: boolean
  /** The sign-in found that this person was never asked. */
  readonly ask: () => void
  /** "Ring this phone": the phone asks its person at once, and the window says how it went. */
  readonly yes: () => void
  readonly later: () => void
  readonly window: ReactNode
}

const keepAsked = () => {
  try {
    window.localStorage.setItem(ASKED_OWN_KEY, '1')
  } catch {
    // A private window keeps nothing: it asks again at the next sign-in.
  }
}

/**
 * "Ring this phone when you called for help and nobody comes", for who answers no call (./model.ts asksOnHome): a card on Home after the sign-in, never a page
 * before it. `quiet`: this is Home, and nothing about a call stands there. The next page takes it away.
 */
export function useAlarmAsk(floor: { readonly api: ApiClient; readonly sessionEnded: () => void }, quiet: boolean): AlarmAsk {
  const [asks, setAsks] = useState(false)
  const [stood, setStood] = useState(false)
  const [open, setOpen] = useState(false)
  const alarm = useAlarmOf(floor, asks || open)
  const shown = asks && quiet && !open
  useEffect(() => {
    if (!shown) return
    setStood(true)
    const timer = window.setTimeout(keepAsked, ASKED_AFTER_MS)
    return () => window.clearTimeout(timer)
  }, [shown])
  // It stood there, and the person went on.
  useEffect(() => {
    if (stood && !quiet) setAsks(false)
  }, [stood, quiet])
  const now = useRef(alarm)
  now.current = alarm
  const ask = useCallback(() => {
    setStood(false)
    setAsks(true)
  }, [])
  const later = useCallback(() => {
    keepAsked()
    setAsks(false)
  }, [])
  const yes = useCallback(() => {
    keepAsked()
    setAsks(false)
    setOpen(true)
    // In the press itself: only then may a page ask its person.
    if (now.current.standing === 'offer') now.current.turnOn()
  }, [])
  const act = (action: AlarmAction) => {
    if (action === 'turnOn') return alarm.turnOn()
    if (action === 'again') return alarm.ringAgain()
    if (action === 'noSound') return alarm.noSound()
    if (action === 'turnOff') return alarm.turnOff()
    return setOpen(false)
  }
  return { shown, ask, yes, later, window: open ? <AlarmWindowView model={alarm} onAction={act} /> : null }
}
