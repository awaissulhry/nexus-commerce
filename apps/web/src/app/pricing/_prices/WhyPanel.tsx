'use client'

/** "Why this price?": every market of one size at once; then, for the market that is picked, which price wins, the sum, the floor and the past. */
import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { keepOf } from '@nexus/shared/price-keep'
import { Waterfall, type WaterfallStep } from '@/design-system/charts/waterfall'
import { Disclosure, Drawer, EmptyState, SummaryTable, Thumbnail } from '@/design-system/components'
import { Button, Pill, Skeleton } from '@/design-system/primitives'
import { Hidden } from '../../_shared/hidden/Hidden'
import { useAnswer } from '../../insights/_lib/useAnswer'
import type { PartsRow, PriceCell, PriceColumn, PriceRow, PriceSize, WhyAnswer } from '../_lib/answers'
import { at } from '../_lib/api'
import { nameOfSize, pastOf, placeName, whyWords } from '../_lib/model'
import { momentWords, money, pct, shortDay, shortTitle } from '../_lib/words'
import s from './why.module.css'

export interface WhyPanelProps {
  row: PriceRow
  sizeId: string | null
  columnKey: string
  columns: readonly PriceColumn[]
  parts: readonly PartsRow[]
  /** The money of the master price. */
  master: string
  money: boolean
  tick: number
  touch: boolean
  heldEdit: string | null
  onSize: (productId: string) => void
  onColumn: (key: string) => void
  onStep: (by: 1 | -1) => void
  onUse: (sizes: PriceSize[], cents: number) => void
  onMaster: (size: PriceSize) => void
  onChange: (size: PriceSize) => void
  onSendAgain: (listingIds: string[]) => void
  onClose: () => void
}
const SEND_WORDS: Record<string, string> = { SUCCESS: 'Taken by the channel', PENDING: 'Waits', IN_PROGRESS: 'On its way', FAILED: 'Not taken', CANCELLED: 'Stopped', SKIPPED: 'Not needed' }

function StateWords({ cell, again, held }: { cell: PriceCell; again: () => void; held: string | null }) {
  if (cell.off) return <span className={s.muted}>{cell.off === 'DRAFT' ? 'Not listed yet' : cell.off === 'PAUSED' ? 'Paused' : 'Not on sale'}</span>
  if (cell.send?.state === 'REFUSED') return <span title={cell.send.words ?? undefined}><Pill tone="danger" size="sm">Refused</Pill></span>
  if (cell.send) return <span className={s.info} title={cell.send.words ?? undefined}>{cell.send.state === 'HELD' ? 'Paused' : cell.send.state === 'AGAIN' ? 'Tries again' : 'Sending…'}</span>
  if (cell.liveCents !== undefined) return <Button size="xs" heldReason={held} onClick={again}>Send again</Button>
  if (cell.buyBox === 'LOST') return <Pill tone="danger" size="sm">Lost</Pill>
  if (cell.buyBox === 'WON') return <span className={s.good}>Buy Box won</span>
  return <span className={s.muted}>On the channel</span>
}

export function WhyPanel(p: WhyPanelProps) {
  const { row, columns, touch } = p
  const size = row.sizes.find((z) => z.productId === p.sizeId) ?? row.sizes.find((z) => z.cells[p.columnKey]?.needs) ?? row.sizes.find((z) => z.cells[p.columnKey]) ?? row.sizes[0]
  const column = columns.find((c) => c.key === p.columnKey) ?? columns[0]
  const cell = size.cells[column.key] as PriceCell | undefined
  const place = placeName(column), cash = (v: number) => money(v, column.currency)
  const read = useAnswer<WhyAnswer>(cell ? at('/prices/why', { listingId: cell.listingId }) : null, p.tick)
  const why = read.data?.listingId === cell?.listingId ? read.data : null
  const keep = cell?.priceCents && cell.parts !== null ? keepOf(cell.priceCents, p.parts[cell.parts]) : null
  const parts = cell && cell.parts !== null ? p.parts[cell.parts] : null
  const [now] = useState(() => Date.now())
  const past = why ? pastOf(why.history, why.sales, now) : []

  // Every size that lost the Buy Box here and is won back with the same price: one press for all of them.
  const win = cell?.suggestion?.priceCents ?? (cell?.buyBox === 'LOST' ? cell.winCents ?? null : null)
  const same = win === null ? [] : row.sizes.filter((z) => { const c = z.cells[column.key]; return c && (z === size || (c.buyBox === 'LOST' && (c.suggestion?.priceCents ?? c.winCents) === win)) })
  const winKeep = win !== null && parts ? keepOf(win, parts) : null
  const own = !!cell && (cell.whyNormal === 'OWN' || cell.whyNormal === 'AUTO') && !cell.follows && size.masterCents !== null
  const btn = touch ? undefined : 'sm' as const

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if ((e.target as HTMLElement | null)?.closest?.('input,textarea')) return; if (e.key === 'ArrowRight' && e.altKey) p.onStep(1); if (e.key === 'ArrowLeft' && e.altKey) p.onStep(-1) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [p])

  // A limit is typed in the money of the master price: in another money it counts with the rate of the day.
  const inOther = (cents: number | null) => (cents === null || column.currency === p.master ? '' : `: ${money(cents, p.master)} with the rate of today`)
  // Never "−0": a part that is nothing is €0.00.
  const minus = (cents: number) => (cents ? -cents / 100 : 0)
  const steps: WaterfallStep[] = keep && parts ? [
    { id: 'price', kind: 'start', label: 'Price', amount: keep.priceCents / 100 },
    { id: 'vat', kind: 'step', label: `VAT ${pct(parts.vatPercent)}`, amount: minus(keep.vatCents), note: parts.how.vat === 'ESTIMATE' ? 'The rate is a guess' : undefined },
    { id: 'fee', kind: 'step', label: `${column.channel === 'SHOPIFY' ? 'Payment fee' : 'Channel fee'} ${pct(parts.feeShare * 100)}${parts.feeCents ? ` + ${cash(parts.feeCents)}` : ''}`, amount: minus(keep.feeCents), note: parts.how.fee === 'LIST' ? 'From the price list' : undefined },
    // Amazon's own parcel is in its fee: a step of nothing says nothing.
    ...(parts.shippingCents === 0 ? [] : [{ id: 'ship', kind: 'step' as const, label: 'Shipping', amount: minus(keep.shippingCents), note: parts.shippingCents === null ? 'Not known, it counts as 0' : undefined }]),
    { id: 'returns', kind: 'step', label: `Returns ${pct(parts.returnsShare * 100)}`, amount: minus(keep.returnsCents) },
    { id: 'cost', kind: 'step', label: 'Cost', amount: minus(keep.costCents) },
    { id: 'keep', kind: 'total', label: `You keep (${pct(keep.margin)})`, amount: keep.keepCents / 100 },
  ] : []

  return (
    <Drawer open onClose={p.onClose} width={touch ? '100%' : 900} title="Why this price?" subtitle={`${shortTitle(row.name)}${row.colour ? `, ${row.colour}` : ''} · ${size.sku}`} footer={(
      <>
        <Button size={btn} touch={touch} onClick={() => p.onStep(-1)}><ChevronLeft size={14} aria-hidden />{touch ? <span className={s.hide}>Previous</span> : ' Previous'}</Button>
        <Button size={btn} touch={touch} onClick={() => p.onStep(1)}>{touch ? <span className={s.hide}>Next</span> : 'Next '}<ChevronRight size={14} aria-hidden /></Button>
        <span className="grow" />
        {!touch && cell && !cell.off && <Button size="sm" heldReason={p.heldEdit} onClick={() => p.onSendAgain(row.sizes.flatMap((z) => (z.cells[column.key] && !z.cells[column.key].off ? [z.cells[column.key].listingId] : [])))}>Send again to {place}</Button>}
        {own && <Button size={btn} touch={touch} heldReason={p.heldEdit} onClick={() => p.onMaster(size)}>Use the master price</Button>}
        {win !== null
          ? <Button size={btn} touch={touch} variant="primary" heldReason={p.heldEdit} onClick={() => p.onUse(same, win)}>Use {cash(win)}{same.length > 1 ? ` for ${same.map(nameOfSize).join(', ')}` : ''}</Button>
          : <Button size={btn} touch={touch} variant="primary" heldReason={p.heldEdit ?? (cell ? null : 'This size is not sold here')} onClick={() => p.onChange(size)}>Change the price</Button>}
      </>
    )}>
      <div className={s.body}>
        <div className={s.head}>
          <Thumbnail src={row.photo} alt="" size="lg" />
          <p className={s.sentence}>{!cell ? `This size is not sold on ${place}.` : why ? <>{why.sentence}{winKeep ? ` It leaves ${pct(winKeep.margin)}.` : ''}{cell.liveCents === undefined ? '' : ` But ${place} shows ${cash(cell.liveCents)}.`}{cell.needs?.includes('SALE_HIGH') && cell.normalCents !== null ? ` The sale price is not lower than the price without a sale, ${cash(cell.normalCents)}: end the sale, or change the price.` : ''}</> : read.error ? read.error : <Skeleton width="70%" height={18} />}</p>
          <span className={s.sizes} role="group" aria-label="Size">
            {row.sizes.map((z) => <Button key={z.productId} size={btn} touch={touch} variant={z === size ? 'primary' : 'secondary'} aria-pressed={z === size} className={s.size} data-lost={z !== size && z.cells[column.key]?.buyBox === 'LOST' ? '' : undefined} onClick={() => p.onSize(z.productId)}>{nameOfSize(z)}</Button>)}
          </span>
        </div>

        <div className={s.table} role="table" aria-label={`Every market of ${shortTitle(row.name)}, size ${nameOfSize(size)}`} data-narrow={touch || undefined}>
          <div role="row" className={s.tr} data-head="">
            {(touch ? ['Market', 'Price', 'You keep', 'Margin'] : ['Market', 'Price', 'Why', 'VAT', 'Fee', 'Shipping', 'Returns', 'Cost', 'You keep', 'Margin', 'Floor', 'State']).map((h) => <span role="columnheader" key={h} data-left={['Market', 'Why', 'State'].includes(h) || undefined}>{h}</span>)}
          </div>
          {columns.map((q) => {
            const y = size.cells[q.key] as PriceCell | undefined, on = q.key === column.key
            const t = y?.priceCents && y.parts !== null ? keepOf(y.priceCents, p.parts[y.parts]) : null
            const v = (n: number) => money(n, q.currency), less = (n: number) => money(n ? -n : 0, q.currency)
            return (
              <div role="row" key={q.key} className={s.tr} data-on={on || undefined}>
                <span role="rowheader" data-left=""><Button variant="link" inline className={s.pick} title={placeName(q)} aria-pressed={on} onClick={() => p.onColumn(q.key)}>{placeName(q)}</Button></span>
                {!y || y.priceCents === null ? <span role="cell" className={s.rest} data-left="">{y ? 'No price' : 'Not sold here'}</span> : (
                  <>
                    <span role="cell"><b>{v(y.priceCents)}</b></span>
                    {!touch && <><span role="cell" data-left="" className={s.cut} title={whyWords(y)}>{whyWords(y)}</span>
                      {t ? <><span role="cell">{less(t.vatCents)}</span><span role="cell">{less(t.feeCents)}</span><span role="cell">{less(t.shippingCents)}</span><span role="cell">{less(t.returnsCents)}</span><span role="cell">{less(t.costCents)}</span></> : <span role="cell" className={s.five}>{p.money ? 'The cost is not known' : 'Hidden: you do not have the right to see money'}</span>}</>}
                    <span role="cell"><b>{t ? v(t.keepCents) : p.money ? 'Not known' : <Hidden />}</b></span>
                    <span role="cell" data-tone={y.needs?.includes('UNDER') ? 'bad' : t && t.margin < 20 ? 'warn' : undefined}>{t ? pct(t.margin) : p.money ? 'Not known' : <Hidden />}</span>
                    {!touch && <span role="cell">{y.floorCents === null ? 'Not known' : v(y.floorCents)}</span>}
                    {!touch && <span role="cell" data-left=""><StateWords cell={y} held={p.heldEdit} again={() => p.onSendAgain([y.listingId])} /></span>}
                  </>
                )}
              </div>
            )
          })}
        </div>

        <h3 className={s.market}>{place}, size {nameOfSize(size)}</h3>
        {!cell ? <EmptyState title="Not sold here" description={`List the product on ${place} first. Then it gets a price.`} /> : (
          <>
            <div className={s.two}>
              <section aria-label="Which price wins">
                <h4>Which price wins <span className={s.muted}>the first one that is set, from the top</span></h4>
                <ol className={s.ladder}>
                  {why ? why.steps.map((l) => (
                    <li key={l.key} data-state={l.state}>
                      <span><b>{l.name}</b><small>{l.words}</small></span>
                      <span className={s.ladderEnd}><b>{l.priceCents === null ? (l.key === 'SALE' ? 'None now' : 'None') : money(l.priceCents, l.key === 'MASTER' && l.state === 'BEHIND' && cell.masterCents === undefined ? p.master : column.currency)}</b>{l.state === 'WINS' ? <Pill tone="success" size="sm">Wins</Pill> : l.state === 'WAITS' ? <Pill tone="info" size="sm">Waits</Pill> : null}</span>
                    </li>
                  )) : [0, 1, 2, 3].map((i) => <li key={i}><Skeleton width="60%" height={14} /></li>)}
                </ol>
              </section>
              <section aria-label="From the price to what you keep">
                <h4>From the price to what you keep</h4>
                {keep ? <Waterfall label={`From the price to what you keep on ${place}`} format={(v) => cash(Math.round(v * 100))} steps={steps} />
                  : <p className={s.muted}>{!p.money ? 'You do not have the right to see money. Ask an owner.' : cell.priceCents === null ? 'There is no price yet.' : 'The cost of this product is not known. Add it to see what you keep.'}</p>}
                <p className={s.limits}>
                  <b>Floor {cell.floorCents === null ? 'not known' : cash(cell.floorCents)}</b> {cell.floorCents === null ? (cell.noRate ? `· no rate for ${column.currency} today` : '· add the cost, then it is worked out') : cell.floorHow === 'TYPED' ? `· typed on the product${inOther(size.floorCents)}` : cell.floorHow === 'MARGIN' ? `· all of the above, and ${pct(size.minMargin)} left: this product’s own rule` : `· all of the above, and ${pct(size.minMargin)} left for you`}<br />
                  <b>Ceiling {cell.ceilingCents === null ? (cell.noRate && size.ceilingCents !== null ? 'not known' : 'not set') : cash(cell.ceilingCents)}</b>{cell.ceilingCents === null ? '' : ` · typed on the product${inOther(size.ceilingCents)}`}
                </p>
              </section>
            </div>

            {past.length > 0 && why && (
              <section className={s.past} aria-label="The price before">
                <h4>The price before <span className={s.muted}>since {shortDay(new Date(past[0].from).toISOString().slice(0, 10))}</span></h4>
                <div className={s.bar}>{past.map((h) => <span key={h.from} style={{ flexGrow: Math.max(6, (h.to - h.from) / 86_400_000) }} data-low={h.sale || undefined} title={`${cash(h.cents)} from ${shortDay(new Date(h.from).toISOString().slice(0, 10))}${h.sale ? `, sale${h.name ? ` "${h.name}"` : ''}` : ''}`}><b>{cash(h.cents)}</b><small>{shortDay(new Date(h.from).toISOString().slice(0, 10))}</small></span>)}</div>
                <p className={s.muted}>{why.lowest30Cents === null ? 'The lowest price of the last 30 days is not known.' : <>Lowest price of the last 30 days: <b>{cash(why.lowest30Cents)}</b>. A sale that starts today must show this one as the old price (EU rule).</>}{why.history.length > 1 && why.history.at(-1) ? ` Last change: ${shortDay(why.history.at(-1)!.from.slice(0, 10))}${why.history.at(-1)!.by ? `, by ${why.history.at(-1)!.by}` : ''}.` : ''}</p>
              </section>
            )}
            {why && why.sellers.length > 0 && (
              <Disclosure summary={`Buy Box: the last ${why.sellers.length} looks`}>
                <SummaryTable label="The Buy Box over time" columns={['When', 'Who has it', 'Its price', 'Lowest of the others']} align={['left', 'left', 'right', 'right']} rows={why.sellers.map((x) => ({ id: x.at, cells: [momentWords(x.at), x.ours ? 'You' : 'Another seller', x.priceCents === null ? 'Not known' : cash(x.priceCents), x.lowestCents === null ? 'Not known' : cash(x.lowestCents)] }))} />
              </Disclosure>
            )}
            {why && why.sends.length > 0 && (
              <Disclosure summary={`Sent to ${place}: the last ${why.sends.length}`}>
                <SummaryTable label="What was sent" columns={['When', 'Price', 'What the channel said']} align={['left', 'right', 'left']} rows={why.sends.map((x) => ({ id: x.at, cells: [momentWords(x.at), x.priceCents === null ? 'Not known' : cash(x.priceCents), x.words ?? SEND_WORDS[x.state] ?? 'Sent'] }))} />
              </Disclosure>
            )}
          </>
        )}
      </div>
    </Drawer>
  )
}
