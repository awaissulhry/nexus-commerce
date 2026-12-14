'use client'

/**
 * ISR v2 ST-12 — the Slow movers dialogs (DS Modal; Esc closes, the focus goes back to the button that opened it).
 *
 *   WriteOffDialog   S15b: units, a fiscal reason, the warehouse (own WAREHOUSE levels with units; IT-MAIN first —
 *                    Amazon FBA and Shopify are never offered), a note kept on the movement. One press = one write
 *                    with its own Idempotency-Key; the server books it only while on hand is still the number seen
 *                    (409 → "Load the new numbers"). Units over what is free are refused before anything is sent (S15s).
 *   MarkdownDialog   "Suggest a markdown": a note in Nexus with the % (default 10); it changes no price.
 *   MarkDialog       "Mark for write-off": a note in Nexus with the reason; only Write off books stock.
 */
import { useEffect, useState } from 'react'
import { Info } from 'lucide-react'
import { Banner, Field, Modal } from '@/design-system/components'
import { Button, Input, Select } from '@/design-system/primitives'
import { centsWords } from '../../_lib/money'
import { markWriteOff, readProductLevels, suggestMarkdown, writeOff } from './insightsApi'
import {
  DEFAULT_WRITE_OFF_REASON, WRITE_OFF_REASONS, n, plural, writeOffBody, writeOffHeld, writeOffPlaces,
  type SlowRow, type WriteOffPlace, type WriteOffReason,
} from './insightsModel'
import s from './insights.module.css'

export interface WriteOffDone { sku: string; units: number; code: string }

export function WriteOffDialog({ row, onClose, onDone }: { row: SlowRow; onClose: () => void; onDone: (done: WriteOffDone) => void }) {
  const [places, setPlaces] = useState<WriteOffPlace[] | null>(null)
  const [readFailed, setReadFailed] = useState(false)
  const [reload, setReload] = useState(0)
  const [placeId, setPlaceId] = useState('')
  const [unitsText, setUnitsText] = useState('1')
  const [reason, setReason] = useState<WriteOffReason>(DEFAULT_WRITE_OFF_REASON)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState<{ title: string; line?: string; stale?: boolean } | null>(null)

  useEffect(() => {
    const ctl = new AbortController()
    setReadFailed(false)
    void readProductLevels(row.id, ctl.signal).then((levels) => {
      if (ctl.signal.aborted) return
      if (!levels) { setReadFailed(true); return }
      const found = writeOffPlaces(levels)
      setPlaces(found)
      setPlaceId((id) => (found.some((p) => p.locationId === id) ? id : found[0]?.locationId ?? ''))
    })
    return () => ctl.abort()
  }, [row.id, reload])

  const place = places?.find((p) => p.locationId === placeId) ?? null
  const units = /^\d+$/.test(unitsText.trim()) ? Number(unitsText.trim()) : null
  const held = busy ? 'Writing off…' : !places ? 'Reading the warehouses…' : !places.length ? 'No own warehouse holds this product.' : writeOffHeld(place, units)
  const cost = row.unitCost != null && units ? centsWords(row.unitCost * units) : null

  const go = async () => {
    if (held || !place || units == null) return
    setBusy(true)
    setRefusal(null)
    const a = await writeOff(writeOffBody(row.id, place, units, reason, note))
    setBusy(false)
    if (a.kind === 'saved') { onDone({ sku: row.sku, units, code: place.code }); return }
    if (a.kind === 'stale') setRefusal({ title: a.current == null ? `On hand at ${place.code} changed.` : `On hand at ${place.code} is now ${n(a.current)}, not ${n(place.onHand)}.`, line: 'Nothing was written off.', stale: true })
    else setRefusal({ title: a.sentence, line: a.kind === 'unknown' ? undefined : 'Nothing was written off.' })
  }

  const overHand = place && units != null && units > place.free
  return (
    <Modal open onClose={onClose} size="md" title={`Write off ${row.sku}?`}
      footer={<>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="danger" heldReason={held} onClick={() => void go()}>{units ? `Write off ${n(units)}` : 'Write off'}</Button>
      </>}>
      <form className={s.form} onSubmit={(e) => { e.preventDefault(); void go() }}>
        {refusal && (
          <Banner tone={refusal.stale ? 'warning' : 'danger'} title={refusal.title} onDismiss={() => setRefusal(null)}>
            {refusal.line}{' '}
            {refusal.stale && <Button size="sm" onClick={() => { setRefusal(null); setReload((x) => x + 1) }}>Load the new numbers</Button>}
          </Banner>
        )}
        {readFailed && (
          <Banner tone="danger" title="The stock of this product could not be read. Nothing was changed.">
            <Button size="sm" onClick={() => setReload((x) => x + 1)}>Try again</Button>
          </Banner>
        )}
        {overHand && place && (
          <Banner tone="danger" title={place.reserved > 0 ? `Only ${n(place.free)} free at ${place.code}` : `Only ${plural(place.onHand, 'unit')} on hand`}>
            Nothing is written off. Lower the units, or count the shelf first.
          </Banner>
        )}
        <div className={s.formRow}>
          <Field label={place ? `Units (${n(place.free)} free${place.reserved ? `, ${n(place.reserved)} reserved` : ''})` : 'Units'}>
            <Input inputMode="numeric" value={unitsText} autoFocus onChange={(e) => setUnitsText(e.target.value)} aria-label="Units to write off" />
          </Field>
          <Field label="Reason">
            <Select value={reason} onChange={(e) => setReason(e.target.value as WriteOffReason)} aria-label="Reason">
              {WRITE_OFF_REASONS.map((r) => <option key={r.id} value={r.id}>{r.label} ({r.fiscal})</option>)}
            </Select>
          </Field>
        </div>
        <Field label="From warehouse">
          <Select value={placeId} onChange={(e) => setPlaceId(e.target.value)} disabled={!places || !places.length} aria-label="From warehouse">
            {!places && <option value="">Reading the warehouses…</option>}
            {places && !places.length && <option value="">No own warehouse holds this product</option>}
            {places?.map((p) => <option key={p.locationId} value={p.locationId}>{p.code}{p.code === 'IT-MAIN' ? ' · default' : ''} · {n(p.onHand)} on hand</option>)}
          </Select>
        </Field>
        <Field label="Note (kept on the movement)">
          <Input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} aria-label="Note" />
        </Field>
        <p className={s.note}>
          <Info size={13} aria-hidden />
          <span>
            {place && units ? `Books −${n(units)} at ${place.code} ${cost ? `at cost ${cost}` : '(cost not known: no unit cost)'}. ` : ''}
            It cannot be undone here; a count puts stock back. Amazon FBA stock is never written off from Nexus.
          </span>
        </p>
      </form>
    </Modal>
  )
}

export function MarkdownDialog({ row, userId, onClose, onDone }: { row: SlowRow; userId: string | null; onClose: () => void; onDone: (words: string) => void }) {
  const [pct, setPct] = useState('10')
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const v = Number(pct)
  const held = busy ? 'Sending…' : !Number.isFinite(v) || v <= 0 || v >= 100 ? 'Type a markdown between 1 and 99 %.' : null
  const go = async () => {
    if (held) return
    setBusy(true)
    setRefusal(null)
    const a = await suggestMarkdown(row.id, v, userId)
    setBusy(false)
    if (a.ok) onDone(`Markdown of ${v} % suggested for ${row.sku}. No price changed.`)
    else setRefusal(a.error)
  }
  return (
    <Modal open onClose={onClose} size="sm" title={`Suggest a markdown for ${row.sku}`}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={held} onClick={() => void go()}>Suggest {Number.isFinite(v) && v > 0 ? `−${v} %` : ''}</Button></>}>
      <form className={s.form} onSubmit={(e) => { e.preventDefault(); void go() }}>
        {refusal && <Banner tone="danger" title={refusal} onDismiss={() => setRefusal(null)} />}
        <Field label="Markdown (%)"><Input inputMode="decimal" autoFocus value={pct} onChange={(e) => setPct(e.target.value)} aria-label="Markdown in per cent" /></Field>
        <p className={s.note}><Info size={13} aria-hidden /><span>Sends a note to your Nexus notifications that links to Pricing. It changes no price: prices change in Pricing, with its own checks.</span></p>
      </form>
    </Modal>
  )
}

export function MarkDialog({ row, userId, onClose, onDone }: { row: SlowRow; userId: string | null; onClose: () => void; onDone: (words: string) => void }) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const go = async () => {
    if (busy) return
    setBusy(true)
    setRefusal(null)
    const a = await markWriteOff(row.id, reason, userId)
    setBusy(false)
    if (a.ok) onDone(`${row.sku} marked for write-off. No stock changed.`)
    else setRefusal(a.error)
  }
  return (
    <Modal open onClose={onClose} size="sm" title={`Mark ${row.sku} for write-off?`}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={busy ? 'Marking…' : null} onClick={() => void go()}>Mark for write-off</Button></>}>
      <form className={s.form} onSubmit={(e) => { e.preventDefault(); void go() }}>
        {refusal && <Banner tone="danger" title={refusal} onDismiss={() => setRefusal(null)} />}
        <Field label="Why (optional)"><Input autoFocus value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} aria-label="Why" /></Field>
        <p className={s.note}><Info size={13} aria-hidden /><span>Sends a write-off note to your Nexus notifications. Only Write off books stock.</span></p>
      </form>
    </Modal>
  )
}
