'use client'

/**
 * FBA home › Rules — the part the Rules view and FBA settings share (boards F02, F41):
 *   DayRuler      the day ruler (days to Amazon + safety + cover = target) and, unless `bands={false}` (F41 writes the
 *                 supply levels as one line instead), the bands from the same days: DS StageBar meters, redrawn while a
 *                 person types.
 */
import { StageBar } from '@/design-system/charts/stage-bar'

import { bandLimits, bandWord, reorderPoint, rulerText, targetDays, type Days } from './settingsModel'
import { FBA_BAND_LEVEL_STAGE, FBA_BAND_LEVEL_WORDS } from '../fbaBand'
import s from './rules.module.css'

export function DayRuler({ days, bands: showBands = true }: { days: Days; bands?: boolean }) {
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
      {showBands && <StageBar
        variant="meter"
        size="sm"
        label="Bands (cover at Amazon)"
        title="Bands (cover at Amazon)"
        max={scale}
        markers={[{ at: rp, label: `Reorder point ${bandWord(rp)}` }]}
        segments={[
          { id: 'critical', label: FBA_BAND_LEVEL_WORDS.CRITICAL, value: bands.critical, tone: FBA_BAND_LEVEL_STAGE.CRITICAL },
          { id: 'low', label: FBA_BAND_LEVEL_WORDS.LOW, value: bands.low - bands.critical, tone: FBA_BAND_LEVEL_STAGE.LOW },
        ]}
        wordsText={`Bands: Critical up to ${bandWord(bands.critical)}, Low up to ${bandWord(bands.low)}, OK above`}
        words={<>Bands from the same numbers: <b>Critical</b> ≤ {bandWord(bands.critical)} · <b>Low</b> ≤ {bandWord(bands.low)} · OK above</>}
      />}
    </div>
  )
}
