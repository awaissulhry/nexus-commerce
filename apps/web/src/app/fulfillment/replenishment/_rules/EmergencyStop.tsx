'use client'

/**
 * Rules — Emergency stop (boards R14, R14b "Emergency stop is on", R15, R15P): one confirm, then
 * POST …/automation/emergency-disable-all switches every replenishment rule off. Rules keep their settings. Auto-PO is
 * not touched here: its switch lives only on the server (RULINGS O8).
 *
 * "Start again…" is Coming later: Nexus keeps no "stopped" state to lift; each rule is switched on again in the list.
 */
import { useCallback, useState, type ReactNode } from 'react'
import { OctagonX } from 'lucide-react'
import { Banner, Modal, useToast } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { commandConflictMessage, commandKeyFor, sendCommand } from '@/lib/command-key'
import { answerError, plural, whenWords } from '../_plan/planWords'
import { RESTART_LATER } from './automationModel'
import { RULES_API } from './rulesShared'

export interface EmergencyStop {
  /** Opens the confirm. */
  ask: () => void
  /** The confirm and, after a stop, the banner. */
  ui: ReactNode
}

export function useEmergencyStop(o: { heldReason: string | null; narrow: boolean; onDone: () => void }): EmergencyStop {
  const { toast } = useToast()
  const [asking, setAsking] = useState(false)
  const [stopped, setStopped] = useState<{ at: number; count: number } | null>(null)

  const stop = useCallback(async () => {
    setAsking(false)
    try {
      const res = await sendCommand<{ disabledCount?: number; error?: string }>(
        commandKeyFor('repl-rules-emergency-stop'),
        `${getBackendUrl()}${RULES_API}/automation/emergency-disable-all`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ domain: 'replenishment', reason: 'Emergency stop on Replenishment › Rules' }) },
      )
      if (res.conflict) { toast(commandConflictMessage(res.conflict, 'stop'), 'danger'); return }
      if (!res.response.ok) { toast(`Emergency stop did not run: ${answerError(res.body, res.response.status)}`, 'danger'); return }
      setStopped({ at: Date.now(), count: res.body?.disabledCount ?? 0 })
      o.onDone()
    } catch {
      toast('Not sure if the stop ran: Nexus did not answer. Press again: the same request never runs twice.', 'danger')
    }
  }, [toast, o])

  const ui = (
    <>
      {stopped && (
        <Banner tone="warning" title="All replenishment automation is stopped" action={<Button size="sm" variant="primary" touch={o.narrow} heldReason={RESTART_LATER}>Start again…</Button>}>
          You pressed Emergency stop {whenWords(stopped.at)}: {plural(stopped.count, 'rule', 'rules')} switched off. Rules keep their settings; no draft is made.
        </Banner>
      )}
      {asking && (
        <Modal
          open
          size="sm"
          onClose={() => setAsking(false)}
          title="Stop all replenishment automation?"
          subtitle="Every replenishment rule is switched off now, for this business. Rules keep their settings; switch each on again in the list. Auto-PO is set only on the server and stays as it is."
          footer={(
            <>
              <Button onClick={() => setAsking(false)}>Keep them on</Button>
              <Button variant="danger" heldReason={o.heldReason} onClick={() => void stop()}><OctagonX size={14} aria-hidden /> Stop all automation</Button>
            </>
          )}
        />
      )}
    </>
  )
  return { ask: () => setAsking(true), ui }
}
