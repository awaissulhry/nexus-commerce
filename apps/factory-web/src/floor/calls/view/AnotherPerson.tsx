'use client'

import { useEffect, useState } from 'react'
import { UserPlus } from 'lucide-react'
import { CALL_LIMITS } from '@nexus/factory-domain/production/calls/rules'
import { FloorButton } from '@nexus/ui/floor'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { useT } from '../../../lib/i18n/provider'

const REST_MS = CALL_LIMITS.anotherPressMs + 1_000

/**
 * Another person is hurt: a call of its own. It rests a moment after the last call, which would take the press for its second tap, and says why.
 * `waits`: the last call waits on this device for a network; this one is kept beside it.
 */
export function AnotherPerson({ sentAt, waits = false, onPress }: { readonly sentAt: string; readonly waits?: boolean; readonly onPress: () => void }) {
  const t = useT('floor-calls')
  const fw = useFloorWords('floor-calls')
  const why = waits ? 'notSent.rests' : 'alone.rests'
  const left = () => Math.min(REST_MS, Date.parse(sentAt) + REST_MS - Date.now())
  const [rests, setRests] = useState(() => left() > 0)
  useEffect(() => {
    const wait = left()
    setRests(wait > 0)
    if (wait <= 0) return
    const timer = window.setTimeout(() => setRests(false), wait)
    return () => window.clearTimeout(timer)
  }, [sentAt])
  return (
    <>
      <FloorButton size="lg" variant="danger" block data-hurt-button="true" icon={<UserPlus />} heldReason={rests ? t(why) : null} onClick={onPress}>
        {fw('alone.another')}
      </FloorButton>
      {rests ? <p className="fw-call-state">{fw(why)}</p> : null}
    </>
  )
}
