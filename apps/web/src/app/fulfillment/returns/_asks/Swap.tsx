'use client'

/** Another size: one piece is kept now, the new parcel leaves when the person says, and nobody pays anything. */
import { useState } from 'react'
import { Repeat2 } from 'lucide-react'
import { SWAP_LEAVES, type SwapLeaves, type SwapQuestion } from '@nexus/shared/returns'
import { Banner, Field, useNarrow } from '@/design-system/components'
import { Button, SegmentedControl } from '@/design-system/primitives'
import { useCommandKey } from '@/lib/command-key'
import { deskOf, press, read } from '../_lib/api'
import { useTold } from '../_lib/useTold'
import { buyerOf, cash, firstName, pieceTitle, quoted, saysOf } from '../_lib/words'
import { FootWords, partStyles as s, PieceLine, Reading, WhatHappens } from '../_parts/parts'
import { SizePick } from '../_parts/SizePick'
import { changedReturn } from '../_window/useReturn'
import { SteadyWords } from '../../../_shared/steady-words/SteadyWords'
import { AboutLine, AskWindow, Problem, usePress, useQuestion, WAIT, type AskProps } from './ask'

export function Swap({ row, onClose }: AskProps) {
  const told = useTold()
  const narrow = useNarrow()
  const key = useCommandKey()
  const { busy, run } = usePress()
  const [ask, setAsk] = useState<{ itemId?: string; toProductId?: string; leaves?: SwapLeaves }>({})
  const [problem, setProblem] = useState<string | null>(null)
  const query = new URLSearchParams(Object.entries(ask).filter((e): e is [string, string] => !!e[1])).toString()
  const { data, error, reading, again } = useQuestion<SwapQuestion>(query, () => read<SwapQuestion>(`${deskOf(row.id, '/swap')}${query ? `?${query}` : ''}`))
  const about = <AboutLine row={row} words={[row.buyer, row.order && `order ${row.order.number}`].filter(Boolean).join(' · ')} />
  if (!data) return <AskWindow title="Swap the size" about={about} size="xl" busy={false} onClose={onClose}><Reading error={error} again={again} /></AskWindow>
  const from = data.piece.size ?? 'the old one', to = data.picked?.size ?? null
  const swap = () => run(async () => {
    setProblem(null)
    const answer = await press<{ words: string }>(deskOf(row.id, '/swap'), { itemId: data.piece.id, toProductId: data.picked!.productId, leaves: data.leaves, ...(data.labelCents ? { labelCents: data.labelCents } : {}) }, key)
    changedReturn(row.id, row.order?.id)
    if (!answer.data) { setProblem(answer.error); again(); return }
    told.done(`Size ${to} for ${firstName(row)}. ${answer.data.words}`, async () => (await press(deskOf(row.id, '/swap/stop'))).error)
    onClose()
  })
  const { en, own } = saysOf(row)
  const offer = row.channel === 'EBAY'
  const names: Record<SwapLeaves, string> = { NOW: SWAP_LEAVES.NOW, POSTED: `When ${from} is posted`, HERE: `When ${from} is here` }
  return (
    <AskWindow
      title={to ? `Swap ${from} for ${to}?` : `Swap ${from} for which size?`} about={about} size="xl" busy={busy} onClose={onClose} foot={<FootWords>{offer ? 'eBay has no swap: agree it with the buyer in the chat first.' : data.price}</FootWords>}
      main={<Button variant="primary" heldReason={busy ? WAIT : data.held ?? (reading ? 'Reading the sizes…' : to ? null : 'Pick the new size.')} onClick={() => void swap()}><Repeat2 size={14} aria-hidden /> <SteadyWords now={busy ? 'Keeping it…' : to ? `Swap to ${to}` : 'Swap'} all={['Swap', `Swap to ${to ?? ''}`, 'Keeping it…']} /></Button>}
    >
      <div className={s.askTwo}>
        <div className={s.ask}>
          {(problem || error) && <Problem title={problem ? 'The size was not swapped' : 'The sizes could not be read'} action={problem ? undefined : <Button size="sm" onClick={again}>Try again</Button>}>{problem ?? error}</Problem>}
          {row.pieces.length > 1 && <Field label="Which one"><SegmentedControl ariaLabel="Which one" wrap touch={narrow} value={data.piece.id} onChange={(itemId) => setAsk({ itemId, leaves: ask.leaves })} options={row.pieces.map((p) => ({ value: p.id, label: [pieceTitle(p), p.size].filter(Boolean).join(' ') }))} /></Field>}
          <div className={s.box}>
            <PieceLine piece={data.piece} sub={row.reason.words} right={<span className={s.money}>{cash(data.piece.paid)}</span>} />
            <div className={s.sizes}>{data.sizes ? <SizePick sizes={data.sizes} picked={data.picked?.productId ?? null} onPick={(cell) => setAsk({ ...ask, toProductId: cell.productId })} /> : <p className={s.note}>This product has no other sizes in Nexus.</p>}</div>
          </div>
          {data.picked && data.held && <Banner tone="warning" title="Not now">{data.held}</Banner>}
          <Field label={`When does ${to ?? 'the new size'} leave?`}><SegmentedControl ariaLabel="When does the new size leave" touch={narrow} wrap={narrow} value={data.leaves} onChange={(leaves) => setAsk({ ...ask, toProductId: ask.toProductId ?? data.picked?.productId, leaves: leaves as SwapLeaves })} options={(['NOW', 'POSTED', 'HERE'] as const).map((id) => ({ value: id, label: names[id] }))} /></Field>
          {own && <p className={s.note}>{quoted(own)}.{en && ` In English: ${en}`}</p>}
        </div>
        {data.happens.length > 0 ? <WhatHappens items={data.happens} /> : <p className={s.note}>Pick the size that {buyerOf(row)} wants. Then you read here what happens.</p>}
      </div>
    </AskWindow>
  )
}
