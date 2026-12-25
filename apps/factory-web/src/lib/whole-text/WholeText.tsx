'use client'

import { useEffect } from 'react'
import { wholeText, type Piece } from './whole-text'

/** Boxes around the pointer that are looked at for the page's own hint: farther up than a cut text is looked for. */
const HINTS_UP = 9

/** What a person types in is never read here: a field shows its text whole when the caret goes through it. */
const FIELDS = 'input, textarea, select, [contenteditable="true"]'

function isCut(box: HTMLElement): boolean {
  const wide = box.scrollWidth > box.clientWidth + 1
  const high = box.scrollHeight > box.clientHeight + 1
  if (!wide && !high) return false
  const style = getComputedStyle(box)
  if (wide && style.textOverflow === 'ellipsis' && (style.overflowX === 'hidden' || style.overflowX === 'clip')) return true
  return high && Number(style.webkitLineClamp) > 0
}

/** Shows a text that ends in dots whole while the mouse rests on it, on every page; draws nothing itself. */
export function WholeText() {
  useEffect(() => {
    let given: { box: HTMLElement; title: string; before: string | null } | null = null

    const takeBack = () => {
      // The page may have given the box another hint meanwhile: that one stays.
      if (given && given.box.getAttribute('title') === given.title) {
        if (given.before === null) given.box.removeAttribute('title')
        else given.box.setAttribute('title', given.before)
      }
      given = null
    }

    const over = (event: PointerEvent) => {
      takeBack()
      // A picture inside a text (an icon is no HTML element) stands for the box around it.
      const from = event.target instanceof Element ? event.target.closest<HTMLElement>(':not(svg, svg *)') : null
      if (event.pointerType === 'touch' || !from || from.closest(FIELDS)) return
      const boxes: HTMLElement[] = []
      for (let box: HTMLElement | null = from; box && box !== document.body && boxes.length < HINTS_UP; box = box.parentElement) boxes.push(box)
      const up = boxes.map((box): Piece => ({
        get cut() {
          return isCut(box)
        },
        text: () => box.innerText,
        title: box.getAttribute('title'),
      }))
      const found = wholeText(up)
      const box = found ? boxes[found.at] : undefined
      if (!found || !box) return
      given = { box, title: found.title, before: box.getAttribute('title') }
      box.setAttribute('title', found.title)
    }

    document.addEventListener('pointerover', over, { passive: true })
    return () => {
      document.removeEventListener('pointerover', over)
      takeBack()
    }
  }, [])
  return null
}
