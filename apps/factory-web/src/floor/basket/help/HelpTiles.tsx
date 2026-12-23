'use client'

import type { HelpRead } from './api'
import { HelpWindow } from './HelpWindow'
import './help2.css'

/** What a tile of the basket reads: the basket as the page read it, and how to read it again. */
export interface TileProps {
  readonly read: HelpRead
  readonly onChanged?: () => void
}

export interface WindowProps {
  readonly open: boolean
  readonly onClose: () => void
  readonly read: HelpRead
  readonly onChanged?: () => void
}

/**
 * The basket's ONE help window: "What is wrong?" with the six pictures, the basket known. The red Help of the page's head opens it, and so
 * do the page's "Ask your team leader" buttons (a hold, not on its route, restricted): one window for every trouble, so the basket has no
 * Problem and no Ask of its own beside the red Help.
 */
export const AskWindow = (props: WindowProps) => <HelpWindow group="ALL" {...props} />
