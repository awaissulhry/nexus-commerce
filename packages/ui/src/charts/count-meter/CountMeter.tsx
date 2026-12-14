/**
 * CountMeter — "3 of 5" as cells, dots or a ring (Outbound visual pass D4; kit `viz.css` Part B §3, board V00VizParts):
 *
 *   <CountMeter label="Units scanned" value={3} max={5} words={<><b>3</b> of 5 scanned</>} wordsText="3 of 5 scanned" />
 *   <CountMeter label="Units scanned" value={2} max={5} items={[{ state: 'done' }, { state: 'done' }, { state: 'wrong' }, …]} />
 *   <CountMeter shape="dots" tone="neutral" label="Tries" value={3} max={8} after={<Countdown … />} />
 *   <CountMeter shape="ring" size="lg" label="Units scanned" value={3} max={5} />
 *
 * - **Display only**: `role="meter"` with `aria-valuenow / min / max` and `aria-valuetext` ("3 of 5 scanned"); no
 *   controls, no keyboard of its own. The marks and the words are hidden; the meter's name and text say it once.
 * - **Never colour alone**: a wrong unit is a red cell with an ×, and the words say "1 wrong"; over max ("6 of 5") the
 *   words say "1 too many" in danger text. Ring: an SVG arc on the track, the number in HTML in the middle.
 * - Sound per scan stays with the page (the floor's confirm feedback), not the meter.
 * Its own entry point (`charts/count-meter`). No hooks: a Server Component may render it. Words: `labels`.
 */
import type { ReactNode } from 'react'
import { X } from 'lucide-react'

import { mergeLabels } from '../../lib/labels'
import { COUNT_METER_LABELS, type CountMeterLabels } from './CountMeterLabels'
import { countMeterView, type CountItem } from './countMeterModel'
import './count-meter.css'

/** The tones the meter fills with (good is the default). */
export type CountMeterTone = 'good' | 'neutral' | 'cat-1' | 'warn' | 'bad'

export interface CountMeterProps {
  /** The meter's name ("Units scanned", "Tries"). */
  label: string
  value: number
  max: number
  /** `cells` (one per unit, default), `dots` (tries) or `ring`. */
  shape?: 'cells' | 'dots' | 'ring'
  /** Cells: each unit's state (done / wrong / todo), when a unit can be wrong. */
  items?: readonly CountItem[]
  /** Cells 10 / 14 / 32 px; ring 28 / 40 / 160 px. */
  size?: 'sm' | 'md' | 'lg'
  tone?: CountMeterTone
  /** The visible words. Default "3 of 5", "2 of 5 · 1 wrong", "6 of 5 · 1 too many". */
  words?: ReactNode
  /** The words said (`aria-valuetext`) when `words` is a custom node. */
  wordsText?: string
  /** Shown after the words (a Countdown to the next try). */
  after?: ReactNode
  /** Show the words beside the marks. Default: yes, but not for a ring of size lg (its middle says it). */
  showWords?: boolean
  labels?: Partial<CountMeterLabels>
  className?: string
}

export function CountMeter({
  label, value, max, shape = 'cells', items, size = 'md', tone, words, wordsText, after, showWords, labels, className,
}: CountMeterProps) {
  const t = mergeLabels(COUNT_METER_LABELS, labels)
  const view = countMeterView(value, max, items)
  const base = `${view.value} ${t.of(view.max)}`
  const text = view.over
    ? `${base} · ${t.over(view.overBy)}`
    : view.wrong > 0 ? `${base} · ${t.wrong(view.wrong)}` : base
  const defaultWords = view.over ? text : (
    <>
      <b>{view.value}</b> {t.of(view.max)}
      {view.wrong > 0 && <> · <span className="nds-countmeter-wrong">{t.wrong(view.wrong)}</span></>}
    </>
  )
  const showText = showWords ?? !(shape === 'ring' && size === 'lg')
  return (
    <div
      className={['nds-countmeter', className ?? ''].filter(Boolean).join(' ')}
      data-shape={shape}
      data-size={size}
      data-tone={tone}
      data-over={view.over ? '' : undefined}
      role="meter"
      aria-valuenow={view.now}
      aria-valuemin={0}
      aria-valuemax={view.max}
      aria-valuetext={wordsText ?? text}
      aria-label={label}
    >
      {shape === 'cells' && (
        <span className="nds-countmeter-cells" aria-hidden>
          {view.cells.map((c, i) => (
            <span key={i} className="nds-countmeter-cell" data-state={c.state} title={c.label}>
              {c.state === 'wrong' && <X size={12} aria-hidden focusable={false} />}
            </span>
          ))}
        </span>
      )}
      {shape === 'dots' && (
        <span className="nds-countmeter-dots" aria-hidden>
          {view.dots.map((d, i) => <span key={i} className="nds-countmeter-dot" data-state={d} />)}
        </span>
      )}
      {shape === 'ring' && (
        <span className="nds-countmeter-ring" aria-hidden>
          <svg viewBox="0 0 40 40" focusable="false">
            <circle className="nds-countmeter-ring-track" cx="20" cy="20" r="17" />
            {view.arc > 0 && <circle className="nds-countmeter-ring-fill" cx="20" cy="20" r="17" pathLength={100} strokeDasharray={`${view.arc} 100`} />}
          </svg>
          <span className="nds-countmeter-ring-n">
            {size === 'lg' ? <>{view.value}<small>{t.of(view.max)}</small></> : `${view.value}/${view.max}`}
          </span>
        </span>
      )}
      {showText && <span className="nds-countmeter-words" aria-hidden>{words ?? defaultWords}</span>}
      {after}
    </div>
  )
}
