'use client'

import { Card } from '@/design-system/components'
import type { OrderWindowData } from '@nexus/shared/orders'
import { totalInWindow } from '../_lib/words'
import { moneyLines, noMoneyWords, paidWords } from './windowWords'
import s from './orderWindow.module.css'

/** What the buyer paid, down to what stays. The same sums as Insights; ads belong to no single order, so they are said, not counted. */
export function MoneyCard({ order }: { order: OrderWindowData }) {
  const { row } = order
  if (row.money === undefined) return <Card header="Money" headingLevel={3}><p className={s.note}>Hidden for you. Ask an owner for the right to see money.</p></Card>
  if (row.money === null) return (
    <Card header="Money" headingLevel={3}>
      <dl className={s.money}><dt>{paidWords(row)}</dt><dd>{totalInWindow(row)}</dd></dl>
      <p className={`${s.note} ${s.gap}`}>{noMoneyWords(row, order.paidLabel)}</p>
    </Card>
  )
  const { lines, profit } = moneyLines(row.money, row.channelName, order.parcels.find((parcel) => parcel.carrier)?.carrier ?? null, paidWords(row))
  return (
    <Card header="Money" headingLevel={3}>
      <dl className={s.money}>
        {lines.map((line) => [<dt key={line.label}>{line.label}</dt>, <dd key={`${line.label} sum`}>{line.value}</dd>])}
        <dt className={s.sum}>{profit.label}</dt><dd className={s.sum}>{profit.value}</dd>
      </dl>
      <p className={`${s.note} ${s.gap}`}>{profit.why ? `${profit.why} ` : ''}Ads are not in it: no channel says them for one order.</p>
    </Card>
  )
}
