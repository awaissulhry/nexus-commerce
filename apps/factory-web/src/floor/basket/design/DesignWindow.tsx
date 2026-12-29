'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useT } from '../../../lib/i18n/provider'
import { useFloor } from '../../FloorApp'
import { BASKET_NS } from '../parts'
import { readBasketDesign, type BasketDesign } from './api'
import { isNotHere } from '../../../lib/pdf/held-pdf'
import { drawnPages, type PageDrawer } from './pages'
import { designProblemOf, sinceWords, type DesignLoad, type DesignPages } from './model'
import { DesignWindowView } from './view/DesignWindowView'

/**
 * The container of the design window: reads what the basket is made from when it opens (and again on Try again, and when the network comes back),
 * draws the first page of its design, and every page with "Open it all" (the file is read once). Close closes it. Nothing is kept on the phone.
 */
export function DesignWindow({ code, title, onClose }: { readonly code: string; readonly title: string; readonly onClose: () => void }) {
  const { api, online, sessionEnded, floorLocale } = useFloor()
  const tb = useT(BASKET_NS)
  const [load, setLoad] = useState<DesignLoad>({ state: 'reading' })
  const [pages, setPages] = useState<DesignPages | 'gone' | null | undefined>(undefined)
  const [whole, setWhole] = useState(false)
  const drawer = useRef<PageDrawer | null>(null)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const draw = useCallback(async (design: BasketDesign['design']) => {
    setPages(undefined)
    let gone = false
    const opened = design
      ? await drawnPages(design).catch((error: unknown) => {
          gone = isNotHere(error)
          return null
        })
      : null
    if (!alive.current) return
    drawer.current = opened
    if (gone) return setPages('gone')
    setPages(opened && { count: opened.count, drawn: [opened.first] })
  }, [])

  const read = useCallback(async () => {
    if (!online) return setLoad({ state: 'offline' })
    setLoad({ state: 'reading' })
    const answer = await readBasketDesign(api, code)
    if (!alive.current) return
    if (answer.ok) {
      setLoad({ state: 'ready', design: answer.value })
      return void draw(answer.value.design)
    }
    if (answer.problem.kind === 'signedOut') return void sessionEnded()
    setLoad(designProblemOf(answer.problem, tb))
  }, [api, code, draw, online, sessionEnded, tb])

  useEffect(() => {
    void read()
  }, [read])

  async function openAll() {
    setWhole(true)
    const opened = drawer.current
    if (!opened) return
    for (let page = (pages && pages !== 'gone' ? pages.drawn.length : 1) + 1; page <= opened.count; page += 1) {
      const src = await opened.page(page).catch(() => null)
      if (!alive.current) return
      if (src === null) break
      setPages((now) => (now && now !== 'gone' ? { ...now, drawn: [...now.drawn, src] } : now))
    }
  }

  const since = load.state === 'ready' ? (load.design.design?.since ?? null) : null
  return (
    <DesignWindowView
      model={{ title, load, locale: floorLocale, pages, whole, since: since && sinceWords(since, floorLocale) }}
      onAction={(action) => {
        if (action.type === 'close') return onClose()
        if (action.type === 'retry') return void read()
        if (action.type === 'broken') return setPages(null)
        return action.type === 'whole' && !whole ? void openAll() : setWhole(!whole)
      }}
    />
  )
}
