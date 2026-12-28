'use client'

/**
 * Only names of things may end in "…", and then the whole name is there for the pointer and for the keyboard. This says it,
 * once for every page of the frame, also for a control of the design system that cuts a name (the picked line of a list, the
 * business in the bar): a `title` while the pointer is on it, the design system's bubble while the keyboard is.
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { bubbleAt, cutsFor, cutUnder, saidIn, wordsOf } from './cutNames'

const OWN = 'data-ads-cut'
export function CutNames() {
  const [name, setName] = useState<{ words: string[]; at: HTMLElement } | null>(null)
  useEffect(() => {
    let keys = false, titled: HTMLElement | null = null
    const untitle = () => { if (titled?.hasAttribute(OWN)) { titled.removeAttribute('title'); titled.removeAttribute(OWN) } titled = null }
    const onOver = (e: PointerEvent) => {
      if (!(e.target instanceof HTMLElement) || e.pointerType === 'touch' || (titled && titled.contains(e.target))) return
      untitle()
      const el = cutUnder(e.target)
      if (el && !el.title) { el.title = wordsOf(el); el.setAttribute(OWN, ''); titled = el }
    }
    const onFocus = (e: FocusEvent) => {
      const at = e.target instanceof HTMLElement && keys && e.target.matches(':focus-visible') ? e.target : null, cut = at ? cutsFor(at) : []
      setName(cut[0] ? { words: cut.map(wordsOf), at: cut[0] } : null)
    }
    const onKey = (e: KeyboardEvent) => { keys = true; if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') setName(null) }
    const off = () => { keys = false; setName(null) }, gone = () => setName(null)
    document.addEventListener('pointerover', onOver); document.addEventListener('focusin', onFocus); document.addEventListener('focusout', gone)
    document.addEventListener('keydown', onKey, true); document.addEventListener('pointerdown', off, true)
    return () => {
      untitle()
      document.removeEventListener('pointerover', onOver); document.removeEventListener('focusin', onFocus); document.removeEventListener('focusout', gone)
      document.removeEventListener('keydown', onKey, true); document.removeEventListener('pointerdown', off, true)
    }
  }, [])
  return name ? <Bubble key={name.words.join(' · ')} {...name} /> : null
}

function Bubble({ words, at }: { words: readonly string[]; at: HTMLElement }) {
  const ref = useRef<HTMLSpanElement>(null)
  // The other bubble came with the same focus: it is in the page before this looks, but not to be seen yet.
  const [twice, setTwice] = useState(false)
  const [place, setPlace] = useState<ReturnType<typeof bubbleAt> | null>(null)
  // The keyboard brings a control into sight by scrolling the page: the bubble goes with its name, and away when the name is out of sight.
  const [seen, setSeen] = useState(true)
  useLayoutEffect(() => {
    const mine = ref.current?.parentElement
    setTwice(saidIn([...document.body.children].filter((x) => x !== mine && x.classList.contains('nds-tooltip--portal')).map((x) => x.textContent ?? ''), words))
    const put = () => {
      const box = ref.current?.getBoundingClientRect()
      if (box) setPlace(bubbleAt(at.getBoundingClientRect(), box, { width: document.documentElement.clientWidth, height: window.innerHeight }))
    }
    const sight = new IntersectionObserver((all) => setSeen(all[all.length - 1]!.isIntersecting))
    put(); sight.observe(at); window.addEventListener('scroll', put, { capture: true, passive: true })
    return () => { sight.disconnect(); window.removeEventListener('scroll', put, { capture: true }) }
  }, [at, words])
  return createPortal(
    <span className="nds-tooltip nds-tooltip--portal" aria-hidden data-placement={place?.below ? 'bottom' : 'top'}
      style={{ left: place?.left ?? 0, top: place?.top ?? 0, visibility: place && seen && !twice ? 'visible' : 'hidden', '--nds-tooltip-arrow-x': `${place?.arrow ?? 0}px` } as CSSProperties}>
      <span ref={ref} className="tip">{words.join(' · ')}</span>
    </span>, document.body)
}
