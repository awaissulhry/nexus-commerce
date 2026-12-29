'use client'

import { useEffect } from 'react'
import { rollFor, waitsForAnswer, type Did } from './in-sight'

/** The words of a refusal: the design system's danger banner and a field's error say so themselves. */
const REFUSAL = '[role="alert"]'
const WINDOW = '[role="dialog"], [role="alertdialog"]'
const BUTTON = 'button, a[href], [role="button"], [role="menuitem"]'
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
    let did: Did | null = null
    // A press on a button; a press into a field only moves the caret, and the field left behind may say what is wrong with it.
    const pressed = (event: Event) => {
      did = event.target instanceof Element && event.target.closest(BUTTON) ? 'pressed' : null
    }
    const typed = () => {
      did = 'typed'
    }
    const keyed = (event: KeyboardEvent) => {
      if (event.key === 'Enter') did = 'pressed'
    }
    const changes = new MutationObserver((records) => {
      if (!waitsForAnswer(did)) return
      const words = records.flatMap(refusalsOf).find((one) => one.isConnected && one.closest(WINDOW) && one.textContent?.trim() && one.checkVisibility())
      if (!words) return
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
    document.addEventListener('input', typed, true)
    return () => {
      changes.disconnect()
      document.removeEventListener('click', pressed, true)
      document.removeEventListener('keydown', keyed, true)
      document.removeEventListener('input', typed, true)
    }
  }, [])
  return null
}
