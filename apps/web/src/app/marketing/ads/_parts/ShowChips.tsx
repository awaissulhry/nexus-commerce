'use client'

/** Which rows you see: every choice stands open with its number, one is pressed. At the right: the buttons of the list. */
import type { ReactNode } from 'react'
import { FilterChip, Tooltip } from '@/design-system/primitives'

export interface ShowChoice { value: string; word: string; /** null: not read yet. */ n: number | null; /** It cannot be picked, and why: it has no number then, never a 0. */ held?: string }
export function ShowChips({ label = 'Show', options, value, onChange, right, unread }: { /** The numbers could not be read: a line, never a 0 and never "it still reads". */ unread?: boolean; label?: string; options: readonly ShowChoice[]; value: string; onChange: (v: string) => void; right?: ReactNode }) {
  return (
    <div className="ads-show">
      <div className="chips" role="group" aria-label={label}>{options.map((o) => o.held ? <Tooltip key={o.value} label={o.held} portal><FilterChip size="md" pressed={false} badge="Planned" aria-disabled className="ads-chip-held">{o.word}<span className="nds-sr-only">. {o.held}</span></FilterChip></Tooltip> : <FilterChip key={o.value} size="md" pressed={value === o.value} count={o.n ?? (unread ? '–' : '…')} onClick={() => onChange(o.value)}>{o.word}</FilterChip>)}</div>
      {right && <div className="ads-row right">{right}</div>}
    </div>
  )
}
