'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { ApiClient } from '../../lib/api/client'
import { browserFacts, browserPush, onPushShown, subscribe, unsubscribe } from '../../lib/push/browser'
import { useFloor } from '../FloorApp'
import { readAlarm, tellAlarm, testAlarm, turnAlarmOn, type PhoneAlarm } from './api'
import { ringsFor, standingOf, TEST_WAIT_MS, tellsOf, tileOf, type AlarmStanding, type AlarmStep, type PhoneFacts, type RingsFor } from './model'

export const phoneFacts = (): PhoneFacts => ({ browser: browserPush(browserFacts()), permission: typeof Notification === 'undefined' ? null : Notification.permission })

/** Me › the tile's word: read while `on`; null: no tile. The last answer stays while a window is over it. */
export function useAlarmTile(on: boolean): 'on' | 'off' | 'broken' | null {
  const { api } = useFloor()
  const [tile, setTile] = useState<'on' | 'off' | 'broken' | null>(null)
  useEffect(() => {
    if (!on) return
    let live = true
    void readAlarm(api).then((answer) => {
      if (live && answer.ok) setTile(tileOf(standingOf(answer.value, phoneFacts())))
    })
    return () => {
      live = false
    }
  }, [api, on])
  return tile
}

export interface Alarm {
  /** Null: still reading, or it could not be read. */
  readonly standing: AlarmStanding | null
  readonly step: AlarmStep
  readonly rings: RingsFor
  readonly turnOn: () => void
  readonly ringAgain: () => void
  readonly noSound: () => void
  readonly turnOff: () => void
  /** "Do not ask me again": kept at the office for this phone, so it is not asked on the next day either. */
  readonly never: () => void
  readonly declined: boolean
  readonly back: () => void
}

/**
 * The alarm of this phone, for the step after a sign-in and for Me. One press: the phone asks its person, the address goes to the office, and
 * the phone rings at once. "It came" is the phone's own word: the page hears it from its worker, or reads that the office heard it.
 */
export function useAlarm(on: boolean): Alarm {
  return useAlarmOf(useFloor(), on)
}

/** The same outside the pages: the floor app itself (./use-ask.tsx). */
export function useAlarmOf({ api, sessionEnded }: { readonly api: ApiClient; readonly sessionEnded: () => void }, on: boolean): Alarm {
  const [phone, setPhone] = useState<PhoneAlarm | null | undefined>(undefined)
  const [facts, setFacts] = useState<PhoneFacts>({ browser: 'unsupported', permission: null })
  const [step, setStep] = useState<AlarmStep>({ kind: 'standing' })
  const stop = useRef<() => void>(() => undefined)
  useEffect(() => () => stop.current(), [])

  const read = useCallback(async () => {
    setFacts(phoneFacts())
    const answer = await readAlarm(api)
    if (!answer.ok && answer.problem.kind === 'signedOut') return void sessionEnded()
    setPhone(answer.ok ? answer.value : null)
  }, [api, sessionEnded])
  useEffect(() => {
    if (!on) return
    void read()
    // Back from the phone's settings: what they allow may be another thing now.
    const look = () => (document.visibilityState === 'visible' ? setFacts(phoneFacts()) : undefined)
    document.addEventListener('visibilitychange', look)
    return () => document.removeEventListener('visibilitychange', look)
  }, [on, read])

  const failed = (kind: string) => setStep({ kind: 'standing', failed: kind === 'offline' ? 'offline' : 'failed' })

  /** Listens for the ring first, then asks for it: a fast phone shows it before the office's answer is back. */
  const ring = async (send: () => ReturnType<typeof testAlarm>) => {
    stop.current()
    setStep({ kind: 'waiting' })
    let over = false
    const end = (to: AlarmStep) => {
      if (over) return
      over = true
      stop.current()
      setStep(to)
    }
    const unhear = onPushShown('alarm-test', () => end({ kind: 'rang' }))
    const timers: number[] = []
    stop.current = () => {
      over = true
      unhear()
      timers.forEach((timer) => window.clearTimeout(timer))
    }
    const answer = await send()
    if (!answer.ok) {
      if (over) return
      stop.current()
      if (answer.problem.kind === 'signedOut') return void sessionEnded()
      return failed(answer.problem.kind)
    }
    setPhone(answer.value)
    const { test } = answer.value
    if (over || !test) return
    if (test.outcome !== 'SENT') return end({ kind: 'silent' })
    const look = async () => {
      const now = await readAlarm(api)
      if (now.ok && now.value.alarm?.lastShownAt && now.value.alarm.lastShownAt >= test.sentAt) end({ kind: 'rang' })
    }
    for (const at of [3_000, 7_000, 12_000]) timers.push(window.setTimeout(() => void look(), at))
    timers.push(window.setTimeout(() => end({ kind: 'silent' }), TEST_WAIT_MS))
  }

  const turnOn = async () => {
    if (!phone?.publicKey) return
    setStep({ kind: 'asking' })
    try {
      if (phone.alarm?.state === 'LOST' || phone.renew) await unsubscribe('/floor')
      const subscription = await subscribe(phone.publicKey, '/floor')
      setFacts(phoneFacts())
      await ring(() => turnAlarmOn(api, subscription, true))
    } catch {
      const now = phoneFacts()
      setFacts(now)
      setStep(now.permission === 'denied' ? { kind: 'standing' } : { kind: 'standing', failed: 'failed' })
      const tells = tellsOf(phone, now)
      if (tells) void tellAlarm(api, tells)
    }
  }

  const turnOff = async () => {
    const answer = await tellAlarm(api, 'OFF', true)
    if (!answer.ok) return failed(answer.problem.kind)
    await unsubscribe('/floor').catch(() => undefined)
    setPhone(answer.value)
    setStep({ kind: 'standing' })
  }

  return {
    standing: phone === undefined ? null : standingOf(phone, facts),
    step,
    rings: ringsFor(phone ?? null),
    turnOn: () => void turnOn(),
    ringAgain: () => void ring(() => testAlarm(api)),
    noSound: () => setStep({ kind: 'noSound' }),
    turnOff: () => void turnOff(),
    never: () => void tellAlarm(api, 'OFF', true).catch(() => undefined),
    declined: phone?.declined === true,
    back: () => {
      stop.current()
      setStep({ kind: 'standing' })
    },
  }
}
