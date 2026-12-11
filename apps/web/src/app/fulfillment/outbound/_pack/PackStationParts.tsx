'use client'

/**
 * Outbound › Pack station — the parts the page draws (boards O15PackStation, O16SplitMeasureCustoms), kept apart from the
 * page so the markup test renders them in Node: a line's Item cell, its move control (Split), the Scan log, the Label
 * card's body, the Customs card, and the end after Pack + print label (O15bPackPrint).
 */
import type { ReactNode } from 'react'
import { Box, Minus, Plus, Printer } from 'lucide-react'
import { Card } from '@/design-system/components'
import { EndState } from '@/design-system/components/EndState'
import { Button, Tag } from '@/design-system/primitives'
import { OpensInNexus } from '../_ui/OpensInNexus'
import { SmallPhotoCell } from '../_ui/SmallPhotoCell'
import {
  CUSTOMS_HELD_WORDS, LOG_SHOWN, customsCard, labelCard, moveHeld, printLine, printWord, productWords,
  type CustomsPreflight, type PackItem,
} from './packModel'
import type { RateRead } from './packHomeModel'
import { autoNextStatus, boughtHead, nextFacts, openNextHeld, type NextRead, type PackEnd } from './autoNext'
import s from './pack.module.css'

/** Item: the 32 px photo · SKU on the title row · "Title · Variant" under it (the station's 49 px rows, board O15). */
export function ItemIdentity({ item }: { item: PackItem }) {
  return <SmallPhotoCell image={item.thumbnailUrl} sku={item.sku} words={productWords(item)} />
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

/** Scan log: what this screen counted, newest first. Nexus does not store it (the pack call takes no scan log). */
export function ScanLog({ log }: { log: readonly string[] }) {
  return (
    <Card header="Scan log" description="On this screen only: Nexus does not store it yet" headingLevel={2}>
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
  const w = labelCard(rate, readAt)
  const line = printLine(rate)
  return (
    <Card header="Label" description={w.desc} headerAction={w.price ? <span className={s.big}>{w.price}</span> : undefined} headingLevel={2}>
      <div className={s.stack}>
        <div className={s.row}>
          {w.service && <span className="nds-cell-strong">{w.service}</span>}
          {w.via && <span className={s.muted}>{w.via}</span>}
          <span className={s.grow} />
          {compare}
        </div>
        <Button variant="primary" size="lg" className={`${s.full} ${s.tall}`} heldReason={printHeld} onClick={onPrint}>
          <Printer size={16} aria-hidden /> {printWord(rate)}
        </Button>
        {/* The rate's own "No price: …" is already the service line and its why: said once. */}
        {printHeld && !(rate?.state === 'none' && printHeld.startsWith('No price')) && <span className={s.muted}>{printHeld}</span>}
        {line && <p className={s.mutedLine}>{line}</p>}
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
