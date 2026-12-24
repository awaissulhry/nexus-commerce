'use client'

/**
 * "Change size" without a chat that asks for it: press a size that is here, see what happens to the order and its papers, send it.
 * The stock, the pick list and the label follow (the server moves them in one step). One size table per product.
 */
import { useState } from 'react'
import { ExternalLink } from 'lucide-react'
import type { OrderWindowData } from '@nexus/shared/orders'
import { Banner, Modal } from '@/design-system/components'
import { SelectableCardGroup } from '@/design-system/components/SelectableCard'
import { Button, Checkbox, RadioCard } from '@/design-system/primitives'
import { changeSize, type SizeAnswer } from './acts'
import s from './windows.module.css'

export function SizeWindow({ order, start, onClose, onDone, onWrite }: {
  order: OrderWindowData
  /** The size a buyer asked for: picked already. */
  start?: string | null
  onClose: () => void
  onDone: (answer: SizeAnswer, size: string) => void
  /** To the chat: ask the buyer first. */
  onWrite: () => void
}) {
  const change = order.sizeChange
  const lines = change.lines.filter((line) => line.size && order.sizes.some((table) => table.cells.some((cell) => cell.productId === line.productId)))
  const [lineId, setLineId] = useState(lines[0]?.lineId ?? null)
  const line = lines.find((one) => one.lineId === lineId) ?? null
  const table = order.sizes.find((one) => one.cells.some((cell) => cell.productId === line?.productId))
  const free = (cell: { productId: string; here: number }) => (cell.productId === line?.productId ? 'This is the size of now' : cell.here <= 0 ? 'None is here' : null)
  const [productId, setProductId] = useState<string | null>(() => table?.cells.find((cell) => cell.size === start && cell.here > 0 && cell.productId !== line?.productId)?.productId ?? null)
  const [way, setWay] = useState(change.ways[0]?.id ?? null)
  const [out, setOut] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<{ words: string; link: { words: string; url: string } | null } | null>(null)
  const size = table?.cells.find((cell) => cell.productId === productId)?.size ?? null
  const named = (id: string) => order.lines.find((one) => one.id === id)
  const held = busy ? 'One moment…' : line?.held ?? (!productId || !size ? 'Press a size first' : change.picked && !out ? `Say first that size ${line?.size} is out of the parcel` : null)
  const press = async () => {
    if (!line || !productId || !size || busy) return
    setBusy(true); setProblem(null)
    const answer = await changeSize(order.row.id, { lineId: line.lineId, toProductId: productId, fromProductId: line.productId, way, ...(out ? { tookOut: true } : {}) })
    setBusy(false)
    if (answer.data) { onDone(answer.data, size); return }
    const link = answer.body?.link as { words?: string; url?: string } | undefined
    setProblem({ words: answer.error, link: link?.url && link.words ? { words: link.words, url: link.url } : null })
  }
  return (
    <Modal
      open onClose={() => { if (!busy) onClose() }} size="md" sheet title={line ? `Send another size than ${line.size}` : 'Change size'} subtitle={`${order.row.number}${order.row.buyer ? ` · ${order.row.buyer}` : ''}`}
      footer={<><Button onClick={onClose}>Close</Button><Button variant="primary" heldReason={change.held ?? held} onClick={() => void press()}>{busy ? 'One moment…' : size ? `Send ${size}` : 'Send'}</Button></>}
    >
      <div className={s.form}>
        {problem && <Banner tone="danger" title="The size did not change" action={problem.link ? <Button size="sm" asChild><a href={problem.link.url} target="_blank" rel="noopener noreferrer">{problem.link.words}<ExternalLink size={13} aria-hidden /></a></Button> : undefined}>{problem.words}</Banner>}
        {lines.length > 1 && (
          <div role="radiogroup" aria-label="Which product" className={s.choices}>
            {lines.map((one) => <RadioCard key={one.lineId} name="size-line" checked={one.lineId === lineId} selected={one.lineId === lineId} onChange={() => { setLineId(one.lineId); setProductId(null) }} title={`${named(one.lineId)?.name ?? 'Product'} · ${one.size}`} description={one.held ?? undefined} />)}
          </div>
        )}
        <div>
          <p className={s.head}>Which size do you send?</p>
          <p className={s.note}>The number is what is here and free.</p>
        </div>
        <SelectableCardGroup
          label="Sizes" mode="single" value={productId} onChange={(id) => setProductId(id)} minCardWidth="6.5rem"
          options={(table?.cells ?? []).map((cell) => ({ id: cell.productId, title: cell.size, held: free(cell), ariaLabel: `Size ${cell.size}, ${cell.here} here`, children: <span className={s.note}>{cell.here} here</span> }))}
        />
        {change.ways.length > 0 && (
          <div role="radiogroup" aria-label="How" className={s.choices}>
            {change.ways.map((one) => <RadioCard key={one.id} name="size-way" checked={way === one.id} selected={way === one.id} onChange={() => setWay(one.id)} title={one.label} description={<>{one.what}{one.warn && <> <b>{one.warn}</b></>}</>} />)}
          </div>
        )}
        {change.picked && line && <Checkbox label={`Size ${line.size} is out of the parcel`} checked={out} onChange={() => setOut(!out)} />}
        <p className={s.note}>The buyer did not ask? <Button variant="link" size="sm" inline onClick={onWrite}>Ask them first</Button></p>
      </div>
    </Modal>
  )
}
