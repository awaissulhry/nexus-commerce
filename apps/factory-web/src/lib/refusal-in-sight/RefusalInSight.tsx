'use client'

import { useEffect } from 'react'
import { LastPress, rollFor } from './in-sight'

/** The words of a refusal: the design system's danger banner and a field's error say so themselves. */
const REFUSAL = '[role="alert"]'
const WINDOW = '[role="dialog"], [role="alertdialog"]'
const BUTTON = 'button, a[href], [role="button"], [role="menuitem"]'
/** The plus and the minus of a number: they ask nobody, and a finger presses them again at the same place. */
const STEPPER = '.nds-nstep, .nds-floor-qty'
/** Keys that roll the window. */
const ROLLS = new Set(['PageDown', 'PageUp', 'Home', 'End', 'ArrowDown', 'ArrowUp'])
/** Air between the words and the edge they come to. */
const AIR = 12

/** The part of the window that rolls and holds these words; null: they stand where nothing rolls (its head, its foot), so they are seen. */
function roomOf(words: Element): HTMLElement | null {
  const end = words.closest(WINDOW)
  for (let box = words.parentElement; box && end?.contains(box); box = box.parentElement) {
    if (box.scrollHeight > box.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(box).overflowY)) return box
  }
  return null
}

/** The refusals that a change of the page brought: new ones, and one whose words became others. */
function refusalsOf(change: MutationRecord): Element[] {
  const near = (change.target instanceof Element ? change.target : change.target.parentElement)?.closest(REFUSAL)
  if (near) return [near]
  return [...change.addedNodes].flatMap((node) => (node instanceof Element ? [...(node.matches(REFUSAL) ? [node] : []), ...node.querySelectorAll(REFUSAL)] : []))
}

/** Brings the words of a refusal into sight in every window, after a press; draws nothing itself. Stands once in the root layout. */
export function RefusalInSight() {
  useEffect(() => {
    const press = new LastPress()
    // A press on a button; a press into a field only moves the caret, and the field left behind may say what is wrong with it.
    const pressed = (event: Event) => {
      if (event.target instanceof Element && event.target.closest(BUTTON) && !event.target.closest(STEPPER)) press.pressed(performance.now())
      else press.forget()
    }
    const forget = () => press.forget()
    const keyed = (event: KeyboardEvent) => {
      // In a number, too, it sends the form; on the plus and the minus the click comes after it.
      if (event.key === 'Enter') press.pressed(performance.now())
      else if (ROLLS.has(event.key)) press.forget()
    }
    const changes = new MutationObserver((records) => {
      if (!press.waits(performance.now())) return
      const words = records.flatMap(refusalsOf).find((one) => one.isConnected && one.closest(WINDOW) && one.textContent?.trim() && (one.checkVisibility?.() ?? true))
      if (!words) return
      press.forget()
      // The window finds its height first.
      requestAnimationFrame(() => {
        const room = roomOf(words)
        if (!room || !words.isConnected) return
        const [at, within] = [words.getBoundingClientRect(), room.getBoundingClientRect()]
        const roll = rollFor({ top: at.top - AIR, bottom: at.bottom + AIR }, { top: within.top, bottom: within.top + room.clientHeight })
        if (roll !== 0) room.scrollTop += roll
      })
    })
    changes.observe(document.body, { childList: true, characterData: true, subtree: true })
    // Before the page's own answer to the same press.
    document.addEventListener('click', pressed, true)
    document.addEventListener('keydown', keyed, true)
    document.addEventListener('input', forget, true)
    document.addEventListener('wheel', forget, { capture: true, passive: true })
    document.addEventListener('touchmove', forget, { capture: true, passive: true })
    return () => {
      changes.disconnect()
      document.removeEventListener('click', pressed, true)
      document.removeEventListener('keydown', keyed, true)
      document.removeEventListener('input', forget, true)
      document.removeEventListener('wheel', forget, true)
      document.removeEventListener('touchmove', forget, true)
    }
  }, [])
  return null
}
