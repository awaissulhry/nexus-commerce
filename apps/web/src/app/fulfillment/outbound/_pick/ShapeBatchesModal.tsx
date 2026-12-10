'use client'

/**
 * Outbound › Pick lists › Batches by order shape (board O13bAutoGroup). A DS Modal (lg), opened from the To pick and
 * Batches toolbars:
 *
 *   Warehouse   the one the page shows (else the only one; with several on All the person chooses), a select when there
 *               is a choice; one that leaves the read is said (warehouseGoneWords) and Create is held — never another one
 *   Groups      "One line each: labels first" (Pick to pile) · "Several lines: pick by order" (Pick by order), each with
 *               its tick, count, units, why, and its shipments. The first group holds "Buy + print labels for the batch"
 *               (Coming later, as drawn) and the link to Shipments, where bulk Buy labels exists.
 *   Footer      "Shipments already in an open batch are left out." · Cancel · Create n batches (held with its reason)
 *
 * The groups are the free To pick shipments of the warehouse, frozen when the dialog opens (batchDetailModel.keepShapes):
 * a later read never adds one nobody saw, and drops (and says) one that left the list or joined a batch meanwhile.
 * Create = one keyed POST pick-batches per ticked group, one after the other (batchApi.createPickBatch). A key belongs to
 * one opening, one warehouse and one group (shapeKeyName), so a kept key never goes with another selection. A group whose
 * Create was not sure is frozen (its exact list and key); Create is held "Reading the batches again…" until the page's
 * read lands; then the group is done if its shipments are all in one batch (frozenShapeOutcome), else a press resends
 * the same body with the same key. A made group leaves the dialog; a group that was not made says why in the dialog; an answer that cannot say
 * whether it was made keeps that group and its key ("pressing again cannot make two") and the page reads again.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Printer } from 'lucide-react'
import { Banner, Field, Modal } from '@/design-system/components'
import { Button, Checkbox, Select } from '@/design-system/primitives'
import { commandKeyFor } from '@/lib/command-key'
import Link from '@/lib/workspaces/Link'
import { outboundHref } from '../_lib/outboundRoutes'
import { createPickBatch } from './batchApi'
import {
  BUY_LABELS_LATER, SHAPE_DEFS, frozenShapeOutcome, keepShapes, shapeCountWords, shapeGroups, shapeKeyName, shapeStartWarehouse, shapeSubtitle, shapeView,
  type ShapeGroups, type ShapeId,
} from './batchDetailModel'
import { batchWarehouses, createOutcome, leftWords, notCreatedWords, warehouseGoneWords, type BatchWarehouse, type CreateOutcome, type PickBatchRow } from './batchModel'
import { isTruncated, type PickListAnswer } from './pickModel'
import s from './batch.module.css'

export interface ShapeBatchesModalProps {
  open: boolean
  onClose: () => void
  toPick: PickListAnswer | null
  /** The warehouse the page shows (its `?warehouse=`, or "all"). */
  pageWarehouse: string
  canCreate: boolean
  /** Batches were made: the page says so, reads again and shows the Batches tab. */
  onCreated: (made: Pick<PickBatchRow, 'id' | 'code'>[]) => void
  /** Not sure a batch was made: the page reads again. */
  onReread: () => void
}

interface Said { tone: 'warning' | 'danger'; title: string; words: string }
const EMPTY: ShapeGroups = { single: [], multi: [] }
/** Every opening counts once: its keys are its own (shapeKeyName). */
let openings = 0

export function ShapeBatchesModal({ open, onClose, toPick, pageWarehouse, canCreate, onCreated, onReread }: ShapeBatchesModalProps) {
  const warehouses = useMemo(() => batchWarehouses(toPick), [toPick])
  const [chosen, setChosen] = useState<BatchWarehouse | null>(null)
  const warehouse = chosen?.id ?? ''
  const [opening, setOpening] = useState(0)
  const [groups, setGroups] = useState<ShapeGroups>(EMPTY)
  const [on, setOn] = useState<Record<ShapeId, boolean>>({ single: true, multi: true })
  const [left, setLeft] = useState(0)
  const [said, setSaid] = useState<Partial<Record<ShapeId, Said>>>({})
  const [busy, setBusy] = useState(false)
  const [madeNote, setMadeNote] = useState<string | null>(null)
  // Groups whose Create was not sure: frozen until the re-read decides (and while a press resends them).
  const [hold, setHold] = useState<Partial<Record<ShapeId, boolean>>>({})
  // The To pick read the not-sure answer came on; Create is held until a newer one lands.
  const [waitRead, setWaitRead] = useState<{ from: PickListAnswer | null } | null>(null)

  function choose(w: BatchWarehouse | null) {
    setChosen(w)
    setGroups(w ? shapeGroups(toPick, w.id) : EMPTY)
    setLeft(0)
    setSaid({})
    setMadeNote(null)
    setHold({})
    setWaitRead(null)
  }
  // Every opening starts fresh, on the page's warehouse (shapeStartWarehouse), once the To pick read has one.
  const seeded = useRef(false)
  useEffect(() => {
    if (!open) { seeded.current = false; return }
    if (seeded.current || warehouses.length === 0) return
    seeded.current = true
    openings += 1
    setOpening(openings)
    setOn({ single: true, multi: true })
    choose(shapeStartWarehouse(warehouses, pageWarehouse)) // seeds once per opening
  }, [open, warehouses, pageWarehouse])

  const gone = !!chosen && !warehouses.some((w) => w.id === chosen.id)

  // A frozen shipment that left the list (or joined a batch) is dropped and said — not while the warehouse itself is gone
  // (the field says that).
  useEffect(() => {
    if (!open || !warehouse || gone) return
    const kept = keepShapes(groups, shapeGroups(toPick, warehouse), hold)
    if (!kept) return
    setGroups(kept.groups)
    setLeft((n) => n + kept.left)
  }, [open, warehouse, gone, toPick, groups, hold])

  // The re-read after a not-sure Create landed: a frozen group whose shipments are all in one batch now was made.
  useEffect(() => {
    if (!waitRead || toPick === waitRead.from) return
    setWaitRead(null)
    const made: { id: ShapeId; code: string }[] = []
    for (const id of ['single', 'multi'] as const) {
      if (!hold[id]) continue
      const o = frozenShapeOutcome(groups[id], toPick, warehouse)
      if (o.kind === 'made') made.push({ id, code: o.batch.code })
    }
    if (made.length === 0) return
    const done = new Set(made.map((m) => m.id))
    setGroups((g) => ({ single: done.has('single') ? [] : g.single, multi: done.has('multi') ? [] : g.multi }))
    setHold((h) => ({ ...h, ...Object.fromEntries(made.map((m) => [m.id, false])) }))
    setSaid((sd) => Object.fromEntries(Object.entries(sd).filter(([k]) => !done.has(k as ShapeId))))
    setMadeNote((n) => `${n ? `${n} ` : ''}${made.map((m) => m.code).join(' and ')} created.`)
  }, [waitRead, toPick, hold, groups, warehouse])

  const view = shapeView(groups, on, { canCreate, busy, warehouseGone: gone, noWarehouse: !chosen, rereading: !!waitRead })
  const leftNotice = leftWords(left)

  async function create() {
    if (busy || view.createHeld) return
    setBusy(true)
    const made: Pick<PickBatchRow, 'id' | 'code'>[] = []
    const nextSaid: Partial<Record<ShapeId, Said>> = {}
    const madeIds = new Set<ShapeId>()
    const nextHold: Partial<Record<ShapeId, boolean>> = { ...hold }
    const readFrom = toPick
    let unsure = false
    try {
      for (const id of view.make) {
        const def = SHAPE_DEFS.find((d) => d.id === id)!
        const list = groups[id]
        let outcome: CreateOutcome
        try {
          const { response, body } = await createPickBatch(commandKeyFor(shapeKeyName(opening, warehouse, id)), { warehouseId: warehouse, shipmentIds: list.map((x) => x.shipmentId), mode: def.mode })
          outcome = createOutcome({ ok: response.ok, status: response.status, body })
        } catch {
          outcome = createOutcome(null)
        }
        // Only a not-sure answer keeps the group frozen (same list, same key); any real answer lets it go.
        nextHold[id] = outcome.kind === 'unsure'
        if (outcome.kind === 'created') { made.push(outcome.batch); madeIds.add(id); continue }
        if (outcome.kind === 'not-eligible') {
          const words = notCreatedWords(outcome.refused, list.map((x) => ({ shipmentId: x.shipmentId, orderRef: x.orderRef, words: x.words, lines: 1, inBatch: null })))
          nextSaid[id] = { tone: 'danger', title: words.title, words: `${words.subtitle} ${words.rows.map((r) => `${r.label} — ${r.reason}`).join(' · ')}` }
          continue
        }
        if (outcome.kind === 'unsure') unsure = true
        nextSaid[id] = { tone: outcome.kind === 'unsure' ? 'warning' : 'danger', title: outcome.title, words: outcome.words }
      }
    } finally {
      setBusy(false)
    }
    setHold(nextHold)
    if (made.length > 0 && Object.keys(nextSaid).length === 0) { onCreated(made); return }
    // Some were made, some not: the made groups leave the dialog (and are said), the others say why.
    if (madeIds.size > 0) setGroups((g) => ({ single: madeIds.has('single') ? [] : g.single, multi: madeIds.has('multi') ? [] : g.multi }))
    setMadeNote(made.length > 0 ? `${made.map((b) => b.code).join(' and ')} created.` : null)
    setSaid(nextSaid)
    if (unsure) setWaitRead({ from: readFrom })
    if (unsure || made.length > 0) onReread()
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title="Batches by order shape"
      subtitle={shapeSubtitle(chosen, isTruncated(toPick))}
      closeHeld={busy ? 'Creating…' : null}
      footer={(
        <>
          <span className={s.footNote}>Shipments already in an open batch are left out.</span>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" heldReason={view.createHeld} onClick={() => void create()}>{view.createLabel}</Button>
        </>
      )}
    >
      <div className={s.form}>
        {madeNote && <Banner tone="success" title={madeNote} />}
        {leftNotice && <Banner tone="info" title={leftNotice} />}
        {(warehouses.length > 1 || gone || !chosen) && (
          <Field label="Warehouse" error={gone && chosen ? warehouseGoneWords(chosen.label) : undefined}>
            <Select value={warehouse} onChange={(e) => choose(warehouses.find((w) => w.id === e.target.value) ?? null)}>
              {!chosen && <option value="">{warehouses.length === 0 ? 'No warehouse has shipments to pick' : 'Choose a warehouse'}</option>}
              {gone && chosen && <option value={chosen.id}>{chosen.label} · nothing to pick now</option>}
              {warehouses.map((w) => <option key={w.id} value={w.id}>{w.label}</option>)}
            </Select>
          </Field>
        )}
        <div className={s.shapes}>
          {SHAPE_DEFS.map((def) => {
            const list = groups[def.id]
            const words = shapeCountWords(list, def.mode)
            const note = said[def.id]
            return (
              <section key={def.id} className={s.shape} aria-label={def.title}>
                <Checkbox
                  checked={on[def.id] && list.length > 0}
                  disabled={list.length === 0}
                  aria-description={list.length === 0 ? 'No shipment of this shape' : undefined}
                  onChange={() => setOn((o) => ({ ...o, [def.id]: !o[def.id] }))}
                  label={<b>{def.title}</b>}
                />
                <div className={s.shapeCount}><span className={s.big}>{words.count}</span><span className={s.muted}>{words.sub}</span></div>
                <p className={s.shapeHint}>{def.hint}</p>
                {note && <Banner tone={note.tone} title={note.title}>{note.words}</Banner>}
                <ul className={s.shapeList}>
                  {list.map((x) => <li key={x.shipmentId}><span className={s.mono}>{x.orderRef}</span> · {x.words}</li>)}
                </ul>
                {def.id === 'single' && (
                  <>
                    <Button size="sm" heldReason={BUY_LABELS_LATER} className={s.start}><Printer size={13} aria-hidden /> Buy + print labels for the batch</Button>
                    <Button asChild size="sm" variant="link" className={s.start}>
                      <Link href={outboundHref('shipments')}>After picking: bulk Buy labels in Shipments</Link>
                    </Button>
                  </>
                )}
              </section>
            )
          })}
        </div>
      </div>
    </Modal>
  )
}
