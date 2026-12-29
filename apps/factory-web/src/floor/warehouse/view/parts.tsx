'use client'

import type { ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { departmentToneClass, type DepartmentTone } from '../../../lib/department/model'
import type { Translate } from '../../../lib/i18n/messages'
import { useT } from '../../../lib/i18n/provider'
import { floorNumber } from '../../format'
import { digitsOf } from '../model'
import '../../../lib/dept-solid/dept-solid.css'
import '../../basket/basket.css'
import '../../basket/home/view/home.css'
import './warehouse.css'

export const WAREHOUSE_NS = 'floor-warehouse'

/** "24 pcs", "14.5 m": pieces whole, the rest with two digits at most, never rounded down to nothing. */
export function amount(tu: Translate, value: number | string, uom: string, locale: string): string {
  const number = Number(value)
  const shown = floorNumber(number, locale, { maximumFractionDigits: digitsOf(uom) })
  const single = `unitOne.${uom}`
  const one = number === 1 ? tu(single) : single
  const key = `unit.${uom}`
  const unit = one === single ? tu(key) : one
  const words = `${shown} ${unit === key ? uom : unit}`
  // In a line written from the right, "2.4 m" stays one piece in its own direction.
  return locale === 'ur' ? `\u2068${words}\u2069` : words
}

/** A name inside a sentence: in a line written from the right a Latin name keeps to itself, so the number or the bracket after it stays with its own words. */
export const own = (words: string, locale: string): string => (locale === 'ur' ? `\u2068${words}\u2069` : words)
/** Several facts in one line, each kept to itself in the same way. */
export const dotted = (parts: readonly (string | null | undefined | false)[], locale: string): string => parts.flatMap((part) => (part ? [own(part, locale)] : [])).join(' · ')

/** The unit alone, as `amount` says it beside this number. */
export const unitAlone = (tu: Translate, value: number, uom: string, locale: string): string => amount(tu, value, uom, locale).replace(/[\u2068\u2069]/g, '').replace(/^[\d.,\s]+/, '')

/** The shelf: always the black box, the same look as the label on the shelf. */
export function Shelf({ code }: { readonly code: string }) {
  const t = useT(WAREHOUSE_NS)
  return (
    <span className="fw-wh-shelf">
      <small>{t('shelf')}</small>
      <bdi dir="ltr">{code}</bdi>
    </span>
  )
}

/** One thing to do: its picture in its colour, what it is, and what one must know; the whole row is the button. */
export function TodoRow({ icon, tone, title, sub, warn, rtl, onOpen }: { readonly icon: ReactNode; readonly tone: DepartmentTone; readonly title: ReactNode; readonly sub?: ReactNode; readonly warn?: ReactNode; readonly rtl: boolean; readonly onOpen: () => void }) {
  return (
    <FloorButton size="lg" variant="secondary" block className={`fw-wh-row ${departmentToneClass(tone)}`} onClick={onOpen}>
      <span className="fw-wh-icon" aria-hidden="true">
        {icon}
      </span>
      <span className="fw-wh-words">
        <strong>{title}</strong>
        {sub ? <span className="fw-wh-sub">{sub}</span> : null}
        {warn ? <span className="fw-wh-warn">{warn}</span> : null}
      </span>
      {rtl ? <ChevronLeft className="fw-wh-chev" aria-hidden="true" /> : <ChevronRight className="fw-wh-chev" aria-hidden="true" />}
    </FloorButton>
  )
}
