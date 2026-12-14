'use client'

/**
 * Outbound v2 — a link that leaves the Outbound area (P1 §1b, §2f): a real workspace Link to `crossLinkHref(to, arg)`
 * with the board's words from `CROSS_LINKS` ("Opens Product in Nexus", "Holds"), drawn as the DS link button.
 */
import Link from '@/lib/workspaces/Link'
import { Button } from '@/design-system/primitives'
import { CROSS_LINKS, crossLinkHref, type CrossLinkId } from '../_lib/outboundLinks'

export interface OpensInNexusProps {
  to: CrossLinkId
  /** The id, SKU or order the target page opens on. */
  arg?: string
}

export function OpensInNexus({ to, arg }: OpensInNexusProps) {
  return (
    <Button variant="link" asChild>
      <Link href={crossLinkHref(to, arg)}>{CROSS_LINKS[to].words}</Link>
    </Button>
  )
}
