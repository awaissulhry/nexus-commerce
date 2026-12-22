'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { Undo2 } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../../../i18n/provider'

/**
 * "Goes in 7 s · Undo" in the foot of a message in its ten seconds, for the person who wrote it: the seconds count down; Undo takes it back (its words and
 * files come back into the box). When the time is over the foot says what follows (`done`).
 */
export function UndoFoot({ until, start, onUndo, done }: { until: number; start?: number | undefined; onUndo?: (() => void) | undefined; done: ReactNode }) {
  const t = useT('record-thread-card')
  // Counted from when the card first drew it (the clock, or a design case's fixed "now"), one second a tick.
  const [now, setNow] = useState(() => start ?? Date.now())
  const left = Number.isFinite(until) ? Math.max(0, Math.ceil((until - now) / 1000)) : 0
  useEffect(() => {
    if (left <= 0) return
    const id = setInterval(() => setNow((current) => (start === undefined ? Date.now() : current + 1000)), 1000)
    return () => clearInterval(id)
  }, [left, start])
  if (left <= 0) return <>{done}</>
  return (
    <>
      <span aria-hidden={onUndo ? true : undefined}>{t('undo.goes', { seconds: left })}</span>
      {onUndo ? (
        <button type="button" className="fw-rt-undo" aria-label={t('undo.label', { seconds: left })} onClick={onUndo}>
          <Undo2 size={13} aria-hidden /> {t('undo.button')}
        </button>
      ) : null}
    </>
  )
}

/** "Not sent · the chat is closed. Your text is kept." under one that could not go, with the way back into the box. */
export function NotSentLine({ reason, onBack, foot }: { reason: string; onBack?: (() => void) | undefined; foot?: ReactNode }) {
  const t = useT('record-thread-card')
  return (
    <p className="fw-rt-bline is-bad fw-rt-failline" role="alert">
      <span>{t('outbox.failed', { reason: t(reason) })}</span>
      <Button size="sm" onClick={onBack}>
        <Undo2 size={13} aria-hidden /> {t('outbox.back')}
      </Button>
      {foot}
    </p>
  )
}
