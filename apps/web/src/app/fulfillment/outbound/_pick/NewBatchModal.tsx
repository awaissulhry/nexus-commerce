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
 * Create = POST pick-batches through sendCommand (batchApi.createPickBatch, one key per intent). A 409 NOT_ELIGIBLE opens the
 * DS BulkResultModal over this one (O-14d): "The batch was not created", each refused order with the API's reason,
 * Close · "Create with the other N". Any other refusal shows in a Banner here; nothing was created.
 */
import { useEffect, useMemo, useState } from 'react'
import type { PickBatchMode } from '@nexus/shared/pick-batch'
import { Banner, Field, Modal } from '@/design-system/components'
import { BulkResultModal } from '@/design-system/patterns'
import { Button, Checkbox, Input, SegmentedControl, Select, Tag } from '@/design-system/primitives'
import { commandConflictMessage, useCommandKey } from '@/lib/command-key'
import { createPickBatch } from './batchApi'
import {
  batchCandidates, batchModeWords, batchWarehouses, createBatchBody, newBatchView, notCreatedWords, pickerChoices,
  type BatchCandidate, type PickBatchRefused, type PickBatchRow,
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
}

const MODES: PickBatchMode[] = ['PILE', 'ORDER']

export function NewBatchModal({ open, onClose, toPick, batches, me, canCreate, onCreated }: NewBatchModalProps) {
  const warehouses = useMemo(() => batchWarehouses(toPick), [toPick])
  const [warehouseId, setWarehouseId] = useState('')
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set())
  const [mode, setMode] = useState<PickBatchMode | null>(null)
  const [picker, setPicker] = useState('')
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [refusal, setRefusal] = useState<{ refused: PickBatchRefused[]; sent: BatchCandidate[] } | null>(null)
  const slot = useCommandKey()

  // Every opening starts fresh: the first warehouse, every free shipment ticked, the suggested mode.
  useEffect(() => {
    if (!open) return
    setUnticked(new Set())
    setMode(null)
    setPicker('')
    setNotes('')
    setError(null)
    setRefusal(null)
  }, [open])
  const chosen = warehouses.some((w) => w.id === warehouseId) ? warehouseId : warehouses[0]?.id ?? ''

  const candidates = useMemo(() => batchCandidates(toPick, chosen), [toPick, chosen])
  const view = newBatchView(candidates, unticked, mode, { canCreate, busy })
  const pickers = useMemo(() => pickerChoices(me, batches), [me, batches])

  async function create(list: readonly BatchCandidate[]) {
    if (busy || list.length === 0) return
    setBusy(true)
    setError(null)
    try {
      const { response, body, conflict } = await createPickBatch(slot, createBatchBody(chosen, list.map((c) => c.shipmentId), view.mode, picker, notes))
      if (response.ok && body?.batch) {
        setRefusal(null)
        onCreated(body.batch, list.length)
        return
      }
      if (conflict) setError(commandConflictMessage(conflict, 'batch'))
      else if (response.status === 409 && body?.code === 'NOT_ELIGIBLE' && body.refused?.length) setRefusal({ refused: body.refused, sent: [...list] })
      else setError(`${body?.error ?? `Nexus answered ${response.status}.`} Nothing was created.`)
    } catch (e) {
      setError(`${e instanceof Error ? e.message : 'No answer.'} Nothing was created.`)
    } finally {
      setBusy(false)
    }
  }

  const refused = refusal ? notCreatedWords(refusal.refused, refusal.sent) : null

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
            <Button variant="primary" heldReason={view.createHeld} onClick={() => void create(view.ticked)}>{view.createLabel}</Button>
          </>
        )}
      >
        <div className={s.form}>
          {error && <Banner tone="danger" title="The batch was not created">{error}</Banner>}
          <Field label="Warehouse">
            <Select value={chosen} onChange={(e) => { setWarehouseId(e.target.value); setUnticked(new Set()); setMode(null) }}>
              {warehouses.length === 0 && <option value="">No warehouse has shipments to pick</option>}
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
                      checked={!c.inBatch && !unticked.has(c.shipmentId)}
                      disabled={!!c.inBatch}
                      aria-description={c.inBatch ? `Already in open batch ${c.inBatch}` : undefined}
                      onChange={() => setUnticked((u) => { const n = new Set(u); if (n.has(c.shipmentId)) n.delete(c.shipmentId); else n.add(c.shipmentId); return n })}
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
          onClose={() => setRefusal(null)}
          title={refused.title}
          subtitle={refused.subtitle}
          rows={refused.rows}
          retry={refused.retryLabel ? { label: refused.retryLabel, heldReason: busy ? 'Creating…' : null, onRetry: () => void create(refused.others) } : undefined}
        />
      )}
    </>
  )
}
