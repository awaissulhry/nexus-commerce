'use client'

/**
 * ISR v2 IN-11 — the Pass and Scrap dialogs of Quality check (boards I29OnHold "Pass 8 held units into stock", I30FailedScrap
 * "Scrap 6 failed units"). One component, two kinds.
 *
 *   Lines   each ticked line with a − n + count (the units of the bucket the screen saw; lower it for part of a line,
 *           0 leaves the line out). Pass: the lot and bin come from the receipt, "Change" types others.
 *   Scrap   "Scrap from Failed | Held" (failed first), the reason (required; quick picks fill the text), "Report to the
 *           supplier" (on: one Quality problem per line with its photos, € to claim).
 *   Writes  one POST per line, each with its own key per tap and the count it saw: a double tap or Try again moves units
 *           once. A line someone changed meanwhile stops and says so (COUNT_MOVED); the others go through. The banner
 *           offers "Load the new numbers", which reads again and plans from the new counts.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Minus, Plus, Trash2 } from 'lucide-react'
import { StageBar } from '@/design-system/charts/stage-bar'
import { Banner, Field, Modal, Thumbnail, useNarrow } from '@/design-system/components'
import { Button, Input, SegmentedControl, Textarea, Toggle } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { newTapKey } from '../_receive/receiveModel'
import {
  SCRAP_PICKS, claimedAmongPassed, claimedAmongScrapped, clampTake, doneWords, euro, keyOf, lineAnswerWords, passBody, passTitle, pickReason, planCents, planOf, planUnits, scrapBody, scrapClaim,
  scrapTitle, tapKeys, unitsIn, type PlanLine, type QcBucket, type QcRow, type TapKeys,
} from './qcModel'
import s from './qc.module.css'

export interface QcDecideDialogProps {
  kind: 'pass' | 'scrap'
  bucket: QcBucket
  /** The ticked rows, as the page reads them now (they follow a reload). */
  rows: readonly QcRow[]
  held: string | null
  onClose: () => void
  /** Every line went through: the words for the page's note. */
  onDone: (words: string) => void
  /** "Load the new numbers": the page reads again. */
  onReload: () => void
  /** A write ran (some lines may have moved): the page reads again behind the dialog. */
  onWrote: () => void
  /** IN-12: the count the row window's stepper chose for its one line (default: all its units of the bucket). */
  take?: number
  /** IN-12: the row window's "Change lot or bin": the dialog opens with that line's lot and bin open to type. */
  editPlace?: boolean
}

const api = (path: string) => `${getBackendUrl()}/api${path}`
const enc = encodeURIComponent

export function QcDecideDialog({ kind, bucket: start, rows, held, onClose, onDone, onReload, onWrote, take, editPlace = false }: QcDecideDialogProps) {
  const narrow = useNarrow()
  const [bucket, setBucket] = useState<QcBucket>(start)
  const [plan, setPlan] = useState<PlanLine[]>(() => planOf(rows, start).map((l) => (take == null ? l : { ...l, take: clampTake(take, l.seen) })))
  const [editing, setEditing] = useState<string | null>(() => (editPlace && rows.length === 1 ? rows[0].id : null))
  const [reason, setReason] = useState('')
  const [report, setReport] = useState(true)
  const [shown, setShown] = useState(false)
  const [busy, setBusy] = useState(false)
  const [stopped, setStopped] = useState<Record<string, string>>({})
  const [reloading, setReloading] = useState(false)
  const sending = useRef(false)
  const keys = useRef<TapKeys | null>(null)

  // "Load the new numbers": the rows come back with new counts → plan again from them.
  const rowsSig = rows.map((r) => `${r.id}:${r.held}:${r.failed}`).join('|')
  // The read may have landed already (the live stream): then the counts differ from the plan and it plans at once.
  const reloadFrom = useRef('')
  useEffect(() => {
    if (!reloading) return
    const stale = plan.some((l) => { const r = rows.find((x) => x.id === l.row.id); return !r || unitsIn(r, bucket) !== l.seen })
    if (!stale && rowsSig === reloadFrom.current) return
    setPlan(planOf(rows, bucket))
    setStopped({})
    setReloading(false)
  }, [rowsSig, reloading]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!reloading) return
    const t = window.setTimeout(() => setReloading(false), 8000)
    return () => window.clearTimeout(t)
  }, [reloading])

  const switchBucket = (b: string) => { const next = b as QcBucket; setBucket(next); setPlan(planOf(rows, next)); setStopped({}) }
  const setTake = (id: string, v: string | number) => setPlan((p) => p.map((l) => (l.row.id === id ? { ...l, take: clampTake(v, l.seen) } : l)))
  const setPlace = (id: string, k: 'lot' | 'bin', v: string) => setPlan((p) => p.map((l) => (l.row.id === id ? { ...l, [k]: v } : l)))

  const units = planUnits(plan)
  const money = planCents(plan)
  const moneyWords = `${euro(money.cents)}${money.unpriced ? ` + ${money.unpriced} ${money.unpriced === 1 ? 'line' : 'lines'} not priced` : ''}`
  const claim = scrapClaim(plan, bucket)
  const claimWords = `${euro(claim.cents)}${claim.unpriced ? ` + ${claim.unpriced} ${claim.unpriced === 1 ? 'line' : 'lines'} not priced` : ''}`
  // Pieces the supplier was asked for are about to go into stock: the claim does not go away by itself, so the person is told.
  const claimedPass = kind === 'pass' ? plan.reduce((n, l) => n + claimedAmongPassed(l.row, bucket, l.take), 0) : 0
  const reasonMissing = kind === 'scrap' && !reason.trim()
  const both = useMemo(() => rows.some((r) => r.held > 0) && rows.some((r) => r.failed > 0), [rows])
  const seenTotal = plan.reduce((n, l) => n + l.seen, 0)

  const run = async () => {
    setShown(true)
    if (sending.current || units === 0 || reasonMissing) return
    sending.current = true
    setBusy(true)
    const extra = kind === 'scrap' ? `${reason.trim()}:${report}` : reason.trim()
    keys.current = tapKeys(keys.current, plan, () => newTapKey(), extra)
    const failed: Record<string, string> = {}
    const left: PlanLine[] = []
    let moved = 0, problems = 0, wrote = false
    for (const l of plan) {
      if (l.take === 0) continue
      const key = keyOf(keys.current, l, extra)
      const path = `/fulfillment/inbound/${enc(l.row.shipmentId)}/items/${enc(l.row.id)}/${kind === 'pass' ? 'release-hold' : 'scrap'}`
      const body = kind === 'pass' ? passBody(l, bucket, key, reason) : scrapBody(l, bucket, key, reason, report)
      try {
        const res = await fetch(api(path), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        const answer = await res.json().catch(() => null)
        if (res.ok) {
          wrote = true
          moved += l.take
          if (answer?.discrepancyId) problems += 1
          continue
        }
        failed[l.row.id] = lineAnswerWords(l.row.sku, res.status, answer)
      } catch {
        failed[l.row.id] = lineAnswerWords(l.row.sku, null, null)
      }
      left.push(l)
    }
    sending.current = false
    setBusy(false)
    if (wrote) onWrote()
    if (left.length === 0) { onDone(doneWords(kind, moved, problems)); return }
    setStopped(failed)
    setPlan(left)
  }

  const stoppedLines = Object.values(stopped)
  const lostOnly = stoppedLines.length > 0 && stoppedLines.every((w) => w.includes('did not answer'))
  const title = kind === 'pass' ? passTitle(units, bucket) : scrapTitle(units, bucket)
  const subtitle = kind === 'pass'
    ? (bucket === 'HELD' ? 'The held units only, not the received total. Failed units stay where they are.' : 'The failed units only, not the received total. Held units stay where they are.')
    : 'Lower a number to scrap part of a line. The rest keeps waiting here.'
  const goWords = kind === 'pass' ? passTitle(units, bucket).replace(' into stock', '') : `Scrap ${units} ${units === 1 ? 'unit' : 'units'}`
  const goHeld = held ?? (busy ? 'Saving…' : units === 0 ? 'Every count is 0: nothing to do' : shown && reasonMissing ? 'Give a reason first' : null)

  return (
    <Modal
      open
      size="md"
      sheet={narrow}
      title={title}
      subtitle={subtitle}
      onClose={onClose}
      closeHeld={busy ? 'Saving…' : null}
      footer={(
        <>
          <Button touch={narrow} onClick={onClose} heldReason={busy ? 'Saving…' : null}>{kind === 'pass' ? 'Cancel' : 'Keep them'}</Button>
          <span className="grow" />
          <Button touch={narrow} variant={kind === 'pass' ? 'primary' : 'danger'} onClick={() => void run()} heldReason={goHeld}>
            {kind === 'pass' ? <Check size={14} aria-hidden /> : <Trash2 size={14} aria-hidden />} {stoppedLines.length ? 'Try again' : goWords}
          </Button>
        </>
      )}
    >
      <div className={s.dialog}>
        {stoppedLines.length > 0 && (
          <Banner
            tone={lostOnly ? 'warning' : 'danger'}
            title={`${stoppedLines.length} ${stoppedLines.length === 1 ? 'line' : 'lines'} stopped; the others went through`}
            action={lostOnly ? undefined : <Button size="sm" onClick={() => { reloadFrom.current = rowsSig; setReloading(true); onReload() }} heldReason={reloading ? 'Reading…' : null}>Load the new numbers</Button>}
          >
            {lostOnly ? stoppedLines.join(' ') : 'Nothing moved on the stopped lines: each says why under its count.'}
          </Banner>
        )}
        {claimedPass > 0 && (
          <Banner tone="warning" title={`${claimedPass} of these pieces ${claimedPass === 1 ? 'stands' : 'stand'} in a claim to the supplier`}>
            They go into stock, and the claim stays in Problems. Are the pieces good? Then waive the claim there.
          </Banner>
        )}
        {kind === 'scrap' && (
          <div className={s.fromRow}>
            <span className={s.label}>Scrap from</span>
            <SegmentedControl ariaLabel="Scrap from" size="sm" value={bucket} onChange={switchBucket}
              options={[{ value: 'FAILED', label: 'Failed' }, { value: 'HELD', label: 'Held' }]} />
            <span className={s.muted}>{both ? 'Failed first; a line with both can scrap its held units too.' : 'Failed first.'}</span>
          </div>
        )}
        {kind === 'pass' && (
          <div>
            <p className={s.label}>What changes</p>
            <StageBar label="Units passed" variant="meter" size="sm" max={Math.max(1, seenTotal)} segments={[{ id: 'pass', label: 'into stock', value: units, tone: 'good' }]}
              words={<span className="nds-vh">{units} of {seenTotal}</span>} wordsText={`${units} of ${seenTotal}`} />
            <p className={s.para}><b>+{units}</b> units become sellable · <b>{moneyWords}</b> enters the cost layer at the line cost</p>
          </div>
        )}
        <ul className={s.lines} aria-label="Lines">
          {plan.map((l) => {
            const r = l.row
            const where = [r.lot ? `Lot ${r.lot}` : null, r.bin ? `bin ${r.bin}` : null].filter(Boolean).join(' · ')
            return (
              <li key={r.id} className={s.line} data-stopped={stopped[r.id] ? 'true' : undefined}>
                <div className={s.lineMain}>
                  <Thumbnail src={r.image} alt={r.title} hoverPreview={false} />
                  <span className="nds-cell-identity-meta">
                    <span className="nds-cell-title-row">{r.title}</span>
                    <span className="nds-cell-sub"><span className="nds-cell-sku">{r.sku}</span>{r.variant ? ` · ${r.variant}` : ''}</span>
                    {kind === 'pass' && (
                      editing === r.id ? (
                        <span className={s.place}>
                          <Input size="sm" aria-label={`Lot of ${r.sku}`} placeholder="Lot" value={l.lot} onChange={(e) => setPlace(r.id, 'lot', e.target.value)} />
                          <Input size="sm" aria-label={`Bin of ${r.sku}`} placeholder="Bin" value={l.bin} onChange={(e) => setPlace(r.id, 'bin', e.target.value)} />
                        </span>
                      ) : (
                        <span className={s.muted}>{where ? `${where} · from the receipt` : 'No lot or bin on the receipt'} · <Button size="sm" variant="link" onClick={() => setEditing(r.id)}>Change</Button></span>
                      )
                    )}
                  </span>
                </div>
                <div className={s.count}>
                  <span className={s.stepper}>
                    <Button size="sm" touch={narrow} aria-label={`${r.sku}: one less`} onClick={() => setTake(r.id, l.take - 1)} heldReason={l.take === 0 ? 'Already 0' : null}><Minus size={14} aria-hidden /></Button>
                    <Input size="sm" inputMode="numeric" aria-label={`Units of ${r.sku}`} fieldClassName={s.stepInput} value={String(l.take)} onChange={(e) => setTake(r.id, e.target.value)} />
                    <Button size="sm" touch={narrow} aria-label={`${r.sku}: one more`} onClick={() => setTake(r.id, l.take + 1)} heldReason={l.take >= l.seen ? `All ${l.seen} already` : null}><Plus size={14} aria-hidden /></Button>
                  </span>
                  <span className={s.muted}>
                    of {l.seen} {bucket === 'HELD' ? 'held' : 'failed'}
                    {kind === 'pass' ? (r.warehouse ? ` → ${r.warehouse}` : '') : `${claimedAmongScrapped(r, bucket, l.take) ? `, ${claimedAmongScrapped(r, bucket, l.take)} claimed` : ''} · ${euro(r.unitEurCents == null ? null : r.unitEurCents * unitsIn(r, bucket))}`}
                  </span>
                </div>
                {stopped[r.id] && <p className={s.lineError}>{stopped[r.id]}</p>}
              </li>
            )
          })}
        </ul>
        {kind === 'scrap' && (
          <>
            <Field label="Reason *" hint="Saved with every line, in the Decided list and on the supplier problem." error={shown && reasonMissing ? 'Give a reason: what is wrong with them.' : undefined}>
              <Textarea rows={2} honourRows value={reason} maxLength={400} onChange={(e) => setReason(e.target.value)} placeholder="What is wrong with them" />
            </Field>
            <div className={s.picks} role="group" aria-label="Quick reasons">
              {SCRAP_PICKS.map((p) => (
                <Button key={p} size="sm" variant={reason.startsWith(p) ? 'primary' : 'secondary'} onClick={() => setReason((r) => pickReason(r, p))}>{p}</Button>
              ))}
            </div>
            <div className={s.toggleRow}>
              <span>
                <span className={s.label}>Report to the supplier</span>
                <span className={s.muted}>
                  {claim.claimed > 0 && `${claim.claimed} ${claim.claimed === 1 ? 'piece stands' : 'pieces stand'} in a claim already and ${claim.claimed === 1 ? 'is' : 'are'} not claimed again. `}
                  {claim.fresh > 0 ? <>Adds one Quality problem per line with its photos{claim.claimed > 0 ? ` for the other ${claim.fresh}` : ''}: {claimWords} to claim. It shows in Problems.</> : claim.claimed > 0 ? 'Nothing new to claim.' : 'Choose at least 1 unit.'}
                </span>
              </span>
              <Toggle checked={report && claim.fresh > 0} onChange={setReport} disabled={claim.fresh === 0} aria-label="Report to the supplier" />
            </div>
            <div>
              <p className={s.label}>What changes</p>
              <p className={s.para}><b>No stock moves</b>: {bucket === 'HELD' ? 'held' : 'failed'} units were never in stock. Units that already passed are scrapped from the line in the shipment window (that writes stock off).</p>
            </div>
          </>
        )}
        {kind === 'pass' && (
          <Field label="Note (optional)" hint="Saved with every line, in the Decided list.">
            <Textarea rows={2} honourRows value={reason} maxLength={400} onChange={(e) => setReason(e.target.value)} placeholder="Why they pass, e.g. checked by hand" />
          </Field>
        )}
        {kind === 'pass' && (
          <p className={s.keyNote}>Each line is saved on its own and sends the count you see and its own key, so a double click or a retry never moves units twice. If someone changed a line meanwhile, that line stops and says so; the others go through.</p>
        )}
      </div>
    </Modal>
  )
}
