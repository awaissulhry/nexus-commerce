'use client'

/**
 * Outbound › FBA send window — "Limits for Auto within limits" (FBA v3 FW-37, boards F53 second and third state, F54
 * fifth state): the limits the run checked for this send, as its decision kept them (FB-21 `plan.decision`). Read only.
 */
import { CircleCheck, CircleHelp, CircleX } from 'lucide-react'

import type { FbaPlanDecision } from '@nexus/shared/fba-send'

import { CountMeter } from '@/design-system/charts/count-meter'

import { limitLines, type LimitLine } from './sendPlacementModel'
import s from './sendAutoLimits.module.css'

const ICON: Readonly<Record<LimitLine['state'], { icon: typeof CircleCheck; words: string }>> = {
  held: { icon: CircleCheck, words: 'holds' }, stopped: { icon: CircleX, words: 'stopped it' }, unknown: { icon: CircleHelp, words: 'not known' },
}

export function SendAutoLimits({ decision }: { decision: FbaPlanDecision }) {
  const lines = limitLines(decision)
  const held = lines.filter((l) => l.state === 'held').length
  const words = `${held} of ${lines.length} hold`
  return (
    <section className={s.panel} aria-label="Limits for Auto within limits">
      <div className={s.head}>
        <h4 className={s.title}>Limits for &quot;Auto within limits&quot;</h4>
        <CountMeter label="Limits that hold" value={held} max={lines.length} size="sm" tone="good" words={words} wordsText={words} />
      </div>
      <ul className={s.lines}>
        {lines.map((l) => {
          const { icon: Icon, words: state } = ICON[l.state]
          return (
            <li key={l.code} className={s.line} data-state={l.state}>
              <Icon size={14} role="img" aria-label={state} />
              <span>{l.label}</span>
              <b>{l.value}</b>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
