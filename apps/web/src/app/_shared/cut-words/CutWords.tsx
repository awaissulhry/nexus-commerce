'use client'

/**
 * A text that is cut with "…" tells all of it, on every page: once in the root layout, nothing to write at the text itself.
 *
 *   the mouse      the cut text carries a `title` while the pointer is on it (read at that moment, so it is never an old one)
 *   the keyboard   the focused button, link, tab, row or choice shows the bubble of the design system with every word it cuts; Esc or the
 *                  next key takes it away
 *   the finger     a tap on a cut text that opens nothing shows the same bubble; the next tap takes it away
 *
 * Left alone: what has a hint of its own, and the cells of a grid (they tell their words themselves, NexusGrid).
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { cutsWords, placeOf, toldBy, wordsOf, type Place } from './cutBox'

const OWN = 'data-cut-words'
const NOT_HERE = '.nds-tooltip, .ag-cell, .ag-header-cell'
const CONTROL = 'a, button, summary, select, [role="button"], [role="tab"], [role="link"], [role="option"], [role="menuitem"], [role="radio"], [role="checkbox"], [role="switch"], [role="row"], tr[tabindex], li[tabindex], div[tabindex="0"]'
const MANY = 4

const cuts = (el: Element) => {
  const s = getComputedStyle(el)
  return cutsWords({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight, overflowX: s.overflowX, overflowY: s.overflowY, textOverflow: s.textOverflow, lineClamp: s.getPropertyValue('-webkit-line-clamp') })
}
const textOf = (el: Element) => (el instanceof HTMLElement ? el.innerText : el.textContent) ?? ''

/** The box around the pointer that cuts its words; a field shows its value. */
function cutBoxAt(target: Element): { el: HTMLElement; words: string } | null {
  if (target instanceof HTMLInputElement) {
    const held = target.type !== 'password' && document.activeElement !== target && target.scrollWidth - target.clientWidth > 1
    return held && target.value ? { el: target, words: wordsOf([target.value]) } : null
  }
  for (let el: Element | null = target, i = 0; el && i < 4 && el !== document.body; el = el.parentElement, i++) if (el instanceof HTMLElement && cuts(el)) return { el, words: wordsOf([textOf(el)]) }
  return null
}

/** Every cut text in the control that has the focus, or the box that cuts the control. */
function cutWordsIn(control: HTMLElement): string {
  const around = [control.parentElement, control.parentElement?.parentElement].find((el) => el && cuts(el))
  const inside = cuts(control) ? [control] : [...control.querySelectorAll('*')].slice(0, 200).filter(cuts).slice(0, MANY)
  return wordsOf((inside.length ? inside : around ? [around] : []).map(textOf))
}

export function CutWords() {
  const [tip, setTip] = useState<{ words: string; at: HTMLElement } | null>(null)
  useEffect(() => {
    let told: HTMLElement | null = null, byMouse = false
    const forget = () => { if (told?.hasAttribute(OWN)) { told.removeAttribute('title'); told.removeAttribute(OWN) } told = null }
    const over = (event: PointerEvent) => {
      if (event.pointerType === 'touch' || !(event.target instanceof Element) || told?.contains(event.target)) return
      forget()
      if (event.target.closest(NOT_HERE)) return
      const box = cutBoxAt(event.target)
      if (!box?.words || toldBy(box.el.closest('[title]')?.getAttribute('title'), box.words)) return
      told = box.el; told.setAttribute('title', box.words); told.setAttribute(OWN, '')
    }
    const show = (control: Element | null) => {
      const el = control instanceof HTMLElement && control.matches(CONTROL) && !control.closest(NOT_HERE) ? control : null
      const words = el ? cutWordsIn(el) : ''
      setTip(el && words ? { words, at: el } : null)
    }
    const focus = (event: FocusEvent) => { if (byMouse || !(event.target instanceof Element) || !event.target.matches(':focus-visible')) setTip(null); else show(event.target) }
    const blur = () => setTip(null)
    const down = () => { byMouse = true; forget(); setTip(null) }
    const tap = (event: PointerEvent) => {
      const at = event.target
      if (event.pointerType === 'mouse' || !(at instanceof Element) || at.closest(`${NOT_HERE}, ${CONTROL}, label, input, textarea`) || getComputedStyle(at).cursor === 'pointer') return
      const box = cutBoxAt(at)
      // After the tap the browser still takes the focus away from a field, and that closes a bubble.
      if (box?.words) setTimeout(() => setTip({ words: box.words, at: box.el }), 50)
    }
    const key = (event: KeyboardEvent) => { byMouse = false; if (event.key === 'Escape' || event.key === 'Enter') setTip(null) }
    // A list whose focus stays in its field names the choice it stands on.
    const moved = () => { const id = document.activeElement?.getAttribute('aria-activedescendant'); if (id) show(document.getElementById(id)) }
    const listen = [['pointerover', over], ['focusin', focus], ['focusout', blur], ['pointerdown', down], ['pointerup', tap], ['keydown', key], ['keyup', moved]] as Array<[string, EventListener]>
    for (const [name, work] of listen) document.addEventListener(name, work, true)
    return () => { forget(); for (const [name, work] of listen) document.removeEventListener(name, work, true) }
  }, [])
  return tip ? <Bubble words={tip.words} at={tip.at} gone={() => setTip(null)} /> : null
}

function Bubble({ words, at, gone }: { words: string; at: HTMLElement; gone(): void }) {
  const ref = useRef<HTMLSpanElement>(null), [place, setPlace] = useState<Place | null>(null), last = useRef(gone)
  last.current = gone
  useLayoutEffect(() => {
    const put = () => {
      if (!at.isConnected) { last.current(); return }
      const tip = ref.current?.getBoundingClientRect()
      if (tip) setPlace(placeOf(at.getBoundingClientRect(), tip, { width: document.documentElement.clientWidth, height: window.innerHeight }))
    }
    put()
    window.addEventListener('scroll', put, true); window.addEventListener('resize', put)
    return () => { window.removeEventListener('scroll', put, true); window.removeEventListener('resize', put) }
  }, [at, words])
  return createPortal(
    <span className="nds-tooltip nds-tooltip--portal" data-placement={place?.below ? 'bottom' : 'top'} style={{ left: place?.left ?? 0, top: place?.top ?? 0, visibility: place ? 'visible' : 'hidden', '--nds-tooltip-arrow-x': `${place?.arrow ?? 0}px` } as CSSProperties}>
      <span ref={ref} className="tip" role="tooltip" style={{ overflowWrap: 'anywhere', whiteSpace: 'pre-line' }}>{words}</span>
    </span>, document.body)
}
