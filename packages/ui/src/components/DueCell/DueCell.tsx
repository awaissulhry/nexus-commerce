'use client'

/**
 * DueCell — a due date as a tone and words (B-W2b-28, design part DueCell): training expiry, statutory checks, visits,
 * jobs, PM plans, measures. In a grid and anywhere else.
 *
 *   <DueCell value={{ due: '2026-11-15' }} today={siteToday} formatDate={(d) => formatDate(d, locale)} labels={ds.dueCell} />
 *   // a grid column (no AG import here: the renderer takes AG's params structurally)
 *   { field: 'expiry', cellRenderer: DueCellRenderer, cellRendererParams: { today: siteToday, labels: ds.dueCell },
 *     comparator: dueComparator({ today: siteToday }) }
 *
 * - Overdue / Needed / Due today / Due in 12 days / Valid until … / Done … / — (`dueCellModel.ts`): an icon AND words,
 *   never colour alone; overdue and needed in the danger tone, soon in warning, valid in success, done quiet.
 * - Sorted by urgency with `dueComparator` (most urgent first when ascending), not by the date string.
 * - `today` is the site's date; the default is the browser's local date.
 * - `variant="bar"` (Outbound visual pass D3, plan V4): short words ("21h late", "Today, 3h left") and a 48 px bar —
 *   red with the hours past the due instant (full at 72 h, with an end tick), amber as the due time nears. It reads the
 *   due INSTANT against `now`; no date = words only, no bar. The default (`tag`) is unchanged.
 */
import { createElement, type CSSProperties } from 'react'
import { AlertTriangle, Check, CheckCircle2, CircleDashed, Clock } from 'lucide-react'

import { mergeLabels } from '../../lib/labels'
import { DUE_CELL_LABELS, type DueCellLabels } from './DueCellLabels'
import { ageBar, dueBar, dueDay, dueStatus, dueValueOf, type DueBar, type DueInput, type DueStatus, type DueTone } from './dueCellModel'
import './dueCell.css'

export interface DueCellProps {
  value: DueInput
  /** The site's date today (`YYYY-MM-DD`). Default: the browser's local date. */
  today?: string
  /** Days ahead that count as soon (default 30). */
  soonDays?: number
  /** Writes a `YYYY-MM-DD` date ("12 Mar 2027"). Default: `locale`'s medium date. */
  formatDate?: (isoDate: string) => string
  /** For the default date (default `en-GB`). */
  locale?: string
  labels?: Partial<DueCellLabels>
  /** `tag` (default, unchanged): tone and words. `bar`: short words and the lateness bar (a ship-by column). */
  variant?: 'tag' | 'bar'
  /** `bar`: the moment now (an ISO instant, a Date or ms). Default: the clock. */
  now?: string | number | Date
  /** `bar`: hours late at which the bar is full (default 72). */
  capHours?: number
  /** `bar`: the hours before the due time the amber bar fills over (default 24). */
  windowHours?: number
  /** `bar`: late words in hours only ("51h late", never "2d late"): an age against an hour limit (Shipments' Problem). */
  lateInHours?: boolean
  /** The whole words, as a tip ("No pickup for 51 h (limit 48 h)"). */
  title?: string
}

const ICON: Partial<Record<DueTone, typeof Check>> = { overdue: AlertTriangle, needed: CircleDashed, soon: Clock, valid: CheckCircle2, done: Check }

function defaultDate(iso: string, locale: string): string {
  const day = dueDay(iso)
  if (day === null) return iso
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(day * 86_400_000))
}

/** The cell's words for a status. */
export function dueWords(status: DueStatus, input: unknown, words: DueCellLabels, formatDate: (iso: string) => string): string {
  const v = dueValueOf(input)
  switch (status.tone) {
    case 'overdue':
      return words.overdue(-(status.days ?? 0))
    case 'soon':
      return status.days === 0 ? words.today : words.dueIn(status.days ?? 0)
    case 'valid':
      return words.validUntil(formatDate(String(v.due).slice(0, 10)))
    case 'needed':
      return words.needed
    case 'done':
      return v.doneOn && dueDay(v.doneOn) !== null ? words.doneOn(formatDate(v.doneOn.slice(0, 10))) : words.done
    default:
      return words.none
  }
}

/** The bar variant's short words: "21h late" / "4d late", "Today, 3h left", "Tomorrow, 21h", else the cell's words. */
export function dueBarWords(bar: DueBar, input: unknown, words: DueCellLabels, formatDate: (iso: string) => string, lateInHours = false): string {
  if (bar.hours !== null && bar.tone === 'overdue') return bar.hours < 24 || lateInHours ? words.lateHours(bar.hours) : words.lateDays(Math.floor(bar.hours / 24))
  if (bar.hours !== null && bar.days === 0) return words.todayLeft(bar.hours)
  if (bar.hours !== null && bar.days === 1) return words.tomorrowIn(bar.hours)
  return dueWords({ tone: bar.tone, days: bar.days }, input, words, formatDate)
}

export function DueCell({ value, today, soonDays, formatDate, locale = 'en-GB', labels, variant, now, capHours, windowHours, lateInHours, title }: DueCellProps) {
  const lw = mergeLabels(DUE_CELL_LABELS, labels)
  if (variant === 'bar') {
    const bar = dueBar(value, { today, soonDays, now, capHours, windowHours })
    const words = dueBarWords(bar, value, lw, formatDate ?? ((iso) => defaultDate(iso, locale)), lateInHours)
    const icon = ICON[bar.tone]
    return (
      <span className="nds-duecell" data-tone={bar.tone} data-variant="bar" title={title}>
        {icon ? createElement(icon, { className: 'nds-duecell-icon', 'aria-hidden': true }) : null}
        <span className="nds-duecell-words">{words}</span>
        {bar.fill !== null ? (
          <span className={`nds-duecell-bar${bar.capped ? ' is-capped' : ''}`} aria-hidden>
            <span className="nds-duecell-fill" style={{ '--fill': `${bar.fill}%` } as CSSProperties} />
          </span>
        ) : null}
      </span>
    )
  }
  const status = dueStatus(value, { today, soonDays })
  const words = dueWords(status, value, lw, formatDate ?? ((iso) => defaultDate(iso, locale)))
  const icon = ICON[status.tone]
  return (
    <span className="nds-duecell" data-tone={status.tone} title={title}>
      {icon ? createElement(icon, { className: 'nds-duecell-icon', 'aria-hidden': true }) : null}
      <span className="nds-duecell-words">{words}</span>
    </span>
  )
}

/** What the grid hands the renderer, structurally (no AG types here): the cell's value plus `cellRendererParams`. */
export interface DueCellRendererParams extends Omit<DueCellProps, 'value'> {
  value?: unknown
}

/** `cellRenderer` for a due column; `cellRendererParams` carries `today`, `soonDays`, `formatDate`, `locale`, `labels`. */
export function DueCellRenderer({ value, ...rest }: DueCellRendererParams) {
  return <DueCell value={value as DueInput} {...rest} />
}

export interface AgeBarProps {
  /** How long it has waited, minutes. */
  minutes: number
  /** The oldest of the list, minutes: the bar is full there. */
  oldestMinutes: number
  /** Amber from here on (default 120). */
  warnMinutes?: number
  /** Before the age ("Oldest wait "). */
  prefix?: string
  /** The age in the host's own units ("3 h", "2 d"); default the bar's "2 h 10" / "40 min". */
  words?: string
  /** What it says to a screen reader ("Waiting 2 h 10 since picked"). Default: the words. */
  label?: string
  title?: string
}

/** An age as a short bar (board O15aPackHome): "2 h 10" and a 48 px bar, its fill relative to the oldest. */
export function AgeBar({ minutes, oldestMinutes, warnMinutes, prefix = '', words, label, title }: AgeBarProps) {
  const base = ageBar(minutes, oldestMinutes, warnMinutes)
  const view = words ? { ...base, words } : base
  return (
    <span className="nds-duecell" data-tone={view.tone} data-variant="bar" role="img" aria-label={label ?? `${prefix}${view.words}`} title={title}>
      <span className="nds-duecell-words" aria-hidden>{prefix}{view.words}</span>
      <span className="nds-duecell-bar" aria-hidden>
        <span className="nds-duecell-fill" style={{ '--fill': `${view.fill}%` } as CSSProperties} />
      </span>
    </span>
  )
}
