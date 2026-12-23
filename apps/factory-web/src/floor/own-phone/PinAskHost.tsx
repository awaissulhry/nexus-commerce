'use client'

import { useEffect, useState, useSyncExternalStore } from 'react'
import { useConfirmFeedback } from '@nexus/ui/floor'
import type { ApiClient } from '../../lib/api/client'
import { floorStepUp } from '../tasks/shared/step-up'
import type { PinProblem } from '../tasks/shared/view/TaskParts'
import type { PinGate } from './pin-gate'
import { PinAsk } from './view/PinAsk'

/** Draws the PIN window while the gate asks, and proves the PIN (POST /floor/step-up). The PIN goes only into that request. */
export function PinAskHost({ gate, api, sessionEnded }: { readonly gate: PinGate; readonly api: ApiClient; readonly sessionEnded: () => Promise<void> }) {
  const { open } = useSyncExternalStore(gate.subscribe, gate.getSnapshot, gate.getSnapshot)
  const feedback = useConfirmFeedback()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<PinProblem>(null)
  useEffect(() => {
    if (open) return
    setBusy(false)
    setProblem(null)
  }, [open])

  const prove = async (pin: string) => {
    setBusy(true)
    setProblem(null)
    const answer = await floorStepUp(api, pin)
    setBusy(false)
    if (answer.ok) return gate.answer(true)
    if (answer.problem === 'signedOut') {
      gate.answer(false)
      return void sessionEnded()
    }
    feedback('error')
    setProblem(answer.problem)
  }

  return <PinAsk open={open} busy={busy} problem={problem} onPin={(pin) => void prove(pin)} onLeave={() => gate.answer(false)} />
}
