'use client'

/** The cells of an order, the same in "Needs you", "All orders", the phone cards, the window and Today. */
import type { ReactNode } from 'react'
import { AlertTriangle, Clock, FileText, Lock, MailWarning, MapPin, MessageSquare, PackageX, PauseCircle, Ruler, ShieldAlert, Tag as TagIcon, Unlink, XCircle, type LucideIcon } from 'lucide-react'
import { NEED_CHIPS, type Need, type NeedKind } from '@nexus/shared/order-needs'
import { ORDER_PAYMENT_WORDS, type AllOrdersRow, type OrderRow } from '@nexus/shared/orders'
import { IdentityCell } from '@/design-system/grid'
import { Pill, Tag } from '@/design-system/primitives'
import { ChannelMark } from '../../messages/_parts/ChannelMark'
import { boughtWords, dueOf, otherLines, pieceWords, placeWords, productWords, profitOf, shipsWords, totalWords } from '../_lib/words'
import s from './cells.module.css'

/** "Prime", "Pay on delivery": what a person must see before they pack. Never cut. */
const marksOf = (row: Pick<OrderRow, 'prime' | 'payment' | 'state'>): string => [row.prime && 'Prime', row.payment && row.state !== 'NOT_PAID' && ORDER_PAYMENT_WORDS[row.payment]].filter(Boolean).join(' · ')
const Marks = ({ row }: { row: Pick<OrderRow, 'prime' | 'payment' | 'state'> }) => { const words = marksOf(row); return words ? <b className={`${s.strong} ${s.keep}`}>{words}</b> : null }

export const StatePill = ({ row }: { row: Pick<OrderRow, 'stateWords' | 'stateTone'> }) => <Pill tone={row.stateTone} dot size="sm">{row.stateWords}</Pill>

const GLYPH: Record<NeedKind, LucideIcon> = {
  AMAZON_STILL_SHIPS: PackageX, NO_STOCK: PackageX, NO_PRODUCT: Unlink, BUYER_WROTE: MessageSquare, NOT_SENT: MailWarning, WANTS_SIZE: Ruler, TWO_SIZES: Ruler, SIZE_ASKED: Ruler, CHANGE_NOT_SURE: Ruler, BUYER_CANCELS: XCircle, CANCEL_NOT_SURE: XCircle, CANCEL_ASKED: XCircle, CANCELLED_BUT_SHIPPED: AlertTriangle,
  RISKY_BUYER: ShieldAlert, BLOCKED_BUYER: ShieldAlert, OLD_MARK: ShieldAlert, ON_HOLD: PauseCircle, HELD_UNTIL: PauseCircle, PUT_ASIDE: PauseCircle, TAX_CODE: FileText, ADDRESS: MapPin, ADDRESS_ASKED: MapPin, LABEL_PROBLEM: TagIcon, CUSTOMS: AlertTriangle,
}
/** The sign of a reason. A buyer who wrote is blue until its clock is red: it is a question, not a fault. */
export function NeedSign({ need }: { need: Pick<Need, 'kind' | 'tone'> }) {
  const Icon = GLYPH[need.kind]
  const tone = need.kind === 'BUYER_WROTE' && need.tone !== 'danger' ? 'info' : need.tone
  return <span className={s.glyph} data-tone={tone}><Icon size={16} aria-hidden /></span>
}
/** The reason: a sign in the reason's colour, the words, and what stands behind it. Never colour alone. */
export function WhyCell({ row }: { row: OrderRow }) {
  const need = row.need
  if (!need) return null
  const more = row.also.length
  return (
    <IdentityCell
      noImage leading={<NeedSign need={need} />}
      title={<span className={`${s.cut} ${s.strong}`} title={need.title}>{need.title}</span>}
      sub={<span className={s.line}><span className={s.cut} title={need.short}>{need.short}</span><Marks row={row} />{more > 0 && <span className={`nds-cell-muted ${s.keep}`} title="Open the order to see every reason">+{more}</span>}</span>}
    />
  )
}

/** `marks`: only where no other cell of the row carries them. */
export function OrderCell({ row, now, marks }: { row: OrderRow; now: Date; marks?: boolean }) {
  return <IdentityCell noImage title={<span className={`${s.strong} ${s.cut}`} title={row.number}>{row.number}</span>} sub={<span className={s.line}><ChannelMark channel={row.channel} market={row.market} /><span className={s.keep}>{boughtWords(row.boughtAt, now)}</span>{marks && <Marks row={row} />}</span>} />
}
/** What an order that is to ship waits for: "Another size", with the whole reason behind it. "To ship" alone, beside a grey "Print label", said nothing. */
export function WaitWords({ row, whole }: { row: OrderRow; whole?: boolean }) {
  const need = row.state === 'TO_SHIP' ? row.need : null
  return need ? <span className={`${s.due} ${whole ? s.wrap : s.keep}`} data-tone={need.tone} title={`${need.title}. ${need.short}`}>{whole ? need.title : NEED_CHIPS.find((one) => one.id === need.chip)?.label ?? need.title}</span> : null
}
export const StateCell = ({ row }: { row: OrderRow }) => {
  const waits = row.state === 'TO_SHIP' && !!row.need
  return <IdentityCell noImage title={<StatePill row={row} />} sub={waits || marksOf(row) ? <span className={s.line}><WaitWords row={row} /><Marks row={row} /></span> : undefined} />
}

export function ProductCell({ row }: { row: OrderRow }) {
  const line = row.lines[0]
  const more = row.lines.length + row.moreLines - 1
  return (
    <IdentityCell
      image={line?.image ?? null}
      title={<span className={s.cut} title={productWords(line)}>{productWords(line)}</span>}
      sub={line && <span className={s.line}><b className={`${s.strong} ${s.keep}`}>{pieceWords(line)}</b>{more > 0 && <b className={s.keep} title={otherLines(row)}>+{more} more</b>}<span className={s.cut} title={line.sku}>{line.sku}</span></span>}
    />
  )
}

/** `total`: the sum stands here where the list has no room for a column of it. */
export function BuyerCell({ row, total }: { row: OrderRow; total?: boolean }) {
  const place = placeWords(row)
  return <IdentityCell noImage title={<span className={s.cut} title={row.buyer ?? undefined}>{row.buyer ?? 'Not known'}</span>} sub={(place || total) && <span className={s.line}>{total && <b className={`${s.strong} ${s.keep}`}>{totalWords(row)}</b>}<span className={s.cut} title={place}>{place}</span></span>} />
}

export function DueWords({ row, now }: { row: OrderRow; now: Date }) {
  const due = dueOf(row, now)
  if (!due) return <span className="nds-cell-muted">—</span>
  return <span className={s.due} data-tone={due.tone}>{due.late ? <AlertTriangle size={13} aria-hidden /> : due.tone !== 'neutral' && <Clock size={13} aria-hidden />}{due.words}</span>
}
export const DueLines = ({ row, now }: { row: OrderRow; now: Date }) => <IdentityCell noImage title={<DueWords row={row} now={now} />} sub={dueOf(row, now)?.left ?? undefined} />

export function Profit({ row, words }: { row: Pick<OrderRow, 'money'>; words?: boolean }): ReactNode {
  const profit = profitOf(row.money)
  if (!profit) return words ? null : <span className="nds-cell-muted" title="Ask an owner for the right to see money">Hidden for you</span>
  return <span className={profit.minus ? s.minus : undefined} title={profit.why ?? undefined}>{words ? 'Profit ' : ''}{words && profit.words === 'Not known' ? 'not known' : profit.words}</span>
}
export const MoneyLines = ({ row }: { row: OrderRow }) => <span className={s.sums}><span className={s.num}>{totalWords(row)}</span><span className={s.under}><Profit row={row} words /></span></span>

export function ShipsCell({ row }: { row: AllOrdersRow }) {
  if (row.ships === 'AMAZON') return <span className={s.line} title="Amazon packs and ships it. Nobody can hold or change it here."><Lock size={12} aria-hidden /> Amazon</span>
  return <span className={s.cut} title={shipsWords(row)}>{shipsWords(row)}</span>
}

export const TagsCell = ({ tags }: { tags: ReadonlyArray<{ id?: string; name: string }> }) => (
  <span className={s.tags} title={tags.map((t) => t.name).join(', ') || undefined}>
    {tags.length ? tags.slice(0, 1).map((t) => <Tag key={t.id ?? t.name} tone="neutral" truncate className={s.tag}>{t.name}</Tag>) : <span className="nds-cell-muted">—</span>}
    {tags.length > 1 && <span className={`nds-cell-muted ${s.keep}`}>+{tags.length - 1}</span>}
  </span>
)
