'use client'

import { ChevronDown } from 'lucide-react'
import { Menu } from '@nexus/ui/components'
import type { StillOpenEntry } from '../model'
import { useDraftWords, type DraftWords } from '../words'

/** The rows of the list: the subject first while the order has neither a subject nor a message; the date in the list's own words. */
export const stillRowsOf = (entries: readonly StillOpenEntry[], subjectNeeded: boolean, t: DraftWords['t']): StillOpenEntry[] => [
  ...(subjectNeeded ? [{ id: 'subject', label: t('still.subject'), what: null, rowId: null }] : []),
  ...entries.map((entry) => (entry.id === 'date' ? { ...entry, label: t('still.date') } : entry)),
]

/**
 * Still open (od-w1.2, R1; Session 2 PR 2, design 1) — INFORMATION only, never a hold: the foot's "Still open n ▾" lists what is not
 * decided yet ("A subject — one word is enough" first while the order has neither a subject nor a message, "The date you want it"), and
 * a press takes you to its field. Nothing open: not drawn. The data is the server's `stillOpen` (no price item, ever).
 */
export function StillOpen({ entries, openCount, subjectNeeded, onGo }: { readonly entries: readonly StillOpenEntry[]; readonly openCount: number; readonly subjectNeeded: boolean; readonly onGo?: (entry: StillOpenEntry) => void }) {
  const { t } = useDraftWords()
  const rows = stillRowsOf(entries, subjectNeeded, t)
  if (rows.length === 0) return null
  return (
    <Menu
      className="fw-od-stillmenu"
      label={
        <>
          {t('still.title')} {openCount + (subjectNeeded ? 1 : 0)} <ChevronDown size={14} aria-hidden />
        </>
      }
      items={[
        { id: 'intro', heading: true, label: t(subjectNeeded ? 'still.introSubject' : 'still.intro') },
        ...rows.map((entry) => ({ id: entry.id, label: entry.label, ...(entry.what ? { description: entry.what } : {}), disabled: entry.go === false, onSelect: () => onGo?.(entry) })),
      ]}
    />
  )
}
