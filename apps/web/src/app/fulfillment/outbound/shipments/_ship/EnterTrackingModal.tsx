'use client'

/**
 * Outbound › Shipments — "Enter tracking for <order>" (board O18LabelToBuy, manual carrier): the carrier from the channel's
 * own list (so the upload is accepted; Other = free text), the tracking number from the carrier's receipt, and — for a
 * parcel leaving the EU with a line that has no HS code — the customs warning with "Open Customs" (the order popup's
 * Customs tab). Save tracking is held until a number is typed. PATCH /fulfillment/shipments/:id/tracking.
 */
import { useEffect, useId, useState, type KeyboardEvent } from 'react'
import { AlertTriangle } from 'lucide-react'
import { Banner, Field, Modal } from '@/design-system/components'
import { Button, Input, Select } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { refusalBanner } from '../../_order/refusals'
import { CHOOSE_CARRIER, lastCarrier, rememberCarrier, startCarrier } from '../../_lib/lastCarrier'
import { channelWords } from '../../_lib/outboundWords'
import { readCustoms, readTrackingOptions, saveTracking, type TrackingCarrierOption } from './shipmentsApi'
import type { ShipRow } from './shipmentsModel'
import s from './shipments.module.css'

export interface EnterTrackingModalProps {
  row: ShipRow | null
  onClose: () => void
  onSaved: (row: ShipRow, trackingNumber: string) => void
  /** The order popup's Customs tab for the row's order. */
  customsHref: (orderId: string, shipmentId: string) => string
}

const OTHER = 'OTHER'

export function EnterTrackingModal({ row, onClose, onSaved, customsHref }: EnterTrackingModalProps) {
  const id = useId()
  const [options, setOptions] = useState<TrackingCarrierOption[] | null>(null)
  const [carrier, setCarrier] = useState('')
  const [other, setOther] = useState('')
  const [number, setNumber] = useState('')
  const [missingHs, setMissingHs] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ title: string; desc: string } | null>(null)
  const channel = row?.order?.channel ?? ''

  useEffect(() => {
    setNumber(row?.trackingNumber ?? ''); setOther(''); setError(null); setMissingHs([]); setOptions(null); setCarrier('')
    if (!row) return
    let live = true
    if (channel) {
      void readTrackingOptions(channel).then((r) => {
        if (!live) return
        const list = r.ok && r.body?.carriers ? r.body.carriers : []
        setOptions(list)
        setCarrier(list.length ? startCarrier(list, row.trackingCarrier ?? lastCarrier()) : OTHER)
      })
    } else {
      setOptions([])
      setCarrier(OTHER)
    }
    void readCustoms(row.id).then((r) => {
      if (!live || !r.ok || !r.body) return
      const outsideEu = !!r.body.isInternational && !r.body.isIntraEU
      setMissingHs(outsideEu ? (r.body.issues ?? []).filter((i) => i.code === 'HS_CODE_MISSING').map((i) => i.sku) : [])
    })
    return () => { live = false }
  }, [row, channel])

  const typed = number.trim()
  const held = busy ? 'Saving…' : options === null ? 'Reading the carriers…' : !carrier ? CHOOSE_CARRIER : !typed ? 'Type the tracking number first' : carrier === OTHER && !other.trim() ? 'Type the carrier’s name first' : null
  const save = async () => {
    if (!row || held) return
    setBusy(true)
    setError(null)
    const r = await saveTracking(row.id, { trackingNumber: typed, carrier, ...(carrier === OTHER ? { carrierOther: other.trim() } : {}), seen: row.trackingNumber?.trim() || null })
    setBusy(false)
    if (r.ok) { rememberCarrier(carrier); onSaved(row, typed); return }
    const b = refusalBanner(r.status ?? 0, r.body, { channel: channel ? channelWords(channel, row.order?.marketplace) : undefined })
    setError({ title: b.title, desc: b.desc ?? '' })
  }

  // A scanner ends the number with Enter: that saves, as the button does, or says what is still missing.
  const onEnter = (e: KeyboardEvent) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    if (held && !busy) setError({ title: held, desc: '' })
    else void save()
  }

  const footer = (
    <>
      <Button onClick={onClose}>Cancel</Button>
      <Button variant="primary" heldReason={held} onClick={() => void save()}>Save tracking</Button>
    </>
  )
  return (
    <Modal
      open={!!row}
      onClose={onClose}
      size="md"
      title={`Enter tracking for ${row?.order?.channelOrderId ?? 'this parcel'}`}
      subtitle="Manual carrier: type the carrier and the tracking number from its receipt."
      footer={footer}
      closeHeld={busy ? 'Saving…' : null}
    >
      <div className={s.modalStack}>
        {error && <Banner tone="danger" title={error.title}>{error.desc}</Banner>}
        <Field label="Carrier" htmlFor={`${id}-carrier`} hint="From the channel’s carrier list, so the upload is accepted">
          <Select id={`${id}-carrier`} value={carrier} onChange={(e) => { setCarrier(e.target.value); setError(null) }}>
            {options === null ? <option value="">Reading the carriers…</option> : !carrier && <option value="">Choose the carrier…</option>}
            {options?.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
            {options !== null && !options.some((o) => o.key === OTHER) && <option value={OTHER}>Other</option>}
          </Select>
        </Field>
        {carrier === OTHER && (
          <Field label="Carrier name" htmlFor={`${id}-other`}>
            <Input id={`${id}-other`} value={other} onChange={(e) => setOther(e.target.value)} onKeyDown={onEnter} autoComplete="off" />
          </Field>
        )}
        <Field label="Tracking number" htmlFor={`${id}-number`}>
          <Input id={`${id}-number`} value={number} onChange={(e) => setNumber(e.target.value)} onKeyDown={onEnter} autoComplete="off" data-autofocus />
        </Field>
        {row && missingHs.length > 0 && row.orderId && (
          <Banner
            tone="warning"
            icon={<AlertTriangle size={18} aria-hidden />}
            title="Outside the EU: customs form"
            action={<Button size="sm" asChild><Link href={customsHref(row.orderId, row.id)}>Open Customs</Link></Button>}
          >
            {missingHs.join(', ')} {missingHs.length === 1 ? 'has' : 'have'} no HS code. Add it on the order’s Customs tab before the parcel leaves.
          </Banner>
        )}
      </div>
    </Modal>
  )
}
