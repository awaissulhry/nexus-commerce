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
import { Button, Checkbox } from '@/design-system/primitives'
import { stopAll, tookBackIn } from '../_parts/press'
import { partSays, STOPPING, Underway } from '../_parts/Underway'
import { wasBefore } from './askedBack'
import type { Queued } from '../_parts/stopTime'
import { limitWords } from './limitWords'
import { plainWords } from './serverWords'

/** A limit in words: no field name and no id, whatever the server said. */
const inWords = (reason: string): string => { const bid = limitWords(reason); return bid !== reason ? bid : plainWords(reason) || 'It is past a limit you set' }
import { setSendAnywayAsker, type Gone, type SendAnywayAsk } from './sendAnyway'

/** Stops what went already, and tells each page which of its lines were stopped: they can be of two presses, and one of them may have left. Null when all of it was stopped. */
async function stopGone(gone: readonly Gone[]): Promise<string | null> {
  const all = gone.flatMap((g) => g.queued), said = await stopAll(all), was = (q: Queued) => said.get(q.queueId)?.ok === true, n = all.filter(was).length
  const back = tookBackIn(said.values())
  if (n) for (const g of gone) g.stopped(was, back)
  return n === all.length ? null : n ? partSays(n, gone.reduce((k, g) => k + g.n, 0) - n) : [...said.values()].find((s) => !s.ok)?.words ?? null
}

export function SendAnywayHost() {
  const [ask, setAsk] = useState<SendAnywayAsk | null>(null), [stopping, setStopping] = useState(false), [seen, setSeen] = useState(false), held = stopping ? STOPPING : null
  const answer = useRef<((yes: boolean) => void) | null>(null)

  useEffect(() => {
    setSendAnywayAsker((next) => new Promise<boolean>((resolve) => {
      answer.current = resolve
      setSeen(false); setAsk(next)
    }))
    return () => setSendAnywayAsker(null)
  }, [])

  const close = (yes: boolean) => {
    answer.current?.(yes)
    answer.current = null
    setAsk(null)
  }

  if (ask?.back) {
    const one = ask.changes === 1, it = one ? 'it' : 'them', was = wasBefore(ask.limits, ask.changes, ask.back.currency)
    return (
      <Modal open onClose={() => close(false)} size="sm" title={`Put ${it} back all the same?`}
        footer={<><Button onClick={() => close(false)}>Leave {it}</Button><Button variant="primary" heldReason={seen ? null : 'Tick the line first'} onClick={() => close(true)}>Put {it} back</Button></>}>
        <div className="ads-col ads-gap">
          {ask.gone && <Underway n={ask.gone.reduce((n, g) => n + g.n, 0)} queued={[]} onStop={async () => null} onBusy={setStopping} />}
          <p>{was.says}</p>
          {was.lines.length > 0 && <ul className="ads-col">{was.lines.slice(0, 12).map((l) => <li key={l}>{l}</li>)}{was.lines.length > 12 && <li>and {was.lines.length - 12} more</li>}</ul>}
          <Checkbox checked={seen} onChange={(e) => setSeen(e.target.checked)} label={`Yes, ${one ? 'exactly this value' : 'exactly these values'}, over my own limit${one ? '' : 's'}`} />
        </div>
      </Modal>
    )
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
          <ul className="ads-col">{ask.limits.map((l) => <li key={l.reason}>{inWords(l.reason)}</li>)}</ul>
        </div>
      )}
    </Modal>
  )
}
