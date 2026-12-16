'use client'

/**
 * SupplyStoryTimeline — the "Supply story" of one SKU as a timeline (FBA v3 boards X02 desktop, X03 states, X04 phone):
 * what is ahead (hollow rings on a dashed line, "not yet happened"), then each day newest first under its heading
 * ("Today · Mon 14 Dec" on the info tint), every event one DS `Timeline` step with its time words, the page that did it
 * as a small tag, one muted detail line and at most one link.
 *
 *   <SupplyStoryTimeline label="Supply story GALE-JKT-BLK-M" groups={[
 *     { key: 'ahead', heading: 'Ahead · forecast and dates, not yet happened', steps: [{ key, label, tone: 'info',
 *       at: null, when: 'Fri 18 Dec', page: 'Inbound', detail: 'Supplier ETA (confirmed)', action: <Button …/> }] },
 *     { key: '2026-12-14', heading: 'Today · Mon 14 Dec', today: true, steps: [{ …, at: iso, when: '16:05', page: 'Alerts' }] },
 *   ]} />
 *
 * The host words everything (times, pages, details); this part only draws them. A group's heading is a picture for the
 * eye (each step says its own time); each group is its own list named by its heading. A step that arrived by the live
 * refresh carries `isNew`: a "New" tag after its label. Read only: nothing here changes anything.
 */
import type { ReactNode } from 'react'

import { Timeline, type TimelineStep } from '../../components/Timeline'
import { mergeLabels } from '../../lib/labels'
import { SUPPLY_LABELS, type SupplyLabels } from './SupplyLabels'
import './supply.css'

export interface SupplyStoryStep extends Omit<TimelineStep, 'tag'> {
  /** The page that did it, in words ("Outbound › FBA"): the small tag after the time. */
  page?: string | null
  /** Arrived by the live refresh while the story was open. */
  isNew?: boolean
}

export interface SupplyStoryGroup {
  key: string
  /** "Ahead · forecast and dates, not yet happened", "Today · Mon 14 Dec", "Sat 28 Nov · Fri 27 Nov". */
  heading: string
  /** Today's heading: on the info tint. */
  today?: boolean
  steps: readonly SupplyStoryStep[]
}

export interface SupplyStoryTimelineProps {
  groups: readonly SupplyStoryGroup[]
  /** The story's accessible name ("Supply story GALE-JKT-BLK-M"). */
  label: string
  labels?: Partial<SupplyLabels>
  className?: string
}

function step(s: SupplyStoryStep, newWord: string): TimelineStep {
  const { page, isNew, label, ...rest } = s
  const tag: ReactNode = page ? <span className="nds-supply-tl-pg">{page}</span> : undefined
  return {
    ...rest,
    label: isNew ? <>{label}<span className="nds-supply-tl-new">{newWord}</span></> : label,
    tag,
  }
}

export function SupplyStoryTimeline({ groups, label, labels, className }: SupplyStoryTimelineProps) {
  const words = mergeLabels(SUPPLY_LABELS, labels)
  return (
    <section className={['nds-supply-tl', className].filter(Boolean).join(' ')} aria-label={label}>
      {groups.filter((g) => g.steps.length > 0).map((g) => (
        <div key={g.key} className="nds-supply-tl-group">
          <p className={`nds-supply-tl-day${g.today ? ' is-today' : ''}`} aria-hidden><span>{g.heading}</span></p>
          <Timeline className="nds-supply-tl-list" label={g.heading} steps={g.steps.map((s) => step(s, words.storyNew))} />
        </div>
      ))}
    </section>
  )
}
