'use client'

/**
 * "Ship what we have" in the Waiting for stock bulk bar. On a narrow bar the DS hides the button's words
 * (`SelectionLabel`), so the button carries its name itself (`aria-label`) and, when it can run, the DS tooltip says
 * it on hover and focus. Held, the DS button's own tooltip says why instead.
 */
import { PackageCheck } from 'lucide-react'
import { Button, Tooltip } from '@/design-system/primitives'
import { SelectionLabel } from '@/design-system/grid/toolbars'

export const PART_SHIP_LABEL = 'Ship what we have'

export function PartShipButton({ onClick, heldReason }: { onClick: () => void; heldReason?: string }) {
  const button = (
    <Button size="sm" onClick={onClick} heldReason={heldReason} aria-label={PART_SHIP_LABEL}>
      <PackageCheck size={13} aria-hidden /> <SelectionLabel>{PART_SHIP_LABEL}</SelectionLabel>
    </Button>
  )
  return heldReason ? button : <Tooltip label={PART_SHIP_LABEL} portal>{button}</Tooltip>
}
