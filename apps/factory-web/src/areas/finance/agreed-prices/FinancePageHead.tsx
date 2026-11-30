'use client'

import { useLayoutEffect } from 'react'
import { createPortal } from 'react-dom'
import { DetailHeader } from '@nexus/ui/patterns'
import { useBandSlot } from '../../../shell/office/band-slot'
import '../../../lib/agreed-grid/agreed-grid.css'

/**
 * owr-s4-3 / owr-s4-10 — the head of S4's two Finance price pages (Agreed prices, Prices by customer): the design's title ("Agreed prices
 * 2027", "Prices by customer") in the shell's band row. owr-s4-13 (look S4 K7, lead 14): no area word ("Finance") beside the title — the
 * design draws the title alone (as BASE took the shell's own area word out, owr-b-12 row B-1). The page claims the row while it is on
 * screen, as a record band does (shell/office/band-slot; before paint: no flash of the crumbs). owr-s4-10 (A7, P13): a person whose shell
 * draws no band row (no page of the Finance area, as Dina) still reads the title — the head then stands on top of the page (as
 * production's PageBand); the shut page of a person whose shell knows other Finance pages (Sam) reads the page's own title, never the
 * bare area.
 * owr-s4-14a (look S4 A7, P13 — Dina): where the shell draws no band row, the head IS the page's band row as the design draws it — from
 * the rail's edge to the right edge, right under the top bar, its line under it (prototype: the band of every page) — never a white box
 * inside the page's gutter. It reuses the shell's band row parts (the DS WorkspaceSubheader's band classes around the same dense
 * DetailHeader, as OfficeShellView draws it) and steps out of the page's gutter (agreed-grid.css `.fw-agr-band`). The sub-sidebar button
 * stays the shell's (a person with no Finance page has no Finance sub-sidebar).
 */
export function FinancePageHead({ title }: { title: string }) {
  const slot = useBandSlot()
  useLayoutEffect(() => slot.claim(), [slot.claim])
  if (slot.element) return createPortal(<DetailHeader dense title={title} status={slot.status} />, slot.element)
  return (
    <div className="nds-workspace-subheader fw-agr-band">
      <div className="nds-workspace-subheader-main">
        <DetailHeader dense title={title} />
      </div>
    </div>
  )
}
