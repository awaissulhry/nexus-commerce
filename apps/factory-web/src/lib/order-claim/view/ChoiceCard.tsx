'use client'

import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { RadioCard } from '@nexus/ui/primitives'

/**
 * ds-controls 2026-12-19 (PR-C; the Owner: "not aligning with the Nexus design system … make sure it is all fixed") — the design's
 * choice card (prototype ship.js:188-193 `claimModal`, v2.css:856-858 `.choice` `.ch-i` `.ch-t` `.ch-r`) on the DS RadioCard, for the
 * claim window (both doors) and the portal's "I paid" window. It was a hand-drawn radio (`.fw-pord-choice-r`: 20 px, its own edge and a
 * radial-gradient dot); now the radio is the DS's own, so it looks, sizes and takes focus as every DS radio does. The card keeps the
 * design's look (claim-window.css `.fw-pord-choice`): the icon tile drawn first, the title and its small line,
 * the DS radio at the right; the picked card filled (the RadioCard's `selected`, class `on`). One radio group by `name`: the browser's
 * own keys (one Tab stop, the arrows move and pick).
 * ds-controls PR-D (2026-12-19): the tile is the RadioCard's `leading` and the radio its `markAt="end"` — the DS places both
 * (the tile first, the radio on the right), so claim-window.css no longer moves them with `order`.
 */
export function ChoiceCard({ name, value, on, icon: Icon, title, line, onPick }: { name: string; value: string; on: boolean; icon: LucideIcon; title: ReactNode; line: ReactNode; onPick?: (() => void) | undefined }) {
  return (
    <RadioCard
      className="fw-pord-choice"
      name={name}
      value={value}
      checked={on}
      selected={on}
      onChange={() => onPick?.()}
      title={title}
      description={line}
      markAt="end"
      leading={
        <span className="fw-pord-choice-i" aria-hidden="true">
          <Icon size={17} />
        </span>
      }
    />
  )
}
