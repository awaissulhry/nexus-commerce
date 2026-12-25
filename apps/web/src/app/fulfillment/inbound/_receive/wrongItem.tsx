'use client'

/**
 * ISR v2 IN-8 — I44 "Wrong item": a scanned SKU that is not on the shipment, reported as a Wrong item problem on it
 * (the discrepancy route; nothing goes into stock). "Add as a line" waits for a route that adds a line to an open
 * shipment (backend S) and is drawn Coming later, as on the board.
 */
import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Camera } from 'lucide-react'
import { Banner, Field, Modal, Thumbnail } from '@/design-system/components'
import { PhotoCapture, type CapturedPhoto } from '@/design-system/components/PhotoCapture'
import { Button, Input, Select, Tag } from '@/design-system/primitives'
import { findProduct, postPhoto, postProblem } from './receiveApi'
import { countProblem, typedCount } from '@/lib/typed-count'
import { createAttempt, type CreateAttempt } from '../_create/createModel'
import { newTapKey, toGo, type ReceiveLine } from './receiveModel'
import { catalogueWords, wrongItemBody, wrongItemHeld } from './scanEdges'
import s from './receive.module.css'

const ADD_LINE_LATER = 'Coming later: receiving it on this shipment as a new line the server cannot add a line to an open shipment yet.'

export interface WrongItemProps {
  sku: string
  shipmentId: string
  shipmentName: string
  lines: readonly ReceiveLine[]
  /** The open line, when there is one: the first guess for "sent instead of". */
  openLineId: string | null
  /** How many came (the open count, or 1). */
  units: number
  held?: string | null
  onClose: () => void
  /** Reported: the words for the toast. */
  onDone: (words: string) => void
  feedback: (kind: 'good' | 'bad') => void
}

export function WrongItemModal({ sku, shipmentId, shipmentName, lines, openLineId, units: firstUnits, held = null, onClose, onDone, feedback }: WrongItemProps) {
  const choices = lines.filter((l) => toGo(l) > 0)
  const [lineId, setLineId] = useState(openLineId && choices.some((l) => l.id === openLineId) ? openLineId : choices[0]?.id ?? '')
  const [units, setUnits] = useState(String(Math.max(1, firstUnits)))
  const [note, setNote] = useState('')
  const [photos, setPhotos] = useState<string[]>([])
  const [camera, setCamera] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [catalogue, setCatalogue] = useState<string | null>(null)
  // IB-9 — one key per Report attempt: kept for Try again (same report), a new one after an edit; recorded once.
  const attempt = useRef<CreateAttempt | null>(null)

  useEffect(() => {
    let live = true
    void findProduct(sku).then((p) => { if (live) setCatalogue(catalogueWords(p)) })
    return () => { live = false }
  }, [sku])

  const line = lines.find((l) => l.id === lineId) ?? null
  const typed = typedCount(units)
  const n = typed ?? 0
  const why = held ?? (busy ? 'Reporting…' : wrongItemHeld({ units: n, lineId }))

  const onPhoto = async (shot: CapturedPhoto) => {
    setCamera(false)
    if (!line) return
    const file = new File([shot.marked ?? shot.photo], `wrong-item-${sku}.jpg`, { type: 'image/jpeg' })
    const res = await postPhoto(shipmentId, line.id, file)
    const url = (res.body as { url?: string } | null)?.url
    if (res.status != null && res.status < 300 && url) setPhotos((p) => [...p, url])
    else setProblem(`The photo was not saved: ${res.status == null ? 'Nexus did not answer.' : (res.body as { error?: string } | null)?.error ?? `Nexus answered ${res.status}.`}`)
  }

  const report = async () => {
    if (!line || why) return
    setBusy(true)
    setProblem(null)
    try {
      const body = wrongItemBody({ sku, lineId: line.id, units: n, note, photoUrls: photos }, line)
      attempt.current = createAttempt(attempt.current, body, () => newTapKey())
      const res = await postProblem(shipmentId, { ...body, idempotencyKey: attempt.current.key })
      if (res.status != null && res.status < 300) {
        feedback('good')
        onDone(`Wrong item reported on ${shipmentName}: ${n} × ${sku} instead of ${line.sku}.`)
        return
      }
      feedback('bad')
      setProblem(res.status == null
        ? 'Nexus did not answer. Try again: the same report is sent again, so it is recorded once.'
        : (res.body as { error?: string } | null)?.error ?? `Nexus answered ${res.status}.`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      size="md"
      title="Wrong item"
      subtitle={`Scanned ${sku}: it is not on this shipment.`}
      onClose={onClose}
      footer={(
        <>
          <Button variant="quiet" onClick={onClose}>Put aside, no report</Button>
          <span className="grow" />
          <Button heldReason={ADD_LINE_LATER}>Add as a line</Button>
          <Button variant="primary" onClick={() => void report()} heldReason={why}><AlertTriangle size={14} aria-hidden /> Report wrong item · {n}</Button>
        </>
      )}
    >
      <div className={s.dialog}>
        {problem ? <Banner tone="danger" title="Not reported">{problem}</Banner> : null}
        <div className={s.lineHead}>
          <Thumbnail src={null} alt={sku} hoverPreview={false} />
          <span className={s.tileMain}>
            <span className={s.tileSku}>{sku}</span>
            <span className={s.muted}>{catalogue ?? 'Looking it up in the catalogue…'}</span>
          </span>
        </div>
        <div className={s.wrongGrid}>
          <Field label="Sent instead of" htmlFor="wrong-line">
            <Select id="wrong-line" value={lineId} onChange={(e) => setLineId(e.target.value)}>
              {choices.length === 0 ? <option value="">No line has units still to come</option> : null}
              {choices.map((l) => <option key={l.id} value={l.id}>{l.sku} · {toGo(l)} to go</option>)}
            </Select>
          </Field>
          <Field label="Units" htmlFor="wrong-units" error={typed === undefined ? countProblem(units) : undefined}>
            <Input id="wrong-units" inputMode="numeric" value={units} onChange={(e) => setUnits(e.target.value)} />
          </Field>
        </div>
        <span className={s.groupLabel}>Photos · {photos.length}</span>
        {camera ? (
          <PhotoCapture label={`Photo of ${sku}`} autoStart onCapture={(shot) => onPhoto(shot)} onCancel={() => setCamera(false)} />
        ) : (
          <span className={s.row}>
            {photos.map((u) => <Thumbnail key={u} src={u} alt={`Photo of ${sku}`} hoverPreview={false} />)}
            <Button onClick={() => setCamera(true)} heldReason={line ? null : 'Pick the line first'}><Camera size={14} aria-hidden /> Take photo</Button>
          </span>
        )}
        <Field label="Note" htmlFor="wrong-note">
          <Input id="wrong-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Grey instead of black, same size" autoComplete="off" />
        </Field>
        <div>
          <span className={s.groupLabel}>What happens</span>
          <ul className={s.happens}>
            <li>A <b>Wrong item</b> problem on {shipmentName} for {n} {n === 1 ? 'unit' : 'units'}, sent instead of {line?.sku ?? '…'}{photos.length ? ', with the photo' : ''} → Problems, supplier claim.</li>
            <li>Nothing goes into stock. The {n} {n === 1 ? 'unit waits' : 'units wait'} aside until the supplier answers.</li>
          </ul>
        </div>
        <p className={s.info}><Tag tone="neutral">Coming later</Tag> <b>Receive it on this shipment as a new line</b>: the server cannot add a line to an open shipment yet. Until then: report it here, or receive it as a manual inbound.</p>
      </div>
    </Modal>
  )
}
