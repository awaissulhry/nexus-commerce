'use client'

/**
 * LiveNote — the small "Updated 10:42 · live" note with a Refresh icon button, drawn on every ISR v2 list board (I01–I07,
 * S01–S19, R01–R19; DESIGN-BRIEF Addendum 1: page header, right side, before the primary button). Same markup and words
 * on Inbound, Stock, Replenishment (and Outbound, which today has only a Refresh button).
 *
 *   const live = useAreaLive(…)  // { updatedAt, live, refreshFailed, reading, refresh }
 *   <LiveNote updatedAt={live.updatedAt} live={live.live} failed={live.refreshFailed} reading={live.reading} onRefresh={live.refresh} />
 *
 * - States (`liveNoteModel.ts`): live (green dot) · polling "checking every 30 s" · stale "30 min old" (older than 2 min)
 *   · refresh failed · offline (amber dot each) · reading / not read yet before the first answer.
 * - The Refresh button stays in every state; while a read runs it is held ("Reading…", `aria-busy`) and its icon turns.
 *   `touch`: a 44 px target (phone headers, boards I26–I28).
 * - The note is not a live region: its time changes every 30 s and would talk over the page. A failed refresh is told by
 *   the page's one warning banner (Addendum 1).
 * - The clock ticks on its own (every 15 s) so "stale" arrives without a new read; `now` pins it (tests, catalog).
 */
import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'

import { mergeLabels } from '../../lib/labels'
import { Button } from '../../primitives/Button'
import { LIVE_NOTE_LABELS, type LiveNoteLabels } from './LiveNoteLabels'
import { LIVE_NOTE_POLL_SECONDS, liveNoteState, liveNoteWords, type LiveNoteInput } from './liveNoteModel'
import './liveNote.css'

export interface LiveNoteProps {
  /** When the shown numbers were read (ms, Date or ISO). Null before the first answer. */
  updatedAt: LiveNoteInput['updatedAt']
  /** Server events arrive. False: the page checks on its timer ("checking every 30 s"). */
  live: boolean
  /** The last refresh failed; the numbers stay. */
  failed?: boolean
  /** No network (the phone boards). */
  offline?: boolean
  /** A read runs: the button is held and busy. */
  reading?: boolean
  /** Refresh now. Without it no button is drawn. */
  onRefresh?: () => void
  /** The clock (ms), for tests and the catalog. Default: the device clock, ticking every 15 s. */
  now?: number
  /** The page's check interval, in the words. Default 30. */
  pollSeconds?: number
  /** Numbers older than this are stale. Default 2 min. */
  staleMs?: number
  /** A 44 px Refresh target (phone). */
  touch?: boolean
  labels?: Partial<LiveNoteLabels>
  className?: string
}

const TICK_MS = 15_000

export function LiveNote({
  updatedAt,
  live,
  failed,
  offline,
  reading,
  onRefresh,
  now,
  pollSeconds = LIVE_NOTE_POLL_SECONDS,
  staleMs,
  touch,
  labels,
  className,
}: LiveNoteProps) {
  const lw = mergeLabels(LIVE_NOTE_LABELS, labels)
  // Null until mounted: the server render and the first client render agree (nothing is stale before the clock is read).
  const [clock, setClock] = useState<number | null>(null)
  useEffect(() => {
    if (now !== undefined) return
    setClock(Date.now())
    const id = setInterval(() => setClock(Date.now()), TICK_MS)
    return () => clearInterval(id)
  }, [now])
  const at = now ?? clock
  const state = liveNoteState({ updatedAt, live, failed, offline, reading, now: at, staleMs })
  const words = liveNoteWords(state, lw, at, pollSeconds)
  const cls = ['nds-live-note', className ?? ''].filter(Boolean).join(' ')

  return (
    <span className={cls} data-kind={state.kind}>
      <span className="nds-live-note-words" title={words.title}>
        {state.tone === 'none' ? null : <span className="nds-live-note-dot" data-tone={state.tone} aria-hidden="true" />}
        {words.text}
      </span>
      {onRefresh ? (
        <Button
          size="sm"
          className="icon nds-live-note-refresh"
          touch={touch}
          aria-label={lw.refresh}
          title={reading ? undefined : lw.refresh}
          aria-busy={reading ? true : undefined}
          heldReason={reading ? lw.reading : undefined}
          onClick={onRefresh}
        >
          <RefreshCw size={14} aria-hidden className={reading ? 'nds-live-note-spin' : undefined} />
        </Button>
      ) : null}
    </span>
  )
}
