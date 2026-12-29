'use client'

/**
 * A scan that is not one return: several fit, only an order fits, or nobody knows it. And a parcel without a paper that waits for its
 * order. Every way ends in a return, so nothing that lies on the table is lost.
 */
import { useState } from 'react'
import { PackageSearch } from 'lucide-react'
import type { FindAnswer, ReturnRow } from '@nexus/shared/returns'
import { Banner, Field, Thumbnail } from '@/design-system/components'
import { Button, Input } from '@/design-system/primitives'
import { useCommandKey } from '@/lib/command-key'
import { ChannelMark } from '../../../messages/_parts/ChannelMark'
import { OrderChoices } from '../_asks/Find'
import { usePress, WAIT } from '../_asks/ask'
import { DESK, press } from '../_lib/api'
import { useReturns } from '../_shell/ReturnsShell'
import { useTold } from '../_lib/useTold'
import { buyerOf, pieceName } from '../_lib/words'
import { StepPill } from '../_parts/cells'
import { changedReturn } from '../_window/useReturn'
import s from './scan.module.css'

export function UnknownParcel({ answer, row, touch, onOpen, onWindow, onClose }: { answer?: FindAnswer; row?: ReturnRow; touch: boolean; onOpen: (returnId: string) => void; onWindow: (returnId: string) => void; onClose: () => void }) {
  return row ? <Whose row={row} touch={touch} onOpen={onOpen} onClose={onClose} /> : answer ? <Found answer={answer} touch={touch} onOpen={onOpen} onWindow={onWindow} onClose={onClose} /> : null
}

/** The parcel stands in the list already: whose is it? */
function Whose({ row, touch, onOpen, onClose }: { row: ReturnRow; touch: boolean; onOpen: (returnId: string) => void; onClose: () => void }) {
  const piece = row.pieces[0]
  return (
    <div className={s.two}>
      <section className={s.col} aria-label="A parcel without a paper">
        <div className={s.head}>A parcel without a paper</div>
        <div className={s.body}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <div className={s.photo}>{piece?.image || piece?.photos[0] ? <img src={piece.photos[0] ?? piece.image!} alt={piece.name} /> : <PackageSearch size={48} aria-hidden />}{piece?.size && <span className={s.sizeBig}>{piece.size}</span>}</div>
          <div className={s.what}><h2 className={s.title}>{piece ? pieceName(piece) : 'Not known yet'}</h2><span className={s.sub}>{[row.number, row.goods.sub].filter(Boolean).join(' · ')}</span></div>
          {piece?.note && <div className={s.said}>{piece.note}</div>}
          <div className={s.push}><Button size="sm" touch={touch} onClick={onClose}>Nobody fits: leave it set aside</Button></div>
        </div>
      </section>
      <section className={s.col} aria-label="Whose is it?"><div className={s.head}>Whose is it?</div><div className={s.body}><OrderChoices returnId={row.id} touch={touch} onPicked={onOpen} /></div></section>
    </div>
  )
}

function Found({ answer, touch, onOpen, onWindow, onClose }: { answer: FindAnswer; touch: boolean; onOpen: (returnId: string) => void; onWindow: (returnId: string) => void; onClose: () => void }) {
  const { acts } = useReturns()
  const told = useTold()
  const key = useCommandKey()
  const { busy, run } = usePress()
  const [words, setWords] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const { product } = answer
  const aside = () => run(async () => {
    const made = await press<{ id: string; number: string }>(`${DESK}/parcel`, { ...(product ? { productId: product.id } : { words: words.trim() }), note: `Scanned: ${answer.code}` }, key)
    if (!made.data) { setProblem(made.error); return }
    changedReturn(null)
    told.done(`${made.data.number} is noted. Write the number on the parcel.`)
    onOpen(made.data.id)
  })
  return (
    <div className={s.two}>
      <section className={s.col} aria-label="What fits">
        <div className={s.head}>{answer.code}</div>
        <div className={s.body}>
          <span className={s.sub}>{answer.words}</span>
          <div className={s.found}>
            {answer.returns.map((row) => {
              const piece = row.pieces[0], over = row.step === 'done' || row.step === 'amazon'
              return <div key={row.id} className={s.hit}><Thumbnail src={piece?.image ?? null} alt="" size="lg" /><span><b>{buyerOf(row)}</b> <ChannelMark channel={row.channel} market={row.market} /> <StepPill row={row} /><span className={s.sub}>{[row.number, row.order && `order ${row.order.number}`, piece && pieceName(piece), piece?.size].filter(Boolean).join(' · ')}</span></span>{over ? <Button size="sm" touch={touch} onClick={() => onWindow(row.id)}>Open the return</Button> : <Button size="sm" touch={touch} variant="primary" onClick={() => onOpen(row.id)}>It is this one</Button>}</div>
            })}
            {answer.orders.map((order) => <div key={order.id} className={s.hit}><Thumbnail src={order.image} alt="" size="lg" /><span><b>{order.number}</b> <ChannelMark channel={order.channel} /><span className={s.sub}>{[order.buyer, order.city, order.words].filter(Boolean).join(' · ')}</span></span><Button size="sm" touch={touch} heldReason={order.held} onClick={() => acts.make(order.id)}>Make its return</Button></div>)}
          </div>
          <div className={s.push}><Button size="sm" touch={touch} onClick={onClose}>Scan another one</Button></div>
        </div>
      </section>
      <section className={s.col} aria-label="Nobody fits?">
        <div className={s.head}>Nobody fits?</div>
        <div className={s.body}>
          {problem && <Banner tone="danger" title="It was not noted">{problem}</Banner>}
          <span className={s.sub}>Set the parcel aside with a number of its own. It stays in “Needs a look” until you know the order.</span>
          {!product && <Field label="What is in it"><Input value={words} maxLength={80} placeholder="Black jacket, XL, no label" onChange={(e) => setWords(e.target.value)} /></Field>}
          <Button touch={touch} heldReason={busy ? WAIT : product || words.trim() ? null : 'Write what is in it first.'} onClick={() => void aside()}>Set it aside{product ? `: ${[product.name.split(',')[0], product.size].filter(Boolean).join(' ')}` : ''}</Button>
        </div>
      </section>
    </div>
  )
}
