'use client'

import { useEffect, useState } from 'react'
import { clickCounts, handsAt, keyDown, pointerDown } from './stray'

/** Only the system's keys (copy, reload, another window): they answer nothing, and the browser keeps them. */
const ofTheSystem = (event: KeyboardEvent) => event.ctrlKey || event.metaKey || event.altKey || ['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(event.key) || /^F\d+$/.test(event.key)

/**
 * While the page "Someone is hurt" stands there: a key or a click that was meant for something else reaches nothing, neither its buttons nor
 * the page behind it (./stray.ts says which). `what`: another call on the same page is another page. True: something did not count, so the page
 * says how to answer.
 */
export function useStray(what: string): boolean {
  const [said, setSaid] = useState(false)
  useEffect(() => {
    let hands = handsAt(Date.now())
    setSaid(false)
    // A key that the page did not take when it went down does nothing when it comes up either (a space presses then).
    const taken = new Set<string>()
    const stop = (event: Event) => {
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    const down = (event: KeyboardEvent) => {
      if (ofTheSystem(event)) return
      const next = keyDown(hands, { key: event.key, repeat: event.repeat, at: Date.now() })
      hands = next.hands
      setSaid(hands.said)
      if (next.takes) return void taken.add(event.key)
      taken.delete(event.key)
      stop(event)
    }
    const up = (event: KeyboardEvent) => {
      if (ofTheSystem(event) || taken.delete(event.key)) return
      stop(event)
    }
    const press = () => {
      hands = pointerDown(hands, Date.now())
      setSaid(hands.said)
    }
    const click = (event: MouseEvent) => (clickCounts(hands, event.detail > 0) ? undefined : stop(event))
    // Before everybody else: the page's own window and the lists behind it listen on the document and the window too.
    const first = { capture: true } as const
    window.addEventListener('keydown', down, first)
    window.addEventListener('keyup', up, first)
    window.addEventListener('pointerdown', press, first)
    window.addEventListener('click', click, first)
    return () => {
      window.removeEventListener('keydown', down, first)
      window.removeEventListener('keyup', up, first)
      window.removeEventListener('pointerdown', press, first)
      window.removeEventListener('click', click, first)
    }
  }, [what])
  return said
}
