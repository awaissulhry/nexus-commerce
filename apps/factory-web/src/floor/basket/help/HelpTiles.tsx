'use client'

import { useState } from 'react'
import { TriangleAlert, UserCheck } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { departmentToneClass } from '../../../lib/department/model'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import type { HelpRead } from './api'
import type { AskTo } from './model'
import { HelpWindow } from './HelpWindow'
import './help2.css'

/**
 * owb-fl8 — two of the basket's four tiles (Problem · Ask · Photo · Notes, one row, fl5's page draws the row): each tile is ONE
 * button (48 px and more, icon above its word) that opens its own window. One tap opens, one tap tells it. owb-fl-lm2a (look match,
 * P/floor.js floorBasket): Problem outlined red with red words, Ask filled purple, Photo and Notes plain.
 * owr-s5-40 step 2 (P/floor.js:57 tile `FW(word)`): on an Urdu floor a tile's word is the Urdu word above its small English word.
 */

export interface TileProps {
  readonly read: HelpRead
  readonly onChanged?: () => void
}

/** Problem: the red tile → the Problem window. */
export function ProblemTile({ read, onChanged }: TileProps) {
  const fw = useFloorWords('floor-help2')
  const [open, setOpen] = useState(false)
  return (
    <>
      <FloorButton className="fw-h2-tile" data-tone="danger" variant="secondary" icon={<TriangleAlert />} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
        {fw('tile.problem')}
      </FloorButton>
      <ProblemWindow open={open} onClose={() => setOpen(false)} read={read} onChanged={onChanged} />
    </>
  )
}

/** Ask: → the Ask window (who answers is fixed by the ask). */
export function AskTile({ read, onChanged }: TileProps) {
  const fw = useFloorWords('floor-help2')
  const [open, setOpen] = useState(false)
  return (
    <>
      <FloorButton className={`fw-h2-tile ${departmentToneClass('purple')}`} data-tone="ask" variant="secondary" icon={<UserCheck />} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
        {fw('tile.ask')}
      </FloorButton>
      <AskWindow open={open} onClose={() => setOpen(false)} read={read} onChanged={onChanged} />
    </>
  )
}

export interface WindowProps {
  readonly open: boolean
  readonly onClose: () => void
  readonly read: HelpRead
  readonly onChanged?: () => void
  /** The Ask window: whom it asks first ("Ask your team leader" opens it on the team leader). */
  readonly to?: AskTo
}

/** The Problem window on its own (fl5 may open it from elsewhere). */
export const ProblemWindow = (props: WindowProps) => <HelpWindow group="PROBLEM" {...props} />

/** The Ask window on its own: fl5's "Ask your team leader" (a hold, not on its route, restricted) opens it. */
export const AskWindow = (props: WindowProps) => <HelpWindow group="ASK" {...props} />
