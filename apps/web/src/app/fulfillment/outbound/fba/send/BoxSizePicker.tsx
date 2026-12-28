'use client'

/**
 * The draft's box for loose units (FW-29, board F51 "Our box M · 55 × 40 × 40 cm"): the business's own box sizes. Picking one
 * copies its size and weights into the draft's mixed box (the cartons are worked out again); "Box sizes…" opens the one
 * dialog that adds, changes and deletes a size. A send keeps its own copy: a size changed later never changes a send.
 *
 * Reads GET /api/fba/box-sizes. Writes, each keyed: POST /api/fba/box-sizes, PUT and DELETE /api/fba/box-sizes/:id.
 */
import { useCallback, useEffect, useState } from 'react'
import { Pencil, RotateCcw, Trash2 } from 'lucide-react'

import type { BoxSizeView, FbaMixedBox } from '@nexus/shared/fba-send'

import { Banner, Field, Listbox, Modal } from '@/design-system/components'
import { Button, Input } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { commandConflictMessage, commandKeyFor, sendCommand } from '@/lib/command-key'
import { errorSentence } from '@/app/products/[id]/edit/_studio/matrix/fba/sendToFba'

import { NOTICES, writeOutcome } from '../fbaShipments'
import { BOX_COPY, boxOf, boxOptions, boxSizeCheck, boxSizeForm, chosenBox, readBoxSizes, type BoxSizeForm } from './boxSizesModel'
import s from './boxSizePicker.module.css'

const PATH = '/api/fba/box-sizes'
const NEW = 'new'

/** The saved box sizes: here for the draft's box, and at the Pack station for the size of a parcel (`_pack/SavedBoxes.tsx`). */
export async function loadBoxSizes(signal: AbortSignal): Promise<ReturnType<typeof readBoxSizes>> {
  const res = await fetch(`${getBackendUrl()}${PATH}`, { cache: 'no-store', signal })
  return readBoxSizes(res.status, await res.json().catch(() => null))
}

export function BoxSizePicker({ box, disabled, onBox }: { box: FbaMixedBox; disabled: boolean; onBox: (box: FbaMixedBox) => void }) {
  const [sizes, setSizes] = useState<BoxSizeView[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  const [open, setOpen] = useState(false)
  const reload = useCallback(() => setTick((t) => t + 1), [])

  useEffect(() => {
    const ac = new AbortController()
    loadBoxSizes(ac.signal)
      .then((read) => { if (read.ok) { setSizes(read.sizes); setError(null) } else setError(read.message) })
      .catch((e: unknown) => { if (!ac.signal.aborted) setError(e instanceof Error ? e.message : String(e)) })
    return () => ac.abort()
  }, [tick])

  const list = sizes ?? []
  return (
    <span className={s.line}>
      <Listbox size="sm" width={280} ariaLabel={BOX_COPY.select} disabled={disabled} options={boxOptions(list, box)} value={chosenBox(list, box)}
        onChange={(id) => { const size = list.find((x) => x.id === id); if (size) onBox(boxOf(size)) }} />
      {error
        ? <Button size="sm" title={error} onClick={reload}><RotateCcw size={13} aria-hidden /> {BOX_COPY.readAgain}</Button>
        : <Button size="sm" heldReason={disabled ? 'Working…' : sizes ? null : BOX_COPY.reading} onClick={() => setOpen(true)}><Pencil size={13} aria-hidden /> {BOX_COPY.manage}</Button>}
      {open && sizes && <BoxSizesDialog sizes={sizes} box={box} onClose={() => setOpen(false)} onReload={reload} onUse={(next) => { onBox(next); setOpen(false) }} />}
    </span>
  )
}

/** "Box sizes": pick a size to change, or a new one that starts from the draft's box. */
function BoxSizesDialog({ sizes, box, onClose, onReload, onUse }: {
  sizes: BoxSizeView[]
  box: FbaMixedBox
  onClose: () => void
  onReload: () => void
  onUse: (box: FbaMixedBox) => void
}) {
  const start = chosenBox(sizes, box)
  const [pick, setPick] = useState(() => (sizes.some((x) => x.id === start) ? start : NEW))
  const size = sizes.find((x) => x.id === pick) ?? null
  const [f, setF] = useState<BoxSizeForm>(() => boxSizeForm(size, box))
  const [tried, setTried] = useState(false)
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [failure, setFailure] = useState<{ tone: 'danger' | 'warning'; title: string; text: string } | null>(null)
  const check = boxSizeCheck(f)
  const error = (key: keyof BoxSizeForm) => (tried ? check.errors[key] : undefined)
  const set = (key: keyof BoxSizeForm) => (e: { currentTarget: { value: string } }) => { const v = e.currentTarget.value; setF((x) => ({ ...x, [key]: v })) }
  const choose = (id: string) => { setPick(id); setF(boxSizeForm(sizes.find((x) => x.id === id) ?? null, box)); setTried(false); setAsking(false); setFailure(null) }

  /** One keyed write; the dialog stays open with the reason when it did not run. */
  const write = async (what: string, slot: string, path: string, init: RequestInit): Promise<boolean> => {
    setBusy(what); setFailure(null)
    const unknown = () => { const n = NOTICES.unknown(what); setFailure({ tone: 'warning', title: n.title, text: n.description }); onReload() }
    try {
      const { response, body, conflict } = await sendCommand(commandKeyFor(slot), `${getBackendUrl()}${path}`, init)
      const outcome = writeOutcome(response.status, body)
      if (outcome === 'ok') { onReload(); return true }
      if (outcome === 'unknown') { unknown(); return false }
      setFailure({ tone: 'danger', title: `${what}: not done`, text: conflict ? commandConflictMessage(conflict, what.toLowerCase()) : errorSentence(body, response.status, `${what}: not done`) })
      if (response.status === 404 || response.status === 409) onReload()
      return false
    } catch {
      unknown()
      return false
    } finally {
      setBusy(null)
    }
  }

  const save = async () => {
    setTried(true)
    if (!check.body) return
    // Nothing was typed: the box is taken as it is kept, nothing is sent.
    if (size && JSON.stringify(f) === JSON.stringify(boxSizeForm(size, box))) { onUse(boxOf(check.body)); return }
    const init = (method: string, body: unknown): RequestInit => ({ method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const ok = size
      ? await write(BOX_COPY.save, `fba-box-size:${size.id}`, `${PATH}/${encodeURIComponent(size.id)}`, init('PUT', { ...check.body, version: size.version }))
      : await write(BOX_COPY.save, 'fba-box-size:new', PATH, init('POST', check.body))
    if (ok) onUse(boxOf(check.body))
  }
  const remove = async () => {
    if (size && await write(BOX_COPY.remove, `fba-box-size:${size.id}:delete`, `${PATH}/${encodeURIComponent(size.id)}`, { method: 'DELETE' })) choose(NEW)
  }

  const held = busy ? 'Working…' : null
  return (
    <Modal open size="md" title={BOX_COPY.title} subtitle={BOX_COPY.sub} closeHeld={held} onClose={() => { if (!busy) onClose() }}
      footer={asking && size ? (
        <>
          <Button heldReason={held} onClick={() => setAsking(false)}>{BOX_COPY.keep}</Button>
          <Button variant="danger" heldReason={held} onClick={() => void remove()}><Trash2 size={13} aria-hidden /> {BOX_COPY.removeOne(size.name)}</Button>
        </>
      ) : (
        <>
          {size && <Button variant="quiet" heldReason={held} onClick={() => setAsking(true)}><Trash2 size={13} aria-hidden /> {BOX_COPY.remove}</Button>}
          <Button heldReason={held} onClick={onClose}>{BOX_COPY.cancel}</Button>
          <Button variant="primary" heldReason={held} onClick={() => void save()}>{BOX_COPY.save}</Button>
        </>
      )}>
      <div className={s.form}>
        {failure && <Banner tone={failure.tone} title={failure.title}>{failure.text}</Banner>}
        {asking && size && <Banner tone="warning" title={BOX_COPY.removeAsk(size.name)}>{BOX_COPY.removeText}</Banner>}
        {sizes.length > 0 && (
          <Field label={BOX_COPY.which}>
            <Listbox ariaLabel={BOX_COPY.which} disabled={!!busy} value={size ? pick : NEW} onChange={choose}
              options={[{ value: NEW, label: BOX_COPY.add }, ...boxOptions(sizes, null)]} />
          </Field>
        )}
        <Field label="Name" error={error('name')}><Input value={f.name} onChange={set('name')} placeholder={BOX_COPY.example} /></Field>
        <div className={s.fields}>
          <Field label="Length" error={error('lengthCm')}><Input inputMode="decimal" value={f.lengthCm} onChange={set('lengthCm')} suffix="cm" /></Field>
          <Field label="Width" error={error('widthCm')}><Input inputMode="decimal" value={f.widthCm} onChange={set('widthCm')} suffix="cm" /></Field>
          <Field label="Height" error={error('heightCm')}><Input inputMode="decimal" value={f.heightCm} onChange={set('heightCm')} suffix="cm" /></Field>
          <Field label="Empty box" error={error('emptyKg')}><Input inputMode="decimal" value={f.emptyKg} onChange={set('emptyKg')} suffix="kg" /></Field>
          <Field label="Full, at most" error={error('maxKg')}><Input inputMode="decimal" value={f.maxKg} onChange={set('maxKg')} suffix="kg" /></Field>
        </div>
      </div>
    </Modal>
  )
}
