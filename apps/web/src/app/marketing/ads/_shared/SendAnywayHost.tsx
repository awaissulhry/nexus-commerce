'use client'

/**
 * 3A (Owner decided 2026-10-06) — the one "Send anyway" dialog of the ads screens (see sendAnyway.ts).
 *
 * A person's own write past one of his own limits waits here: the dialog names every limit it goes past, in the
 * server's words, and the change goes only when he chooses "Send anyway". Cancel sends nothing. Mounted once, in the
 * ads layout, so every screen that writes through `adsWrite` / `adsAdd` (and the Bid, Budget Manager and Bulk pages)
 * gets the same question.
 */
import { useEffect, useRef, useState } from 'react'
import { Modal } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { stopAll } from '../_parts/press'
import { STOPPING, Underway } from '../_parts/Underway'
import { limitWords } from './limitWords'
import { plainWords } from './serverWords'

/** A limit in words: no field name and no id, whatever the server said. */
const inWords = (reason: string): string => { const bid = limitWords(reason); return bid !== reason ? bid : plainWords(reason) || 'It is past a limit you set' }
import { setSendAnywayAsker, type Gone, type SendAnywayAsk } from './sendAnyway'

/** Stops what went already, and tells the page that sent it. Null when all of it was stopped. */
async function stopGone(gone: readonly Gone[]): Promise<string | null> {
  let why: string | null = null
  for (const g of gone) { const no = [...(await stopAll(g.queued)).values()].find((s) => !s.ok); if (no) why = no.words; else g.stopped() }
  return why
}

export function SendAnywayHost() {
  const [ask, setAsk] = useState<SendAnywayAsk | null>(null), [stopping, setStopping] = useState(false), held = stopping ? STOPPING : null
  const answer = useRef<((yes: boolean) => void) | null>(null)

  useEffect(() => {
    setSendAnywayAsker((next) => new Promise<boolean>((resolve) => {
      answer.current = resolve
      setAsk(next)
    }))
    return () => setSendAnywayAsker(null)
  }, [])

  const close = (yes: boolean) => {
    answer.current?.(yes)
    answer.current = null
    setAsk(null)
  }

  return (
    <Modal
      open={ask != null}
      onClose={() => { if (!stopping) close(false) }}
      size="sm"
      title="This goes past your own limits"
      footer={<>
        <Button heldReason={held} onClick={() => close(false)}>Cancel</Button>
        <Button variant="primary" heldReason={held} onClick={() => close(true)}>Send anyway</Button>
      </>}
    >
      {ask && (
        <div className="ads-col ads-gap">
          {/* First: its seconds run while the person reads the lines under it. */}
          {ask.gone && <Underway n={ask.gone.reduce((n, g) => n + g.n, 0)} queued={ask.gone.flatMap((g) => g.queued)} onStop={() => stopGone(ask.gone!)} onBusy={setStopping} />}
          <p>
            {ask.changes === 1 ? 'This change goes' : `${ask.changes} changes go`} past limits you set yourself. They are
            your limits, so you can send {ask.changes === 1 ? 'it' : 'them'} anyway; Amazon&apos;s own limits still apply.
          </p>
          <ul>{ask.limits.map((l) => <li key={l.reason}>{inWords(l.reason)}</li>)}</ul>
        </div>
      )}
    </Modal>
  )
}
