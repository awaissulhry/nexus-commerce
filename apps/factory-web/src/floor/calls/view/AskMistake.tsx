'use client'

import { useState } from 'react'
import { Undo2, X } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import '../calls.css'

/** "By mistake" ends a call that somebody may be coming to: it asks once, on every device. */
export function AskMistake({ label, onYes }: { readonly label: string; readonly onYes: () => void }) {
  const fw = useFloorWords('floor-calls')
  const [asks, setAsks] = useState(false)
  if (!asks) {
    return (
      <FloorButton size="md" variant="quiet" icon={<Undo2 />} onClick={() => setAsks(true)}>
        {label}
      </FloorButton>
    )
  }
  return (
    <div className="fw-call-alone" role="alert">
      <p className="fw-call-state">{fw('alone.askMistake')}</p>
      <FloorButton size="lg" variant="primary" block icon={<X />} onClick={() => setAsks(false)}>
        {fw('alone.noMistake')}
      </FloorButton>
      <FloorButton size="lg" variant="secondary" block icon={<Undo2 />} onClick={onYes}>
        {fw('alone.yesMistake')}
      </FloorButton>
    </div>
  )
}
