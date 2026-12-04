'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { newIdempotencyKey } from '../../../../../../lib/api/client'
import { useOfficeApi } from '../../../../../../lib/session/context'
import { readyToShip, type ReadyCell } from '../../../../../warehouse/shipments/api'
import type { Order } from '../../../api'
import { previewElsewhere, recordElsewhere, type ElsewherePreview, type ElsewhereRecorded } from './api'
import { changed, elsewhereBody, emptyForm, garmentsOf, liveProblems, recordableCells, waitingForQuality, type ElsewhereForm } from './model'
import { afterLeaving, afterTry, NOTHING_SEEN, type ElsewhereSeen } from './model' // F-OP-307
import { ElsewhereDialog, type ElsewhereDialogModel } from './view/ElsewhereDialog'
import { customerNameOf } from '../../../../../../lib/order-cells/customer-name' // owr-s2-41 step 5: the customer's short name, the ONE rule
// owr-b-68 (BLOCKS D45): a batch style's garments before their release (for who may), and "Do it anyway…" at Record.
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { OverrideWarning } from '../../../../../../lib/window-shell/override'
import { afterRefusal } from './model'

/**
 * F-OP-123 (order page N5; 10-order-page §8.5): "Record a shipment made elsewhere…" for ONE order, mounted only while its dialog is
 * open (use-shipments-acts). Reads what quality released of the order and is on no shipment (the Warehouse's ready read), then the
 * API's preview of the recording as the person types (a pause of 400 ms; a later answer wins), and records it in ONE write with its
 * own Idempotency-Key (a new one once anything is typed again). Done shows what was recorded; Done closes and the order reads
 * itself again (`onDone`). owr-b-68 (BLOCKS D45): `unreleased` — the person holds shipping.unreleased.override: the read lists a batch
 * style's garments not released yet too; a Record refused with warnings that may be passed opens "Do it anyway…", whose press
 * records again with the reason (a new Idempotency-Key).
 */
export function RecordElsewhere({ order, prefix, onDone, onClose, unreleased = false }: { order: Order; prefix: string; onDone: () => void; onClose: () => void; unreleased?: boolean }) {
  const api = useOfficeApi()
  const [form, setForm] = useState<ElsewhereForm>(() => emptyForm(new Date()))
  const [cells, setCells] = useState<ReadyCell[] | 'loading' | 'failed'>('loading')
  const [preview, setPreview] = useState<ElsewherePreview | null>(null)
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState<ElsewhereDialogModel['refusal']>(null)
  const [anyway, setAnyway] = useState<readonly OverrideWarning[] | null>(null) // owr-b-68 (BLOCKS D45)
  const [done, setDone] = useState<ElsewhereRecorded | null>(null)
  const [seen, setSeen] = useState<ElsewhereSeen>(NOTHING_SEEN) // F-OP-307: a problem shows after a try or a blur
  const key = useRef(newIdempotencyKey())
  const customer = order.party ? customerNameOf(order.party) : '—' // owr-s2-41 step 5 (look round 7 C-name): the short name, the ONE rule

  const readCells = useCallback(() => {
    setCells('loading')
    readyToShip(api, { salesOrderId: order.id, unreleased })
      .then((orders) => setCells(recordableCells(orders.find((entry) => entry.salesOrderId === order.id)?.cells ?? [])))
      .catch(() => setCells('failed'))
  }, [api, order.id, unreleased])
  useEffect(() => readCells(), [readCells])

  const list = useMemo(() => (Array.isArray(cells) ? cells : []), [cells])
  const body = useMemo(() => elsewhereBody(order.id, form, list), [order.id, form, list])
  // The preview of what the recording would say, after a pause in typing (nothing is written).
  useEffect(() => {
    if (body.lines.length === 0) return setPreview(null)
    const controller = new AbortController()
    const timer = setTimeout(() => {
      previewElsewhere(api, body, controller.signal)
        .then((answer) => setPreview(answer))
        .catch(() => undefined)
    }, 400)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [api, body])

  const now = new Date()
  const model: ElsewhereDialogModel = {
    order: { id: order.id, number: order.number, customer, waiting: waitingForQuality(order) },
    prefix,
    cells,
    form,
    preview,
    problems: liveProblems(form, list, preview, now),
    busy,
    refusal,
    done,
    now: now.toISOString(),
    seen, // F-OP-307
    anyway, // owr-b-68 (BLOCKS D45)
  }
  // owr-b-68 (BLOCKS D45): `override` — sent again from "Do it anyway…" (a new request: a new Idempotency-Key).
  const record = (override?: OverrideInput) => {
    if (busy || garmentsOf(form) === 0) return
    if (override) key.current = newIdempotencyKey()
    setBusy(true)
    setRefusal(null)
    recordElsewhere(api, elsewhereBody(order.id, form, list, override), key.current)
      .then((answer) => {
        setAnyway(null)
        setDone(answer)
      })
      .catch((error: unknown) => {
        const next = afterRefusal(error, customer)
        setAnyway(next.anyway)
        setRefusal(next.refusal)
      })
      .finally(() => setBusy(false))
  }
  return (
    <ElsewhereDialog
      model={model}
      actions={{
        onChange: (next) => {
          key.current = newIdempotencyKey()
          setRefusal(null)
          setForm((current) => changed(current, next, new Date()))
        },
        onRetryCells: readCells,
        onLeave: (field) => setSeen((current) => afterLeaving(current, field)), // F-OP-307
        onTry: () => setSeen((current) => afterTry(current)), // F-OP-307
        onRecord: () => record(),
        onAnyway: (override) => record(override), // owr-b-68 (BLOCKS D45)
        onAnywayClose: () => (busy ? undefined : setAnyway(null)),
        onClose: () => (done ? onDone() : onClose()),
      }}
    />
  )
}
