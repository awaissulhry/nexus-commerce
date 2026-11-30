'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useFloor } from '../../FloorApp'
import { readBasketDesign } from './api'
import { designProblemOf, type DesignLoad } from './model'
import { DesignWindowView } from './view/DesignWindowView'

/**
 * owr-s5-20 step 7 (look W-82 (3) c) — the container of the design window: reads the basket's design sheet when it opens (and again on
 * Try again, and when the network comes back), draws it in the floor's window; Close closes it. Nothing is kept on the phone.
 */
export function DesignWindow({ code, title, onClose }: { readonly code: string; readonly title: string; readonly onClose: () => void }) {
  const { api, online, sessionEnded, floorLocale } = useFloor()
  const [load, setLoad] = useState<DesignLoad>({ state: 'reading' })
  const alive = useRef(true)
  useEffect(
    () => () => {
      alive.current = false
    },
    [],
  )

  const read = useCallback(async () => {
    if (!online) return setLoad({ state: 'offline' })
    setLoad({ state: 'reading' })
    const answer = await readBasketDesign(api, code)
    if (!alive.current) return
    if (answer.ok) return setLoad({ state: 'ready', design: answer.value })
    if (answer.problem.kind === 'signedOut') return void sessionEnded()
    setLoad(designProblemOf(answer.problem))
  }, [api, code, online, sessionEnded])

  useEffect(() => {
    void read()
  }, [read])

  return <DesignWindowView model={{ title, load, locale: floorLocale }} onAction={(action) => (action.type === 'close' ? onClose() : void read())} />
}
