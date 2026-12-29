'use client'

import { ShieldAlert } from 'lucide-react'
import type { CallCloser } from '@nexus/factory-domain/production/calls/closed'
import { FloorButton } from '@nexus/ui/floor'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import '../calls.css'

/**
 * The call of a person hurt was closed by somebody else: who (a role), and the red button again. Whoever closed it by mistake cannot leave
 * the person with a page that says help is coming.
 */
export function ClosedHurt({ by, label, onPress, held = null }: { readonly by: CallCloser; readonly label: string; readonly onPress: () => void; readonly held?: string | null }) {
  const fw = useFloorWords('floor-calls')
  return (
    <div className="fw-call-unsent" role="alert">
      <ShieldAlert aria-hidden />
      <div>
        <p className="fw-call-who">{fw(`closed.${by}`)}</p>
        <p>{fw('closed.again')}</p>
        <FloorButton size="lg" variant="danger" block data-hurt-button="true" icon={<ShieldAlert />} heldReason={held} onClick={onPress}>
          {label}
        </FloorButton>
      </div>
    </div>
  )
}
