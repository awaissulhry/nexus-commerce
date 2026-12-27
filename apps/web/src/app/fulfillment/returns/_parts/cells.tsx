'use client'

/**
 * The cells of a return: the same in To do, All returns, the phone cards, the station and the windows. The goods and the money are two
 * facts, each with a sign, words and a second line; never colour alone.
 */
import type { ReactNode } from 'react'
import { AlertTriangle, Camera, Clock, Coins, Home, Lock, PackageCheck, PackageOpen, PackageSearch, PackageX, Repeat2, ShieldQuestion, Truck, User, Wrench, type LucideIcon } from 'lucide-react'
import { STEPS, type ReturnFact, type ReturnRow } from '@nexus/shared/returns'
import { IdentityCell } from '@/design-system/grid'
import { Pill } from '@/design-system/primitives'
import { ChannelMark } from '../../../messages/_parts/ChannelMark'
import { photosOf, pieceName, quoted, saysOf, SHORT_REASONS, shortDay, sizeWords } from '../_lib/words'
import s from './cells.module.css'

export function StepPill({ row }: { row: Pick<ReturnRow, 'step' | 'money'> }) {
  if (row.step === 'amazon') return <span className={s.line} title="Amazon packs, checks and pays. We only read it."><Lock size={12} aria-hidden /> Amazon</span>
  const swapped = row.step === 'done' && row.money.code === 'swapped'
  return <Pill tone={STEPS[row.step].tone} dot size="sm">{swapped ? 'Swapped' : STEPS[row.step].name}</Pill>
}

/** The first piece, and how many more there are. A parcel without a paper has no product yet. */
export function ProductCell({ row }: { row: ReturnRow }) {
  const piece = row.pieces[0]
  if (!piece) return <IdentityCell image={null} title={<span className={s.strong}>Not known yet</span>} sub={<span className={s.cut}>no product in this return</span>} />
  const more = row.pieces.length - 1
  const rest = [piece.colour, more > 0 ? `+${more} more ${more === 1 ? 'item' : 'items'}` : piece.sku].filter(Boolean).join(' · ')
  return (
    <IdentityCell
      image={piece.image}
      title={<span className={s.cut} title={[piece.name, piece.colour].filter(Boolean).join(', ')}>{pieceName(piece)}</span>}
      sub={<span className={s.line}>{sizeWords(piece) && <b className={s.strong}>{sizeWords(piece)}</b>}<span className={s.cut} title={rest}>{rest}</span></span>}
    />
  )
}
const Channel = ({ row, children }: { row: ReturnRow; children?: ReactNode }) => <span className={s.line}>{row.channel !== 'UNKNOWN' && <ChannelMark channel={row.channel} market={row.market} />}{children}</span>
export function OrderCell({ row }: { row: ReturnRow }) {
  return <IdentityCell noImage title={<span className={`${s.cut} ${s.strong}`} title={row.order?.number}>{row.order?.number ?? 'No order yet'}</span>} sub={<Channel row={row}><span className={s.cut} title={row.buyer ?? undefined}>{row.buyer ?? 'Not known'}</span></Channel>} />
}
export function NumberCell({ row, now }: { row: ReturnRow; now: Date }) {
  return <IdentityCell noImage title={<span className={`${s.cut} ${s.strong}`} title={row.number}>{row.number}</span>} sub={<Channel row={row}><span className={s.cut}>{shortDay(row.askedAt, now)}</span></Channel>} />
}
export function BuyerCell({ row }: { row: ReturnRow }) {
  return <IdentityCell noImage title={<span className={s.cut} title={row.buyer ?? undefined}>{row.buyer ?? 'Not known'}</span>} sub={<span className={s.cut} title={row.order?.number}>{row.order?.number ?? 'no order yet'}</span>} />
}
/**
 * The widths of the goods, the money and the clock in a list. A state, a sum and a day are never cut, so they take the room first (a big
 * `flex` up to `maxWidth`); the names and the words of the buyer get what is left. The smallest widths together fit a 1280 px window.
 */
export const FACT_WIDTH = { goods: { flex: 8, minWidth: 160, maxWidth: 206 }, money: { flex: 8, minWidth: 152, maxWidth: 206 }, clock: { flex: 8, minWidth: 226, maxWidth: 240 } } as const

/** Our word for the reason (a shorter one in a narrow column: it is what a person reads first), the buyer's words in English, and under it their own. */
export function WhyCell({ row }: { row: ReturnRow }) {
  const { en, own } = saysOf(row)
  const photos = photosOf(row).length
  return (
    <span className={s.whyBox}><IdentityCell
      noImage
      title={<span className={s.cut} title={[row.reason.words, en].filter(Boolean).join(': ')}><b className={`${s.strong} ${s.wide}`}>{row.reason.words}</b><b className={`${s.strong} ${s.small}`}>{SHORT_REASONS[row.reason.id] ?? row.reason.words}</b>{en && <span className={s.plain}> · {en}</span>}</span>}
      sub={<span className={s.said}>{photos > 0 && <span className={s.photos} title={`${photos} ${photos === 1 ? 'photo' : 'photos'}`}><Camera size={12} aria-hidden />{photos}</span>}<span className={s.cut} title={own ?? undefined}>{own ? quoted(own) : 'no words'}</span></span>}
    /></span>
  )
}

const GOODS: Record<string, LucideIcon> = {
  with_buyer: User, stays: User, kept: User, label: Truck, on_the_way: Truck, lost: PackageX, not_seen: PackageSearch, whose: PackageSearch, here: PackageOpen, odd: PackageX, written_off: PackageX, scrap: PackageX,
  refurbish: Wrench, quarantine: PackageOpen, at_amazon: Home,
}
const MONEY: Record<string, LucideIcon> = { unknown: ShieldQuestion, no_order: ShieldQuestion, failed: AlertTriangle, not_proven: AlertTriangle, swapped: Repeat2, swap_kept: Repeat2, swap_asks: ShieldQuestion }

export function FactCell({ fact, Icon }: { fact: ReturnFact; Icon: LucideIcon }) {
  return (
    <span className={s.factBox}>
      <IdentityCell
        noImage
        leading={<span className={s.glyph} data-tone={fact.tone}><Icon size={14} aria-hidden /></span>}
        title={<span className={`${s.cut} ${s.fact}`} data-tone={fact.tone} title={fact.words}>{fact.words}</span>}
        sub={fact.sub && <span className={s.cut} title={fact.sub}>{fact.sub}</span>}
      />
    </span>
  )
}
export const GoodsCell = ({ row }: { row: ReturnRow }) => <FactCell fact={row.goods} Icon={GOODS[row.goods.code] ?? PackageCheck} />
export const MoneyCell = ({ row }: { row: ReturnRow }) => <FactCell fact={row.money} Icon={MONEY[row.money.code] ?? Coins} />

const upper = (words: string) => words.charAt(0).toUpperCase() + words.slice(1)
const lower = (words: string) => words.replace(/^(Today|Tomorrow|Yesterday)/, (w) => w.toLowerCase())
/** `within`: inside a sentence ("Pay by tomorrow 01:35"). */
export function DueWords({ row, within }: { row: Pick<ReturnRow, 'clock'>; within?: boolean }) {
  const clock = row.clock
  if (!clock) return <span className={s.none}>No clock</span>
  return <span className={s.due} data-tone={clock.tone} title={clock.rule}>{clock.tone !== 'neutral' && <Clock size={13} aria-hidden />}<b>{within ? `${clock.about ? 'about ' : ''}${lower(clock.words)}` : upper(clock.words)}</b></span>
}
export function ClockCell({ row }: { row: ReturnRow }) {
  const clock = row.clock
  if (!clock) return <IdentityCell noImage title={<span className={s.none}>{row.order ? 'No clock now' : 'Not known'}</span>} sub={<span className={s.cut}>{row.order ? row.step === 'way' ? 'it starts when the parcel is here' : 'nothing ends' : 'find the order: it can be urgent'}</span>} />
  return (
    <IdentityCell
      noImage
      title={<span className={s.due} data-tone={clock.tone} title={clock.rule}>{clock.tone !== 'neutral' && <Clock size={13} aria-hidden />}<b>{upper(clock.words)}</b><span className={s.left} title={clock.left}>{clock.left}</span></span>}
      sub={<span className={s.cut} title={clock.then}>{clock.then}</span>}
    />
  )
}
