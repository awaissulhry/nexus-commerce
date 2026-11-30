'use client'

import { Lock } from 'lucide-react'
import { EmptyState } from '@nexus/ui/components'
import { useT } from '../../i18n/provider'
import { NS, type AgreedDoor } from '../model'
import '../agreed-grid.css'

/**
 * owr-s4-3 — the price pages' shut page (prototype ui.js `lockPage`): a person without the price right (office: pricelists.view AND the
 * price grain; portal: a role that sees prices) reads "You may not open the prices." and why, in one card. Nothing is fetched before it:
 * the door decides from the session (the server refuses the read anyway). S4's four price pages draw this one; the words follow the door
 * (the office says "tu", the portal "voi").
 * owr-s4-20a (look S4 K12): the lock 26 px in its 52 px circle, as the design's `.empty > .ic` (prototype css/v2.css:608); the card's
 * room and words are agreed-grid.css `.fw-agr-shut`.
 */
export function PricesShut({ door }: { door: AgreedDoor }) {
  const t = useT(NS)
  return (
    <div className="fw-agr-shut">
      <EmptyState icon={<Lock size={26} aria-hidden />} title={t(`shut.title.${door}`)} description={t(`shut.body.${door}`)} />
    </div>
  )
}
