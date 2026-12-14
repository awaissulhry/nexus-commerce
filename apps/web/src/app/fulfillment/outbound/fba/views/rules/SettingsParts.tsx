'use client'

/**
 * FBA home › Rules — the parts the Rules view, the rule window and FBA settings share (boards F02, F07):
 *   DayRuler      the day ruler (days to Amazon + safety + cover = target) and the bands from the same days, two DS
 *                 StageBar meters, redrawn while a person types.
 *   LevelControl  Off · Observe · Propose (DS SegmentedControl) and "Send by itself" drawn LOCKED: a held Button with
 *                 its reason, never built (spec §0).
 *   LevelConfirm  Turning the level up asks the person first; the PUT then carries `confirm: true` (the route asks it).
 */
import { Lock } from 'lucide-react'

import { Modal } from '@/design-system/components'
import { StageBar } from '@/design-system/charts/stage-bar'
import { Button, SegmentedControl } from '@/design-system/primitives'

import {
  LEVELS, LEVEL_CONFIRM, LEVEL_WORDS, SEND_BY_ITSELF, bandLimits, bandWord, reorderPoint, rulerText, targetDays, type Days, type Level,
} from './settingsModel'
import s from './rules.module.css'

export function DayRuler({ days }: { days: Days }) {
  const target = targetDays(days)
  const bands = bandLimits(days)
  const rp = reorderPoint(days)
  // The bands bar runs to the target, so the reorder point sits where it sits on the ruler above.
  const scale = Math.max(target, rp)
  return (
    <div className={s.ruler}>
      <StageBar
        variant="meter"
        label="Day ruler"
        title="Day ruler"
        max={target}
        markers={[{ at: target, label: `Target ${target} d` }]}
        segments={[
          { id: 'amazon', label: 'to Amazon', value: days.daysToAmazon, tone: 'cat-1' },
          { id: 'safety', label: 'safety', value: days.safetyDays, tone: 'cat-4' },
          { id: 'cover', label: 'cover', value: days.targetCoverDays, tone: 'cat-3' },
        ]}
        wordsText={rulerText(days)}
        words={<><b>{days.daysToAmazon} d</b> to Amazon + <b>{days.safetyDays} d</b> safety + <b>{days.targetCoverDays} d</b> cover = <b>{target} d</b> target</>}
      />
      <StageBar
        variant="meter"
        size="sm"
        label="Bands (cover at Amazon)"
        title="Bands (cover at Amazon)"
        max={scale}
        markers={[{ at: rp, label: `Reorder point ${bandWord(rp)}` }]}
        segments={[
          { id: 'critical', label: 'Critical', value: bands.critical, tone: 'bad' },
          { id: 'high', label: 'High', value: bands.high - bands.critical, tone: 'warn' },
          { id: 'reorder', label: 'Reorder', value: bands.reorder - bands.high, tone: 'seq-3' },
        ]}
        wordsText={`Bands: Critical up to ${bandWord(bands.critical)}, High up to ${bandWord(bands.high)}, Reorder up to ${bandWord(bands.reorder)}, OK above`}
        words={<>Bands from the same numbers: <b>Critical</b> ≤ {bandWord(bands.critical)} · <b>High</b> ≤ {bandWord(bands.high)} · <b>Reorder</b> ≤ {bandWord(bands.reorder)} · OK above</>}
      />
    </div>
  )
}

/** Off · Observe · Propose, and the locked "Send by itself" (held with its reason). With `heldReason` every segment keeps
 *  its focus and says why in its title; the host answers a press with the reason instead of a change. */
export function LevelControl({ value, onChange, heldReason, label, levels = LEVELS }: {
  value: Level
  onChange: (level: Level) => void
  heldReason: string | null
  label: string
  levels?: readonly Level[]
}) {
  return (
    <span className={s.levelTrack}>
      <SegmentedControl
        size="sm"
        ariaLabel={label}
        value={value}
        options={levels.map((l) => ({ value: l, label: LEVEL_WORDS[l], title: heldReason ?? undefined }))}
        onChange={(v) => onChange(v as Level)}
      />
      <Button size="sm" variant="quiet" heldReason={SEND_BY_ITSELF.held} className={s.locked}>
        <Lock size={13} aria-hidden /> {SEND_BY_ITSELF.label}
      </Button>
    </span>
  )
}

/** The person's yes before the level goes up (the route refuses an unconfirmed raise). */
export function LevelConfirm({ to, busy, onCancel, onConfirm }: { to: Level | null; busy: boolean; onCancel: () => void; onConfirm: () => void }) {
  return (
    <Modal
      open={to !== null}
      onClose={onCancel}
      size="sm"
      title={to ? LEVEL_CONFIRM.title(to) : ''}
      footer={(
        <>
          <span className="grow" />
          <Button onClick={onCancel}>Cancel</Button>
          <Button variant="primary" onClick={onConfirm} aria-busy={busy || undefined}>{to ? LEVEL_CONFIRM.yes(to) : ''}</Button>
        </>
      )}
    >
      <p className={s.text}>{to ? LEVEL_CONFIRM.text(to) : ''}</p>
    </Modal>
  )
}
