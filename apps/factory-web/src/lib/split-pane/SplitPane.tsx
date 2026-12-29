'use client'

import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { ArrowLeft } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { escCloses } from './model'
import './split-pane.css'

export interface SplitPaneProps {
  /** The list (Incoming's rows). */
  list: ReactNode
  /** The record the list opened; null: the list alone. */
  pane: ReactNode | null
  /** The host's words (this part has no catalogue of its own). */
  labels: { pane: string; close: string }
  /** Close the pane: Esc inside it, and the way back on a narrow screen. */
  onClose?: () => void
}

/** A record that comes later than this after a press in the list opened by itself: the page stays where it is. */
const PRESS_MS = 3000
/** So long it stays in sight while its words come. */
const COMES_MS = 4000
const OWN_WAY = ['wheel', 'touchmove', 'pointerdown', 'keydown'] as const

/** What rolls the page around this part. */
function rollerOf(from: Element): Element {
  for (let box = from.parentElement; box; box = box.parentElement) if (box.scrollHeight > box.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(box).overflowY)) return box
  return document.scrollingElement ?? document.documentElement
}

/**
 * On a narrow screen the record takes the place of the list. The list was read farther down, so the record stood below the edge, and a phone showed its head and its buttons
 * only: after a press in the list it comes to the top. Closed again, the list stands where it was left.
 */
function useInSight(open: boolean) {
  const root = useRef<HTMLDivElement>(null)
  const press = useRef<{ readonly at: number; readonly roller: Element; readonly top: number; readonly from: Element | null } | null>(null)
  const pressed = () => {
    if (!root.current) return
    const roller = rollerOf(root.current)
    press.current = { at: performance.now(), roller, top: roller.scrollTop, from: document.activeElement }
  }
  useLayoutEffect(() => {
    const was = press.current
    if (!was || !root.current) return
    if (!open) {
      press.current = null
      was.roller.scrollTop = was.top
      if (was.from instanceof HTMLElement && was.from.isConnected) was.from.focus({ preventScroll: true })
      return
    }
    const [list, pane] = [root.current.querySelector(':scope > .fw-split-list'), root.current.querySelector<HTMLElement>(':scope > .fw-split-pane')]
    if (!list || !pane || performance.now() - was.at > PRESS_MS || getComputedStyle(list).display !== 'none') {
      press.current = null
      return
    }
    const show = () => pane.scrollIntoView({ block: 'start' })
    show()
    // The keyboard and a reader of the screen go with the eye: the list they stood in is hidden now.
    pane.setAttribute('tabindex', '-1')
    pane.focus({ preventScroll: true })
    const grows = new ResizeObserver(show)
    grows.observe(pane)
    const stop = () => {
      grows.disconnect()
      clearTimeout(timer)
      for (const name of OWN_WAY) window.removeEventListener(name, stop, true)
    }
    const timer = setTimeout(stop, COMES_MS)
    for (const name of OWN_WAY) window.addEventListener(name, stop, { capture: true, passive: true })
    return stop
  }, [open])
  return { root, pressed }
}

/**
 * SplitPane (B-TH-212): the list and its open record side by side from 1024 px (35 : 65), one at a time below with a way back. Esc
 * inside the pane closes it (not while typing, not in a dialog). The pane is a named region; it scrolls on its own.
 */
export function SplitPane({ list, pane, labels, onClose }: SplitPaneProps) {
  const { root, pressed } = useInSight(Boolean(pane))
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || !onClose) return
    const target = event.target as HTMLElement
    if (!escCloses({ tagName: target.tagName, isContentEditable: target.isContentEditable, inDialog: Boolean(target.closest('[role="dialog"], [role="menu"], [role="listbox"]')) })) return
    event.preventDefault()
    onClose()
  }
  return (
    <div ref={root} className={`fw-split${pane ? ' is-open' : ''}`}>
      <div className="fw-split-list" onClickCapture={pressed} onKeyDownCapture={(event) => event.key === 'Enter' && pressed()}>
        {list}
      </div>
      {pane && (
        <section className="fw-split-pane" aria-label={labels.pane} onKeyDown={onKeyDown}>
          {onClose && (
            <div className="fw-split-back">
              <Button size="sm" variant="quiet" onClick={onClose}>
                <ArrowLeft size={14} aria-hidden /> {labels.close}
              </Button>
            </div>
          )}
          <div className="fw-split-body">{pane}</div>
        </section>
      )}
    </div>
  )
}
