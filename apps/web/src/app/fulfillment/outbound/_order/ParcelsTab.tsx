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
import { commandKeyFor, sendCommand } from '@/lib/command-key'
import { Banner, Card, EmptyState, Field, KeyValue, Modal, Thumbnail, Timeline, type TimelineStep } from '@/design-system/components'
import { Button, Checkbox, Input, RadioCard, Select, Tag } from '@/design-system/primitives'
import { MoneyButton } from '../_ui/MoneyButton'
import { heroOf, parcelBlock, type WindowOrder } from './windowModel'
import { gone as goneParcel, needsLabel, type OutboundOrder } from './orderModalModel'
import { moneyWords } from '../../_lib/money'
import {
  boughtWords, chosenRateIndex, labelBody, labelIntent, parcelStamp, parcelEvents, parcelList, parcelView, pickedIndex, rateCards, rateKey, serviceBody,
  OWN_COURIER, SOURCE_WORD, splitWords, trackingSaved, voidedWords, voidWords,
  type OrderLineItem, type ParcelShipment, type ParcelView, type Rate, type RatesRead, type ShipmentAnswer,
} from './parcelsModel'
import { NOT_PAID_QUESTION } from '@nexus/shared/orders'
import { NOT_PAID_CODE, paidOrNot } from '../_lib/notPaid'
import { labelHref } from '../_lib/openPaper'
import { CHOOSE_CARRIER, lastCarrier, rememberCarrier, startCarrier } from '../_lib/lastCarrier'
import { refusalBanner, unknownOutcome, type RefusalBanner, type RefusalBody } from './refusals'
import styles from './orderModal.module.css'
import { TIMELINE_NOT_YET } from '../../_lib/whenWords'

export type ParcelOrder = OutboundOrder & { items: readonly OrderLineItem[]; shipments: readonly ParcelShipment[] }
export type Flash = { tone: 'success' | 'warning' | 'danger' | 'info'; title: string; desc?: string; reload?: boolean }
type Answer = { ok: boolean; status: number | null; body: any }

const api = (path: string) => `${getBackendUrl()}/api${path}`

/**
 * Timeline steps with their time in the popup's one form (R5), beside the label as the boards draw it ("Ordered  Mon 7
 * Dec 21:14"). The DS Timeline's own `at` prints a relative time ("2 days ago"), so a step that happened passes `when`
 * instead; `at: null` (not yet) is kept.
 */
export function stepsWithWhen(steps: ReadonlyArray<Omit<TimelineStep, 'at' | 'label'> & { label: string; at?: null; when?: string | null }>): TimelineStep[] {
  return steps.map(({ when, ...s }) => ({
    ...s,
    label: when ? <>{s.label} <span className={styles.stepWhen}>{when}</span></> : s.label,
  }))
}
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

/**
 * A keyed write (print-label, void-label, split: the API keeps a receipt per Idempotency-Key). One key per intent, named
 * by verb + parcel (+ rate and price / lines): a press after an unknown answer sends the same key, so the server replays
 * the first outcome instead of buying, voiding or splitting twice (lib/command-key settles the key from the answer).
 */
export async function sendKeyed(intent: string, method: string, path: string, body: unknown): Promise<Answer> {
  try {
    const r = await sendCommand(commandKeyFor(intent), api(path), { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) })
    return { ok: r.response.ok, status: r.response.status, body: r.body }
  } catch {
    return { ok: false, status: null, body: null }
  }
}

/** Held words while an earlier step's outcome is unknown: the order is read again before the step may run again. */
export const RELOAD_FIRST = 'Reload to check first'

/** The label purchase's answer in words: bought (the server's service and price), a real refusal, or "not sure". */
export function buyAnswer(r: Answer, n: number, channel: string | undefined): Flash {
  if (r.ok) return { tone: 'success', ...boughtWords(r.body as ShipmentAnswer | null, n) }
  // The carrier did not answer (coded): its own words, and Buy stays held until the order is read again (lead N2).
  if ((r.body as RefusalBody | null)?.code === 'LABEL_STATE_UNKNOWN') {
    const b = refusalBanner(r.status ?? 0, r.body as RefusalBody, { channel })
    return { tone: 'warning', title: b.title, desc: `${(r.body as RefusalBody).error || b.desc} Buy stays held until the order is read again.`, reload: true }
  }
  if (unknownOutcome(r.status, r.body)) {
    return { tone: 'warning', title: 'Not sure if the label was bought', reload: true,
      desc: 'The server did not say. Nexus reads the order again: if the parcel shows Label printed, it was bought. Buy stays held until then.' }
  }
  return refusalBanner(r.status ?? 0, r.body as RefusalBody, { channel })
}

/** PRICE_CHANGED: the rate costs more now. Nothing was bought; the person says yes to the new price or keeps it. */
export interface PriceAsk { p: ParcelShipment; n: number; rate: Rate; nowCents: number; currency: string; /** Not the price: the channel says that the order is not paid. */ notPaid?: true }

export interface ParcelsControl {
  rates: Record<string, RatesRead>
  /** The picked rate of each parcel, by rateKey (cleared when its rates are read again). */
  picked: Record<string, string>
  /** The rate the parcel's card shows and Buy pays (picked, else its own service, else the cheapest); null while unknown. */
  chosen: (p: ParcelShipment) => { rate: Rate; index: number } | null
  pick: (p: ParcelShipment, key: string) => void
  /** The pick's PATCH runs: the radios are held (one PATCH at a time; picks settle first, see PICK_SETTLE_MS). */
  saving: (id: string) => boolean
  /** The parcel's label purchase runs: its radios hold, so no pick changes the service under the label (lead N1). */
  buying: (id: string) => boolean
  buy: (p: ParcelShipment, n: number) => void
  readRates: (id: string) => void
  /** Why Buy / Void / Split of this parcel waits: an earlier step's outcome is unknown and the order is not read again yet. */
  heldFor: (id: string) => string | null
  /** The address changed (or may have): drop every parcel's rates and pick; Buy holds until the new rates are read. */
  forget: () => void
  /** Marks a parcel's outcome unknown: its money steps hold until the order is read again. */
  unsure: (id: string) => void
  priceAsk: PriceAsk | null
  answerPriceAsk: (yes: boolean) => void
}

/** A pick is saved this long after the last change (arrow keys walk the radios: one PATCH, not one per key). */
export const PICK_SETTLE_MS = 400

/** The rates of every parcel that needs a label (read once per parcel and weight), the picked rate, the purchase. */
export function useParcels(order: ParcelOrder | null, run: (step: () => Promise<Flash | null>) => Promise<void>, channel: string | undefined): ParcelsControl {
  const [rates, setRates] = useState<Record<string, RatesRead>>({})
  const [picked, setPicked] = useState<Record<string, string>>({})
  const [inflight, setInflight] = useState<Record<string, boolean>>({})
  const [unsureOf, setUnsureOf] = useState<Record<string, ParcelOrder | null>>({})
  const [priceAsk, setPriceAsk] = useState<PriceAsk | null>(null)
  const asked = useRef(new Map<string, string>())
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  /** Parcels whose label purchase runs: no pick may change their service under it (lead N1). */
  const buying = useRef(new Set<string>())
  const [buyingIds, setBuyingIds] = useState<Record<string, boolean>>({})

  const readRates = useCallback(async (id: string) => {
    // A pick waiting to be saved belongs to the old list: drop it with the list (lead RE-REVIEW A4).
    const t = timers.current.get(id)
    if (t) { clearTimeout(t); timers.current.delete(id) }
    setRates((r) => ({ ...r, [id]: { state: 'reading' } }))
    // A new read drops the pick: the list may differ, and a pick is only kept for the list it was made in.
    setPicked((x) => { if (!(id in x)) return x; const n = { ...x }; delete n[id]; return n })
    try {
      const res = await fetch(api(`${ship(id)}/rates`), { cache: 'no-store' })
      const body = await res.json().catch(() => null)
      setRates((r) => ({ ...r, [id]: res.ok ? { state: 'read', rates: (body?.rates ?? []) as Rate[] }
        : { state: 'failed', why: body?.error ?? `The server did not answer (${res.status})` } }))
    } catch {
      setRates((r) => ({ ...r, [id]: { state: 'failed', why: 'The server did not answer' } }))
    }
  }, [])

  // A parcel's rates are read again when its weight changes (a new weighing), the ship-to's country or postcode changes
  // (an address edit: the price depends on it), after forget(), or when it comes back needing a label.
  const [round, setRound] = useState(0)
  useEffect(() => {
    if (!order) return
    const to = (order as { shipTo?: { countryCode?: string | null; postalCode?: string | null } | null }).shipTo
    for (const p of order.shipments) {
      if (!needsLabel(p) || p.status === 'ON_HOLD') { asked.current.delete(p.id); continue }
      const key = `${p.weightGrams ?? ''}|${to?.countryCode ?? ''}|${to?.postalCode ?? ''}`
      if (asked.current.get(p.id) === key) continue
      asked.current.set(p.id, key)
      void readRates(p.id)
    }
  }, [order, readRates, round])

  const forget = useCallback(() => {
    for (const t of timers.current.values()) clearTimeout(t)
    timers.current.clear()
    asked.current.clear()
    setRates({})
    setPicked({})
    setRound((n) => n + 1)
  }, [])

  // An unknown outcome holds the parcel's money steps until a NEW read of the order is back (not the one on screen).
  useEffect(() => {
    setUnsureOf((u) => {
      const left = Object.entries(u).filter(([, seen]) => seen === order)
      return left.length === Object.keys(u).length ? u : Object.fromEntries(left)
    })
  }, [order])
  const unsure = useCallback((id: string) => setUnsureOf((u) => ({ ...u, [id]: order })), [order])
  const heldFor = useCallback((id: string) => (id in unsureOf ? RELOAD_FIRST : null), [unsureOf])

  useEffect(() => () => { for (const t of timers.current.values()) clearTimeout(t) }, [])

  const chosen = useCallback((p: ParcelShipment) => {
    const read = rates[p.id]
    if (read?.state !== 'read' || !read.rates.length) return null
    const index = pickedIndex(read.rates, picked[p.id]) ?? chosenRateIndex(p, read.rates).index
    return read.rates[index] ? { rate: read.rates[index], index } : null
  }, [rates, picked])

  const save = useCallback((p: ParcelShipment, rate: Rate) => {
    timers.current.delete(p.id)
    setInflight((x) => ({ ...x, [p.id]: true }))
    void run(async () => {
      try {
        const r = await send('PATCH', `${ship(p.id)}/service`, serviceBody(rate))
        if (r.ok) return null
        setPicked((x) => { const n = { ...x }; delete n[p.id]; return n })
        if (unknownOutcome(r.status, r.body)) return { tone: 'warning', title: 'Not sure if the rate was saved', desc: 'Nexus reads the order again to show the parcel\'s service.', reload: true }
        return refusalBanner(r.status ?? 0, r.body, { channel })
      } finally {
        setInflight((x) => { const n = { ...x }; delete n[p.id]; return n })
      }
    })
  }, [run, channel])

  const pick = useCallback((p: ParcelShipment, key: string) => {
    const read = rates[p.id]
    const rate = read?.state === 'read' ? read.rates.find((r) => rateKey(r) === key) : undefined
    if (!rate || buying.current.has(p.id)) return
    setPicked((x) => ({ ...x, [p.id]: key }))
    const t = timers.current.get(p.id)
    if (t) clearTimeout(t)
    timers.current.set(p.id, setTimeout(() => save(p, rate), PICK_SETTLE_MS))
  }, [rates, save])

  const purchase = useCallback((p: ParcelShipment, n: number, rate: Rate, at?: { priceCents: number; currency: string; notPaidOk?: boolean }) => {
    // A pick still waiting to be saved is dropped: the purchase names the rate itself and saves it with the label.
    const t = timers.current.get(p.id)
    if (t) { clearTimeout(t); timers.current.delete(p.id) }
    const body = paidOrNot({ ...labelBody(rate), ...(at ? { priceCents: at.priceCents, currencyCode: at.currency } : {}) }, at?.notPaidOk)
    buying.current.add(p.id)
    setBuyingIds((x) => ({ ...x, [p.id]: true }))
    void run(async () => {
      try {
      const r = await sendKeyed(labelIntent(p, rate, body), 'POST', `${ship(p.id)}/print-label`, body)
      if (unknownOutcome(r.status, r.body)) { unsure(p.id); return buyAnswer(r, n, channel) }
      if (r.ok) { setPicked((x) => { const m = { ...x }; delete m[p.id]; return m }); return buyAnswer(r, n, channel) }
      const code = (r.body as RefusalBody | null)?.code
      const now = (r.body as RefusalBody | null)?.now
      if (code === 'PRICE_CHANGED' && now?.priceCents != null) {
        setPriceAsk({ p, n, rate, nowCents: now.priceCents, currency: now.currencyCode ?? rate.currencyCode ?? 'EUR' })
        return { tone: 'info', title: 'The price changed: nothing was bought', desc: 'Buy at the new price, or pick another rate.' }
      }
      if (code === NOT_PAID_CODE) {
        setPriceAsk({ p, n, rate, nowCents: body.priceCents, currency: body.currencyCode, notPaid: true })
        return null
      }
      if (code === 'RATE_GONE') readRates(p.id)
      if (code === 'LABEL_BOUGHT_STATE_CHANGED') unsure(p.id)
      // The parcel's saved service is from another source than the picked rate (a fast Buy after an other-source pick):
      // nothing was bought; the pick is saved now, so the next Buy goes to the picked source (lead N3, B's code).
      // The PATCH runs inside this same step, so Buy stays held until the save's answer is in.
      if (code === 'SOURCE_MISMATCH') {
        const named = `${SOURCE_WORD[rate.source] ?? rate.source} · ${rate.serviceName}`
        const saved = await send('PATCH', `${ship(p.id)}/service`, serviceBody(rate))
        if (saved.ok) return { tone: 'info', title: 'Nothing was bought: the picked rate is saved now', desc: `The parcel now uses ${named}. Press Buy again to buy it.` }
        setPicked((x) => { const m = { ...x }; delete m[p.id]; return m })
        if (unknownOutcome(saved.status, saved.body)) return { tone: 'warning', title: 'Nothing was bought. Not sure if the rate was saved', desc: 'Nexus reads the order again to show the parcel\'s service.', reload: true }
        return { ...refusalBanner(saved.status ?? 0, saved.body, { channel }), title: `Nothing was bought, and ${named} could not be saved` }
      }
      return buyAnswer(r, n, channel)
      } finally {
        buying.current.delete(p.id)
        setBuyingIds((x) => { const m = { ...x }; delete m[p.id]; return m })
      }
    })
  }, [run, channel, unsure, readRates])

  const buy = useCallback((p: ParcelShipment, n: number) => {
    if (unsureOf[p.id] !== undefined) return
    const c = chosen(p)
    if (!c) return
    purchase(p, n, c.rate)
  }, [chosen, purchase, unsureOf])

  const answerPriceAsk = useCallback((yes: boolean) => {
    const ask = priceAsk
    setPriceAsk(null)
    if (!ask || !yes) return
    purchase(ask.p, ask.n, ask.rate, { priceCents: ask.nowCents, currency: ask.currency, notPaidOk: ask.notPaid })
  }, [priceAsk, purchase])

  return { rates, picked, chosen, pick, saving: (id) => !!inflight[id], buying: (id) => !!buyingIds[id], buy, readRates: (id) => void readRates(id), heldFor, forget, unsure, priceAsk, answerPriceAsk }
}

/** The PRICE_CHANGED question: drawn by the popup (the footer's Buy can ask it from any tab). */
export function PriceChangedModal({ ctl, busy }: { ctl: ParcelsControl; busy: boolean }) {
  const ask = ctl.priceAsk
  if (!ask) return null
  if (ask.notPaid) return (
    <Modal open onClose={() => ctl.answerPriceAsk(false)} size="md" title={NOT_PAID_QUESTION.title}
      footer={<><Button data-autofocus onClick={() => ctl.answerPriceAsk(false)}>{NOT_PAID_QUESTION.no}</Button><Button variant="primary" heldReason={busy ? 'Working…' : null} onClick={() => ctl.answerPriceAsk(true)}>{NOT_PAID_QUESTION.yes}</Button></>}>
      {NOT_PAID_QUESTION.words}
    </Modal>
  )
  const was = moneyWords(ask.rate.priceEur, ask.rate.currencyCode ?? 'EUR')
  const now = moneyWords(ask.nowCents / 100, ask.currency)
  return (
    <Modal open onClose={() => ctl.answerPriceAsk(false)} size="md" title={`The label now costs ${now}`}
      subtitle={`Parcel ${ask.n} · ${SOURCE_WORD[ask.rate.source] ?? ask.rate.source} · ${ask.rate.serviceName}`}
      footer={<>
        <Button data-autofocus onClick={() => ctl.answerPriceAsk(false)}>Do not buy</Button>
        <MoneyButton variant="primary" verb="Buy label" amount={{ value: ask.nowCents / 100, currency: ask.currency }} heldReason={busy ? 'Working…' : null}
          onClick={() => ctl.answerPriceAsk(true)} />
      </>}>
      <ul className="nds-grid-confirm-list">
        <li>You saw {was}; the carrier asks {now} now</li>
        <li>Nothing was bought and nothing was paid</li>
      </ul>
    </Modal>
  )
}

/** An open confirm names its parcel by id: its words and lines come from the order on screen (a fresh read rebuilds them). */
type Confirm = { kind: 'void'; id: string } | { kind: 'split'; id: string; ticked: Set<string> } | { kind: 'void-checked'; id: string; found: 'voided' | 'not-voided' }

/**
 * ov2/shipments-printed-transit (lane B, guarded edit) — a void with no known outcome: the API refuses Mark shipped and
 * Void (VOID_UNCONFIRMED) until a person checked the label at the carrier and said what they found (void-checked).
 */
export const VOID_UNCONFIRMED_WORDS = 'Nexus is not sure the label was voided at the carrier. Check it at the carrier, then confirm what you found.'
const voidUnconfirmed = (p: ParcelShipment) => (p as ParcelShipment & { voidUnconfirmed?: boolean }).voidUnconfirmed === true

export interface ParcelsTabProps {
  order: ParcelOrder
  channel: string
  ctl: ParcelsControl
  run: (step: () => Promise<Flash | null>) => Promise<void>
  busy: boolean
  onCreate: () => void
  createHeld: string | null
  /** The same read with the window's facts: each card's block line (windowModel `parcelBlock`). */
  window?: WindowOrder
}

export function ParcelsTab({ order, channel, ctl, run, busy, onCreate, createHeld, window: w }: ParcelsTabProps) {
  const list = useMemo(() => parcelList(order), [order])
  const firstLabel = list.find((x) => needsLabel(x.p) && x.p.status !== 'ON_HOLD')?.p.id ?? null
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const [confirm, setConfirm] = useState<Confirm | null>(null)
  const [confirmNote, setConfirmNote] = useState<RefusalBanner | null>(null)
  const [sending, setSending] = useState(false)
  const now = Date.now()
  const hero = w ? heroOf(w, { now, channel }) : null
  // The hero above is the ONE place for the next step: a card repeats a step only for a parcel the hero does not cover
  // (parcel 1 handed over while parcel 2 still waits for its label), so every action stays reachable (Layout B).
  const heroCovers = (id: string, kind: 'buy' | 'ship') => {
    const a = hero?.action
    if (!a) return false
    if (kind === 'buy') return a.kind === 'buy' && a.shipmentId === id
    return a.kind === 'ship' && a.ids.includes(id)
  }

  const closeConfirm = () => { setConfirm(null); setConfirmNote(null) }
  // A confirm's write: done or refused → close and say so on the popup. Not sure → stay open, say so here, read the
  // order again and hold the step ("Reload to check first") until that read is back; the confirm is then rebuilt from it.
  const confirmed = async (id: string, call: () => Promise<Answer>, done: (body: any) => Flash, unsure: RefusalBanner) => {
    setSending(true)
    setConfirmNote(null)
    const r = await call()
    setSending(false)
    if (!r.ok && unknownOutcome(r.status, r.body)) {
      setConfirmNote(unsure)
      ctl.unsure(id)
      await run(async () => null)
      return
    }
    closeConfirm()
    await run(async () => {
      if (r.ok) return done(r.body)
      const code = (r.body as RefusalBody | null)?.code
      if (code === 'VOIDED_STATE_CHANGED' || code === 'LABEL_BOUGHT_STATE_CHANGED') ctl.unsure(id)
      return refusalBanner(r.status ?? 0, r.body, { channel })
    })
  }
  // The open confirm's parcel as the order on screen has it now; gone, or the step no longer offered → closed, with why.
  const target = confirm ? list.find((x) => x.p.id === confirm.id) ?? null : null
  const targetView = target ? parcelView(order, target, { channel, total: list.length, rates: ctl.rates[target.p.id], picked: ctl.picked[target.p.id] ?? null }) : null
  const stillOffered = !!targetView && (confirm?.kind === 'void-checked' ? voidUnconfirmed(target!.p) : confirm?.kind === 'void' ? targetView.canVoid : targetView.canSplit && !targetView.splitHeld)
  useEffect(() => {
    if (!confirm || stillOffered) return
    setConfirm(null)
    setConfirmNote(null)
    void run(async () => ({ tone: 'info', title: confirm.kind === 'void-checked' ? 'This label no longer waits for a check' : confirm.kind === 'void' ? 'The label is no longer there to void' : 'This parcel can no longer be split',
      desc: 'The order was read again: the parcel shows what happened.' }))
  }, [confirm, stillOffered, run])

  if (!list.length) {
    return (
      <Card>
        <EmptyState icon={<Package size={20} aria-hidden />} title="No parcel yet"
          description="Create a shipment to pick, pack and buy a label. Routing picks the warehouse; the shipping rules pick the carrier."
          action={<Button size="sm" onClick={onCreate} heldReason={createHeld ?? (busy ? 'Working…' : null)}>Create shipment</Button>} />
      </Card>
    )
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
            headerAction={<Tag tone={v.status.tone}>{v.status.word}</Tag>}>
            <div className={`${styles.pbody}${isOpen ? ` ${styles.two}` : ''}`}>
              <div className={styles.grow}>
                {(() => {
                  const b = w ? parcelBlock(w, p.id, hero, now, channel) : null
                  return b ? <p className={styles.blockLine}><Tag tone={b.tone}>{b.tag}</Tag><span>{b.words}</span></p> : null
                })()}
                <KeyValue labelCase="sentence" columns={isOpen ? 2 : 3} phoneColumns={2} items={[
                  { label: 'Carrier · service', value: v.carrier, hint: v.carrierHint },
                  { label: 'Tracking', value: <span className={styles.mono}>{v.tracking}</span>, hint: v.trackingHint },
                  { label: 'Label cost', value: <span className={styles.mono}>{v.cost}</span>, hint: v.costHint },
                  { label: 'Weight · size', value: v.weight, hint: v.size },
                  { label: `Tracking to ${channel}`, value: <Tag tone={v.upload.tone}>{v.upload.word}</Tag>, hint: v.upload.hint },
                  { label: 'Picked and packed', value: v.people ?? '—', hint: v.warehouse },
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
                    {!heroCovers(p.id, 'buy') && needsLabel(p) && p.status !== 'ON_HOLD' && (
                      <MoneyButton size="sm" variant="secondary" verb="Buy label" amount={v.buyPrice != null ? { value: v.buyPrice, currency: v.buyCurrency } : null}
                        heldReason={read?.state === 'failed' ? `No rate: ${read.why}` : read?.state === 'read' && !read.rates.length ? 'No rate for this parcel: check the carriers' : ctl.heldFor(p.id) ?? (busy ? 'Working…' : null)}
                        onClick={() => ctl.buy(p, v.n)} />
                    )}
                    {v.canSplit && <SplitButton v={v} held={ctl.heldFor(p.id)} onSplit={() => setConfirm({ kind: 'split', id: p.id, ticked: new Set() })} />}
                    <Button size="sm" heldReason={ctl.heldFor(p.id) ?? (ctl.buying(p.id) ? 'Its label is being bought' : busy ? 'Working…' : null)} onClick={() => void run(() => toCarrier(p, 'MANUAL', channel))}><Truck size={14} aria-hidden /> {OWN_COURIER}</Button>
                  </div>
                )}

                {v.needsTracking && <TrackingForm p={p} order={order} channel={channel} run={run} busy={busy}
                  split={v.canSplit ? <SplitButton v={v} held={ctl.heldFor(p.id)} onSplit={() => setConfirm({ kind: 'split', id: p.id, ticked: new Set() })} /> : null} />}

                {v.labelled && (
                  <>
                    {voidUnconfirmed(p) && (
                      <Banner className={styles.actions} tone="warning" title="Not sure the label was voided"
                        action={<>
                          <Button size="sm" heldReason={busy ? 'Working…' : null} onClick={() => setConfirm({ kind: 'void-checked', id: p.id, found: 'voided' })}>It was voided</Button>
                          <Button size="sm" heldReason={busy ? 'Working…' : null} onClick={() => setConfirm({ kind: 'void-checked', id: p.id, found: 'not-voided' })}>It was not voided</Button>
                        </>}>
                        {VOID_UNCONFIRMED_WORDS}
                      </Banner>
                    )}
                    <div className={`${styles.row} ${styles.actions}`}>
                      {v.labelUrl && !v.printHeld
                        ? <Button size="sm" asChild><a href={labelHref(p.id)} target="_blank" rel="noopener noreferrer" title="Opens the stored label PDF"><Printer size={14} aria-hidden /> Print label</a></Button>
                        : <Button size="sm" heldReason={v.printHeld}><Printer size={14} aria-hidden /> Print label</Button>}
                      {v.canVoid && <Button size="sm" variant="danger-outline" heldReason={voidUnconfirmed(p) ? VOID_UNCONFIRMED_WORDS : ctl.heldFor(p.id)} onClick={() => setConfirm({ kind: 'void', id: p.id })}>Void label…</Button>}
                      {v.voidInSellerCentral && <Button size="sm" heldReason="Bought before Nexus kept Amazon's shipment id: void it in Seller Central, Manage Orders">Void in Seller Central</Button>}
                      {!heroCovers(p.id, 'ship') && (
                        <Button size="sm" heldReason={busy ? 'Working…' : voidUnconfirmed(p) ? VOID_UNCONFIRMED_WORDS : null} onClick={() => void run(async () => {
                          const r = await send('POST', `${ship(p.id)}/mark-shipped`)
                          if (r.ok) return { tone: 'success', title: 'Parcel marked shipped', desc: `Nexus sends the tracking to ${channel} in the next few minutes. Follow it in Tracking to channels.` }
                          if (unknownOutcome(r.status, r.body)) return { tone: 'warning', title: 'Not sure if the parcel was marked shipped', desc: 'Reload the order before pressing again.', reload: true }
                          return refusalBanner(r.status ?? 0, r.body, { channel })
                        })}><Truck size={14} aria-hidden /> Mark shipped</Button>
                      )}
                    </div>
                    <p className={`${styles.note} ${styles.noteGap}`}>{v.voidRule}</p>
                  </>
                )}

                {v.gone && (
                  <>
                    <Timeline labels={TIMELINE_NOT_YET} className={styles.actions} label={`Tracking of parcel ${v.n}`} steps={stepsWithWhen(parcelEvents(p, channel))} />
                  </>
                )}

                {v.held && !w && <p className={`${styles.note} ${styles.actions}`}>On hold: {v.held}. Release the order to buy a label.</p>}
              </div>

              {isOpen && <Rates p={p} v={v} read={read} ctl={ctl} order={order} amazon={order.channel === 'AMAZON'} />}
            </div>
          </Card>
        )
      })}

      {confirm?.kind === 'void' && target && targetView && (() => {
        const w = voidWords(targetView, target.p, channel)
        const id = target.p.id
        return (
          <Modal open onClose={closeConfirm} size="md" title={w.title} subtitle={w.sub}
            footer={<>
              <Button data-autofocus onClick={closeConfirm}>Keep the label</Button>
              <Button variant="danger" heldReason={sending ? 'Working…' : ctl.heldFor(id)} onClick={() => void confirmed(id,
                () => sendKeyed(`void-label:${id}:${parcelStamp(target.p)}`, 'POST', `${ship(id)}/void-label`, {}),
                (body) => ({ tone: 'success', ...voidedWords(body as ShipmentAnswer | null, targetView.n) }),
                { tone: 'warning', title: 'Not sure if the label was voided', desc: 'The server did not say. Nexus reads the order again; Void stays held until then. Check the parcel with the carrier before you press again.' },
              )}>Void label</Button>
            </>}>
            {confirmNote && <Banner className={styles.flash} tone={confirmNote.tone} title={confirmNote.title}>{confirmNote.desc}</Banner>}
            <ul className="nds-grid-confirm-list">{w.list.map((t) => <li key={t}>{t}</li>)}</ul>
          </Modal>
        )
      })()}

      {confirm?.kind === 'void-checked' && target && targetView && (() => {
        const id = target.p.id
        const voided = confirm.found === 'voided'
        return (
          <Modal open onClose={closeConfirm} size="md"
            title={voided ? `The label of parcel ${targetView.n} was voided?` : `The label of parcel ${targetView.n} was not voided?`}
            subtitle={voided ? 'Nexus records the void: the parcel goes back to buy a new label. The carrier is not asked again.' : 'The label stands: Mark shipped and Void label work again.'}
            footer={<>
              <Button data-autofocus onClick={closeConfirm}>Cancel</Button>
              <Button variant={voided ? 'danger' : 'primary'} heldReason={sending ? 'Working…' : null} onClick={() => void confirmed(id,
                () => sendKeyed(`void-checked:${id}:${parcelStamp(target.p)}:${confirm.found}`, 'POST', `${ship(id)}/void-checked`, { found: confirm.found }),
                () => (voided ? { tone: 'success', title: 'Void recorded', desc: 'The parcel is back to buy a new label.' } : { tone: 'success', title: 'Label kept', desc: 'Mark shipped and Void label work again.' }),
                { tone: 'warning', title: 'Not sure your answer was saved', desc: 'The server did not say. Nexus reads the order again.' },
              )}>{voided ? 'It was voided' : 'It was not voided'}</Button>
            </>}>
            {confirmNote && <Banner className={styles.flash} tone={confirmNote.tone} title={confirmNote.title}>{confirmNote.desc}</Banner>}
            <p>{VOID_UNCONFIRMED_WORDS}</p>
          </Modal>
        )
      })()}

      {confirm?.kind === 'split' && target && targetView && (() => {
        const lines = targetView.lines
        // Ticks are kept only for lines the fresh read still has in this parcel.
        const ticked = new Set(lines.filter((l) => confirm.ticked.has(l.key)).map((l) => l.key))
        const w = splitWords(lines, ticked, list.length)
        const id = target.p.id
        const moving = lines.filter((l) => ticked.has(l.key)).map((l) => ({ shipmentItemId: l.shipmentItemId, quantity: l.qty }))
        return (
          <Modal open onClose={closeConfirm} size="md" title={`Split parcel ${targetView.n}`} subtitle="Tick the lines that go into a new parcel"
            footer={<>
              <Button data-autofocus onClick={closeConfirm}>Keep one parcel</Button>
              <Button variant="primary" heldReason={!w.ok ? 'Tick some lines, not all' : sending ? 'Working…' : ctl.heldFor(id)} onClick={() => void confirmed(id,
                () => sendKeyed(`split:${id}:${parcelStamp(target.p)}:${[...ticked].sort().join(',')}`, 'POST', `${ship(id)}/split`, { items: moving }),
                () => ({ tone: 'success', title: 'Parcel split', desc: 'The new parcel has its own label and tracking.' }),
                { tone: 'warning', title: 'Not sure if the parcel was split', desc: 'The server did not say. Nexus reads the order again; Split stays held until then, and the lines below show what is still in this parcel.' },
              )}>{w.yes}</Button>
            </>}>
            {confirmNote && <Banner className={styles.flash} tone={confirmNote.tone} title={confirmNote.title}>{confirmNote.desc}</Banner>}
            <div className={styles.checks}>
              {lines.map((l) => (
                <Checkbox key={l.key} label={`${l.sku} · ${l.title} × ${l.qty}`} checked={ticked.has(l.key)} onChange={() => {
                  const t = new Set(ticked)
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

/** The parcel goes with another carrier, before any label: our own courier (the number is typed), or a label again. */
async function toCarrier(p: ParcelShipment, carrierCode: 'MANUAL' | 'SENDCLOUD', channel: string): Promise<Flash> {
  const r = await send('PATCH', `${ship(p.id)}/service`, { carrierCode })
  if (unknownOutcome(r.status, r.body)) return { tone: 'warning', title: 'Not sure if the carrier was changed', desc: 'Nexus reads the order again.', reload: true }
  if (!r.ok) return refusalBanner(r.status ?? 0, r.body, { channel })
  return carrierCode === 'MANUAL' ? { tone: 'success', title: 'This parcel goes with your own courier', desc: 'Type the tracking number from the receipt below. No label is bought.' } : { tone: 'success', title: 'This parcel gets a label', desc: 'The prices are read now.' }
}

function SplitButton({ v, held, onSplit }: { v: ParcelView; held: string | null; onSplit: () => void }) {
  return <Button size="sm" heldReason={v.splitHeld ?? held} onClick={onSplit}><Scissors size={14} aria-hidden /> Split parcel…</Button>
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
        <p className={styles.note}>No carrier offers a rate for this parcel. Check the carriers in Carriers, or press “{OWN_COURIER}” and type the number of the receipt.</p>
      </div>
    )
  }
  const own = chosenRateIndex(p, read.rates)
  // While the pick's PATCH runs the radios hold (one PATCH at a time); they stay focusable and say why.
  // While the parcel's label is bought they hold too: a pick then would change the service under the label (lead N1).
  const saving = ctl.saving(p.id)
  const held = saving || ctl.buying(p.id)
  return (
    <div className={styles.rates} role="radiogroup" aria-label={`Rates for parcel ${v.n}`}>
      {head(`${read.rates.length} ${read.rates.length === 1 ? 'rate' : 'rates'}, cheapest first`)}
      {rateCards(read.rates, v.rateIndex ?? 0, own).map((r) => (
        <RadioCard key={r.key} name={`rate-${p.id}`} checked={r.checked} selected={r.checked} aria-label={r.aria} className={styles.rate}
          aria-disabled={held || undefined} aria-describedby={held ? `rate-saving-${p.id}` : undefined}
          onChange={() => { if (!held) ctl.pick(p, r.key) }}
          title={<span className={styles.row}><span>{r.service}</span>{r.badges.map((b) => <Tag key={b.word} tone={b.tone}>{b.word}</Tag>)}</span>}
          description={r.via} aside={r.price} />
      ))}
      {held && <p id={`rate-saving-${p.id}`} className={styles.note} role="status">{saving ? 'Saving the rate…' : 'Buying the label: the rate is held'}</p>}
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
  /** The words stand under the field that they are about. */
  const [error, setError] = useState<{ at: 'carrier' | 'number'; words: string } | null>(null)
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
        setCarrier((c) => c || startCarrier(list, lastCarrier()))
      } catch {
        if (live) setOptionsFailed(true)
      }
    })()
    return () => { live = false }
  }, [order.channel])

  const isOther = carrier === 'OTHER'
  const left = goneParcel(p)
  const save = () => {
    const num = number.trim()
    if (!carrier) { setError({ at: 'carrier', words: CHOOSE_CARRIER }); return }
    if (!num) { setError({ at: 'number', words: 'Type the tracking number from the carrier\'s receipt' }); return }
    if (isOther && !other.trim()) { setError(null); return }
    setError(null)
    const word = isOther ? other.trim() : options?.find((c) => c.key === carrier)?.label ?? carrier
    void run(async () => {
      const r = await send('PATCH', `${ship(p.id)}/tracking`, { trackingNumber: num, carrier, ...(isOther ? { carrierOther: other.trim() } : {}), seen: p.trackingNumber?.trim() || null })
      if (r.ok) { rememberCarrier(carrier); setNumber(''); setOther(''); return trackingSaved(r.body, `${word} ${num}`, channel, left) }
      if (unknownOutcome(r.status, r.body)) return { tone: 'warning', title: 'Not sure if the tracking was saved', desc: 'Reload the order to see the parcel.', reload: true }
      return refusalBanner(r.status ?? 0, r.body, { channel })
    })
  }
  const held = optionsFailed ? 'Could not read the channel\'s carrier names: reload the order' : !options ? 'Reading the carrier names…' : busy ? 'Working…' : null

  return (
    <div className={`${styles.trackForm} ${styles.actions}`}>
      <Field label="Carrier" htmlFor={`${fid}-c`} hint={`Sent to ${channel} under its own carrier name`} error={error?.at === 'carrier' ? error.words : undefined}>
        <Select id={`${fid}-c`} value={carrier} onChange={(e) => { setCarrier(e.target.value); setError(null) }} disabled={!options}>
          {!carrier && <option value="">{options ? 'Choose the carrier…' : 'Reading the carrier names…'}</option>}
          {(options ?? []).map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
        </Select>
      </Field>
      {isOther && (
        <Field label="Carrier name" htmlFor={`${fid}-o`} hint={channel === 'Amazon' ? 'A name Amazon does not know lowers your Valid Tracking Rate' : 'As on the receipt'}
          error={error === null && !other.trim() && number.trim() ? 'Type the carrier\'s name' : undefined}>
          <Input id={`${fid}-o`} placeholder="As on the receipt" value={other} onChange={(e) => setOther(e.target.value)} />
        </Field>
      )}
      <Field label="Tracking number" htmlFor={`${fid}-n`} hint="Manual carrier: no label is bought" error={error?.at === 'number' ? error.words : undefined}>
        <Input id={`${fid}-n`} placeholder="From the carrier's receipt" value={number} onChange={(e) => { setNumber(e.target.value); setError(null) }}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); save() } }} />
      </Field>
      <div className={`${styles.row} ${styles.trackButtons}`}>
        <Button size="sm" heldReason={held} onClick={save}>{left ? `Save and send to ${channel}` : 'Save tracking'}</Button>
        {split}
        {!left && !p.trackingNumber && <Button size="sm" heldReason={busy ? 'Working…' : null} onClick={() => void run(() => toCarrier(p, 'SENDCLOUD', channel))}>Buy a label instead</Button>}
      </div>
    </div>
  )
}
