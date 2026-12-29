/** The design system's small table, for a card or a window: with 44 px rows, and one block for each row when it has no room for its columns. */
import type { ComponentProps } from 'react'
import { SummaryTable } from '@/design-system/components'
import './parts.css'

/** `narrow`: it has few columns, so they have room in a window of middle size too (from 440 px on). `mid`: six or seven short columns of numbers, in a card of half the page (from 500 px on). */
export function Table({ narrow, ...props }: ComponentProps<typeof SummaryTable> & { narrow?: boolean | 'mid' }) {
  return <div className="ads-table" data-narrow={narrow === 'mid' ? 'mid' : narrow || undefined}><SummaryTable density="roomy" stackOnPhone {...props} /></div>
}
