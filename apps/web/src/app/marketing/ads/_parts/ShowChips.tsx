'use client'

/** Which rows you see: every choice stands open with its number, one is pressed. At the right: the buttons of the list. */
import type { ReactNode } from 'react'
import { FilterChip } from '@/design-system/primitives'

export interface ShowChoice { value: string; word: string; /** null: not read yet. */ n: number | null }
export function ShowChips({ label = 'Show', options, value, onChange, right, unread }: { /** The numbers could not be read: a line, never a 0 and never "it still reads". */ unread?: boolean; label?: string; options: readonly ShowChoice[]; value: string; onChange: (v: string) => void; right?: ReactNode }) {
  return (
    <div className="ads-show">
      <div className="chips" role="group" aria-label={label}>{options.map((o) => <FilterChip key={o.value} size="md" pressed={value === o.value} count={o.n ?? (unread ? '–' : '…')} onClick={() => onChange(o.value)}>{o.word}</FilterChip>)}</div>
      {right && <div className="ads-row right">{right}</div>}
    </div>
  )
}
