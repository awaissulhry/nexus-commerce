'use client'

/**
 * ISR v2 IN-9 — THE Close short dialog (boards I25CloseShort, I25CloseShortRefused, I42CloseShort; ruling L3). One
 * dialog, opened from the Receive desk header and its Done summary (I43), the shipment window footer and Cancel's
 * "Close it short instead". Pure part: `closeShortModel.ts`.
 *
 *   It reads the shipment itself, so the version it sends is the one its lines show.
 *   Before the tap: the short lines (received, short, unit cost € first, € at stake), the total, Reason · Note and
 *   "What happens" (problems filed, PO lines closed, the shipment closes, version-checked). A refusal known from the
 *   read (QC_OPEN, NOTHING_RECEIVED) is shown instead of the lines, as I25 refused.
 *   The tap: POST /fulfillment/inbound/:id/close { expectedVersion, reason }. A refusal is the one banner in words with
 *   its way out (Open Quality check · Cancel the shipment… · Load the new numbers); nothing else is said beside it.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { CircleSlash } from 'lucide-react'
import { Banner, Field, Modal, Thumbnail, useNarrow } from '@/design-system/components'
import { Button, Input, Select, Skeleton } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import Link from '@/lib/workspaces/Link'
import { Hidden, withLock } from '../../../_shared/hidden/Hidden'
import { centsWords } from '../../_lib/money'
import { answerWords } from '../../_lib/readErrorWords'
import { INBOUND_ROOT } from '../_lib/inboundRoutes'
import { qcHref as qcPage } from '../_qc/qcModel'
import type { WindowShipment } from '../_window/windowModel'
import {
  CLOSE_REASONS, closeBody, closeButtonWords, closePlanOf, closeRefusalOf, closeSubtitle, closeTitle, closedWords, totalWords, whatHappens,
  type CloseRefusal,
} from './closeShortModel'
import s from './close-short.module.css'

export interface CloseShortDialogProps {
  shipmentId: string
  /** The name shown while the shipment is read ("PO-2026-0412"). */
  name?: string | null
  onClose: () => void
  /** Closed: the words for the opener's note (the opener reads the shipment again). */
  onClosed: (words: string) => void
  /** A write starts: the opener clears its old notes. */
  onStart?: () => void
  /** NOTHING_RECEIVED → "Cancel the shipment…" (the opener's Cancel dialog); without it the window link is offered. */
  onCancelInstead?: () => void
}

const api = (path: string) => `${getBackendUrl()}/api${path}`

export function CloseShortDialog({ shipmentId, name, onClose, onClosed, onStart, onCancelInstead }: CloseShortDialogProps) {
  const narrow = useNarrow()
  const [data, setData] = useState<WindowShipment | null>(null)
  const [readError, setReadError] = useState<string | null>(null)
  const [reading, setReading] = useState(true)
  const [reason, setReason] = useState<string>(CLOSE_REASONS[0])
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const sending = useRef(false)
  const [refused, setRefused] = useState<CloseRefusal | null>(null)

  const read = useCallback(async () => {
    setReading(true)
    try {
      const res = await fetch(api(`/fulfillment/inbound/${encodeURIComponent(shipmentId)}`), { cache: 'no-store' })
      const body = await res.json().catch(() => null)
      if (!res.ok) { setReadError(answerWords(res.status, body)); return }
      setData(body as WindowShipment)
      setReadError(null)
    } catch {
      setReadError('Nexus did not answer.')
    } finally {
      setReading(false)
    }
  }, [shipmentId])
  useEffect(() => { void read() }, [read])

  const plan = data ? closePlanOf(data) : null
  // The route's answer wins over what the read showed; "Load the new numbers" clears it and reads again.
  const refusal = refused ?? plan?.refusal ?? null
  const reload = () => { setRefused(null); void read() }

  const close = async () => {
    if (!data || !plan || plan.refusal || sending.current) return
    sending.current = true
    setBusy(true)
    setRefused(null)
    onStart?.()
    try {
      const res = await fetch(api(`/fulfillment/inbound/${encodeURIComponent(shipmentId)}/close`), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(closeBody(data.version, reason, note)),
      })
      const body = await res.json().catch(() => null)
      if (!res.ok) { setRefused(closeRefusalOf(body, res.status)); return }
      onClosed(closedWords(body))
    } catch {
      setRefused({ code: 'OTHER', title: 'Nexus did not answer', text: 'It may or may not have closed. Load the new numbers and look again.' })
    } finally {
      sending.current = false
      setBusy(false)
    }
  }

  const qcHref = qcPage({ shipment: shipmentId })
  const windowHref = `${INBOUND_ROOT}?shipment=${encodeURIComponent(shipmentId)}`
  let way: ReactNode = null
  if (refusal?.code === 'QC_OPEN') way = <Button size="sm" variant="primary" asChild><Link href={qcHref}>Open Quality check</Link></Button>
  else if (refusal?.code === 'NOTHING_RECEIVED') {
    way = onCancelInstead
      ? <Button size="sm" onClick={onCancelInstead}>Cancel the shipment…</Button>
      : <Button size="sm" asChild><Link href={windowHref}>Open the shipment</Link></Button>
  } else if (refusal?.code === 'VERSION_MOVED' || refusal?.code === 'OTHER') way = <Button size="sm" onClick={reload} heldReason={reading ? 'Reading…' : null}>Load the new numbers</Button>

  const title = plan ? closeTitle(plan) : `Close ${name ?? 'the shipment'} short?`
  const subtitle = plan ? (refusal ? 'Checked before anything moves.' : closeSubtitle(plan)) : 'Reading the shipment…'

  const footer = refusal || !plan ? (
    <>
      <span className="grow" />
      <Button touch={narrow} onClick={onClose}>Close</Button>
    </>
  ) : (
    <>
      <Button touch={narrow} onClick={onClose} heldReason={busy ? 'Closing…' : null}>Keep it open</Button>
      <span className="grow" />
      <Button variant="danger" touch={narrow} onClick={() => void close()} heldReason={busy ? 'Closing…' : reading ? 'Reading…' : null}>
        <CircleSlash size={14} aria-hidden /> {closeButtonWords(plan)}
      </Button>
    </>
  )

  return (
    <Modal open onClose={onClose} title={title} subtitle={subtitle} size="lg" sheet={narrow} closeHeld={busy ? 'Closing…' : null} footer={footer}>
      <div className={s.stack}>
        {readError && !data && (
          <Banner tone="danger" title="The shipment could not be read" action={<Button size="sm" onClick={reload} heldReason={reading ? 'Reading…' : null}>Try again</Button>}>
            {readError} Nothing was changed.
          </Banner>
        )}
        {!data && !readError && <><Skeleton height={14} width="60%" /><Skeleton height={40} /><Skeleton height={40} /></>}
        {refusal && (
          <>
            <Banner tone="danger" title={refusal.title} action={way ?? undefined}>{refusal.text}</Banner>
            {refusal.code === 'QC_OPEN' && <p className={s.para}>{refusal.more}</p>}
          </>
        )}
        {plan && !refusal && (
          <>
            {plan.lines.length > 0 && (
              <div role="table" aria-label="Short lines" className={s.table}>
                <div role="row" className={`${s.tr} ${s.th}`}>
                  <span role="columnheader">Line</span>
                  <span role="columnheader" className={s.right}>Received</span>
                  <span role="columnheader" className={s.right}>Short</span>
                  <span role="columnheader" className={`${s.right} ${s.unitCol}`}>Unit cost</span>
                  <span role="columnheader" className={s.right}>At stake</span>
                </div>
                {plan.lines.map((l) => (
                  <div key={l.id} role="row" className={s.tr}>
                    <span role="cell" className="nds-cell-identity">
                      <Thumbnail src={data?.items.find((i) => i.id === l.id)?.product?.thumbnailUrl ?? null} alt={l.title} hoverPreview={false} />
                      <span className="nds-cell-identity-meta">
                        <span className="nds-cell-title-row">{l.variant ? `${l.title} · ${l.variant}` : l.title}</span>
                        <span className="nds-cell-sub"><span className="nds-cell-sku">{l.sku}</span></span>
                      </span>
                    </span>
                    <span role="cell" className={s.right}>{l.received} of {l.expected}</span>
                    <span role="cell" className={`${s.right} ${s.strong}`}>−{l.short}</span>
                    <span role="cell" className={`${s.right} ${s.unitCol}`}>{withLock(l.unit.main)}{l.unit.original && <span className={s.muted}> {l.unit.original}</span>}</span>
                    <span role="cell" className={s.right}>{l.atStakeCents == null ? <span className={s.muted}>not priced</span> : Number.isNaN(l.atStakeCents) ? <Hidden /> : centsWords(l.atStakeCents, 'EUR')}</span>
                  </div>
                ))}
                <div role="row" className={`${s.tr} ${s.total}`}>
                  <span role="cell">{plan.lines.length === 1 ? '1 line short' : `${plan.lines.length} lines short`}</span>
                  <span role="cell" />
                  <span role="cell" className={s.right}>−{plan.shortUnits}</span>
                  <span role="cell" className={s.unitCol} />
                  <span role="cell" className={s.right}>{withLock(totalWords(plan))}</span>
                </div>
              </div>
            )}
            <div className={s.pair}>
              <Field label="Reason">
                <Select size="sm" value={reason} onChange={(e) => setReason(e.target.value)}>
                  {CLOSE_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
                </Select>
              </Field>
              <Field label="Note (optional)">
                <Input size="sm" value={note} maxLength={400} onChange={(e) => setNote(e.target.value)} />
              </Field>
            </div>
            <div>
              <p className={s.label}>What happens</p>
              <ul className={s.list}>
                {whatHappens(plan).map((w) => <li key={w}>{w}</li>)}
              </ul>
            </div>
          </>
        )}
      </div>
    </Modal>
  )
}
