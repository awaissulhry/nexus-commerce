'use client'

import { HeartHandshake, X } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { useFloorWords } from '../../lib/floor-words/FloorWords'
import { useT } from '../../lib/i18n/provider'

/** "You help Team Noor today", with the way back: on the home page and on each basket of that team. */
export function HelpsTeamLine({ team, held, onStop }: { readonly team: string; readonly held: string | null; readonly onStop: () => void }) {
  const tb = useT('floor-basket')
  const fw = useFloorWords('floor-basket')
  return (
    <div className="fw-bk-needs" data-tone="info" role="status">
      <HeartHandshake aria-hidden="true" />
      <div className="fw-bk-needs-text">
        <span className="fw-bk-needs-title">{tb('lock.helps', { team })}</span>
      </div>
      <div className="fw-bk-needs-acts">
        <FloorButton size="md" variant="secondary" icon={<X />} heldReason={held} onClick={onStop}>
          {fw('lock.helpsStop')}
        </FloorButton>
      </div>
    </div>
  )
}
