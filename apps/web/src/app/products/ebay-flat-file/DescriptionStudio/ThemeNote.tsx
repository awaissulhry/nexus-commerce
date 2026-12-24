'use client'

/**
 * A theme's note: its ⚠ warnings always in full, the long record behind one press. The split rule is in ./noteSplit.ts.
 */
import { AlertTriangle } from 'lucide-react'

import { Disclosure } from '@/design-system/components/Disclosure'

import { splitThemeNote } from './noteSplit'
import styles from './description-studio.module.css'

export { splitThemeNote, noteIsFlagged, type SplitNote } from './noteSplit'

export function ThemeNote({ notes }: { notes?: string | null }) {
  const { flags, detail } = splitThemeNote(notes)
  if (flags.length === 0 && !detail) return null
  const long = !!detail && (flags.length > 0 || detail.length > 190)
  return (
    <div className={styles.note}>
      {flags.map((flag) => <p key={flag} className={styles.flag}><AlertTriangle size={14} aria-hidden /><span>{flag}</span></p>)}
      {detail && (long
        ? <Disclosure summary="Show the whole note"><div className={styles.noteDetail}>{detail}</div></Disclosure>
        : <p>{detail}</p>)}
    </div>
  )
}
