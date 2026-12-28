'use client'

/** Left: what must be in the parcel, big enough to see from the table. Three buttons for a parcel that is not right. */
import { useState } from 'react'
import { CheckCircle2, ImageOff } from 'lucide-react'
import type { OddId, ReturnRow, StationView } from '@nexus/shared/returns'
import { Button, Tag } from '@/design-system/primitives'
import { ChannelMark } from '../../../messages/_parts/ChannelMark'
import { pieceName, plural, quoted, saysOf } from '../_lib/words'
import { DueWords } from '../_parts/cells'
import type { Unit } from './stationModel'
import s from './scan.module.css'

const WRONG: readonly OddId[] = ['NOT_OURS', 'OTHER_SIZE', 'OTHER_PRODUCT', 'NOTHING']
export function ItemSide({ row, unit, seen, odd, touch, held, notes, swap, onOdd, onOpen }: { row: ReturnRow; unit: Unit; seen: boolean; odd: OddId | null; touch: boolean; held: string | null; notes: readonly string[]; /** Another size goes to this buyer, or was asked for. */ swap: StationView['swap']; onOdd: (odd: OddId | null) => void; onOpen: () => void }) {
  const piece = row.pieces.find((p) => p.id === unit.itemId) ?? row.pieces[0]
  // An address that gives no picture is the same as no photo: the browser's broken sign says nothing.
  const [gone, setGone] = useState<string | null>(null)
  const { en, own } = saysOf(row)
  const others = row.pieces.length - 1
  const wrong = !!odd && WRONG.includes(odd)
  const toggle = (id: OddId, on: boolean, long: string, short: string) => <Button size="sm" touch={touch} active={on} aria-pressed={on} aria-label={long} heldReason={held} onClick={() => onOdd(on ? null : id)}>{touch ? short : long}</Button>
  return (
    <>
      <div className={s.head}><span className={s.headWords}>This must be in the parcel</span>{seen && <Tag tone="success"><CheckCircle2 size={12} aria-hidden /> Right item</Tag>}</div>
      <div className={s.body}>
        <div className={s.photo}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {piece.image && piece.image !== gone ? <img src={piece.image} onError={() => setGone(piece.image)} alt={[piece.name, piece.colour].filter(Boolean).join(', ')} /> : <span className={s.noPhoto}><ImageOff size={20} aria-hidden />{touch ? 'No photo' : 'No photo of this product'}</span>}
          {piece.colour && <span className={s.colour}><Tag tone="neutral">{piece.colour}</Tag></span>}
          {piece.size && <span className={s.sizeBig} data-long={piece.size.length > 3 || undefined} aria-label={`Size ${piece.size}`}>{piece.size}</span>}
        </div>
        <div className={s.what}>
          <h2 className={s.title} title={piece.name}>{pieceName(piece)}</h2>
          <span className={s.sub}>{[piece.colour, plural(unit.count, 'piece'), others > 0 && `and ${plural(others, 'more item', 'more items')}`].filter(Boolean).join(' · ')}</span>
          <span className={s.mono}>{[piece.sku, piece.ean].filter(Boolean).join(' · ')}</span>
        </div>
        <div className={s.line}><ChannelMark channel={row.channel} market={row.market} /><span>{row.buyer ?? 'Not known'}</span><span className={s.hideOnPhone}>·</span><span className={s.hideOnPhone}><Button variant="link" inline onClick={onOpen}>{row.number}</Button></span>{row.clock && <><span className={s.hideOnPhone}>·</span><DueWords row={row} /></>}</div>
        {swap && <div className={s.said} data-swap=""><b>{swap.title}</b><span>{swap.words} <Button variant="link" inline onClick={onOpen}>Open the return</Button></span></div>}
        <div className={s.said}><span><b>{row.reason.words}.</b>{en && ` ${en}`}</span>{own && <span className={s.sub}>{quoted(own)}</span>}</div>
        {notes.length > 0 && <div className={s.said} data-team=""><b>Note of the team</b>{notes.map((note, i) => <span key={i}>{note}</span>)}</div>}
        <div className={`${s.odd} ${s.push}`} role="group" aria-label="It is not right">
          {toggle('NOT_OURS', wrong, 'Wrong item', 'Wrong')}{toggle('PART_MISSING', odd === 'PART_MISSING', 'Part missing', 'Missing')}{toggle('EXTRA', odd === 'EXTRA', 'Extra item', 'Extra')}
        </div>
      </div>
    </>
  )
}
