'use client'

/**
 * SupplyLadderBar — the counts of a list per ladder level, for a list header (FBA v3 boards X05 Stock › Overview and
 * X09 Replenishment › Suggestions, "Supply status" in place of the old status / urgency bar). It IS the DS `StageBar`
 * (share look) with the ladder's five parts in the ladder's tones and words: Out · Critical · Low · OK · Over.
 *
 *   <SupplyLadderBar counts={{ OUT: 14, CRITICAL: 9, LOW: 21, OK: 130, OVER: 12 }} selected={filter} onSelect={setFilter} />
 *
 * - A part is the list's filter: with `onSelect` each chip is a toggle (`aria-pressed`; one Tab stop, ← → Home End,
 *   Esc clears); with `hrefs` each chip is a link; with neither, a legend.
 * - A level with no SKUs is held: its chip stays, `aria-disabled`, and says "No SKUs here".
 * - The summary defaults to "186 SKUs · 14 out (8 %) · 23 critical or out"; a page passes its own words.
 * Read only: a filter, never a change.
 */
import { SUPPLY_LEVELS, type SupplyLevel } from '@nexus/shared/supply-status'
import type { ReactNode } from 'react'

import { StageBar, type StageBarLinkComponent, type StageBarProps, type StageSegment } from '../../charts/stage-bar'
import { mergeLabels } from '../../lib/labels'
import { SUPPLY_LABELS, type SupplyLabels } from './SupplyLabels'
import { SUPPLY_BAR_TONE, supplyCountPct, supplyCountsTotal, type SupplyCounts } from './supplyModel'

export interface SupplyLadderBarProps {
  /** SKUs per level; a level left out counts 0. */
  counts: SupplyCounts
  /** The levels drawn, in ladder order. Default all five. */
  levels?: readonly SupplyLevel[]
  /** The bar's accessible name. Default "Supply status". */
  label?: string
  /** The visible title. Default "Supply status". */
  title?: ReactNode
  /** The words beside the title. Default the total, the Out share and the at-risk count. */
  summary?: ReactNode
  /** The pressed level(s) — the list's Status filter. */
  selected?: SupplyLevel | readonly SupplyLevel[] | null
  onSelect?: (level: SupplyLevel | null) => void
  /** Link chips instead of toggles (a part opens a filtered page). */
  hrefs?: Partial<Record<SupplyLevel, string>>
  /** The counted thing ("SKUs"). */
  noun?: string
  status?: StageBarProps['status']
  size?: StageBarProps['size']
  phone?: StageBarProps['phone']
  labels?: Partial<SupplyLabels>
  linkAs?: StageBarLinkComponent
  className?: string
}

export function supplyLadderSegments(counts: SupplyCounts, words: SupplyLabels, levels: readonly SupplyLevel[] = SUPPLY_LEVELS, hrefs?: Partial<Record<SupplyLevel, string>>): StageSegment[] {
  return levels.map((level) => ({
    id: level,
    label: words.levels[level],
    value: counts[level] ?? 0,
    tone: SUPPLY_BAR_TONE[level],
    heldReason: words.ladderHeld,
    ...(hrefs?.[level] ? { href: hrefs[level] } : {}),
  }))
}

export function SupplyLadderBar(props: SupplyLadderBarProps) {
  const words = mergeLabels(SUPPLY_LABELS, props.labels)
  const { counts } = props
  const noun = props.noun ?? words.ladderNoun
  const total = supplyCountsTotal(counts)
  const out = counts.OUT ?? 0
  const atRisk = (counts.OUT ?? 0) + (counts.CRITICAL ?? 0)
  const summary = props.summary ?? (
    <>
      <b>{total.toLocaleString('en-US')}</b> {noun}
      {out > 0 && <> · <span className="is-late">{words.ladderOut(out, supplyCountPct(counts, 'OUT'))}</span></>}
      {atRisk > 0 && <> · {words.ladderAtRisk(atRisk)}</>}
    </>
  )
  const selected = props.selected ?? null
  const onSelect = props.onSelect
  return (
    <StageBar
      variant="share"
      label={props.label ?? words.ladderTitle}
      title={props.title ?? words.ladderTitle}
      summary={summary}
      noun={noun}
      segments={supplyLadderSegments(counts, words, props.levels, props.hrefs)}
      selected={selected as string | readonly string[] | null}
      onSelect={onSelect ? (id) => onSelect(id as SupplyLevel | null) : undefined}
      status={props.status}
      size={props.size}
      phone={props.phone}
      linkAs={props.linkAs}
      className={['nds-supply-ladder', props.className ?? ''].filter(Boolean).join(' ')}
    />
  )
}
