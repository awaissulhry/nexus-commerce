'use client'

/**
 * The fastest jobs first: a line of cards over a list. Each card says how many rows ONE press can help, and has that press.
 * The words show only these rows; the button does the job for all of them (it asks first, or it has Undo).
 */
import type { ReactNode } from 'react'
import { useNarrow } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import s from './jobs.module.css'

export interface Job { id: string; n: number | null; what: string; small: string; button: ReactNode; primary?: boolean; held?: string | null; onDo?: () => void }

export function Jobs({ label, jobs, at, onAt }: { label: string; jobs: readonly Job[]; at: string | null; onAt: (id: string | null) => void }) {
  const narrow = useNarrow()
  return (
    <div className={s.jobs} role="group" aria-label={label} style={{ ['--n' as string]: jobs.length }}>
      {jobs.map((j) => (
        <div className={s.job} key={j.id} data-on={at === j.id || undefined} data-good={(j.primary && !!j.n) || undefined}>
          <Button variant="quiet" inline className={s.words} aria-pressed={at === j.id} title={at === j.id ? 'Show all' : 'Show only these'} onClick={() => onAt(at === j.id ? null : j.id)}><b>{j.n ?? '…'}</b><span><span>{j.what}</span><small title={j.small}>{j.small}</small></span></Button>
          <Button size={narrow ? 'md' : 'sm'} touch={narrow} variant={j.primary ? 'primary' : 'secondary'} heldReason={j.n === null ? 'Still reading.' : !j.n ? 'Nothing to do here.' : j.held ?? null} onClick={j.onDo ?? (() => onAt(j.id))}>{j.button}</Button>
        </div>
      ))}
    </div>
  )
}
