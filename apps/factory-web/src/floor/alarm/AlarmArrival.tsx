'use client'

import { useEffect, useRef } from 'react'
import { useFloor } from '../FloorApp'
import { floorTimeZone } from '../format'
import { ASKED_KEY, ASKED_OWN_KEY, asksOnHome, comesBySelf } from './model'
import { useAlarm } from './use-alarm'
import { AlarmPageView, type AlarmAction } from './view/AlarmView'

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: floorTimeZone() }).format(new Date())
const asked = (key = ASKED_KEY): string | null => {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

/**
 * The first card after a sign-in on a person's own phone: "Ring this phone when somebody needs help". It comes only to who can be called, while
 * their phone does not ring yet, once a day. Everybody else goes on to their work, and Home asks them once, beside it (./use-ask.tsx). A read that fails
 * shows nothing: it never stands before the work.
 */
export function AlarmArrival({ onDone }: { onDone: () => void }) {
  const store = useFloor()
  const phone = store.me?.device.mode === 'PHONE' && store.online
  const alarm = useAlarm(Boolean(phone))
  const { frame, onFrame } = store.frame('signIn.welcome.frameTitle')
  const day = useRef(asked())
  const done = useRef(onDone)
  done.current = onDone
  // Once it is there it stays until its person goes on, whatever changes meanwhile.
  const shown = useRef(false)
  const comes = alarm.standing !== null && alarm.rings === 'HELP' && comesBySelf(alarm.standing, day.current, today(), alarm.declined)
  if (comes) shown.current = true
  const over = !phone || (alarm.standing !== null && !shown.current)
  useEffect(() => {
    if (!over) return
    if (phone && alarm.standing !== null && asksOnHome(alarm.rings, alarm.standing, alarm.declined, asked(ASKED_OWN_KEY) !== null)) store.askAlarm()
    done.current()
  }, [over])
  useEffect(() => {
    if (!comes) return
    try {
      window.localStorage.setItem(ASKED_KEY, today())
    } catch {
      // A private window keeps nothing: it asks again at the next sign-in.
    }
  }, [comes])
  if (!shown.current) return null
  const act = (action: AlarmAction) => {
    if (action === 'turnOn') return alarm.turnOn()
    if (action === 'again') return alarm.ringAgain()
    if (action === 'noSound') return alarm.noSound()
    if (action === 'never') alarm.never()
    return onDone()
  }
  return <AlarmPageView model={alarm} frame={frame} onFrame={onFrame} onAction={act} />
}
