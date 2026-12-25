/** The design system's small table, for a card or a window: with 44 px rows, and one block for each row when it has no room for its columns. */
import type { ComponentProps } from 'react'
import { SummaryTable } from '@/design-system/components'
import './parts.css'

export function Table(props: ComponentProps<typeof SummaryTable>) {
  return <div className="ads-table"><SummaryTable density="roomy" stackOnPhone {...props} /></div>
}
