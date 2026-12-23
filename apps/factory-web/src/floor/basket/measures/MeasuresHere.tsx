'use client'

import { useEffect, useRef, useState } from 'react'
import { useFloor } from '../../FloorApp'
import { openMeasures } from './api'
import { MeasuresView, type MeasuresState } from './MeasuresView'

/**
 * Pattern and Cutting, for the basket they have started: the measures of the person the garment is for, with one press on the basket's page (the server
 * decides who; API production/baskets/measures-in-hand). Nothing is kept on the phone: they are gone with the page, with the same button, and when the
 * screen goes dark or another app comes before this one, so they are not in the picture the phone keeps of it either.
 */
export function MeasuresHere({ bundleId }: { readonly bundleId: string }) {
  const { api, online, sessionEnded, floorLocale } = useFloor()
  const [state, setState] = useState<MeasuresState>('closed')
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    const away = () => (document.visibilityState === 'hidden' ? setState('closed') : undefined)
    document.addEventListener('visibilitychange', away)
    return () => {
      alive.current = false
      document.removeEventListener('visibilitychange', away)
    }
  }, [])

  async function press() {
    if (typeof state !== 'string') return setState('closed')
    if (state === 'reading') return
    if (!online) return setState('offline')
    setState('reading')
    const answer = await openMeasures(api, bundleId)
    if (!alive.current) return
    if (answer.ok) return setState(document.visibilityState === 'hidden' ? 'closed' : answer.value)
    if (answer.problem.kind === 'signedOut') return void sessionEnded()
    setState(answer.problem.kind === 'offline' ? 'offline' : 'failed')
  }

  return <MeasuresView state={state} locale={floorLocale} onPress={() => void press()} />
}
