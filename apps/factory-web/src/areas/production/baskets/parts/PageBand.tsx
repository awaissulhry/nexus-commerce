'use client'

import { useLayoutEffect, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { DetailHeader } from '@nexus/ui/patterns'
import { useBandSlot } from '../../../../shell/office/band-slot'
import '../baskets.css'

/**
 * owb-fl-lm3b (look match: P/office.js page heads — "Baskets board" + a grey line "Tap a basket to move it, give it to a person or print
 * its card."; "Chains" + "Standard products: each person does one step.") — the page's head in the shell's band row, through the shell's
 * own band slot (B-TH-213, as the record frames do): the page's name and its one grey line, and the page's ONE ⓘ (its keys) at the end.
 * Where the shell has no band row (a design case, a window) it stands on top of the page instead. No shell change.
 */
export function PageBand({ title, line, info }: { readonly title: string; readonly line: string; readonly info?: ReactNode }) {
  const slot = useBandSlot()
  // The band row is claimed while the page is on screen (before paint: no flash of the crumbs).
  useLayoutEffect(() => slot.claim(), [slot.claim])
  const header = <DetailHeader dense title={title} meta={<span className="fw-bb-band-line">{line}</span>} actions={info} />
  return slot.element ? createPortal(header, slot.element) : <div className="fw-bb-band">{header}</div>
}
