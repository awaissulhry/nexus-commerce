'use client'

/**
 * Outbound › FBA — the send window's Ship & track step (FBA v3 FW-34, boards F56 FbaSendShipTrack + F56 phone). Words and
 * rules: `sendShipModel.ts` (pure, tested). The one write (Confirm shipped: POST …/shipments/:id/shipped) stays with the
 * window, which asks once; nothing here sends anything.
 *
 *   SendShip     one card a shipment: its state, the boxes with tracking, the hold, and a row a box — Amazon's number
 *                (partnered) or a field to paste or scan it (own carrier). A phone shows the card and "Scan tracking".
 *   ScanAsk      the phone's scan: each number goes to the next box without one
 */
import { useState, type ClipboardEvent } from 'react'
import { AlertTriangle, MapPin, ScanBarcode, Truck } from 'lucide-react'

import type { FbaPlanView, FbaShipmentView } from '@nexus/shared/fba-send'

import { CountMeter } from '@/design-system/charts/count-meter'
import { StageBar } from '@/design-system/charts/stage-bar'
import { Banner, Modal, SummaryTable, Timeline } from '@/design-system/components'
import { CameraScan, ScanInput } from '@/design-system/floor'
import { Button, Input, Pill } from '@/design-system/primitives'

import { DRAWER_COPY, fillDown, type TrackingDraft } from '@/app/products/[id]/edit/_studio/matrix/fba/plansDrawer'
import { SHIP_COPY, confirmLabel, confirmable, nextScan, shipEvents, type ShipCard } from './sendShipModel'
import s from './sendShip.module.css'

export function SendShip({ plan, cards, typed, onTyped, flag, note, narrow, now, heldReason, onShip, onScan }: {
  plan: FbaPlanView
  cards: readonly ShipCard[]
  typed: Readonly<Record<string, TrackingDraft>>
  onTyped: (shipmentId: string, draft: TrackingDraft) => void
  /** "Amazon shows LEJ1 in transit since …, but nobody marked it shipped here." */
  flag: string | null
  /** The box labels' link when the browser blocked the tab, or why they did not open. */
  note: { message: string; url: string | null } | null
  narrow: boolean
  now: number
  heldReason: string | null
  onShip: (shipment: FbaShipmentView) => void
  onScan: (shipmentId: string) => void
}) {
  const events = shipEvents(plan, now)
  const open = confirmable(plan, cards)
  return (
    <div className={s.now}>
      {flag && <p className={s.flag}><AlertTriangle size={14} aria-hidden /><span>{flag}</span></p>}
      {note && <Banner tone={note.url ? 'info' : 'danger'}>{note.message} {note.url && <a className="nds-cell-title-link" href={note.url} target="_blank" rel="noopener noreferrer">{DRAWER_COPY.labelsLink}</a>}</Banner>}
      {cards.length === 0 && <p className={s.note}>Amazon has not named the shipments yet.</p>}
      <div className={s.cards} data-one={cards.length === 1 || undefined}>
        {cards.map((c) => (
          <section key={c.id} className={s.card} data-warn={c.open && (c.ahead || !!c.missing) ? true : undefined} aria-label={c.title}>
            <div className={s.top}>
              <h4 className={s.title}>{c.partnered ? <Truck size={14} aria-hidden /> : <MapPin size={14} aria-hidden />}<span>{c.title}</span></h4>
              <Pill tone={c.state.tone} dot>{c.state.words}</Pill>
            </div>
            {c.total > 0 && <CountMeter label="Boxes with tracking" value={c.tracked} max={c.total} size="sm" tone={c.tracked >= c.total ? 'good' : undefined} words={c.trackedWords} wordsText={c.trackedWords} />}
            {c.hold && (
              <StageBar variant="meter" size="sm" label="Days of the hold used" max={c.hold.used + c.hold.rest}
                segments={[{ id: 'used', label: 'days used', value: c.hold.used, tone: c.hold.tone }]}
                words={<>{c.hold.before}{c.hold.left && <b>{c.hold.left}</b>}{c.hold.after}</>} wordsText={`${c.hold.before}${c.hold.left}${c.hold.after}`} />
            )}
            {c.note && <p className={s.note}>{c.note}</p>}
            {narrow ? c.missing && (
              <>
                <p className={s.note}>{c.missing}</p>
                <Button className={s.touch} heldReason={heldReason} onClick={() => onScan(c.id)}><ScanBarcode size={14} aria-hidden /> {SHIP_COPY.scan}</Button>
              </>
            ) : c.total > 0 && <BoxTable card={c} typed={typed[c.id] ?? {}} onTyped={(d) => onTyped(c.id, d)} held={heldReason} />}
            {/* The footer confirms one shipment; with more than one still here each card has its own. */}
            {open.length > 1 && open.includes(c) && (
              <div className={s.actions}>
                <Button size="sm" className={s.touch} heldReason={heldReason ?? c.missing} onClick={() => onShip(c.shipment)}><Truck size={13} aria-hidden /> {confirmLabel(c)}</Button>
              </div>
            )}
          </section>
        ))}
      </div>
      {events.length > 0 && <Timeline label="What left" steps={events.map((e) => ({ key: e.key, label: e.title, tone: 'success' as const, when: e.at, detail: e.detail }))} />}
    </div>
  )
}

function BoxTable({ card, typed, onTyped, held }: { card: ShipCard; typed: TrackingDraft; onTyped: (draft: TrackingDraft) => void; held: string | null }) {
  const ids = card.rows.map((r) => r.boxId)
  const edit = card.open && !card.partnered
  // A number Amazon or the carrier already gave stays as it is; the fields are for the boxes typed here.
  const given = new Set((card.shipment.tracking?.boxes ?? []).map((b) => b.boxId))
  const paste = (boxId: string) => (event: ClipboardEvent<HTMLInputElement>) => {
    const next = fillDown(ids, boxId, event.clipboardData.getData('text'), typed)
    if (!next) return
    event.preventDefault()
    onTyped(next)
  }
  return (
    <div className={s.scroll}>
      <SummaryTable
        label={`Boxes of ${card.fc}`}
        density={edit ? 'roomy' : undefined}
        columns={['Box', card.trackingColumn, 'Now']}
        align={['right', undefined, 'left']}
        widths={['56px', undefined, '150px']}
        rows={card.rows.map((r) => ({
          id: r.boxId,
          cells: [
            r.n,
            edit && !given.has(r.boxId)
              ? <Input key="t" size="sm" aria-label={`Tracking number of box ${r.n}`} placeholder={SHIP_COPY.paste} value={typed[r.boxId] ?? ''} readOnly={!!held} title={held ?? undefined}
                  autoComplete="off" spellCheck={false} onChange={(e) => onTyped({ ...typed, [r.boxId]: e.target.value })} onPaste={paste(r.boxId)} />
              : <span key="t" className={s.mono}>{r.tracking ?? '—'}</span>,
            <Pill key="n" tone={r.state.tone}>{r.state.words}</Pill>,
          ],
        }))}
      />
    </div>
  )
}

/** The phone's scan (F56 phone): the camera, or a Bluetooth scanner / the keyboard; one number a box, in box order. */
export function ScanAsk({ card, typed, onTyped, onClose }: { card: ShipCard; typed: TrackingDraft; onTyped: (draft: TrackingDraft) => void; onClose: () => void }) {
  const [said, setSaid] = useState<{ tone: 'success' | 'warning'; text: string } | null>(null)
  const take = (code: string) => {
    const next = nextScan(card, typed, code)
    if ('refused' in next) { setSaid({ tone: 'warning', text: next.refused }); return }
    onTyped(next.typed)
    setSaid({ tone: 'success', text: `Box ${next.n}: ${code.trim()}` })
  }
  return (
    <Modal open size="sm" title={SHIP_COPY.scan} subtitle={card.missing ?? `${card.fc}: every box has tracking`} onClose={onClose}
      footer={<Button className={s.touch} variant="primary" onClick={onClose}>Done</Button>}>
      <div className={s.now}>
        {said && <Banner tone={said.tone}>{said.text}</Banner>}
        {card.missing && <ScanInput label={SHIP_COPY.scan} hideLabel placeholder={SHIP_COPY.paste} scannedLabel={(code) => `Read ${code}`} onScan={take} />}
        {card.missing && <CameraScan stayOpen onScan={take} />}
      </div>
    </Modal>
  )
}
