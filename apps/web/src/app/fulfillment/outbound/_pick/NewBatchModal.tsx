'use client'

/**
 * Outbound › Pick lists › New batch (boards O12Batches, O14EmptyCap O-14c / O-14d). A DS Modal (md):
 *
 *   Warehouse   the To pick read's warehouses ("IT-MAIN · Riccione")
 *   Mode        Pick to pile · Pick by order; the hint says what the shared rule suggests and why
 *   Shipments   that warehouse's To pick shipments, every free one ticked; one in another batch is shown with its code
 *               and cannot be ticked; more than 500 ticked → the field says so and Create is held (O-14c)
 *   Picker      Nobody yet, the signed-in person, the pickers already on the batches (no picker read yet)
 *   Notes       optional
 *   Footer      Cancel · Create batch (n shipments), held with its reason
 *
 * The ticks are the person's (batchModel.firstTicks / keepTicked): every free shipment is ticked when the modal opens or
 * the warehouse changes, and then kept. The page reads again every minute, on focus and after other screens' changes: a
 * shipment that arrives later comes in unticked; a ticked one that left the list is dropped and said. If the chosen
 * warehouse has nothing left to pick, the field says so and Create is held — it never falls back to another warehouse.
 *
 * Create = POST pick-batches through sendCommand (batchApi.createPickBatch, one key per intent); its answer is read by
 * batchModel.createOutcome. A 409 NOT_ELIGIBLE opens the DS BulkResultModal over this one (O-14d): "The batch was not
 * created", each refused order with the API's reason, Close · "Create with the other N" (its own failure is said inside
 * that dialog). An answer that cannot say whether the batch was made keeps the modal and the key, says so, and reads
 * the list again; only a real refusal says "Nothing was created."
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { PickBatchMode } from '@nexus/shared/pick-batch'
import { Banner, Field, Modal } from '@/design-system/components'
import { BulkResultModal } from '@/design-system/patterns'
import { Button, Checkbox, Input, SegmentedControl, Select, Tag } from '@/design-system/primitives'
import { useCommandKey } from '@/lib/command-key'
import { createPickBatch } from './batchApi'
import {
  batchCandidates, batchModeWords, batchWarehouses, canTick, createBatchBody, createOutcome, firstTicks, keepTicked,
  leftWords, newBatchView, notCreatedWords, pickerChoices, warehouseGoneWords,
  type BatchCandidate, type CreateOutcome, type PickBatchRefused, type PickBatchRow,
} from './batchModel'
import type { PickListAnswer } from './pickModel'
import s from './batch.module.css'

export interface NewBatchModalProps {
  open: boolean
  onClose: () => void
  /** The To pick read: the warehouses and their shipments. */
  toPick: PickListAnswer | null
  /** The listed batches (their pickers fill the Picker choice). */
  batches: readonly PickBatchRow[]
  me: { id: string; displayName: string } | null
  canCreate: boolean
  /** A batch was made: the page says so, reads again and shows it. */
  onCreated: (batch: Pick<PickBatchRow, 'id' | 'code'>, count: number) => void
  /** Not sure the batch was made: the page reads again (the list, To pick's batch tags). */
  onReread: () => void
}

type Notice = Extract<CreateOutcome, { kind: 'unsure' | 'refused' }> & { from: 'modal' | 'refusal' }

const MODES: PickBatchMode[] = ['PILE', 'ORDER']

export function NewBatchModal({ open, onClose, toPick, batches, me, canCreate, onCreated, onReread }: NewBatchModalProps) {
  const warehouses = useMemo(() => batchWarehouses(toPick), [toPick])
  const [warehouse, setWarehouse] = useState<{ id: string; label: string } | null>(null)
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const [left, setLeft] = useState(0)
  const [mode, setMode] = useState<PickBatchMode | null>(null)
  const [picker, setPicker] = useState('')
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [refusal, setRefusal] = useState<{ refused: PickBatchRefused[]; sent: BatchCandidate[] } | null>(null)
  const slot = useCommandKey()

  // Every opening starts fresh: the suggested mode, no picker, no note, nothing said.
  useEffect(() => {
    if (!open) return
    setMode(null)
    setPicker('')
    setNotes('')
    setNotice(null)
    setRefusal(null)
  }, [open])
  // … and the first warehouse with every free shipment ticked, once, as soon as the To pick read has one. Later reads
  // never tick anything.
  const seeded = useRef(false)
  useEffect(() => {
    if (!open) { seeded.current = false; return }
    if (seeded.current || warehouses.length === 0) return
    seeded.current = true
    choose(warehouses[0]!) // seeds once per opening
  }, [open, warehouses])

  function choose(w: { id: string; label: string }) {
    setWarehouse(w)
    setTicked(firstTicks(batchCandidates(toPick, w.id)))
    setLeft(0)
    setMode(null)
  }

  const chosen = warehouse?.id ?? ''
  const gone = !!warehouse && !warehouses.some((w) => w.id === warehouse.id)
  const candidates = useMemo(() => batchCandidates(toPick, chosen), [toPick, chosen])
  // A ticked shipment that left the list is dropped and said (not while the warehouse itself is gone: the field says that).
  useEffect(() => {
    if (!open || gone || !chosen) return
    const kept = keepTicked(candidates, ticked)
    if (!kept) return
    setTicked(kept.ticked)
    setLeft((n) => n + kept.left)
  }, [open, gone, chosen, candidates, ticked])

  const view = newBatchView(candidates, ticked, mode, { canCreate, busy, warehouseGone: gone })
  const pickers = useMemo(() => pickerChoices(me, batches), [me, batches])
  const leftNotice = leftWords(left)

  async function create(list: readonly BatchCandidate[], from: Notice['from']) {
    if (busy || list.length === 0 || !chosen) return
    setBusy(true)
    let outcome: CreateOutcome
    try {
      const { response, body } = await createPickBatch(slot, createBatchBody(chosen, list.map((c) => c.shipmentId), view.mode, picker, notes))
      outcome = createOutcome({ ok: response.ok, status: response.status, body })
    } catch {
      outcome = createOutcome(null)
    } finally {
      setBusy(false)
    }
    if (outcome.kind === 'created') {
      setNotice(null)
      setRefusal(null)
      onCreated(outcome.batch, list.length)
    } else if (outcome.kind === 'not-eligible') {
      setNotice(null)
      setRefusal({ refused: outcome.refused, sent: [...list] })
    } else {
      setNotice({ ...outcome, from })
      if (outcome.kind === 'unsure') onReread()
    }
  }

  const refused = refusal ? notCreatedWords(refusal.refused, refusal.sent) : null
  const banner = (n: Notice) => <Banner tone={n.kind === 'unsure' ? 'warning' : 'danger'} title={n.title}>{n.words}</Banner>

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        size="md"
        title="New batch"
        subtitle="One warehouse, up to 500 shipments, picked in one walk."
        footer={(
          <>
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" heldReason={view.createHeld} onClick={() => void create(view.ticked, 'modal')}>{view.createLabel}</Button>
          </>
        )}
      >
        <div className={s.form}>
          {notice && !refusal && banner(notice)}
          {leftNotice && <Banner tone="info" title={leftNotice} />}
          <Field label="Warehouse" error={gone && warehouse ? warehouseGoneWords(warehouse.label) : undefined}>
            <Select
              value={chosen}
              onChange={(e) => {
                const w = warehouses.find((x) => x.id === e.target.value)
                if (w) choose(w)
              }}
            >
              {!warehouse && warehouses.length === 0 && <option value="">No warehouse has shipments to pick</option>}
              {gone && warehouse && <option value={warehouse.id}>{warehouse.label} · nothing to pick now</option>}
              {warehouses.map((w) => <option key={w.id} value={w.id}>{w.label}</option>)}
            </Select>
          </Field>
          <Field label="Mode" hint={view.modeHint}>
            <SegmentedControl
              ariaLabel="Mode"
              options={MODES.map((m) => ({ value: m, label: batchModeWords(m) }))}
              value={view.mode}
              onChange={(m) => setMode(m as PickBatchMode)}
            />
          </Field>
          <Field label="Shipments" hint={view.countWords} error={view.capError} htmlFor="new-batch-shipments">
            <div className={s.shipments} id="new-batch-shipments" role="group" aria-label="Shipments" tabIndex={-1}>
              <ul className={s.list}>
                {candidates.map((c) => (
                  <li key={c.shipmentId} className={s.item}>
                    <Checkbox
                      checked={canTick(c, ticked) && ticked.has(c.shipmentId)}
                      disabled={!canTick(c, ticked)}
                      aria-description={c.inBatch ? `Already in open batch ${c.inBatch}` : undefined}
                      onChange={() => setTicked((t) => { const n = new Set(t); if (n.has(c.shipmentId)) n.delete(c.shipmentId); else n.add(c.shipmentId); return n })}
                      label={<span><span className={s.mono}>{c.orderRef}</span> <span className={s.muted}>{c.words}</span></span>}
                    />
                    {c.inBatch && <Tag tone="neutral">Already in open batch {c.inBatch}</Tag>}
                  </li>
                ))}
              </ul>
            </div>
          </Field>
          <Field label="Picker">
            <Select value={picker} onChange={(e) => setPicker(e.target.value)}>
              {pickers.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
            </Select>
          </Field>
          <Field label="Notes">
            <Input type="text" placeholder="Optional, for the picker" value={notes} maxLength={200} onChange={(e) => setNotes(e.target.value)} />
          </Field>
        </div>
      </Modal>
      {refused && (
        <BulkResultModal
          open
          onClose={() => { setRefusal(null); setNotice((n) => (n?.from === 'refusal' ? null : n)) }}
          title={refused.title}
          subtitle={refused.subtitle}
          rows={refused.rows}
          note={notice?.from === 'refusal' ? banner(notice) : undefined}
          retry={refused.retryLabel ? { label: refused.retryLabel, heldReason: busy ? 'Creating…' : null, onRetry: () => void create(refused.others, 'refusal') } : undefined}
        />
      )}
    </>
  )
}
