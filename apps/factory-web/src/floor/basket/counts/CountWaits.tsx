'use client'

import { useMemo, useState } from 'react'
import { Check, Hourglass, X } from 'lucide-react'
import { FloorButton, useConfirmFeedback } from '@nexus/ui/floor'
import { newIdempotencyKey } from '../../../lib/api/client'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { useT } from '../../../lib/i18n/provider'
import { useFloor } from '../../FloorApp'
import { approveCorrection, refuseCorrection } from '../../tasks/lineview/api'
import { answerCall } from '../help/api'
import { isPieceCall } from '../../tasks/help/six'
import type { CallFlag, CountWaits as Waits } from '../api'
import { problemWordsOf } from '../refusal'
import { useCountReasons } from './use-reasons'
import './counts.css'

/** "1 good · 1 bad: Tear or hole": the new count, each reason with its number where there are several. */
export function countWords(waits: Pick<Waits, 'good' | 'scrap' | 'rework' | 'lines'>, labelOf: (kind: 'SCRAP' | 'REWORK', reason: string) => string, t: (key: string, values?: Record<string, string | number>) => string): string {
  const kind = (list: 'SCRAP' | 'REWORK', key: string, count: number) => {
    if (count === 0) return null
    const lines = waits.lines.filter((line) => line.kind === list)
    return `${t(key, { count })}: ${lines.map((line) => (lines.length > 1 ? `${line.quantity} × ${labelOf(list, line.reason)}` : labelOf(list, line.reason))).join(', ')}`
  }
  return [t('waits.good', { count: waits.good }), kind('SCRAP', 'waits.bad', waits.scrap), kind('REWORK', 'waits.repair', waits.rework)].filter(Boolean).join(' · ')
}

/**
 * A basket that came back, with something bad in it: its new count waits for a yes. The team leader gives it here, on the basket's own page
 * (their PIN is asked over it), and the basket goes on by itself with the good ones; everybody else reads that the leader has it.
 */
export function CountWaits({ waits, problem, onChanged }: { readonly waits: Waits; readonly problem: Pick<CallFlag, 'callId' | 'typeCode'> | null; readonly onChanged: () => void }) {
  const { api, me, online, queue, sessionEnded } = useFloor()
  const t = useT('floor-counts')
  const tb = useT('floor-basket')
  const fw = useFloorWords('floor-counts')
  const feedback = useConfirmFeedback()
  const reasons = useCountReasons(true)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<string | null>(null)
  // The same press sent again (after the PIN, or a weak network) is the same answer.
  const keys = useMemo(() => ({ of: waits.requestId, yes: newIdempotencyKey(), no: newIdempotencyKey() }), [waits.requestId])
  const answers = !waits.mine && (me?.permissions.includes('floor.lead') ?? false)
  const labelOf = (kind: 'SCRAP' | 'REWORK', code: string) => reasons.tiles(kind).find((tile) => tile.id === code)?.label ?? code
  const answer = async (yes: boolean) => {
    setBusy(true)
    setSaid(null)
    const row = { id: waits.requestId, version: waits.version }
    const sent = yes ? await approveCorrection(api, row, keys.yes) : await refuseCorrection(api, row, 'RECORDED_RIGHT', null, keys.no)
    setBusy(false)
    if (!sent.ok) {
      if (sent.problem.kind === 'signedOut') return void sessionEnded()
      feedback('error')
      // Moved on by hand before the answer, and counted there with the old number: that count is corrected first.
      const taken = sent.problem.kind === 'refused' && sent.problem.code === 'LESS_THAN_TAKEN'
      return setSaid(sent.problem.kind === 'stepUp' ? t('waits.pin') : taken ? t('waits.taken') : problemWordsOf(sent.problem, tb))
    }
    feedback('success')
    // The call that brought them here is answered with it.
    if (problem && isPieceCall(problem.typeCode)) await answerCall(queue, problem.callId, 'SOLVED').then(() => queue.sync()).catch(() => undefined)
    onChanged()
  }
  const held = busy ? t('sending') : online ? null : t('correct.offline')
  return (
    <div className="fw-bk-needs" data-tone="warning" role="status">
      <Hourglass aria-hidden="true" />
      <div className="fw-bk-needs-text">
        <span className="fw-bk-needs-title">{fw(answers ? 'waits.yours' : 'waits.title')}</span>
        <span>{countWords(waits, labelOf, t)}</span>
        {answers ? null : t('waits.line')}
        {said ? <span role="alert">{said}</span> : null}
      </div>
      {answers ? (
        <div className="fw-cnt-answer">
          <FloorButton size="lg" variant="secondary" icon={<X />} heldReason={held} onClick={() => void answer(false)}>
            {fw('waits.no')}
          </FloorButton>
          <FloorButton size="lg" variant="primary" icon={<Check />} heldReason={held} onClick={() => void answer(true)}>
            {fw('waits.yes')}
          </FloorButton>
        </div>
      ) : null}
    </div>
  )
}
