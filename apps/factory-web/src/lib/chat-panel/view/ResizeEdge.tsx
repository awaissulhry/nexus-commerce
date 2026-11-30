'use client'

import type { ReactElement } from 'react'
import { CHAT_DEFAULT, CHAT_MAX, CHAT_MIN, stepOf } from '../width'

/**
 * owr-s1-4 step 4.1 (design § 5t; prototype chat.js :250-256 — drag, double click, ← →; round 36: a click gives the edge the focus) — the
 * panel's start edge: a `separator` in the Tab order (`aria-valuenow` = the width). Drag it wider or narrower; ← +24, → −24; double
 * click = 400; Enter does nothing. The container clamps (cp/width.ts clampWidth) and keeps the width (`keep`: on release, a key, a double
 * click). Hidden under 720 px (chat-panel.css).
 */
export function ResizeEdge({ width, label, hint, onWidth }: { width: number; label: string; hint: string; onWidth: (width: number, keep: boolean) => void }): ReactElement {
  return (
    <div
      className="fw-cp-edge"
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      title={hint}
      aria-valuemin={CHAT_MIN}
      aria-valuemax={CHAT_MAX}
      aria-valuenow={Math.round(width)}
      tabIndex={0}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        event.preventDefault()
        const edge = event.currentTarget
        edge.focus()
        const panel = edge.parentElement
        if (!panel) return
        const rect = panel.getBoundingClientRect()
        const rtl = getComputedStyle(panel).direction === 'rtl'
        document.body.classList.add('fw-cp-resizing')
        const move = (next: PointerEvent) => onWidth(rtl ? next.clientX - rect.left : rect.right - next.clientX, false)
        const up = (last: PointerEvent) => {
          document.removeEventListener('pointermove', move)
          document.removeEventListener('pointerup', up)
          document.body.classList.remove('fw-cp-resizing')
          onWidth(rtl ? last.clientX - rect.left : rect.right - last.clientX, true)
        }
        document.addEventListener('pointermove', move)
        document.addEventListener('pointerup', up)
      }}
      onDoubleClick={() => onWidth(CHAT_DEFAULT, true)}
      onKeyDown={(event) => {
        const rtl = getComputedStyle(event.currentTarget).direction === 'rtl'
        const step = stepOf(event.key) * (rtl ? -1 : 1)
        if (!step) return
        event.preventDefault()
        onWidth(width + step, true)
      }}
    />
  )
}
