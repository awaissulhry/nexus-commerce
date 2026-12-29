'use client'

import { useState } from 'react'
import { ArrowUpToLine, Clock, Hand, UserCheck } from 'lucide-react'
import { FloorButton, useConfirmFeedback } from '@nexus/ui/floor'
import { departmentToneClass } from '../../../lib/department/model'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { useT } from '../../../lib/i18n/provider'
import { useWhenGone } from '../../queue/when-gone'
import { useFloor } from '../../FloorApp'
import { GiveWindow } from '../../leader/GiveWindow'
import { setFirst, tellLate, type LATE_DAYS, type LateReason } from '../api'
import { basketNameOf, type BasketView } from '../model'
import { BASKET_NS } from '../parts'
import { problemWordsOf } from '../refusal'
import type { TaskProblem } from '../../tasks/shared/task-api'
import { LateWindow } from './LateWindow'
import '../basket.css'

/**
 * owb-fl6 steps 3–4 (design § 5zg C "The leader has 3 more in one row: Give to… · Do this first · Will be late") — the team leader's row
 * on the basket page, each button only where the read says the leader may (`can.give`, `can.flag`, `can.late`). Do this first is a toggle
 * (the basket goes on top for the workers); Will be late opens its window; Give to… the people of the team. owb-fl-f1c: Do this first
 * and Will be late are online first, kept on the phone with no network (floor-sync `production.baskets.flag` / `.late`); Give to… stays
 * online. owb-fl-lm2a (look match, P/floor.js floorBasket): a small "Team leader" caption, then three tiles (icon over the word); Will be
 * late outlined red, Do this first violet while on.
 */
export function LeaderRow({ view, onChanged }: { readonly view: BasketView; readonly onChanged: () => void }) {
  const { api, queue, queueSnapshot, online, sessionEnded } = useFloor()
  const tb = useT(BASKET_NS)
  const feedback = useConfirmFeedback()
  const fw = useFloorWords(BASKET_NS)
  const [give, setGive] = useState(false)
  const [late, setLate] = useState<{ readonly days: (typeof LATE_DAYS)[number] | null; readonly said: string | null } | null>(null)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<string | null>(null)
  /** What `said` says of waits on this phone: gone, and it says nothing (queue/when-gone.ts). */
  const [keptId, setKeptId] = useState<string | null>(null)
  useWhenGone(queueSnapshot.items, keptId === null ? [] : [keptId], () => {
    setKeptId(null)
    setSaid(null)
    onChanged()
  })
  const { can, basket, flags } = view
  if (!can.give && !can.flag && !can.late) return null

  // owr-s5-24 step 9 (b): a refusal in the floor's own words (../refusal.ts), never the office's English
  const failed = (problem: TaskProblem) => problemWordsOf(problem, tb)

  const toggleFirst = async () => {
    if (busy) return
    setBusy(true)
    const sent = await setFirst(api, queue, online, [basket.id], !flags.first).catch(() => null)
    setBusy(false)
    if (!sent) {
      feedback('error')
      return setSaid(tb('dock.failed'))
    }
    if (sent.kept) {
      feedback('success')
      setKeptId(sent.kept.clientEventId)
      return setSaid(tb('homePage.flash.saved', { code: basketNameOf(basket.code) }))
    }
    const answer = sent.answer
    if (!answer.ok) {
      if (answer.problem.kind === 'signedOut') return void sessionEnded()
      feedback('error')
      return setSaid(failed(answer.problem))
    }
    feedback('success')
    setSaid(tb(flags.first ? 'leader.firstOff' : 'leader.firstOn'))
    onChanged()
  }

  const sendLate = async (reason: LateReason) => {
    if (busy || !late || late.days === null) return
    setBusy(true)
    const sent = await tellLate(api, queue, online, [basket.id], late.days, reason).catch(() => null)
    setBusy(false)
    if (!sent) {
      feedback('error')
      return setLate({ ...late, said: tb('dock.failed') })
    }
    if (sent.kept) {
      feedback('success')
      setLate(null)
      setKeptId(sent.kept.clientEventId)
      return setSaid(tb('homePage.flash.saved', { code: basketNameOf(basket.code) }))
    }
    const answer = sent.answer
    if (!answer.ok) {
      if (answer.problem.kind === 'signedOut') return void sessionEnded()
      feedback('error')
      return setLate({ ...late, said: failed(answer.problem) })
    }
    feedback('success')
    setLate(null)
    setSaid(tb('late.told'))
    onChanged()
  }

  const held = busy ? tb('homePage.loading') : null
  return (
    <>
      <p className="fw-bk-cap" id="fw-bk-lead-cap">
        <UserCheck aria-hidden="true" />
        {tb('leader.row')}
      </p>
      <div className="fw-bk-lead" role="group" aria-labelledby="fw-bk-lead-cap">
        {can.give ? (
          <FloorButton size="md" variant="secondary" className="fw-bk-tile" icon={<Hand />} heldReason={held} onClick={() => setGive(true)}>
            {fw('leader.giveTo')}
          </FloorButton>
        ) : null}
        {can.flag ? (
          <FloorButton size="md" variant="secondary" className={flags.first ? `fw-bk-tile ${departmentToneClass('violet')}` : 'fw-bk-tile'} data-tone={flags.first ? 'first' : undefined} aria-pressed={flags.first} icon={<ArrowUpToLine />} heldReason={held} onClick={() => void toggleFirst()}>
            {fw('leader.doFirst')}
          </FloorButton>
        ) : null}
        {can.late ? (
          <FloorButton size="md" variant="secondary" className="fw-bk-tile fw-bk-red" icon={<Clock />} heldReason={held} onClick={() => setLate({ days: null, said: null })}>
            {fw('leader.willLate')}
          </FloorButton>
        ) : null}
      </div>
      {said ? (
        <p role="status" className="fw-bk-dock-note">
          {said}
        </p>
      ) : null}
      {can.give ? <GiveWindow open={give} onClose={() => setGive(false)} from={{ kind: 'basket', bundleId: basket.id, code: basket.code }} onChanged={onChanged} /> : null}
      {can.late ? (
        <LateWindow
          model={{ open: late !== null, code: basket.code, days: late?.days ?? null, said: late?.said ?? null, busy }}
          onAction={(action) => {
            if (action.type === 'close') return setLate(null)
            if (action.type === 'days') return setLate({ days: action.days, said: null })
            return void sendLate(action.reason)
          }}
        />
      ) : null}
    </>
  )
}
