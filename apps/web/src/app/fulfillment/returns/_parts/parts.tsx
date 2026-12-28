'use client'

/** Small parts that the pages, the window and the questions of Returns share. Commerce's own: nothing here stands in the design system. */
import { useState, type ReactNode } from 'react'
import { AlertTriangle, Boxes, CalendarClock, Check, Coins, CreditCard, ExternalLink, FileText, Mail, PackageMinus, PackagePlus, Printer, Scale, ShieldCheck, Truck, type LucideIcon } from 'lucide-react'
import type { Happens as HappensLine, ReturnPiece, ReturnRow } from '@nexus/shared/returns'
import { gradeName } from '@nexus/shared/returns'
import { Banner, Thumbnail } from '@/design-system/components'
import { Lightbox } from '@/design-system/patterns'
import { Button, Skeleton } from '@/design-system/primitives'
import { cash, pieceTitle, sizeWords } from '../_lib/words'
import s from './parts.module.css'

const SIGN: Record<HappensLine['icon'], LucideIcon> = {
  stock: PackagePlus, no_stock: PackageMinus, shelf: Boxes, money: Coins, card: CreditCard, mail: Mail, paper: FileText, safe: ShieldCheck, truck: Truck, label: Printer, clock: CalendarClock, claim: Scale, open: ExternalLink,
}
export const HappensSign = ({ icon, size = 14 }: { icon: HappensLine['icon']; size?: number }) => { const Icon = SIGN[icon] ?? Check; return <Icon size={size} aria-hidden /> }
/** "What happens": what a press will do, before it does it. */
export function WhatHappens({ items, title = 'What happens' }: { items: readonly HappensLine[]; title?: string }) {
  return (
    <div>
      <h3 className={s.h}>{title}</h3>
      <ul className={s.happens}>{items.map((one) => <li key={one.words}><span className={s.sign} aria-hidden><HappensSign icon={one.icon} /></span><span><b>{one.words}</b>{one.sub && <small>{one.sub}</small>}</span></li>)}</ul>
    </div>
  )
}

/** A name on one line. What does not fit ends in "…" and is told by hover and by keyboard (_shared/cut-words); how many there are is never cut. */
export const NameLine = ({ name, full, count = 1, more }: { name: string; full?: string; count?: number; /** Stands behind the name, never cut: the mark of the channel. */ more?: ReactNode }) => <span className={s.nameLine}><span className={s.cut} title={full}>{name}</span>{count > 1 && <span>× {count}</span>}{more}</span>
export const SizeTile = ({ size }: { size: string | null }) => (size ? <span className={s.size} title={`Size ${size}`}>{size}</span> : null)
/** photo · size · name · why, and what stands at the right. */
export function PieceLine({ piece, sub, right }: { piece: Pick<ReturnPiece, 'image' | 'size' | 'name' | 'colour' | 'quantity'>; sub?: ReactNode; right?: ReactNode }) {
  return (
    <div className={s.line}>
      <Thumbnail src={piece.image} alt="" size="lg" />
      <SizeTile size={piece.size} />
      <span className={s.grow}><NameLine name={pieceTitle(piece)} full={piece.name} count={piece.quantity} />{sub && <span className={s.sub}>{sub}</span>}</span>
      {right}
    </div>
  )
}
/** The pieces of a return in a box: what a question is about. */
export function PiecesBox({ row }: { row: ReturnRow }) {
  return (
    <div className={s.box}>
      {row.pieces.map((piece) => <PieceLine key={piece.id} piece={piece} sub={[row.reason.words, piece.grade && `checked: ${gradeName(piece.grade)?.toLowerCase()}`].filter(Boolean).join(' · ')} right={<span className={s.money}>{cash(piece.paid)}</span>} />)}
    </div>
  )
}

/** Small photos; a press opens them large. `add` = the tile that takes a new one. */
export function Photos({ urls, label, add, big }: { urls: readonly string[]; /** "Photo from the check". */ label: string; add?: ReactNode; big?: boolean }) {
  const [at, setAt] = useState<number | null>(null)
  return (
    <span className={s.photos}>
      {urls.map((url, i) => (
        <Button key={url} variant="quiet" className={s.photo} data-big={big || undefined} aria-label={`${label} ${i + 1} of ${urls.length}, open it large`} onClick={() => setAt(i)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt="" loading="lazy" />
        </Button>
      ))}
      {add}
      {at !== null && <Lightbox open onClose={() => setAt(null)} items={urls.map((url, i) => ({ url, alt: `${label} ${i + 1}` }))} index={Math.min(at, urls.length - 1)} onIndex={setAt} title={label} />}
    </span>
  )
}

/** A question that is read first: grey lines while it is read, a sentence and "Try again" when it could not be. */
export function Reading({ error, again, lines = 3 }: { error: string | null; again: () => void; lines?: number }) {
  if (error) return <Banner tone="danger" title="This could not be read" action={<Button size="sm" onClick={again}>Try again</Button>}>{error}</Banner>
  return <div className={s.reading} aria-busy="true" aria-label="Reading">{Array.from({ length: lines }, (_, i) => <Skeleton key={i} height={i === 0 ? 72 : 48} radius={12} />)}</div>
}
/** The quiet words left of the buttons of a question. */
export const FootWords = ({ warn, children }: { warn?: boolean; children: ReactNode }) => <span className={s.foot}>{warn && <AlertTriangle size={13} aria-hidden />}{children}</span>
/** 1 · what to do · the button. */
export function Step({ n, title, sub, action }: { n: ReactNode; title: ReactNode; sub?: ReactNode; action?: ReactNode }) {
  return <li><span className={s.num}>{n}</span><span><span className={s.name}>{title}</span>{sub && <span className={s.sub}>{sub}</span>}</span>{action ?? <span />}</li>
}
export const pieceSub = (piece: ReturnPiece): string => [`${piece.quantity} ${piece.quantity === 1 ? 'piece' : 'pieces'}`, piece.sku].join(' · ')
export { sizeWords }
export { s as partStyles }
