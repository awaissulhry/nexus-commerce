'use client'

/** One sale with all it holds: where it stands, what the channel said, its products, and every button it has. */
import { ExternalLink } from 'lucide-react'
import { Banner, Drawer, KeyValue, Thumbnail } from '@/design-system/components'
import { Button, Pill } from '@/design-system/primitives'
import type { SaleRow, SaleVerb } from '../_lib/answers'
import { many, pct } from '../_lib/words'
import { dayLines, howWords, kindWords, stateLines, TONE, verbWords } from './saleRows'
import s from './sales.module.css'

const ETSY = 'https://www.etsy.com/your/shops/me/sales-discounts'
export function SaleDetail({ row, touch, held, onRun, onClose }: { row: SaleRow; touch: boolean; held: string | null; onRun: (verb: SaleVerb) => void; onClose: () => void }) {
  const state = stateLines(row), days = dayLines(row), size = touch ? undefined : 'sm' as const
  const etsy = row.where.some((k) => k.startsWith('ETSY:')), byHand = row.actions.includes('BY_HAND')
  return (
    <Drawer open onClose={onClose} width={touch ? '100%' : 480} title={row.name} subtitle={`${kindWords(row)} · ${howWords(row)}`} footer={(
      <>
        <span className="grow" />
        {row.actions.filter((v) => v !== 'BY_HAND').map((v) => <Button key={v} size={size} touch={touch} heldReason={held} variant={v === 'END' ? 'danger-outline' : v === 'PUT_BACK' ? 'primary' : 'secondary'} onClick={() => onRun(v)}>{verbWords(v, row)}</Button>)}
        {byHand && etsy && <Button size={size} touch={touch} variant="primary" asChild><a href={ETSY} target="_blank" rel="noreferrer"><ExternalLink size={13} aria-hidden /> Open Etsy</a></Button>}
      </>
    )}>
      <div className={s.detail}>
        <span className={s.detailState}><Pill tone={TONE[row.state.code]}>{state.pill}</Pill><span>{state.note}</span></span>
        {byHand && <Banner tone="info" title="You do this one by hand"><ol className={s.steps}><li>Open {etsy ? 'Etsy: Marketing, then Sales and discounts' : 'your shop'}.</li><li>Make a sale of {howWords(row)} for these products.</li><li>From and until: {days.days}.</li></ol></Banner>}
        <KeyValue items={[
          { label: 'Days', value: `${days.days}${days.at ? `, ${days.at}` : ''}` }, { label: 'Where', value: row.whereNames.join(', ') || 'Nowhere' }, { label: 'Products', value: `${many(row.productCount, 'product')}, ${many(row.sizes, 'size')}` },
          { label: 'Sold', value: row.sold === null ? (row.when === 'PLANNED' ? 'Not started' : 'Not counted') : `${many(row.sold.pieces, 'piece')}, ${row.sold.before} in the same time before` },
          { label: 'Lowest margin', value: row.lowest === null ? 'Not known: a cost is missing' : `${pct(row.lowest.margin)}, ${row.lowest.name} on ${row.lowest.where}` },
          ...(row.stock ? [{ label: 'Stock', value: `${row.stock.here} here, about ${row.stock.needed} needed until its last day` }] : []),
        ]} />
        {row.overlaps.length > 0 && <Banner tone="warning" title="On the same prices and days">{row.overlaps.join(', ')}</Banner>}
        {row.problems.length > 0 && <Banner tone="danger" title={many(row.problems.length, 'price needs you', 'prices need you')}><ul className={s.steps}>{row.problems.slice(0, 12).map((p, i) => <li key={i}><b>{p.sku}</b>, {p.where}: {p.words}</li>)}</ul>{row.problems.length > 12 && `And ${row.problems.length - 12} more.`}</Banner>}
        <ul className={s.detailProducts} aria-label="Products">
          {row.products.map((p) => <li key={p.key}><Thumbnail src={p.photo} alt="" /><span className={s.stack}><span>{p.name}</span><small>{p.colour}</small></span></li>)}
          {row.productCount > row.products.length && <li>And {row.productCount - row.products.length} more</li>}
        </ul>
      </div>
    </Drawer>
  )
}
