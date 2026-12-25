'use client'

/**
 * The whole name for the keyboard. A name that is longer than its place ends in dots; the pointer reads it whole from `title`.
 * This says the same when the keyboard comes to the cell, the button or the line of that name. One listener for the page:
 * the cells of the lists are plain elements and have no component of their own.
 */
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'

const isCut = (el: Element): boolean => el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0 && getComputedStyle(el).textOverflow === 'ellipsis'
/** The cut names that belong to what has the focus: in it, around it, or on its line. */
export function wholeName(el: Element): { text: string; at: DOMRect } | null {
  const line = el.closest('li, tr'), near = el.closest('[title]'), found: Element[] = []
  for (const x of [el, ...el.querySelectorAll('[title]'), ...(near ? [near] : []), ...(line ? line.querySelectorAll('[title]') : [])]) {
    if (x.getAttribute('title') && !found.includes(x) && (isCut(x) || [...x.querySelectorAll('*')].some(isCut))) found.push(x)
  }
  return found.length ? { text: [...new Set(found.map((x) => x.getAttribute('title')!))].join(' · '), at: found.at(-1)!.getBoundingClientRect() } : null
}

export function FullNames() {
  const [tip, setTip] = useState<{ text: string; left: number; top?: number; bottom?: number } | null>(null)
  useEffect(() => {
    const say = (el: Element | null) => {
      const name = el?.matches(':focus-visible') ? wholeName(el) : null
      // At the foot of the screen there is no room under the name: then it stands above.
      const up = name && name.at.bottom + 84 > window.innerHeight
      setTip(name && { text: name.text, left: Math.max(8, Math.min(name.at.left, window.innerWidth - 376)), ...(up ? { bottom: window.innerHeight - name.at.top + 4 } : { top: name.at.bottom + 4 }) })
    }
    const show = (e: FocusEvent) => say(e.target as Element)
    // The focus itself brings a line into sight: the name goes with it.
    const moved = () => say(document.activeElement)
    const hide = () => setTip(null), key = (e: KeyboardEvent) => { if (e.key === 'Escape') setTip(null) }
    document.addEventListener('focusin', show); document.addEventListener('focusout', hide); document.addEventListener('pointerdown', hide); window.addEventListener('scroll', moved, true); document.addEventListener('keydown', key, true)
    return () => { document.removeEventListener('focusin', show); document.removeEventListener('focusout', hide); document.removeEventListener('pointerdown', hide); window.removeEventListener('scroll', moved, true); document.removeEventListener('keydown', key, true) }
  }, [])
  return tip && createPortal(<div className="am-fullname nds-theme-responsive" role="tooltip" style={{ left: tip.left, top: tip.top, bottom: tip.bottom }}>{tip.text}</div>, document.body)
}
