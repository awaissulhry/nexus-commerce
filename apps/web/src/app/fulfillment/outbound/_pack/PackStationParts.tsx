'use client'

/**
 * Outbound › Pack station — the parts the page draws (boards O15PackStation, O16SplitMeasureCustoms), kept apart from the
 * page so the markup test renders them in Node: a line's Item cell, its move control (Split), the Scan log, the Label
 * card's body and the Customs card.
 */
import type { ReactNode } from 'react'
import { Minus, Plus, Printer } from 'lucide-react'
import { Card } from '@/design-system/components'
import { IdentityCell, SkuTag } from '@/design-system/grid'
import { Button, Tag } from '@/design-system/primitives'
import { OpensInNexus } from '../_ui/OpensInNexus'
import {
  CUSTOMS_HELD_WORDS, LOG_SHOWN, customsCard, labelCard, moveHeld, printLine, printWord, productWords,
  type CustomsPreflight, type PackItem,
} from './packModel'
import type { RateRead } from './packHomeModel'
import s from './pack.module.css'

/** Item: photo · SKU on the title row · "Title · Variant" under it. */
export function ItemIdentity({ item }: { item: PackItem }) {
  const words = productWords(item)
  return <IdentityCell image={item.thumbnailUrl ?? null} title={<SkuTag>{item.sku}</SkuTag>} sub={words ? <span title={words}>{words}</span> : undefined} />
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
    <Card header="Label" description={w.desc} headerAction={<span className={s.big}>{w.price}</span>} headingLevel={2}>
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
        {printHeld && <span className={s.muted}>{printHeld}</span>}
        {line && <p className={s.mutedLine}>{line}</p>}
        <Button className={s.full} heldReason={packHeld} onClick={onPack}>Mark packed only</Button>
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
