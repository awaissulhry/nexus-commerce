'use client'

import { useEffect, useRef, useState } from 'react'
import { backAtTheKeys, clickCounts, handsAt, keyDown, ofTheBrowser, pointerDown, REST_LIMIT_MS, restAt, restEats, restEnds } from './stray'

/** Before everybody else: the page's own window and all that lies under it listen on the document and the window too. */
const FIRST = { capture: true } as const
/** A press on the page is a press outside for a short menu or a small window under it: they would close, with the words in them. */
const PRESSES = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend'] as const

const NUMBER = 'a[href^="tel:"]'
/** What helps the person who is hurt: the answer, and the number to call. */
const HELPS = `.fw-hurt-come, ${NUMBER}`
const liesOn = (event: Event, where: string): boolean => Boolean((event.target as Partial<Element> | null)?.closest?.(where))

/**
 * Listens for the page "Someone is hurt" while it stands there. A key or a click that was meant for something else reaches nothing (./stray.ts
 * says which); what is meant for the page reaches the page, and nothing under it. Returns the end of it.
 */
export function guard(page: Window, document: Document, tell: { readonly said: (is: boolean) => void; readonly escape: () => void }): () => void {
  let hands = handsAt(Date.now())
  // A key that the page did not take when it went down does nothing when it comes up either (a space presses then).
  const taken = new Set<string>()
  const stop = (event: Event) => {
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  const down = (event: KeyboardEvent) => {
    // The browser does what it does with its own keys.
    if (ofTheBrowser(event)) return event.stopImmediatePropagation()
    const next = keyDown(hands, { key: event.key, repeat: event.repeat, at: Date.now() })
    hands = next.hands
    tell.said(hands.said)
    if (!next.takes) {
      taken.delete(event.key)
      return stop(event)
    }
    taken.add(event.key)
    // The window goes round its own buttons with Tab. Escape is ours: a drawer under the page would close with it.
    if (event.key === 'Tab') return
    if (event.key !== 'Escape') return event.stopImmediatePropagation()
    stop(event)
    tell.escape()
  }
  const up = (event: KeyboardEvent) => (taken.delete(event.key) || ofTheBrowser(event) ? event.stopImmediatePropagation() : stop(event))
  const press = (event: Event) => {
    event.stopImmediatePropagation()
    if (event.type !== 'pointerdown') return
    const { clientX: x = 0, clientY: y = 0, isPrimary } = event as PointerEvent
    // A palm beside the finger is no press of its own.
    if (isPrimary === false) return
    hands = pointerDown(hands, Date.now(), liesOn(event, HELPS), { x, y })
    tell.said(hands.said)
  }
  const click = (event: MouseEvent) => {
    if (clickCounts(hands, event.detail > 0, Date.now())) return
    tell.said(true)
    stop(event)
  }
  const seen = () => {
    if (document.visibilityState !== 'visible') return
    hands = handsAt(Date.now())
    tell.said(false)
  }
  const back = (event: Event) => {
    if (event.target === page) hands = backAtTheKeys(hands, Date.now())
  }
  page.addEventListener('keydown', down, FIRST)
  page.addEventListener('keyup', up, FIRST)
  for (const kind of PRESSES) page.addEventListener(kind, press, FIRST)
  page.addEventListener('click', click, FIRST)
  page.addEventListener('focus', back)
  document.addEventListener('visibilitychange', seen)
  return () => {
    page.removeEventListener('keydown', down, FIRST)
    page.removeEventListener('keyup', up, FIRST)
    for (const kind of PRESSES) page.removeEventListener(kind, press, FIRST)
    page.removeEventListener('click', click, FIRST)
    page.removeEventListener('focus', back)
    document.removeEventListener('visibilitychange', seen)
  }
}

/**
 * From an answer on, for a moment: the taps and keys of hands that go on reach nothing, neither the page under it nor the call's own window that
 * opens (./stray.ts Rest). `waits`: whether a tap was lost and the next ones still wait, so that nobody gets silence. It listens before the page's own
 * guard ends, and ends by itself. Returns the end of it.
 */
export function rest(page: Window, waits: (is: boolean) => void = () => undefined): () => void {
  let now = restAt(Date.now())
  // A press that began in the rest ends in it, however late the finger goes up.
  let pressed = false
  const held = new Set<string>()
  const stop = (event: Event) => {
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  let over: ReturnType<typeof setTimeout> | undefined
  const eats = (event: Event): boolean => {
    const at = Date.now()
    // The number to call: a press on it goes through as soon as nobody can have aimed at something else.
    if (!restEats(now, at, liesOn(event, NUMBER))) return false
    now = { ...now, lastAt: at }
    waits(true)
    clearTimeout(over)
    over = setTimeout(() => waits(false), restEnds(now) - at)
    return true
  }
  const press = (event: Event) => {
    if (event.type === 'pointerdown' || (event.type === 'touchstart' && !('PointerEvent' in page))) pressed = eats(event)
    if (!pressed) return
    // A field under the finger takes no cursor, and no keyboard comes up.
    if (event.type === 'mousedown') event.preventDefault()
    event.stopImmediatePropagation()
  }
  const click = (event: MouseEvent) => {
    // (A press that began on the page itself, as it went: its click is one of these too.)
    if (eats(event) || (event.detail > 0 && pressed)) stop(event)
  }
  const down = (event: KeyboardEvent) => {
    if (ofTheBrowser(event) || !eats(event)) return
    held.add(event.key)
    stop(event)
  }
  const up = (event: KeyboardEvent) => (held.delete(event.key) ? stop(event) : undefined)
  for (const kind of PRESSES) page.addEventListener(kind, press, FIRST)
  page.addEventListener('click', click, FIRST)
  page.addEventListener('keydown', down, FIRST)
  page.addEventListener('keyup', up, FIRST)
  const end = () => {
    clearTimeout(timer)
    clearTimeout(over)
    waits(false)
    for (const kind of PRESSES) page.removeEventListener(kind, press, FIRST)
    page.removeEventListener('click', click, FIRST)
    page.removeEventListener('keydown', down, FIRST)
    page.removeEventListener('keyup', up, FIRST)
  }
  // Later than its last moment: for a finger that is still down.
  const timer = setTimeout(end, REST_LIMIT_MS + 10_000)
  return end
}

/** For the small page after "I am coming": its Escape and the presses on it are its own, so what is open under it stays open. */
export function shield(page: Window, escape: () => void): () => void {
  const down = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopImmediatePropagation()
    if (!event.repeat) escape()
  }
  const press = (event: Event) => event.stopImmediatePropagation()
  page.addEventListener('keydown', down, FIRST)
  for (const kind of PRESSES) page.addEventListener(kind, press, FIRST)
  return () => {
    page.removeEventListener('keydown', down, FIRST)
    for (const kind of PRESSES) page.removeEventListener(kind, press, FIRST)
  }
}

export function useShield(onEscape: () => void): void {
  const escape = useRef(onEscape)
  escape.current = onEscape
  useEffect(() => shield(window, () => escape.current()), [])
}

/** `what`: another call on the same page is another page. True: something did not count, so the page says how to answer. */
export function useStray(what: string, onEscape: () => void): boolean {
  const [said, setSaid] = useState(false)
  const escape = useRef(onEscape)
  escape.current = onEscape
  useEffect(() => {
    setSaid(false)
    return guard(window, document, { said: setSaid, escape: () => escape.current() })
  }, [what])
  return said
}
