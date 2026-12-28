'use client'

/**
 * Quality check › "Claim to supplier…": the ticked pieces, one group for each shipment = one claim each. A person sees the pieces and the
 * money, says what is wrong, and presses once. Pieces that stand in a claim already are not in the list (claimModel.ts); no stock moves and
 * nothing is sent to anybody.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Minus, Plus, TriangleAlert } from 'lucide-react'
import { Banner, Field, Modal, Thumbnail, useNarrow } from '@/design-system/components'
import { Button, Input, Textarea } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { withLock } from '../../../_shared/hidden/Hidden'
import { createAttempt, type CreateAttempt } from '../_create/createModel'
import { newTapKey } from '../_receive/receiveModel'
import { NOT_SENT, claimBody, claimDone, claimGroups, claimPlan, claimRefusal, claimTitle, leftOutWords, setClaimTake, type ClaimAnswer } from './claimModel'
import { SCRAP_PICKS, pickReason, planUnits, unclaimedIn, unitsIn, type PlanLine, type QcBucket, type QcRow } from './qcModel'
import s from './qc.module.css'

export function ClaimDialog({ bucket, rows, held, onClose, onDone, onReload, onWrote }: {
  bucket: QcBucket
  /** The ticked rows, as the page reads them now. */
  rows: readonly QcRow[]
  held: string | null
  onClose: () => void
  /** Every claim is made: the words for the page's note. */
  onDone: (title: string, text: string) => void
  onReload: () => void
  onWrote: () => void
}) {
  const narrow = useNarrow()
  const [plan, setPlan] = useState<PlanLine[]>(() => claimPlan(rows, bucket))
  const [reason, setReason] = useState('')
  const [shown, setShown] = useState(false)
  const [busy, setBusy] = useState(false)
  const [made, setMade] = useState<string | null>(null)
  const [stop, setStop] = useState<{ title: string; text: string; reload: boolean } | null>(null)
  const sending = useRef(false)
  const attempt = useRef<CreateAttempt | null>(null)
  // The answer stands on top: on a phone the button is far below it, so the answer comes into view.
  const answered = useRef<HTMLDivElement>(null)
  useEffect(() => { if (stop || made) answered.current?.scrollIntoView({ block: 'nearest' }) }, [stop, made])
  // "Load the new numbers": the page reads again, and the plan is made from what came. Not by itself: a number never changes under the hand.
  const [reloadFrom, setReloadFrom] = useState<string | null>(null)
  const rowsSig = rows.map((r) => `${r.id}:${r.held}:${r.failed}:${r.claimedHeld}:${r.claimedFailed}`).join('|')
  const stale = plan.some((l) => { const r = rows.find((x) => x.id === l.row.id); return !r || unitsIn(r, bucket) !== l.seen || unclaimedIn(r, bucket) !== unclaimedIn(l.row, bucket) })
  useEffect(() => {
    if (reloadFrom === null || (!stale && rowsSig === reloadFrom)) return
    setPlan((p) => claimPlan(rows.filter((r) => p.some((l) => l.row.id === r.id)), bucket))
    setStop(null)
    setReloadFrom(null)
  }, [rowsSig, reloadFrom]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (reloadFrom === null) return
    const t = window.setTimeout(() => setReloadFrom(null), 8000)
    return () => window.clearTimeout(t)
  }, [reloadFrom])

  const groups = useMemo(() => claimGroups(plan), [plan])
  const units = planUnits(plan)
  const missing = !reason.trim()
  const leftOut = leftOutWords(rows, bucket)
  const setTake = (id: string, v: string | number) => setPlan((p) => setClaimTake(p, id, bucket, v))

  const claim = async () => {
    setShown(true)
    if (sending.current || units === 0 || missing) return
    sending.current = true
    setBusy(true)
    setStop(null)
    const body = claimBody(plan, bucket, reason)
    attempt.current = createAttempt(attempt.current, body, () => newTapKey())
    let status: number | null = null, answer: ClaimAnswer | null = null
    try {
      const res = await fetch(`${getBackendUrl()}/api/fulfillment/inbound/qc-claim`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, idempotencyKey: attempt.current.key }) })
      status = res.status
      answer = await res.json().catch(() => null)
    } catch { /* no answer: the same press can go again */ }
    sending.current = false
    setBusy(false)
    const words = answer ? claimDone(answer) : null
    if (words) onWrote()
    if (words && !answer?.refused?.length) { onDone(words, NOT_SENT); return }
    if (words) {
      const done = new Set(answer!.claims!.map((c) => c.shipmentId))
      setMade(words)
      setPlan((p) => p.filter((l) => !done.has(l.row.shipmentId)))
    }
    setStop(claimRefusal(status, answer))
  }

  return (
    <Modal
      open size="md" sheet={narrow} busy={busy}
      title={units ? claimTitle(groups) : 'Claim to the supplier'}
      subtitle="One claim for each shipment. No stock moves: the pieces wait here until you pass or scrap them."
      onClose={onClose}
      footer={(
        <>
          <Button touch={narrow} onClick={onClose} heldReason={busy ? 'Saving…' : null}>{made ? 'Close' : 'Cancel'}</Button>
          <span className="grow" />
          <Button touch={narrow} variant="primary" onClick={() => void claim()} heldReason={held ?? (busy ? 'Saving…' : units === 0 ? 'Every number is 0: nothing to claim' : shown && missing ? 'Say what is wrong first' : null)}>
            <TriangleAlert size={14} aria-hidden /> {groups.filter((g) => g.units > 0).length > 1 ? `Make ${groups.filter((g) => g.units > 0).length} claims` : 'Make the claim'}
          </Button>
        </>
      )}
    >
      <div className={s.dialog}>
        <div ref={answered} className={s.answers} role="status">
        {made && <Banner tone="success" title={made}>{NOT_SENT}</Banner>}
        {stop && (
          <Banner tone={stop.title === 'No answer yet' ? 'warning' : 'danger'} title={stop.title} action={stop.reload ? <Button size="sm" heldReason={reloadFrom === null ? null : 'Reading…'} onClick={() => { setReloadFrom(rowsSig); onReload() }}>Load the new numbers</Button> : undefined}>{stop.text}</Banner>
        )}
        </div>
        {groups.map((g) => (
          <section key={g.shipmentId} aria-label={`Claim to ${g.supplier}, ${g.title}`}>
            <p className={s.claimHead}><b className={s.claimName} title={`${g.supplier} · ${g.title}`}>{g.supplier} · {g.title}</b><span className={s.num}>{g.units} {g.units === 1 ? 'piece' : 'pieces'} · {withLock(g.money)}</span></p>
            <ul className={s.lines}>
              {g.lines.map((l) => {
                const r = l.row, free = unclaimedIn(r, bucket)
                return (
                  <li key={r.id} className={s.line}>
                    <div className={s.lineMain}>
                      <Thumbnail src={r.image} alt={r.title} hoverPreview={false} />
                      <span className="nds-cell-identity-meta">
                        <span className="nds-cell-title-row">{r.title}</span>
                        <span className="nds-cell-sub"><span className="nds-cell-sku">{r.sku}</span>{r.variant ? ` · ${r.variant}` : ''}</span>
                      </span>
                    </div>
                    <div className={s.count}>
                      <span className={s.stepper}>
                        <Button size="sm" touch={narrow} aria-label={`${r.sku}: one less`} onClick={() => setTake(r.id, l.take - 1)} heldReason={l.take === 0 ? 'Already 0' : null}><Minus size={14} aria-hidden /></Button>
                        <Input size="sm" inputMode="numeric" aria-label={`Pieces of ${r.sku} to claim`} fieldClassName={s.stepInput} value={String(l.take)} onChange={(e) => setTake(r.id, e.target.value)} />
                        <Button size="sm" touch={narrow} aria-label={`${r.sku}: one more`} onClick={() => setTake(r.id, l.take + 1)} heldReason={l.take >= free ? `All ${free} already` : null}><Plus size={14} aria-hidden /></Button>
                      </span>
                      <span className={s.muted}>of {unitsIn(r, bucket)} {bucket === 'HELD' ? 'held' : 'failed'}{free < unitsIn(r, bucket) ? `, ${unitsIn(r, bucket) - free} claimed already` : ''}</span>
                    </div>
                  </li>
                )
              })}
            </ul>
          </section>
        ))}
        {leftOut && <p className={s.para}>{leftOut}</p>}
        <Field label="What is wrong *" hint="The supplier reads it on the report." error={shown && missing ? 'Say what is wrong with the pieces.' : undefined}>
          <Textarea rows={2} honourRows value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} placeholder="Left sleeve seam open" />
        </Field>
        <div className={s.picks} role="group" aria-label="Quick reasons">
          {SCRAP_PICKS.map((p) => <Button key={p} size="sm" variant={reason.startsWith(p) ? 'primary' : 'secondary'} onClick={() => setReason((r) => pickReason(r, p))}>{p}</Button>)}
        </div>
        <p className={s.keyNote}>The claim stands in Problems with the photos of its lines. Nexus sends nothing by itself. If you scrap these pieces later, the supplier is not asked for them a second time.</p>
      </div>
    </Modal>
  )
}
