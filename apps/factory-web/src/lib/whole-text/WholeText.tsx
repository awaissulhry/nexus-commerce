'use client'

import { useEffect } from 'react'
import { wholeText, type Piece } from './whole-text'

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

/** Shows a text that ends in dots whole while the mouse rests on it, on every page; draws nothing itself. */
export function WholeText() {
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
      // A picture inside a text (an icon is no HTML element) stands for the box around it.
      const from = event.target instanceof Element ? event.target.closest<HTMLElement>(':not(svg, svg *)') : null
      if (event.pointerType === 'touch' || !from || from.closest(LEFT_ALONE)) return
      const boxes: HTMLElement[] = []
      for (let box: HTMLElement | null = from; box && box !== document.body && boxes.length < HINTS_UP; box = box.parentElement) boxes.push(box)
      const up = boxes.map((box): Piece => ({
        get cut() {
          return isCut(box)
        },
        text: () => wordsOf(box),
        title: box.getAttribute('title'),
      }))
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
  return null
}
