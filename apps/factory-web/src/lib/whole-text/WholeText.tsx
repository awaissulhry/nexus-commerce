'use client'

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { ANSWERS, HELD, heldReasonOf, isTap, placeOf, type Place, type Touch } from './tap'
import { wholeText, type Piece } from './whole-text'
import './whole-text.css'

/** Boxes around the pointer that are looked at for the page's own hint: farther up than a cut text is looked for. */
const HINTS_UP = 9

/**
 * Left alone: what a person types in (a field shows its text whole when the caret goes through it), and a path of the
 * design system, which says itself whole. A cell of a list gets the design system's own hint first (`useCutCells`); it is
 * found here as the page's own. The box to choose from is a field too, but it shows a name that was chosen: that one is said whole.
 */
const LEFT_ALONE = 'input:not(.nds-combo-in), textarea, select, [contenteditable="true"], .nds-entitypath-tip'

/** Words in the page that the eye does not see: for a screen reader, a closed tooltip, the choices of a closed list. */
const UNSEEN = '.nds-vh, [role="tooltip"], select'

/** What the eye reads in this box, had it the room. */
function wordsOf(box: HTMLElement): string {
  if (box instanceof HTMLInputElement) return box.value
  if (!box.querySelector(UNSEEN)) return box.innerText
  const words: string[] = []
  const texts = document.createTreeWalker(box, NodeFilter.SHOW_TEXT)
  while (texts.nextNode()) {
    const parent = texts.currentNode.parentElement
    if (parent && !parent.closest(UNSEEN) && parent.checkVisibility({ visibilityProperty: true })) words.push(texts.currentNode.nodeValue ?? '')
  }
  return words.join(' ')
}

function isCut(box: HTMLElement): boolean {
  const wide = box.scrollWidth > box.clientWidth + 1
  const high = box.scrollHeight > box.clientHeight + 1
  if (!wide && !high) return false
  const style = getComputedStyle(box)
  if (wide && style.textOverflow === 'ellipsis' && (style.overflowX === 'hidden' || style.overflowX === 'clip')) return true
  return high && Number(style.webkitLineClamp) > 0
}

/** A picture inside a text (an icon is no HTML element) stands for the box around it. */
const boxAt = (target: EventTarget | null): HTMLElement | null => (target instanceof Element ? target.closest<HTMLElement>(':not(svg, svg *)') : null)

/** The boxes from the pointer up, and what the rule asks of them. */
function upFrom(from: HTMLElement): { readonly boxes: readonly HTMLElement[]; readonly up: readonly Piece[] } {
  const boxes: HTMLElement[] = []
  for (let box: HTMLElement | null = from; box && box !== document.body && boxes.length < HINTS_UP; box = box.parentElement) boxes.push(box)
  return {
    boxes,
    up: boxes.map((box): Piece => ({
      get cut() {
        return isCut(box)
      },
      text: () => wordsOf(box),
      title: box.getAttribute('title'),
    })),
  }
}

/**
 * Shows a text that ends in dots whole, on every page: while the mouse rests on it, and at a tap where nothing else answers one. A tap on a button that is
 * held says why, too: its own hint comes to the mouse and the keyboard only.
 */
export function WholeText() {
  useMouse()
  return <Tapped />
}

/** The bubble of a tap: the look of the design system's own hints. It goes with the next touch, a key, a scroll, or when its text goes. */
function Tapped() {
  const [said, setSaid] = useState<{ readonly text: string; readonly box: HTMLElement } | null>(null)
  const [place, setPlace] = useState<Place | null>(null)
  const bubble = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    let down: Touch | null = null
    const touch = (event: PointerEvent): Touch => ({ x: event.clientX, y: event.clientY, at: event.timeStamp })
    const away = () => setSaid(null)
    const press = (event: PointerEvent) => {
      down = event.pointerType === 'touch' && event.isPrimary ? touch(event) : null
      away()
    }
    const lift = (event: PointerEvent) => {
      const tapped = isTap(down, touch(event))
      down = null
      const from = tapped ? boxAt(event.target) : null
      const held = from?.closest<HTMLElement>(HELD)
      const why = held ? heldReasonOf(held) : null
      if (held && why) return setSaid({ text: why, box: held })
      if (!from || from.closest(ANSWERS) || from.closest(LEFT_ALONE) || getComputedStyle(from).cursor === 'pointer') return
      const { boxes, up } = upFrom(from)
      // A hint of the page that says the text already helps the mouse only: a finger never sees it.
      const found = wholeText(up) ?? wholeText(up.map((piece, at) => ({ cut: at === up.findIndex((one) => one.cut), text: piece.text, title: null })))
      if (found) setSaid({ text: found.title, box: boxes[found.at]! })
    }
    const lost = () => {
      down = null
    }
    document.addEventListener('pointerdown', press, true)
    document.addEventListener('pointerup', lift)
    document.addEventListener('pointercancel', lost)
    document.addEventListener('keydown', away, true)
    window.addEventListener('scroll', away, { capture: true, passive: true })
    window.addEventListener('blur', away)
    return () => {
      document.removeEventListener('pointerdown', press, true)
      document.removeEventListener('pointerup', lift)
      document.removeEventListener('pointercancel', lost)
      document.removeEventListener('keydown', away, true)
      window.removeEventListener('scroll', away, { capture: true })
      window.removeEventListener('blur', away)
    }
  }, [])

  useLayoutEffect(() => {
    if (!said || !bubble.current) return setPlace(null)
    const at = said.box.getBoundingClientRect()
    const own = bubble.current.getBoundingClientRect()
    setPlace(placeOf(at, own, { width: document.documentElement.clientWidth, height: window.innerHeight }))
    // The text goes (another page, another row in its cell) or moves: so does what was said of it.
    let frame = requestAnimationFrame(function look() {
      const now = said.box.getBoundingClientRect()
      if (!said.box.isConnected || Math.abs(now.top - at.top) >= 1 || Math.abs(now.left - at.left) >= 1) return setSaid(null)
      frame = requestAnimationFrame(look)
    })
    const changes = new MutationObserver(() => setSaid(null))
    changes.observe(said.box, { childList: true, characterData: true, subtree: true })
    return () => {
      cancelAnimationFrame(frame)
      changes.disconnect()
    }
  }, [said])

  if (!said) return null
  // Who listens has the whole text already: it is only the eye that sees dots.
  return createPortal(
    <span
      className="nds-tooltip nds-tooltip--portal fw-whole-text"
      aria-hidden="true"
      data-placement={place?.below ? 'bottom' : 'top'}
      style={{ left: place?.left ?? 0, top: place?.top ?? 0, visibility: place ? 'visible' : 'hidden', '--nds-tooltip-arrow-x': `${place?.arrow ?? 0}px` } as CSSProperties}
    >
      <span ref={bubble} className="tip">
        {said.text}
      </span>
    </span>,
    document.body,
  )
}

function useMouse(): void {
  useEffect(() => {
    let given: { box: HTMLElement; title: string; before: string | null } | null = null

    // The words under the pointer change (a list uses its cell for another row, somebody hides the amounts): the hint is old.
    const changes = new MutationObserver(() => takeBack())

    const takeBack = () => {
      changes.disconnect()
      // The page may have given the box another hint meanwhile: that one stays.
      if (given && given.box.getAttribute('title') === given.title) {
        if (given.before === null) given.box.removeAttribute('title')
        else given.box.setAttribute('title', given.before)
      }
      given = null
    }

    const over = (event: PointerEvent) => {
      takeBack()
      const from = boxAt(event.target)
      if (event.pointerType === 'touch' || !from || from.closest(LEFT_ALONE)) return
      const { boxes, up } = upFrom(from)
      const found = wholeText(up)
      const box = found ? boxes[found.at] : undefined
      if (!found || !box) return
      given = { box, title: found.title, before: box.getAttribute('title') }
      box.setAttribute('title', found.title)
      changes.observe(box, { childList: true, characterData: true, subtree: true })
    }

    document.addEventListener('pointerover', over, { passive: true })
    // A key may change what the page may show (the eye that hides the amounts) while the pointer rests.
    document.addEventListener('keydown', takeBack, true)
    window.addEventListener('blur', takeBack)
    return () => {
      document.removeEventListener('pointerover', over)
      document.removeEventListener('keydown', takeBack, true)
      window.removeEventListener('blur', takeBack)
      takeBack()
    }
  }, [])
}
