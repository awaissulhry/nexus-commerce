'use client'

/**
 * ISR v2 ST-7 — Receive a transfer and Close short (board S06c; phone S06P "Receive by phone"), opened from the row,
 * the window or the phone card.
 *
 *   ReceiveDialog     every open line pre-filled with what is in transit; a lower number = a partial receipt (Partly
 *                     received). "Scan to count": the first scan starts the count from 0, each scan adds 1 to its line.
 *                     A number never goes above what the line has in transit (409 MORE_THAN_IN_TRANSIT is said in words
 *                     if somebody received it meanwhile). POST …/:id/receive { version, lines }, one key per press.
 *   CloseShortDialog  what has not arrived goes back to the source, or is booked lost in transit at cost (COGS).
 *                     POST …/:id/close { version, mode, note }, one key per press. The transfer ends Closed.
 *
 * The dialogs hand the answer to the screen, which shows the result, the 409 banner or the refusal, and reads again.
 */
import { useState } from 'react'
import { Check, Info, Minus, Plus, ScanLine } from 'lucide-react'
import { Field, Modal, ProgressBar, SummaryTable, Thumbnail, useNarrow } from '@/design-system/components'
import { Button, Input, NumberStepper, RadioCard } from '@/design-system/primitives'
import {
  clampReceive, closeWords, openLinesWords, receiveBody, receiveDraft, receiveTotal, scanReceive, stepBody, transferRow,
  type ApiTransfer, type CloseMode, type ReceiveDraft, type WriteResult,
} from './transferModel'
import { step } from './transfersApi'
import s from './transfers.module.css'

const n = (v: number) => v.toLocaleString('en-GB')

export function ReceiveDialog({ transfer, start, heldReason, onClose, onDone, onCloseShort }: {
  transfer: ApiTransfer
  /** A fix ("Receive 2") opens the desk with that line set. */
  start?: { lineId: string; quantity: number } | null
  heldReason: string | null
  onClose: () => void
  onDone: (result: WriteResult, got: number) => void
  onCloseShort: () => void
}) {
  const narrow = useNarrow()
  const row = transferRow(transfer)
  const [draft, setDraft] = useState<ReceiveDraft>(() => {
    const d = receiveDraft(transfer)
    if (start) return { ...Object.fromEntries(Object.keys(d).map((k) => [k, 0])), [start.lineId]: clampReceive(transfer, start.lineId, start.quantity) }
    return d
  })
  const [counting, setCounting] = useState(false)
  const [code, setCode] = useState('')
  const [last, setLast] = useState<{ words: string; ok: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const got = receiveTotal(draft)
  const open = transfer.lines.filter((l) => l.inTransit > 0)

  const scan = () => {
    const base = counting ? draft : Object.fromEntries(Object.keys(draft).map((k) => [k, 0]))
    const out = scanReceive(transfer, base, code)
    if (out.ok || !counting) { setDraft(out.ok ? out.draft : base); setCounting(true) }
    setLast(out.words ? { words: out.words, ok: out.ok } : null)
    setCode('')
  }
  const set = (lineId: string, v: number) => setDraft((d) => ({ ...d, [lineId]: clampReceive(transfer, lineId, v) }))
  const send = async () => {
    if (busy || got === 0) return
    setBusy(true)
    const result = await step('receive', transfer, receiveBody(transfer, draft))
    setBusy(false)
    onDone(result, got)
  }

  const held = heldReason ?? (busy ? 'Receiving…' : got === 0 ? 'Type how many arrived: every line is at 0.' : null)
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={`Receive ${transfer.number} at ${row.to}`}
      subtitle={`${n(row.inTransit)} ${row.inTransit === 1 ? 'unit' : 'units'} in transit · ${counting ? 'counting by scan' : 'all filled in · change a number to receive part'}`}
      footer={narrow ? (
        <div className={s.footerRow}>
          <Button touch heldReason={heldReason} onClick={onCloseShort}>Close short…</Button>
          <Button touch variant="primary" heldReason={held} onClick={() => void send()}><Check size={16} aria-hidden /> Receive {n(got)}</Button>
        </div>
      ) : (
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" heldReason={held} onClick={() => void send()}><Check size={14} aria-hidden /> Receive {n(got)} {got === 1 ? 'unit' : 'units'}</Button>
        </>
      )}
    >
      <form className={s.form} onSubmit={(e) => { e.preventDefault(); scan() }}>
        <Field label="Scan to count" hint={counting ? 'Each scan adds 1 to its line.' : 'Each scan adds 1 to its line; the first scan starts the count from 0.'}>
          <Input
            touch={narrow}
            type="search"
            autoFocus={!narrow}
            aria-label="Scan or type a SKU"
            placeholder="Scan or type a SKU"
            leadingIcon={<ScanLine size={14} aria-hidden />}
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
        </Field>
        {/* Both stand here from the start: the first scan must not push the list down under the person's hand. */}
        <p className={last && !last.ok ? `${s.note} ${s.noteBad}` : s.note} role="status">{last ? (last.ok ? `Last: ${last.words}` : last.words) : 'Nothing scanned yet.'}</p>
        <span className={s.cardUnits}>
          <ProgressBar value={row.inTransit ? (100 * got) / row.inTransit : 0} ariaLabel="Counted of in transit" />
          <span className={s.note}><b>{n(got)}</b> of {n(row.inTransit)} in transit {counting ? 'counted' : 'filled in'}</span>
        </span>
        {narrow ? (
          <div className={s.phoneLines}>
            {open.map((l) => (
              <div key={l.id} className={s.phoneLine}>
                <span className={s.lineProduct}>
                  <Thumbnail src={l.product?.thumbnailUrl ?? null} alt={l.product?.sku ?? ''} />
                  <span className={s.lineText}><span>{l.product?.title ?? l.product?.sku}</span><span className={s.sku}>{l.product?.sku}{l.product?.variant ? ` · ${l.product.variant}` : ''}</span></span>
                </span>
                <span className={s.phoneLineRow}>
                  <span className={s.note}>In transit <b>{n(l.inTransit)}</b></span>
                  <span className={s.headerEnd}>
                    <Button touch aria-label={`One less ${l.product?.sku}`} onClick={() => set(l.id, (draft[l.id] ?? 0) - 1)}><Minus size={16} aria-hidden /></Button>
                    <b aria-live="polite">{n(draft[l.id] ?? 0)}</b>
                    <Button touch aria-label={`One more ${l.product?.sku}`} onClick={() => set(l.id, (draft[l.id] ?? 0) + 1)}><Plus size={16} aria-hidden /></Button>
                  </span>
                </span>
              </div>
            ))}
          </div>
        ) : (
          <SummaryTable
            label={`Lines of ${transfer.number} to receive`}
            density="roomy"
            columns={['Product', 'In transit', 'Receive now']}
            align={['left', 'right', 'right']}
            widths={['56%', '14%', '30%']}
            rows={transfer.lines.map((l) => ({
              id: l.id,
              cells: [
                <span key="p" className={s.lineProduct}>
                  <Thumbnail src={l.product?.thumbnailUrl ?? null} alt={l.product?.sku ?? ''} />
                  <span className={s.lineText}><span>{l.product?.title ?? l.product?.sku}</span><span className={s.sku}>{l.product?.sku}{l.product?.variant ? ` · ${l.product.variant}` : ''}</span></span>
                </span>,
                <b key="t">{n(l.inTransit)}</b>,
                l.inTransit > 0
                  ? <NumberStepper key="r" value={draft[l.id] ?? 0} min={0} max={l.inTransit} onChange={(v) => set(l.id, v)} decrementLabel={`One less ${l.product?.sku}`} incrementLabel={`One more ${l.product?.sku}`} />
                  : <span key="r" className={s.sub}>All received</span>,
              ],
            }))}
          />
        )}
        <span className={s.hint}><Info size={13} aria-hidden /> Units land at {row.to} as Transfer in. A line left short stays in transit; close short when it will not come.</span>
      </form>
    </Modal>
  )
}

export function CloseShortDialog({ transfer, heldReason, onClose, onDone }: {
  transfer: ApiTransfer
  heldReason: string | null
  onClose: () => void
  onDone: (result: WriteResult, mode: CloseMode) => void
}) {
  const narrow = useNarrow()
  const row = transferRow(transfer)
  const [mode, setMode] = useState<CloseMode>('return')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const words = closeWords(transfer, mode)
  const send = async () => {
    if (busy) return
    setBusy(true)
    const result = await step('close', transfer, stepBody(transfer, { mode, ...(note.trim() ? { note: note.trim() } : {}) }))
    setBusy(false)
    onDone(result, mode)
  }
  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      title={`Close ${transfer.number} short?`}
      footer={<>
        <Button touch={narrow} onClick={onClose}>Keep it open</Button>
        <Button touch={narrow} variant={mode === 'lost' ? 'danger' : 'primary'} heldReason={heldReason ?? (busy ? 'Closing…' : null)} onClick={() => void send()}>{words.button}</Button>
      </>}
    >
      <div className={s.form}>
        <p className={s.note}>{n(row.inTransit)} {row.inTransit === 1 ? 'unit has' : 'units have'} not arrived: {openLinesWords(transfer)}.</p>
        <div className={s.choice} role="radiogroup" aria-label="What happens to them">
          <RadioCard
            name="close-mode"
            checked={mode === 'return'}
            selected={mode === 'return'}
            onChange={() => setMode('return')}
            title={`They go back to ${row.from}`}
            description={`The box never left, or came back. ${n(row.inTransit)} ${row.inTransit === 1 ? 'unit returns' : 'units return'} to ${row.from} stock.`}
          />
          <RadioCard
            name="close-mode"
            checked={mode === 'lost'}
            selected={mode === 'lost'}
            onChange={() => setMode('lost')}
            title="They are lost"
            description="Booked as Lost in transit at cost, from the cost layers. Counts as a write-off in Stock › Insights."
          />
        </div>
        <Field label="Note (kept in the history)">
          <Input touch={narrow} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Modal>
  )
}
