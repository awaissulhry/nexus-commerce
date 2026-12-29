'use client'

import { useEffect } from 'react'
import { placeAgain } from './details-box'
import './details-box.css'

const BOX = '.nds-detailpop'
/** The room beside the button, as the design system says it to the box: its limit. */
const ROOM = '--nds-popover-room'
const USES = ['pointerdown', 'keydown', 'wheel'] as const

/** Watches one open details box until it is shut: when its words change it is placed again, in its new height. */
function watchBox(box: HTMLElement): () => void {
  let placed = box.getBoundingClientRect().height
  let used = false
  let frame = 0
  const use = () => {
    used = true
  }
  const look = () => {
    frame = 0
    if (!box.isConnected) return
    const { top } = box.getBoundingClientRect()
    // How high it would be without the limit of the side it stands on: the other side may have more room. Never while somebody uses it: without its limit
    // it has nothing to roll, the browser takes it back to its first line, and who reads farther down is thrown there.
    const room = used ? '' : box.style.getPropertyValue(ROOM)
    if (room) box.style.removeProperty(ROOM)
    const { height } = box.getBoundingClientRect()
    // The design system places an open box when anything rolls, and measures it then.
    if (placeAgain({ top, height, placed, window: window.innerHeight, used })) box.dispatchEvent(new Event('scroll'))
    if (room && box.style.getPropertyValue(ROOM) === '') box.style.setProperty(ROOM, room)
    placed = height
  }
  const changes = new MutationObserver(() => {
    if (frame === 0) frame = requestAnimationFrame(look)
  })
  changes.observe(box, { childList: true, characterData: true, subtree: true })
  for (const name of USES) box.addEventListener(name, use, { capture: true, passive: true })
  return () => {
    changes.disconnect()
    cancelAnimationFrame(frame)
    for (const name of USES) box.removeEventListener(name, use, true)
  }
}

/** Every details box stands whole in the window when its words come after it opened; draws nothing itself. Stands once in the root layout. */
export function DetailsBoxes() {
  useEffect(() => {
    const open = new Map<HTMLElement, () => void>()
    // The design system hangs each of them on the page's body itself.
    const boxes = new MutationObserver((records) => {
      for (const { addedNodes, removedNodes } of records) {
        for (const node of removedNodes) {
          if (!(node instanceof HTMLElement)) continue
          open.get(node)?.()
          open.delete(node)
        }
        for (const node of addedNodes) if (node instanceof HTMLElement && node.matches(BOX) && !open.has(node)) open.set(node, watchBox(node))
      }
    })
    boxes.observe(document.body, { childList: true })
    return () => {
      boxes.disconnect()
      for (const stop of open.values()) stop()
    }
  }, [])
  return null
}
