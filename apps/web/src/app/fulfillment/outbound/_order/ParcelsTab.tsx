'use client'

/**
 * Outbound v2 (U3, ov2/order-parcels) — the order popup's Parcels tab, boards O08Parcels and O08ParcelsPhone.
 *
 *   one card per parcel ("Parcel 2 of 2 · Split from parcel 1 · 1 unit"), the ones that need a label or tracking first:
 *     facts      carrier · service, tracking, label cost, weight · size, warehouse + who picked / packed, upload to the
 *                channel, the parcel's lines
 *     label      Compare rates (cheapest first; picking one saves the parcel's service, nothing is paid) · Buy label · €x
 *                when the order has several labels to buy (else the footer's primary buys) · Split parcel…
 *     manual     Carrier (the channel's names) · Tracking number · Save tracking (#tr-<id>-n: the primary focuses it)
 *     labelled   Print label (the stored PDF) · Void label… (asks) or "Void in Seller Central" (held) · Mark shipped
 *     shipped    Marked shipped, then the carrier's scans
 *     on hold    "On hold: <why>. Release the order to buy a label."
 *   none         "No parcel yet" + Create shipment
 *
 * `useParcels` holds the rates, the picked rate and the label purchase: the popup's footer primary ("Buy label · €x")
 * uses the same price and the same purchase as the card. Every write goes through the popup's `run` (banner + read
 * again); the two confirms (void, split) keep themselves open when the answer does not say what happened.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Package, Printer, Scissors, Truck } from 'lucide-react'
import { getBackendUrl } from '@/lib/backend-url'
import { Banner, Card, EmptyState, Field, KeyValue, Modal, Thumbnail, Timeline } from '@/design-system/components'
import { Button, Checkbox, Input, RadioCard, Select, Tag } from '@/design-system/primitives'
import { MoneyButton } from '../_ui/MoneyButton'
import { needsLabel, type OutboundOrder } from './orderModalModel'
import {
  chosenRateIndex, parcelEvents, parcelList, parcelView, rateCards, serviceBody, splitWords, voidWords,
  type OrderLineItem, type ParcelShipment, type ParcelView, type Rate, type RatesRead,
} from './parcelsModel'
import { refusalBanner, unknownOutcome, type RefusalBanner, type RefusalBody } from './refusals'
import styles from './orderModal.module.css'

export type ParcelOrder = OutboundOrder & { items: readonly OrderLineItem[]; shipments: readonly ParcelShipment[] }
export type Flash = { tone: 'success' | 'warning' | 'danger' | 'info'; title: string; desc?: string; reload?: boolean }
type Answer = { ok: boolean; status: number | null; body: any }

const api = (path: string) => `${getBackendUrl()}/api${path}`
const ship = (id: string) => `/fulfillment/shipments/${encodeURIComponent(id)}`

/** One write; a network failure is an answer with no status (never a throw). */
export async function send(method: string, path: string, body?: unknown): Promise<Answer> {
  try {
    const res = await fetch(api(path), { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) })
    return { ok: res.ok, status: res.status, body: await res.json().catch(() => null) }
  } catch {
    return { ok: false, status: null, body: null }
  }
}

/** The label purchase's answer in words: bought, a real refusal, or "not sure" (never "failed"). */
export function buyAnswer(r: Answer, n: number, rate: Rate | null, channel: string | undefined): Flash {
  if (r.ok) {
    return { tone: 'success', title: rate ? `Label bought: ${rate.serviceName} · ${new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'EUR' }).format(rate.priceEur)}` : 'Label bought',
      desc: `Parcel ${n} has its tracking number. Print the label, then mark it shipped.` }
  }
  if (unknownOutcome(r.status, r.body)) {
    return { tone: 'warning', title: 'Not sure if the label was bought', reload: true,
      desc: 'The server did not say. Reload the order: if the parcel shows Label printed, it was bought. Do not buy again before you check.' }
  }
  return refusalBanner(r.status ?? 0, r.body as RefusalBody, { channel })
}

export interface ParcelsControl {
  rates: Record<string, RatesRead>
  picked: Record<string, number>
  /** The rate index the parcel's card shows (picked, else its own service, else the cheapest); null while unknown. */
  chosen: (p: ParcelShipment) => { rate: Rate; index: number } | null
  pick: (p: ParcelShipment, index: number) => void
  buy: (p: ParcelShipment, n: number) => void
  readRates: (id: string) => void
}

/** The rates of every parcel that needs a label (read once per parcel and weight), the picked rate, the purchase. */
export function useParcels(order: ParcelOrder | null, run: (step: () => Promise<Flash | null>) => Promise<void>, channel: string | undefined): ParcelsControl {
  const [rates, setRates] = useState<Record<string, RatesRead>>({})
  const [picked, setPicked] = useState<Record<string, number>>({})
  const asked = useRef(new Map<string, string>())

  const readRates = useCallback(async (id: string) => {
    setRates((r) => ({ ...r, [id]: { state: 'reading' } }))
    try {
      const res = await fetch(api(`${ship(id)}/rates`), { cache: 'no-store' })
      const body = await res.json().catch(() => null)
      setRates((r) => ({ ...r, [id]: res.ok ? { state: 'read', rates: (body?.rates ?? []) as Rate[] }
        : { state: 'failed', why: body?.error ?? `The server did not answer (${res.status})` } }))
    } catch {
      setRates((r) => ({ ...r, [id]: { state: 'failed', why: 'The server did not answer' } }))
    }
  }, [])

  // A parcel's rates are read again only when its weight changes (a new weighing) or it comes back needing a label.
  useEffect(() => {
    if (!order) return
    for (const p of order.shipments) {
      if (!needsLabel(p) || p.status === 'ON_HOLD') { asked.current.delete(p.id); continue }
      const key = `${p.weightGrams ?? ''}`
      if (asked.current.get(p.id) === key) continue
      asked.current.set(p.id, key)
      void readRates(p.id)
    }
  }, [order, readRates])

  const chosen = useCallback((p: ParcelShipment) => {
    const read = rates[p.id]
    if (read?.state !== 'read' || !read.rates.length) return null
    const index = picked[p.id] ?? chosenRateIndex(p, read.rates).index
    return read.rates[index] ? { rate: read.rates[index], index } : null
  }, [rates, picked])

  const pick = useCallback((p: ParcelShipment, index: number) => {
    const read = rates[p.id]
    if (read?.state !== 'read' || !read.rates[index]) return
    setPicked((x) => ({ ...x, [p.id]: index }))
    void run(async () => {
      const r = await send('PATCH', `${ship(p.id)}/service`, serviceBody(read.rates[index]))
      if (r.ok) return null
      setPicked((x) => { const n = { ...x }; delete n[p.id]; return n })
      if (unknownOutcome(r.status, r.body)) return { tone: 'warning', title: 'Not sure if the rate was saved', desc: 'Reload the order to see the parcel\'s service.', reload: true }
      return refusalBanner(r.status ?? 0, r.body, { channel })
    })
  }, [rates, run, channel])

  const buy = useCallback((p: ParcelShipment, n: number) => {
    const c = chosen(p)
    void run(async () => {
      // The picked rate is saved when picked; a rate the parcel does not name yet (the cheapest) is saved first.
      if (c && !chosenRateIndex(p, [c.rate]).named) {
        const s = await send('PATCH', `${ship(p.id)}/service`, serviceBody(c.rate))
        if (!s.ok) return unknownOutcome(s.status, s.body)
          ? { tone: 'warning', title: 'Not sure if the rate was saved', desc: 'No label was bought. Reload the order, then buy again.', reload: true }
          : refusalBanner(s.status ?? 0, s.body, { channel })
      }
      const r = await send('POST', `${ship(p.id)}/print-label`)
      if (r.ok) setPicked((x) => { const m = { ...x }; delete m[p.id]; return m })
      return buyAnswer(r, n, c?.rate ?? null, channel)
    })
  }, [chosen, run, channel])

  return { rates, picked, chosen, pick, buy, readRates: (id) => void readRates(id) }
}

type Confirm = { kind: 'void'; p: ParcelShipment; v: ParcelView } | { kind: 'split'; p: ParcelShipment; v: ParcelView; ticked: Set<string> }

export interface ParcelsTabProps {
  order: ParcelOrder
  channel: string
  ctl: ParcelsControl
  run: (step: () => Promise<Flash | null>) => Promise<void>
  busy: boolean
  onCreate: () => void
  createHeld: string | null
}

export function ParcelsTab({ order, channel, ctl, run, busy, onCreate, createHeld }: ParcelsTabProps) {
  const list = useMemo(() => parcelList(order), [order])
  const firstLabel = list.find((x) => needsLabel(x.p) && x.p.status !== 'ON_HOLD')?.p.id ?? null
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const [confirm, setConfirm] = useState<Confirm | null>(null)
  const [confirmNote, setConfirmNote] = useState<RefusalBanner | null>(null)
  const [sending, setSending] = useState(false)
  const labelsToBuy = list.filter((x) => needsLabel(x.p) && x.p.status !== 'ON_HOLD').length

  if (!list.length) {
    return (
      <Card>
        <EmptyState icon={<Package size={20} aria-hidden />} title="No parcel yet"
          description="Create a shipment to pick, pack and buy a label. Routing picks the warehouse; the shipping rules pick the carrier."
          action={<Button size="sm" onClick={onCreate} heldReason={createHeld ?? (busy ? 'Working…' : null)}>Create shipment</Button>} />
      </Card>
    )
  }

  const closeConfirm = () => { setConfirm(null); setConfirmNote(null) }
  // A confirm's write: done or refused → close and say so on the popup; not sure → stay open and say so here.
  const confirmed = async (call: () => Promise<Answer>, done: Flash, unsure: RefusalBanner) => {
    setSending(true)
    setConfirmNote(null)
    const r = await call()
    setSending(false)
    if (!r.ok && unknownOutcome(r.status, r.body)) { setConfirmNote(unsure); return }
    closeConfirm()
    await run(async () => (r.ok ? done : refusalBanner(r.status ?? 0, r.body, { channel })))
  }

  return (
    <div className={styles.stack}>
      {list.map((np) => {
        const { p } = np
        const read = ctl.rates[p.id]
        const v = parcelView(order, np, { channel, total: list.length, rates: read, picked: ctl.picked[p.id] ?? null })
        const isOpen = v.canRate && (open[p.id] ?? p.id === firstLabel)
        return (
          <Card key={p.id} aria-label={v.title} header={v.title} description={v.sub} headingLevel={3}
            headerAction={<span className={styles.row}><Tag tone={v.status.tone}>{v.status.word}</Tag><Tag tone={v.upload.tone}>{v.upload.word}</Tag></span>}>
            <div className={`${styles.pbody}${isOpen ? ` ${styles.two}` : ''}`}>
              <div className={styles.grow}>
                <KeyValue labelCase="sentence" columns={isOpen ? 2 : 3} phoneColumns={2} items={[
                  { label: 'Carrier · service', value: v.carrier, hint: v.carrierHint },
                  { label: 'Tracking', value: <span className={styles.mono}>{v.tracking}</span>, hint: v.trackingHint },
                  { label: 'Label cost', value: <span className={styles.mono}>{v.cost}</span>, hint: v.costHint },
                  { label: 'Weight · size', value: v.weight, hint: v.size },
                  { label: 'Warehouse', value: v.warehouse, hint: v.people },
                  { label: `Upload to ${channel}`, value: v.upload.word, hint: v.upload.hint },
                ]} />
                <div className={styles.lines}>
                  {v.lines.map((l) => (
                    <div key={l.key} className={styles.line}>
                      <Thumbnail src={l.image} alt={l.title} />
                      <div className={`${styles.grow} nds-cell-identity-meta`}>
                        <div className="nds-cell-title-row">{l.title}</div>
                        <div className="nds-cell-sub"><span className="nds-cell-sku">{l.sku}</span>{l.variant && <span>{l.variant}</span>}</div>
                      </div>
                      <div className={styles.right}>× {l.qty}</div>
                    </div>
                  ))}
                </div>

                {v.canRate && (
                  <div className={`${styles.row} ${styles.actions}`}>
                    <Button size="sm" aria-expanded={isOpen} onClick={() => setOpen((o) => ({ ...o, [p.id]: !isOpen }))}>{isOpen ? 'Hide rates' : 'Compare rates'}</Button>
                    {labelsToBuy > 1 && (
                      <MoneyButton size="sm" variant="secondary" verb="Buy label" amount={v.buyPrice != null ? { value: v.buyPrice, currency: 'EUR' } : null}
                        heldReason={read?.state === 'failed' ? `No rate: ${read.why}` : read?.state === 'read' && !read.rates.length ? 'No rate for this parcel: check the carriers' : busy ? 'Working…' : null}
                        onClick={() => ctl.buy(p, v.n)} />
                    )}
                    {v.canSplit && <SplitButton v={v} onSplit={() => setConfirm({ kind: 'split', p, v, ticked: new Set() })} />}
                  </div>
                )}

                {v.needsTracking && <TrackingForm p={p} order={order} channel={channel} run={run} busy={busy}
                  split={v.canSplit ? <SplitButton v={v} onSplit={() => setConfirm({ kind: 'split', p, v, ticked: new Set() })} /> : null} />}

                {v.labelled && (
                  <>
                    <div className={`${styles.row} ${styles.actions}`}>
                      {v.labelUrl && !v.printHeld
                        ? <Button size="sm" asChild><a href={v.labelUrl} target="_blank" rel="noopener noreferrer" title="Opens the stored label PDF"><Printer size={14} aria-hidden /> Print label</a></Button>
                        : <Button size="sm" heldReason={v.printHeld}><Printer size={14} aria-hidden /> Print label</Button>}
                      {v.canVoid && <Button size="sm" variant="danger-outline" onClick={() => setConfirm({ kind: 'void', p, v })}>Void label…</Button>}
                      {v.voidInSellerCentral && <Button size="sm" heldReason="Bought before Nexus kept Amazon's shipment id: void it in Seller Central, Manage Orders">Void in Seller Central</Button>}
                      <Button size="sm" heldReason={busy ? 'Working…' : null} onClick={() => void run(async () => {
                        const r = await send('POST', `${ship(p.id)}/mark-shipped`)
                        if (r.ok) return { tone: 'success', title: 'Parcel marked shipped', desc: `Nexus sends the tracking to ${channel} in the next few minutes. Follow it in Tracking to channels.` }
                        if (unknownOutcome(r.status, r.body)) return { tone: 'warning', title: 'Not sure if the parcel was marked shipped', desc: 'Reload the order before pressing again.', reload: true }
                        return refusalBanner(r.status ?? 0, r.body, { channel })
                      })}><Truck size={14} aria-hidden /> Mark shipped</Button>
                    </div>
                    <p className={`${styles.note} ${styles.noteGap}`}>{v.voidRule}</p>
                  </>
                )}

                {v.gone && (
                  <>
                    <Timeline className={styles.actions} label={`Tracking of parcel ${v.n}`} steps={parcelEvents(p, channel)} />
                    <p className={`${styles.note} ${styles.noteGap}`}><Tag tone="neutral">Coming later</Tag> Mark one parcel delivered: today Mark delivered sets the whole order.</p>
                  </>
                )}

                {v.held && <p className={`${styles.note} ${styles.actions}`}>On hold: {v.held}. Release the order to buy a label.</p>}
              </div>

              {isOpen && <Rates p={p} v={v} read={read} ctl={ctl} order={order} amazon={order.channel === 'AMAZON'} />}
            </div>
          </Card>
        )
      })}

      {confirm?.kind === 'void' && (() => {
        const w = voidWords(confirm.v, confirm.p, channel)
        return (
          <Modal open onClose={closeConfirm} size="md" title={w.title} subtitle={w.sub}
            footer={<>
              <Button data-autofocus onClick={closeConfirm}>Keep the label</Button>
              <Button variant="danger" heldReason={sending ? 'Working…' : null} onClick={() => void confirmed(
                () => send('POST', `${ship(confirm.p.id)}/void-label`),
                { tone: 'success', title: 'Label voided', desc: `Parcel ${confirm.v.n} is Packed again. Compare rates and buy a new label when ready.` },
                { tone: 'warning', title: 'Not sure if the label was voided', desc: 'The server did not say. The label is kept here: check the parcel with the carrier before you press again.' },
              )}>Void label</Button>
            </>}>
            {confirmNote && <Banner className={styles.flash} tone={confirmNote.tone} title={confirmNote.title}>{confirmNote.desc}</Banner>}
            <ul className="nds-grid-confirm-list">{w.list.map((t) => <li key={t}>{t}</li>)}</ul>
          </Modal>
        )
      })()}

      {confirm?.kind === 'split' && (() => {
        const lines = confirm.v.lines
        const w = splitWords(lines, confirm.ticked, list.length)
        return (
          <Modal open onClose={closeConfirm} size="md" title={`Split parcel ${confirm.v.n}`} subtitle="Tick the lines that go into a new parcel"
            footer={<>
              <Button data-autofocus onClick={closeConfirm}>Keep one parcel</Button>
              <Button variant="primary" heldReason={!w.ok ? 'Tick some lines, not all' : sending ? 'Working…' : null} onClick={() => void confirmed(
                () => send('POST', `${ship(confirm.p.id)}/split`, { items: lines.filter((l) => confirm.ticked.has(l.key)).map((l) => ({ shipmentItemId: l.shipmentItemId, quantity: l.qty })) }),
                { tone: 'success', title: 'Parcel split', desc: 'The new parcel has its own label and tracking.' },
                { tone: 'warning', title: 'Not sure if the parcel was split', desc: 'The server did not say. Close this and reload the order before you split again.' },
              )}>{w.yes}</Button>
            </>}>
            {confirmNote && <Banner className={styles.flash} tone={confirmNote.tone} title={confirmNote.title}>{confirmNote.desc}</Banner>}
            <div className={styles.checks}>
              {lines.map((l) => (
                <Checkbox key={l.key} label={`${l.sku} · ${l.title} × ${l.qty}`} checked={confirm.ticked.has(l.key)} onChange={() => {
                  const t = new Set(confirm.ticked)
                  if (t.has(l.key)) t.delete(l.key); else t.add(l.key)
                  setConfirm({ ...confirm, ticked: t })
                }} />
              ))}
            </div>
          </Modal>
        )
      })()}
    </div>
  )
}

function SplitButton({ v, onSplit }: { v: ParcelView; onSplit: () => void }) {
  return <Button size="sm" heldReason={v.splitHeld} onClick={onSplit}><Scissors size={14} aria-hidden /> Split parcel…</Button>
}

function Rates({ p, v, read, ctl, order, amazon }: { p: ParcelShipment; v: ParcelView; read: RatesRead | undefined; ctl: ParcelsControl; order: ParcelOrder; amazon: boolean }) {
  const country = (order as { shipTo?: { countryCode?: string | null } }).shipTo?.countryCode
  const head = (count: string) => <div className={styles.row}><span className="nds-cell-strong">Rates for this parcel</span><span className={styles.note}>{count}</span></div>
  if (!read || read.state === 'reading') return <div className={styles.rates}>{head('Reading the rates…')}</div>
  if (read.state === 'failed') {
    return (
      <div className={styles.rates}>
        {head('')}
        <Banner tone="danger" title="Could not read the rates" action={<Button size="sm" onClick={() => ctl.readRates(p.id)}>Try again</Button>}>{read.why}</Banner>
      </div>
    )
  }
  if (!read.rates.length) {
    return (
      <div className={styles.rates}>
        {head('No rates')}
        <p className={styles.note}>No carrier offers a rate for this parcel. Check the carriers in Carriers, or set the parcel to a manual carrier in Pack.</p>
      </div>
    )
  }
  const own = chosenRateIndex(p, read.rates)
  return (
    <div className={styles.rates} role="radiogroup" aria-label={`Rates for parcel ${v.n}`}>
      {head(`${read.rates.length} ${read.rates.length === 1 ? 'rate' : 'rates'}, cheapest first`)}
      {rateCards(read.rates, v.rateIndex ?? 0, own).map((r, i) => (
        <RadioCard key={r.key} name={`rate-${p.id}`} checked={r.checked} selected={r.checked} aria-label={r.aria} className={styles.rate}
          onChange={() => ctl.pick(p, i)}
          title={<span className={styles.row}><span>{r.service}</span>{r.badges.map((b) => <Tag key={b.word} tone={b.tone}>{b.word}</Tag>)}</span>}
          description={r.via} aside={r.price} />
      ))}
      <p className={styles.note}>Picking a rate sets the parcel&apos;s service; you pay only when you buy the label. Weight {v.weight}{country ? `, to ${country}` : ''}.</p>
      {amazon && <p className={styles.note}><Tag tone="neutral">Coming later</Tag> Amazon protection badges per rate (&quot;Protected&quot;, &quot;Late delivery risk&quot;): the rates read does not pass Amazon&apos;s benefits yet.</p>}
    </div>
  )
}

type CarrierOption = { key: string; label: string }

function TrackingForm({ p, order, channel, run, busy, split }: { p: ParcelShipment; order: ParcelOrder; channel: string; run: ParcelsTabProps['run']; busy: boolean; split: React.ReactNode }) {
  const [options, setOptions] = useState<CarrierOption[] | null>(null)
  const [optionsFailed, setOptionsFailed] = useState(false)
  const [carrier, setCarrier] = useState('')
  const [other, setOther] = useState('')
  const [number, setNumber] = useState('')
  const [error, setError] = useState<string | null>(null)
  const fid = `tr-${p.id}`

  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const res = await fetch(api(`/fulfillment/carriers/tracking-options?channel=${encodeURIComponent(order.channel)}`), { cache: 'no-store' })
        const body = await res.json().catch(() => null)
        if (!live) return
        if (!res.ok) { setOptionsFailed(true); return }
        const list = ((body?.carriers ?? []) as CarrierOption[]).map((c) => ({ key: c.key, label: c.label }))
        setOptions(list)
        setCarrier((c) => c || list[0]?.key || '')
      } catch {
        if (live) setOptionsFailed(true)
      }
    })()
    return () => { live = false }
  }, [order.channel])

  const isOther = carrier === 'OTHER'
  const save = () => {
    const num = number.trim()
    if (!num) { setError('Type the tracking number from the carrier\'s receipt'); return }
    if (isOther && !other.trim()) { setError(null); return }
    setError(null)
    const word = isOther ? other.trim() : options?.find((c) => c.key === carrier)?.label ?? carrier
    void run(async () => {
      const r = await send('PATCH', `${ship(p.id)}/tracking`, { trackingNumber: num, carrier, ...(isOther ? { carrierOther: other.trim() } : {}) })
      if (r.ok) { setNumber(''); setOther(''); return { tone: 'success', title: 'Tracking saved', desc: `${word} ${num}. Mark the parcel shipped to send it to ${channel}.` } }
      if (unknownOutcome(r.status, r.body)) return { tone: 'warning', title: 'Not sure if the tracking was saved', desc: 'Reload the order to see the parcel.', reload: true }
      return refusalBanner(r.status ?? 0, r.body, { channel })
    })
  }
  const held = optionsFailed ? 'Could not read the channel\'s carrier names: reload the order' : !options ? 'Reading the carrier names…' : busy ? 'Working…' : null

  return (
    <div className={`${styles.trackForm} ${styles.actions}`}>
      <Field label="Carrier" htmlFor={`${fid}-c`} hint={`Sent to ${channel} under its own carrier name`}>
        <Select id={`${fid}-c`} value={carrier} onChange={(e) => setCarrier(e.target.value)} disabled={!options}>
          {(options ?? []).map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
        </Select>
      </Field>
      {isOther && (
        <Field label="Carrier name" htmlFor={`${fid}-o`} hint={channel === 'Amazon' ? 'A name Amazon does not know lowers your Valid Tracking Rate' : 'As on the receipt'}
          error={error === null && !other.trim() && number.trim() ? 'Type the carrier\'s name' : undefined}>
          <Input id={`${fid}-o`} placeholder="As on the receipt" value={other} onChange={(e) => setOther(e.target.value)} />
        </Field>
      )}
      <Field label="Tracking number" htmlFor={`${fid}-n`} hint="Manual carrier: no label is bought" error={error ?? undefined}>
        <Input id={`${fid}-n`} placeholder="From the carrier's receipt" value={number} onChange={(e) => { setNumber(e.target.value); setError(null) }}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); save() } }} />
      </Field>
      <div className={styles.row}>
        <Button size="sm" heldReason={held} onClick={save}>Save tracking</Button>
        {split}
      </div>
    </div>
  )
}
