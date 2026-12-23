'use client'

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useT } from '../../lib/i18n/provider'
import { CallsStrip, type CallsStripProps } from '../calls/view/CallsStrip'
import { callsOver, isWriting, topWindow } from './calls-over'
import './calls-over.css'

/**
 * Somebody calls while a window is open: the same card as on the page (../calls/view/CallsStrip), at the top of the window, with its presses.
 * It stands inside the window, because everything outside of it takes no press and no key. The window keeps what the person picked or typed.
 *
 *   the focus     goes to the card (to the card, never to its button: a key meant for the window answers no call), and only when nobody
 *                 writes in the window
 *   read aloud    by a line that stands in the window from the start, so that a screen reader hears its change
 *   a tap         meant for the window is no answer: the card's own pause, and ./same-place.ts
 */
export function CallsOverWindow({ strip }: { /** The calls of the page; null: none. */ readonly strip: CallsStripProps | null }) {
  const t = useT('floor-calls')
  const [host, setHost] = useState<HTMLElement | null>(null)
  const stood = useRef<{ readonly host: HTMLElement | null; readonly ids: Set<string> }>({ host: null, ids: new Set() })
  const card = useRef<HTMLDivElement>(null)

  // A window is a child of the page's body: one opened, one closed.
  useEffect(() => {
    const look = () => setHost(topWindow(document))
    look()
    const watch = new MutationObserver(look)
    watch.observe(document.body, { childList: true })
    return () => watch.disconnect()
  }, [])
  // That a window lies under another one is said by `inert`, a moment after the other one opened.
  useEffect(() => {
    if (!host) return
    const timer = window.setTimeout(() => setHost(topWindow(document)), 0)
    return () => window.clearTimeout(timer)
  }, [host])

  if (stood.current.host !== host) stood.current = { host, ids: new Set() }
  const over = host && strip ? callsOver(strip.calls, strip.sent, strip.cards, stood.current.ids) : []
  const arrived = over.filter((call) => !stood.current.ids.has(call.id))
  for (const call of over) stood.current.ids.add(call.id)
  const first = over[0] ?? null
  const news = useRef<string | null>(null)
  if (arrived.length > 0) news.current = arrived[0]!.id
  if (!first) news.current = null
  const came = news.current

  useEffect(() => {
    if (came !== null && !isWriting(document.activeElement)) card.current?.focus({ preventScroll: true })
  }, [came])

  if (!host) return null
  const words = first ? (first.hurt ? (first.by ? t('hurtBy', { name: first.by }) : t('hurt')) : first.by ? t('needs', { name: first.by }) : t('somebody')) : ''
  const shows = strip !== null && (over.length > 0 || (strip.unsent ?? null) !== null)
  return createPortal(
    <div className="fw-calls-over" data-shows={shows ? 'true' : undefined}>
      <p className="fw-calls-said" role="alert">
        {words}
      </p>
      {shows && strip ? (
        <div ref={card} tabIndex={-1} className="fw-calls-over-card">
          <CallsStrip {...strip} calls={over} />
        </div>
      ) : null}
    </div>,
    host,
  )
}
