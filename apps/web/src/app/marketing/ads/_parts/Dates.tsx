'use client'

/**
 * The design system's calendar, on a page of advertising: Esc shuts it, and where the window has no room for two months
 * beside each other it opens over the page, from edge to edge (`parts.css`), never out of it.
 */
import type { ComponentProps, KeyboardEvent } from 'react'
import { DateRangePicker } from '@/design-system/components'
import './parts.css'

export function Dates(props: ComponentProps<typeof DateRangePicker>) {
  const onKeyDown = (e: KeyboardEvent<HTMLSpanElement>) => {
    const open = e.key === 'Escape' ? e.currentTarget.querySelector<HTMLButtonElement>('[aria-expanded="true"]') : null
    if (open) { e.stopPropagation(); open.click(); open.focus() }
  }
  return <span className="ads-dates" onKeyDown={onKeyDown}><DateRangePicker {...props} /></span>
}
