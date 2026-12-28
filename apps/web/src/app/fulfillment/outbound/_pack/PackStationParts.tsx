'use client'

/**
 * Outbound › Pack station — the parts the page draws (boards O15PackStation, O16SplitMeasureCustoms), kept apart from the
 * page so the markup test renders them in Node: a line's Item cell, its move control (Split), the Scan log, the Label
 * card's body, the Customs card, and the end after Pack + print label (O15bPackPrint). Visual pass (P1 §3.4, boards
 * O15 / O17): the scan ring beside the last-scan card (green / red flash, said politely), a line's scan cells, the weight
 * gauge (LimitMeter lg, ± 25 %) and the scan sound's switch.
 */
import { useRef, type ReactNode } from 'react'
import { Box, Minus, Plus, Printer } from 'lucide-react'
import { CountMeter } from '@/design-system/charts/count-meter'
import { StageBar } from '@/design-system/charts/stage-bar'
import { Card, Thumbnail } from '@/design-system/components'
import { EndState } from '@/design-system/components/EndState'
import { LimitMeter, limitScaleWords, type LimitMeterProps } from '@/design-system/components/LimitMeter'
import { Button, Tag, Toggle } from '@/design-system/primitives'
import { OpensInNexus } from '../_ui/OpensInNexus'
import { SmallPhotoCell } from '../_ui/SmallPhotoCell'
import {
  CUSTOMS_HELD_WORDS, LOG_SHOWN, NO_PRODUCT_WEIGHT, customsCard, labelCard, lastScanWords, lineCellWords, lineCells, moveHeld,
  printLine, printWord, productWords, weightGauge,
  type CustomsPreflight, type PackItem,
} from './packModel'
import type { RateRead } from './packHomeModel'
import { autoNextStatus, boughtHead, nextFacts, openNextHeld, type NextRead, type PackEnd } from './autoNext'
import s from './pack.module.css'

/** Item: the 32 px photo · SKU on the title row · "Title · Variant" under it (the station's 49 px rows, board O15). */
export function ItemIdentity({ item }: { item: PackItem }) {
  return <SmallPhotoCell image={item.thumbnailUrl} sku={item.sku} title={item.title} variant={item.variant} />
}

/** Move to new parcel: − n + "of N" (each step held at its end with the reason). */
export function MoveControl({ item, move, onStep }: { item: PackItem; move: number; onStep: (by: 1 | -1) => void }) {
  const held = moveHeld(move, item.quantity)
  return (
    <span className={s.row}>
      <Button size="sm" aria-label={`One less of ${item.sku}`} heldReason={held.less} onClick={() => onStep(-1)}><Minus size={13} aria-hidden /></Button>
      <b className={s.move}>{move}</b>
      <Button size="sm" aria-label={`One more of ${item.sku}`} heldReason={held.more} onClick={() => onStep(1)}><Plus size={13} aria-hidden /></Button>
      <span className={s.muted}>of {item.quantity}</span>
    </span>
  )
}

/** Scan log: what this screen counted, newest first. It goes with "Mark packed" into the history of the order (parcel-change.service.ts). */
export function ScanLog({ log }: { log: readonly string[] }) {
  return (
    <Card header="Scan log" description="Kept in the history of the order when you pack" headingLevel={2}>
      {log.length > 0 ? (
        <ul className={s.scanlog} aria-label="Scans">
          {log.slice(0, LOG_SHOWN).map((line, i) => <li key={`${i}-${line}`}>{line}</li>)}
        </ul>
      ) : <p className={s.mutedLine}>Nothing scanned yet.</p>}
    </Card>
  )
}

export interface LabelCardProps {
  rate: RateRead | undefined
  readAt: Date | null
  /** Opens the order popup on this parcel's rates. */
  compare: ReactNode
  printHeld: string | null
  packHeld: string | null
  onPrint: () => void
  onPack: () => void
}

/** Label: the rule's service and price, Compare rates, the ONE primary "Pack + print label · €", Mark packed only. */
export function LabelCard({ rate, readAt, compare, printHeld, packHeld, onPrint, onPack }: LabelCardProps) {
  // Every key in the weight field reads the rate again. The words of the last answer keep their room then (not seen, not read aloud):
  // without them the card became lower at each key, and the field under it jumped away from the hands.
  const last = useRef(rate)
  if (rate && rate.state !== 'reading') last.current = rate
  const reading = !rate || rate.state === 'reading'
  const before = reading && last.current ? labelCard(last.current, readAt) : null
  const w = labelCard(rate, readAt)
  const line = printLine(reading ? last.current : rate)
  return (
    <Card header="Label" description={w.desc} headerAction={w.price ? <span className={s.big}>{w.price}</span> : undefined} headingLevel={2}>
      <div className={s.stack}>
        <div className={s.row}>
          {before ? (
            <span className={`${s.row} ${s.room}`} aria-hidden><span className="nds-cell-strong">{before.service}</span><span className={s.muted}>{before.via}</span></span>
          ) : (
            <>
              {w.service && <span className="nds-cell-strong">{w.service}</span>}
              {w.via && <span className={s.muted}>{w.via}</span>}
            </>
          )}
          <span className={s.grow} />
          {compare}
        </div>
        <Button variant="primary" size="lg" className={`${s.full} ${s.tall}`} heldReason={printHeld} onClick={onPrint}>
          <Printer size={16} aria-hidden /> {printWord(rate)}
        </Button>
        {/* The rate's own "No price: …" is already the service line and its why: said once. */}
        {printHeld && !(rate?.state === 'none' && printHeld.startsWith('No price')) && <span className={s.muted}>{printHeld}</span>}
        {line && <p className={`${s.mutedLine} ${reading ? s.room : ''}`} aria-hidden={reading || undefined}>{line}</p>}
        <Button className={s.full} heldReason={packHeld} onClick={onPack}><Box size={13} aria-hidden /> Mark packed only</Button>
      </div>
    </Card>
  )
}

/** Customs (international parcels): HS code + origin per line, the total, and why the label waits. */
export function CustomsCard({ customs }: { customs: CustomsPreflight }) {
  const c = customsCard(customs)
  return (
    <Card header="Customs" description={c.desc} headerAction={<Tag tone={c.tag.tone}>{c.tag.text}</Tag>} headingLevel={2}>
      <ul className={s.list} aria-label="Customs lines">
        {c.lines.map((l, i) => (
          <li key={`${l.sku}-${i}`}>
            <span className={`nds-cell-sku ${s.grow}`}>{l.sku}</span>
            {l.hs ? <span className={s.mono}>HS {l.hs}</span> : <Tag tone="danger">HS code missing</Tag>}
            <span className={s.muted}>{l.origin}</span>
            <span className={s.value}>{l.value}</span>
          </li>
        ))}
      </ul>
      {!customs.ready && (
        <p className={s.mutedLine}>
          {CUSTOMS_HELD_WORDS} {c.fixProductId ? <OpensInNexus to="product" arg={c.fixProductId} /> : 'the product is not linked to this line.'}
        </p>
      )}
    </Card>
  )
}

export interface PackEndViewProps {
  end: PackEnd
  parcelRef: string
  next: NextRead
  stay: boolean
  onOpenNext: () => void
  onStay: () => void
  onReprint: () => void
  onPackHome: () => void
  /** Refused: buy again at the rate on screen ("Try again · €5.92"). */
  tryAgain: { word: string; held: string | null; onPress: () => void }
  /** Refused: the order popup on this parcel's rates; null without an order. */
  onOtherRate: (() => void) | null
  onLabelToBuy: () => void
  /** Unclear: the order, where the label is checked. */
  onOpenOrder: (() => void) | null
}

/** The end after Pack + print label: bought (next parcel, Stay here, Reprint), refused, or unclear (money not sure). */
export function PackEndView(p: PackEndViewProps) {
  const { end } = p
  if (end.kind === 'bought') {
    const auto = autoNextStatus(end, p.next, p.stay)
    return (
      <EndState
        tone="success"
        title="Packed, label printed"
        body={<>{boughtHead(p.parcelRef, end)}{end.tracking ? <> <span className={s.mono}>{end.tracking}</span></> : null}</>}
        facts={p.next.state === 'found' ? nextFacts(p.next.row) : undefined}
        labels={{ receipt: 'Next parcel' }}
        actions={[
          { label: 'Open the next parcel now', variant: 'primary', heldReason: openNextHeld(p.next), onClick: p.onOpenNext },
          ...(auto.going ? [{ label: 'Stay here', onClick: p.onStay }] : []),
          { label: 'Reprint label', onClick: p.onReprint },
          { label: 'Pack home', onClick: p.onPackHome },
        ]}
      >
        <p className={s.mutedLine} role="status">{auto.words}</p>
      </EndState>
    )
  }
  if (end.kind === 'refused') {
    return (
      <EndState
        tone="warning"
        title="Packed, but the label was not bought"
        body={end.body}
        actions={[
          { label: p.tryAgain.word, variant: 'primary', heldReason: p.tryAgain.held, onClick: p.tryAgain.onPress },
          { label: 'Choose another rate', onClick: p.onOtherRate ?? undefined, heldReason: p.onOtherRate ? null : 'This parcel has no order to compare rates on' },
          { label: 'Leave it in Label to buy', onClick: p.onLabelToBuy },
        ]}
      />
    )
  }
  return (
    <EndState
      tone={end.tone}
      title={end.title}
      body={end.body}
      actions={[
        { label: 'Open the order', variant: 'primary', onClick: p.onOpenOrder ?? undefined, heldReason: p.onOpenOrder ? null : 'This parcel has no order' },
        { label: 'Pack home', onClick: p.onPackHome },
      ]}
    />
  )
}

// ── Visual pass (P1 §3.4) ──────────────────────────────────────────────────────────────────────────────────────────

export interface LastScan { item: PackItem; scanned: number }

/**
 * The scan ring "2 of 3" (CountMeter ring lg: 160 px; 120 on a phone) beside the last-scan card: photo, the SKU big, title ·
 * variant, "1 of 1 of this item". A good scan flashes the ring green, a wrong one red; `said` goes to a screen reader.
 */
export function ScanHero({ done, total, text, last, flash, said, phone = false }: {
  done: number; total: number; text: string; last: LastScan | null; flash: 'good' | 'bad' | null; said: string; phone?: boolean
}) {
  return (
    <div className={s.hero}>
      <div className={`${s.flash}${flash ? ` ${flash === 'good' ? s.isGood : s.isBad}` : ''}${phone ? ` ${s.ring120}` : ''}`}>
        <CountMeter shape="ring" size="lg" label="Units scanned" value={done} max={total} tone="good" wordsText={text} />
      </div>
      <div className={s.last}>
        {last ? (
          <>
            <Thumbnail src={last.item.thumbnailUrl ?? null} alt={productWords(last.item) || last.item.sku} size="lg" hoverPreview={false} />
            <div className={s.lastText}>
              <span className={s.muted}>Last scan</span>
              <span className={s.lastSku}>{last.item.sku}</span>
              {productWords(last.item) && <span className={s.lastTitle}>{productWords(last.item)}</span>}
              <span className={s.muted}>{lastScanWords(last.scanned, last.item.quantity)}</span>
            </div>
          </>
        ) : <span className={s.muted}>Scan the first item: it shows here, big.</span>}
      </div>
      <p className="nds-vh" role="status" aria-live="polite">{said}</p>
    </div>
  )
}

/**
 * A line's scan cells (board O15): one cell per unit, filled on a scan, a red cell per unit too many; "1 of 2 scanned". More units
 * than have room (`most`) are one bar with the same words: 12 cells pushed "1 of 12 scanned" out of the column.
 */
export function LineCells({ item, scanned, extra = 0, size = 'md', most = size === 'lg' ? 6 : 8 }: { item: PackItem; scanned: number; extra?: number; size?: 'md' | 'lg'; most?: number }) {
  const words = lineCellWords(item.quantity, scanned, extra)
  const done = Math.min(scanned, item.quantity)
  if (item.quantity + extra > most) {
    return (
      <StageBar
        variant="meter" size="sm" label={`${item.sku} scanned`} max={item.quantity + extra}
        segments={[{ id: 'done', label: 'Scanned', value: done, tone: 'good' }, { id: 'extra', label: 'Too many', value: extra, tone: 'bad' }]}
        words={<><b>{done}</b> of {item.quantity} scanned{extra > 0 && <> · <b>{extra} too many</b></>}</>}
        wordsText={words}
      />
    )
  }
  return (
    <CountMeter
      label={`${item.sku} scanned`}
      value={done}
      max={item.quantity}
      items={lineCells(item.quantity, scanned, extra)}
      size={size}
      tone={scanned >= item.quantity && extra === 0 ? 'good' : undefined}
      words={<><b>{done}</b> of {item.quantity} scanned{extra > 0 && <> · <span className="nds-countmeter-wrong">{extra} too many</span></>}</>}
      wordsText={words}
    />
  )
}

const WEIGHT_LABELS: LimitMeterProps['labels'] = {
  nominal: (nominal) => `${nominal} kg expected · ±25 %`,
  tolerance: { pass: 'In tolerance', over: 'Too heavy: check the parcel', under: 'Too light: check the parcel', notMeasured: 'Type the scale weight' },
  // Board O15's verdict words, not the deviation ("over by 1.40 kg"): the scale words already show the band.
  overBy: () => 'Too heavy: check the parcel',
  underBy: () => 'Too light: check the parcel',
}
const kg = (n: number) => n.toFixed(2)

/**
 * The weight gauge (board O15 "Parcel weight · <order no.>"): LimitMeter lg, the products' weight ± 25 % as the band, the
 * typed weight as the needle. No product weight: words only, never a made-up band.
 */
export function WeightGauge({ expectedGrams, typed, parcelRef }: { expectedGrams: number | null | undefined; typed: string; parcelRef: string }) {
  const g = weightGauge(expectedGrams, typed)
  if (!g) return <p className={s.mutedLine}>{NO_PRODUCT_WEIGHT}</p>
  const props: LimitMeterProps = {
    label: `Parcel weight · ${parcelRef}`, value: g.value, unit: 'kg', nominal: g.nominal, tolerance: g.tolerance, size: 'lg', format: kg, labels: WEIGHT_LABELS,
  }
  const words = limitScaleWords(props)
  const scale = words.length === 5 ? [words[0], `×0.75 · ${words[1]}`, words[2], `×1.25 · ${words[3]}`, words[4]] : words
  return <LimitMeter {...props} scale={scale} />
}

/** The scan sound's switch (plan §6.3: on, with an off switch). On a phone the shell's phoneTouch gives it a 44 px hit area. */
export function SoundSwitch({ on, onChange }: { on: boolean; onChange: (next: boolean) => void }) {
  return (
    <span className={s.sound}>
      <Toggle size="sm" checked={on} onChange={onChange} aria-label="Scan sound" />
      <span className={s.muted} aria-hidden>Sound</span>
    </span>
  )
}
