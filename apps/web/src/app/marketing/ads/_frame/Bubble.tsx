'use client'

/** The dark bubble over a thing, in the window and not in its list or card. It goes with the thing when the page scrolls, and away with it. */
import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { bubbleAt, saidIn } from './cutNames'

export function Bubble({ words, at, under }: { words: readonly string[]; at: HTMLElement; /** Under it, when there is room: a field has its label above. */ under?: boolean }) {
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
      if (box) setPlace(bubbleAt(at.getBoundingClientRect(), box, { width: document.documentElement.clientWidth, height: window.innerHeight }, under))
    }
    const sight = new IntersectionObserver((all) => setSeen(all[all.length - 1]!.isIntersecting))
    put(); sight.observe(at); window.addEventListener('scroll', put, { capture: true, passive: true })
    return () => { sight.disconnect(); window.removeEventListener('scroll', put, { capture: true }) }
  }, [at, words, under])
  return createPortal(
    <span className="nds-tooltip nds-tooltip--portal" aria-hidden data-placement={place?.below ? 'bottom' : 'top'}
      style={{ left: place?.left ?? 0, top: place?.top ?? 0, visibility: place && seen && !twice ? 'visible' : 'hidden', '--nds-tooltip-arrow-x': `${place?.arrow ?? 0}px` } as CSSProperties}>
      <span ref={ref} className="tip">{words.join(' · ')}</span>
    </span>, document.body)
}
