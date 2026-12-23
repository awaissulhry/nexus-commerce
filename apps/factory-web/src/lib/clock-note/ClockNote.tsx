'use client'

import { Clock } from 'lucide-react'
import { pageTimeZone } from '../i18n/clock'
import { gmtOf } from '../i18n/moment'
import { useLocale, useT } from '../i18n/provider'
import { cityOf } from '../i18n/zone-city'
import './clock-note.css'

/** Whether the page speaks of two countries: then nobody can guess whose hour a time is. One that is not known says nothing. */
export const meetsAbroad = (from: string | null | undefined, to: string | null | undefined): boolean => Boolean(from && to && from.toUpperCase() !== to.toUpperCase())

/**
 * Whose clock the times of a page are on, once, on a page where goods go from one country to another: "Times here are Karachi time
 * (GMT+5)". Nothing where both ends are in one country.
 */
export function ClockNote({ from, to }: { from: string | null | undefined; to: string | null | undefined }) {
  const t = useT('shell')
  const locale = useLocale()
  if (!meetsAbroad(from, to)) return null
  const zone = pageTimeZone()
  return (
    <p className="fw-clkn">
      <Clock size={14} aria-hidden /> {t('clock.note', { city: cityOf(zone, locale), offset: gmtOf(new Date(), zone) })}
    </p>
  )
}
