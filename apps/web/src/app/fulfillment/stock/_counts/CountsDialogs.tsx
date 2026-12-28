'use client'

/**
 * ISR v2 ST-8 — Stock › Counts' dialogs (DS Modal; Esc closes, the focus goes back to the button that opened it). Board S07s:
 *
 *   NewCountDialog   "New count": an OWN warehouse (Amazon FBA and Shopify locations are not offered: their numbers are
 *                    Amazon's and Shopify's, a count there can never apply — ST-1 §6.3), a name (optional). One press,
 *                    one keyed write; the 409 "no stock levels" in the board's words.
 *   ReasonDialog     "Ignore GALE-GLV-BLK-M?" / "Cancel this count?" with the reason the count keeps.
 *   ApplyDialog      "Apply 3 counted lines?": each line now → counted and what it books, the net, the server's note.
 */
import { useState } from 'react'
import { Field, Modal, useNarrow } from '@/design-system/components'
import { Button, Input, Select } from '@/design-system/primitives'
import { movementNote, signed, sinceCountWords, unitsWords, leftOutWords, type ApplyPreview } from './countsModel'
import s from './counts.module.css'

export interface Warehouse { id: string; code: string; name?: string | null; skuCount?: number | null }

export function NewCountDialog({ warehouses, initial, onClose, onMake, refusal }: {
  warehouses: readonly Warehouse[]
  initial?: string | null
  onClose: () => void
  /** Sends the write; resolves when it settled (the dialog stays open on a refusal). */
  onMake: (locationId: string, name: string | null) => Promise<void>
  refusal: string | null
}) {
  const narrow = useNarrow()
  const [loc, setLoc] = useState(initial && warehouses.some((w) => w.id === initial) ? initial : warehouses[0]?.id ?? '')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const w = warehouses.find((x) => x.id === loc)
  const held = busy ? 'Making the count…' : !loc ? 'No own warehouse to count.' : null
  const make = async () => {
    if (held) return
    setBusy(true)
    try { await onMake(loc, name.trim() || null) } finally { setBusy(false) }
  }
  return (
    <Modal open onClose={onClose} size="sm" title="New count"
      footer={<>
        <Button touch={narrow} onClick={onClose}>Cancel</Button>
        <Button variant="primary" touch={narrow} heldReason={held} onClick={() => void make()}>Make the count</Button>
      </>}>
      <form className={s.dialogForm} onSubmit={(e) => { e.preventDefault(); void make() }}>
        <Field label="Location" hint={(
          <>Making it notes every stock level at {w?.code ?? 'the location'} now{w?.skuCount != null ? <> (<b>{w.skuCount} lines</b>, the expected numbers)</> : ' (the expected numbers)'}. Apply later books against live stock, not this note. Amazon FBA and Shopify locations are not offered: their numbers are Amazon’s and Shopify’s.</>
        )}>
          <Select touch={narrow} value={loc} onChange={(e) => setLoc(e.target.value)} aria-label="Location">
            {warehouses.map((x) => <option key={x.id} value={x.id}>{x.name && x.name !== x.code ? `${x.code} · ${x.name}` : x.code}</option>)}
          </Select>
        </Field>
        <Field label="Name (optional)">
          <Input touch={narrow} value={name} onChange={(e) => setName(e.target.value)} aria-label="Name" placeholder="Shop shelf check" />
        </Field>
        {refusal && <p className={s.dialogError} role="alert">{refusal}</p>}
      </form>
    </Modal>
  )
}

export function ReasonDialog({ title, subtitle, label, confirm, cancel, busyWords, danger, onConfirm, onClose }: {
  title: string; subtitle: string; label: string; confirm: string; cancel: string; busyWords: string; danger?: boolean
  onConfirm: (reason: string | null) => Promise<void>; onClose: () => void
}) {
  const narrow = useNarrow()
  const [why, setWhy] = useState('')
  const [busy, setBusy] = useState(false)
  const go = async () => {
    if (busy) return
    setBusy(true)
    try { await onConfirm(why.trim() || null) } finally { setBusy(false) }
  }
  return (
    <Modal open onClose={onClose} size="sm" title={title} subtitle={subtitle}
      footer={<>
        <Button touch={narrow} onClick={onClose}>{cancel}</Button>
        <Button variant={danger ? 'danger' : 'primary'} touch={narrow} heldReason={busy ? busyWords : null} onClick={() => void go()}>{confirm}</Button>
      </>}>
      <form className={s.dialogForm} onSubmit={(e) => { e.preventDefault(); void go() }}>
        <Field label={label}>
          <Input touch={narrow} autoFocus value={why} onChange={(e) => setWhy(e.target.value)} aria-label={label} />
        </Field>
      </form>
    </Modal>
  )
}

export function ApplyDialog({ preview, locationCode, atStartOf, onConfirm, onClose }: {
  preview: ApplyPreview
  locationCode: string
  atStartOf: (lineId: string) => number
  onConfirm: () => Promise<void>
  onClose: () => void
}) {
  const narrow = useNarrow()
  const [busy, setBusy] = useState(false)
  const k = preview.lines.length
  const go = async () => {
    if (busy) return
    setBusy(true)
    try { await onConfirm() } finally { setBusy(false) }
  }
  const max = Math.max(1, ...preview.lines.map((l) => Math.abs(l.books)))
  const first = preview.lines[0]
  return (
    <Modal open onClose={onClose} size="md" title={`Apply ${k} counted ${k === 1 ? 'line' : 'lines'}?`}
      footer={<>
        <Button data-autofocus touch={narrow} onClick={onClose}>Keep reviewing</Button>
        <Button variant="primary" touch={narrow} heldReason={busy ? 'Applying…' : k ? null : 'No counted line to apply.'} onClick={() => void go()}>{`Apply ${k} ${k === 1 ? 'line' : 'lines'}`}</Button>
      </>}>
      <p className={s.confirmLine}>{preview.lines.some((l) => l.movedSince !== 0) ? 'Each shelf becomes the number you counted, with what came and left since you counted.' : 'Each shelf becomes the number you counted.'}</p>
      <ul className={s.applyList} aria-label="What Apply books">
        {preview.lines.map((l) => (
          <li key={l.id} className={s.applyRow}>
            <span className={s.applyWhat}><span className={s.applySku} title={l.sku}>{l.sku}</span><span className={s.applyNow}>{l.now} now → {l.after}</span>{l.movedSince !== 0 && <span className={s.applySince}>Counted {l.counted} · {sinceCountWords(l.movedSince)}</span>}</span>
            <span className={s.applyBar} aria-hidden><span className={l.books < 0 ? s.applyBarOut : s.applyBarIn} style={{ width: `${Math.max(2, (Math.abs(l.books) / max) * 100)}%` }} /></span>
            <span className={s.applyBooks}>{l.books === 0 ? '0 (nothing to book)' : signed(l.books)}</span>
          </li>
        ))}
      </ul>
      <p className={s.confirmLine}>
        Net <b>{signed(preview.net)} {Math.abs(preview.net) === 1 ? 'unit' : 'units'}</b> at {locationCode} · reason Count (Inventory count)
        {first ? <> · note “{movementNote(first, atStartOf(first.id))}”</> : null}. The server books against the number on the shelf at that moment.
        {preview.notReady > 0 ? ` ${preview.notReady} ticked ${preview.notReady === 1 ? 'line is' : 'lines are'} not counted and stay as they are.` : ''}
        {preview.unsaved > 0 ? ` ${leftOutWords(preview.unsaved)}` : ''}
      </p>
      {preview.net !== 0 && <p className={s.dialogHint}>{unitsWords(Math.abs(preview.net))} {preview.net < 0 ? 'leave' : 'join'}{Math.abs(preview.net) === 1 ? 's' : ''} stock; the channels are told.</p>}
    </Modal>
  )
}
