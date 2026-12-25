'use client'

/**
 * A name that is too long for its place ends in "…". This says the whole name: under the pointer, and when the keyboard comes
 * to its cell, its link or its button. One listener for the whole page and its windows, so a list needs no tip of its own.
 * It only speaks when something is really cut, and it leaves the word alone where a `title` says the same already.
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'

type Said = { words: string[]; at: DOMRect } | null
const flat = (x: string | null | undefined): string => (x ?? '').replace(/\s+/g, ' ').trim()

/** Is this box cut with "…" now, on one line or after a number of lines? */
function cut(e: Element): boolean {
  // A name with a tip of its own (`FullName`, a tooltip) says it itself.
  if (!(e instanceof HTMLElement) || !e.clientWidth || e.closest('.nds-tooltip')) return false
  const wide = e.scrollWidth > e.clientWidth, high = e.scrollHeight > e.clientHeight + 1
  if (!wide && !high) return false
  const s = getComputedStyle(e)
  return (wide && s.textOverflow === 'ellipsis' && s.overflowX !== 'visible') || (high && s.webkitLineClamp !== 'none' && s.overflowY !== 'visible')
}
/** The cut words in and around a place, each once. */
function wordsAt(place: Element, deep: boolean): string[] {
  const out: string[] = []
  for (let e: Element | null = place, n = 0; e && n < 5 && !e.matches('[role=row], [role=dialog], main, body'); e = e.parentElement, n++) if (cut(e)) { out.push(flat((e as HTMLElement).innerText)); break }
  if (deep && !out.length) for (const e of place.querySelectorAll('*')) if (cut(e)) out.push(flat((e as HTMLElement).innerText))
  return [...new Set(out)].filter(Boolean)
}
const saidByTitle = (e: Element, words: string): boolean => { for (let x: Element | null = e, n = 0; x && n < 6; x = x.parentElement, n++) if (flat(x.getAttribute('title')).includes(words)) return true; return false }

export function WholeNames() {
  const [said, setSaid] = useState<Said>(null), tip = useRef<HTMLSpanElement>(null), [place, setPlace] = useState<{ left: number; top: number; arrow: number; under: boolean } | null>(null)
  useEffect(() => {
    let wait = 0
    const off = () => { window.clearTimeout(wait); setSaid(null) }
    const show = (e: Element, words: string[], ms: number) => { window.clearTimeout(wait); if (!words.length) { setSaid(null); return } wait = window.setTimeout(() => { if (e.isConnected) setSaid({ words, at: e.getBoundingClientRect() }) }, ms) }
    const over = (ev: PointerEvent) => {
      if (ev.pointerType === 'touch' || !(ev.target instanceof Element) || ev.target.closest('.nds-tooltip--portal')) return
      const cell = ev.target.closest('.ag-cell') ?? ev.target, words = wordsAt(ev.target, false)
      show(cell, words.filter((w) => !saidByTitle(ev.target as Element, w)), 120)
    }
    const focus = (ev: FocusEvent) => { const e = ev.target; if (e instanceof Element && !e.matches('[role=dialog], main, body')) show(e, wordsAt(e, e.matches('.ag-cell, a, button, label, [role=option], [role=menuitem], [role=tab]')), 60) }
    const key = (ev: KeyboardEvent) => { if (ev.key === 'Escape') off() }
    document.addEventListener('pointerover', over); document.addEventListener('focusin', focus); document.addEventListener('focusout', off); document.addEventListener('pointerdown', off, true); document.addEventListener('keydown', key, true); window.addEventListener('scroll', off, true)
    return () => { window.clearTimeout(wait); document.removeEventListener('pointerover', over); document.removeEventListener('focusin', focus); document.removeEventListener('focusout', off); document.removeEventListener('pointerdown', off, true); document.removeEventListener('keydown', key, true); window.removeEventListener('scroll', off, true) }
  }, [])
  useLayoutEffect(() => {
    if (!said || !tip.current) { setPlace(null); return }
    const t = tip.current.getBoundingClientRect(), mid = said.at.left + Math.min(said.at.width, 260) / 2, left = Math.max(8, Math.min(mid - t.width / 2, document.documentElement.clientWidth - t.width - 8)), under = said.at.top - t.height - 8 < 8
    setPlace({ left, top: under ? said.at.bottom + 8 : said.at.top - t.height - 8, arrow: Math.max(10, Math.min(mid - left, t.width - 10)), under })
  }, [said])
  if (!said) return null
  return createPortal(
    <span className="nds-tooltip nds-tooltip--portal ads-whole" data-placement={place?.under ? 'bottom' : 'top'} style={{ left: place?.left ?? 0, top: place?.top ?? 0, visibility: place ? 'visible' : 'hidden', '--nds-tooltip-arrow-x': `${place?.arrow ?? 0}px` } as CSSProperties}>
      <span ref={tip} className="tip" role="tooltip">{said.words.map((w) => <span key={w} className="line">{w}</span>)}</span>
    </span>, document.body)
}
