'use client'

/**
 * Outbound › Pick lists — the visual pass's parts (P1 spec §3.2; boards O11PickLists, O11PickListsPhone, O13Batch):
 *
 *   ProgressLine   CountMeter ring "2/6" + "2 of 6 shipments picked today" + "7 units to pick in 5 bins"
 *   WalkStrip      "Walk  A [A-03-2] [A-05-3]  B [B-01-4] …  1 of 5 bins ticked on this device · next A-05-3": a bin
 *                  pill per bin in walk order (every row without a bin is one "No bin" pill), the ticked ones filled (green with a dot), the next one lit; a press
 *                  goes to that row
 *   OnHandMeter    the have / need bar of a row (StageBar meter sm): "1 of 9 on hand"; red "to pick · only 1 on hand"
 *   ShipByWhen     the DueCell bar for a ship-by today or passed, else "Fri 11 Dec 18:00"
 */
import type { ReactNode } from 'react'
import { CountMeter } from '@/design-system/charts/count-meter'
import { StageBar } from '@/design-system/charts/stage-bar'
import { DueCell } from '@/design-system/components/DueCell'
import { Pill } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { crossLinkHref } from '../_lib/outboundLinks'
import { whenWords } from '../../_lib/whenWords'
import { onHandView, shipByBar, type ProgressView, type WalkAisle } from './walkModel'
import type { PickLine } from './pickModel'
import s from './pick.module.css'
import { DUE_BAR_WORDS } from '../../_lib/ageWords'

export function ProgressLine({ view, label, children }: { view: ProgressView; label: string; children?: ReactNode }) {
  return (
    <div className={s.prog}>
      {view.ring && (
        <CountMeter
          shape="ring"
          size="md"
          label={label}
          value={view.ring.value}
          max={view.ring.max}
          tone={view.ring.max > 0 && view.ring.value === view.ring.max ? 'good' : undefined}
          words={<><b>{view.ring.value}</b> {view.ring.words}</>}
          wordsText={view.ring.text}
        />
      )}
      <span className={s.progWords}>{view.sub}</span>
      {children}
    </div>
  )
}

const PILL_TONE = { done: 'success', next: 'info', todo: 'neutral' } as const

export function WalkStrip({ walk, onGo }: { walk: { aisles: WalkAisle[]; words: string }; onGo: (key: string) => void }) {
  return (
    <div className={s.walk} role="group" aria-label="Walk order">
      <span className={s.walkLabel}>Walk</span>
      <ol>
        {walk.aisles.map((a, i) => (
          <li key={`${a.letter}-${i}`}>
            {a.letter && <span className={s.aisle} aria-hidden>{a.letter}</span>}
            {a.bins.map((b) => (
              <Pill
                key={b.bin}
                tone={PILL_TONE[b.state]}
                dot={b.state === 'done'}
                size={b.state === 'next' ? 'md' : undefined}
                aria-label={b.aria}
                aria-current={b.state === 'next' ? 'step' : undefined}
                onClick={() => onGo(b.key)}
              >
                {b.bin}
              </Pill>
            ))}
          </li>
        ))}
      </ol>
      <span className={s.walkWords}>{walk.words}</span>
    </div>
  )
}

/** The have / need bar; a row without a bin keeps its "No bin" words (the caller's). */
export function OnHandMeter({ line, link = true }: { line: Pick<PickLine, 'bin' | 'onHand' | 'quantity' | 'sku'>; link?: boolean }) {
  const view = onHandView(line)
  if (!view) return null
  const bar = (
    <StageBar
      variant="meter"
      size="sm"
      label="On hand"
      segments={[{ id: 'pick', label: 'to pick', value: view.need, tone: view.short ? 'bad' : 'good' }]}
      max={view.short ? view.need : view.have}
      words={<span className={view.short ? 'is-over' : undefined}><b>{view.need}</b> {view.words}</span>}
      wordsText={view.aria}
    />
  )
  if (!link) return <span className={s.onHand}>{bar}</span>
  return (
    <Link href={crossLinkHref('stockProduct', line.sku)} className={s.onHand} title="Opens the product in Stock (bins, holds, movements)">
      {bar}
    </Link>
  )
}

export function ShipByWhen({ iso, now = Date.now() }: { iso: string | null; now?: number }) {
  if (!iso) return <span className="nds-cell-muted">—</span>
  if (shipByBar(iso, now)) return <span title={`Ship by ${whenWords(iso, { now })}`}><DueCell variant="bar" value={{ due: iso }} now={now} lateInHours labels={DUE_BAR_WORDS} /></span>
  return <span>{whenWords(iso, { now })}</span>
}
