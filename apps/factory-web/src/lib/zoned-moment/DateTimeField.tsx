'use client'

import { useMemo } from 'react'
import { DATE_TIME_FIELD_LABELS, Listbox, type DateTimeFieldProps, type ListboxProps } from '@nexus/ui/components'
import { DateField } from '../date-field/DateField'
import type { TypedDateLabels } from '../date-field/labels'
import { pageTimeZone } from '../i18n/clock'
import { wallAt, zoneWords } from '../i18n/moment'
import { momentOf, readMoment, timesOn } from './model'

export interface ZonedDateTimeFieldProps extends DateTimeFieldProps {
  /** The clock the time is typed in; without it the page's. Name it where the page is about another place (the site that ships). */
  timeZone?: string
  /** The words of the list of hours (its search box): lib/i18n/ds-parts gives them. */
  listLabels?: ListboxProps['labels']
  /** The words around the day that is typed: lib/i18n/ds-parts gives them. */
  typedLabels?: TypedDateLabels
}

/**
 * The design system's date and time field on ONE clock: the page's (lib/i18n/clock), or the named one. The part of the same name
 * reads and types in the reader's own zone, so 17:00 typed in Naples for Lahore would be another moment than the page shows. The same
 * props, parts, classes and words; the clock's name stands beside it.
 */
export function ZonedDateTimeField({ value, onChange, min, max, stepMinutes = 15, defaultTime = '09:00', format, locale = 'en-GB', id, 'aria-describedby': describedBy, ariaLabel, disabled, className, labels, listLabels, typedLabels, timeZone }: ZonedDateTimeFieldProps) {
  const zone = timeZone ?? pageTimeZone()
  const words = { ...DATE_TIME_FIELD_LABELS, ...labels }
  const current = readMoment(value)
  const [first, last] = [readMoment(min), readMoment(max)]
  const { day, time } = wallAt(current, zone) ?? { day: '', time: '' }
  const firstDay = wallAt(first ?? new Date(), zone)!.day
  const [from, to] = [first?.getTime(), last?.getTime()]
  const times = useMemo(
    () => timesOn(day || firstDay, stepMinutes, from === undefined ? null : new Date(from), to === undefined ? null : new Date(to), time, zone).map((entry) => ({ value: entry, label: entry })),
    [day, firstDay, stepMinutes, from, to, time, zone],
  )
  const emit = (nextDay: string, nextTime: string) => onChange(momentOf(nextDay, nextTime, defaultTime, first, last, zone))
  const clock = zoneWords(current ?? new Date(), locale, zone)
  const name = ariaLabel ?? words.dateAndTime
  // The list's name replaces its visible text for a screen reader, so it carries the choice too; the day is a text field and is read by itself.
  return (
    <div className={`nds-datetimefield${className ? ` ${className}` : ''}`}>
      <DateField
        id={id}
        aria-describedby={describedBy}
        value={day}
        format={format}
        locale={locale}
        min={first ? wallAt(first, zone)!.day : undefined}
        max={last ? wallAt(last, zone)!.day : undefined}
        onChange={(next) => emit(next, time)}
        ariaLabel={`${name}: ${words.date}`}
        disabled={disabled}
        placeholder={words.chooseDate}
        labels={words.dateField}
        {...(typedLabels ? { typed: typedLabels } : {})}
      />
      <Listbox className="nds-datetimefield-time" value={time} onChange={(next) => emit(day || firstDay, next)} options={times} ariaLabel={`${name}: ${words.time}, ${time || words.notChosen} (${clock})`} placeholder={words.timePlaceholder} disabled={disabled} width={104} labels={listLabels} />
      <span className="nds-datetimefield-zone">{clock}</span>
    </div>
  )
}
