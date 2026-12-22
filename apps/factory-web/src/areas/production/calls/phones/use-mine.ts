'use client'

import { useEffect, useRef, useState } from 'react'
import { browserFacts, browserPush, onPushShown } from '../../../../lib/push/browser'
import { useOfficeApi } from '../../../../lib/session/context'
import { addDevice, fetchPush, testPush } from '../../../home/notifications/push/api'
import { currentSubscription, storedDevice, storeDevice, subscribe } from '../../../home/notifications/push/browser'
import { deviceLabel, type PushState } from '../../../home/notifications/push/model'
import type { MineState } from './model'

/** How long the test may take before the page says that nothing came. */
const WAIT_MS = 15_000

/**
 * "Ring this device" in one press, for the office person who looks at the help calls: the browser asks once, the device is one of theirs from
 * then on (Home › Notifications lists it), and it rings at once. The same device rings for every urgent notice of theirs.
 */
export function useMine(): { readonly state: MineState; readonly press: () => void } {
  const api = useOfficeApi()
  const [push, setPush] = useState<PushState | null>(null)
  const [state, setState] = useState<MineState>('hidden')
  const device = useRef<string | null>(null)
  const stop = useRef<() => void>(() => undefined)
  useEffect(() => () => stop.current(), [])

  useEffect(() => {
    let live = true
    void Promise.all([fetchPush(api), currentSubscription().catch(() => null)])
      .then(([answer, subscription]) => {
        if (!live || !answer.available) return
        setPush(answer)
        const stored = storedDevice()
        device.current = stored && subscription && answer.devices.some((one) => one.id === stored) ? stored : null
        setState(device.current ? 'on' : 'off')
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [api])

  const press = async () => {
    if (!push?.publicKey || state === 'busy') return
    if (browserPush(browserFacts()) !== 'ready') return setState('browser')
    setState('busy')
    let over = false
    const end = (to: MineState) => {
      if (over) return
      stop.current()
      setState(to)
    }
    try {
      if (!device.current) {
        const added = await addDevice(api, { label: deviceLabel(navigator.userAgent), ...(await subscribe(push.publicKey)) })
        device.current = added.deviceId
        storeDevice(added.deviceId)
      }
      const unhear = onPushShown('push-test', () => end('rang'))
      const timer = window.setTimeout(() => end('silent'), WAIT_MS)
      stop.current = () => {
        over = true
        unhear()
        window.clearTimeout(timer)
      }
      const { results } = await testPush(api, device.current)
      if (!results.some((result) => result.outcome === 'SENT')) end('silent')
    } catch (error) {
      end(error instanceof Error && error.message === 'push-denied' ? 'denied' : error instanceof Error && error.message === 'push-browser' ? 'browser' : 'failed')
    }
  }
  return { state, press: () => void press() }
}
