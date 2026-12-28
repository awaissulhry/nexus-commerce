'use client'

/** The tab Overview: where the order is, what is in it with every size, who bought, the money, the notes. */
import { Copy, UserRound } from 'lucide-react'
import type { OrderWindowData } from '@nexus/shared/orders'
import { Card, KeyValue, Thumbnail, useNarrow } from '@/design-system/components'
import { MilestoneTracker } from '@/design-system/components/MilestoneTracker'
import { Button, Pill, Tag } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { useMayOpen } from '@/lib/auth/use-may-open'
import Link from '@/lib/workspaces/Link'
import { moneyWords } from '../../fulfillment/_lib/money'
import { countryWords } from '../../insights/_lib/words'
import { copyWords } from '../../messages/_lib/clipboard'
import { SizeStockTable } from '../../messages/_parts/SizeStockTable'
import { ordersHref } from '../_lib/ordersRoutes'
import { boughtWords, NOT_KNOWN, productWords } from '../_lib/words'
import * as act from './acts'
import { MoneyCard } from './MoneyCard'
import { Notes, orderNotes } from './Notes'
import type { OrderActs } from './useOrderActs'
import { changedOrder } from './useOrder'
import { beforeWords, betweenWords, NO_RIGHT, wantedSize } from './windowWords'
import s from './orderWindow.module.css'

function Where({ order }: { order: OrderWindowData }) {
  const now = new Date()
  const waits = order.needs[0]
  const wants = wantedSize(order.needs)
  return (
    <Card header="Where it is" headingLevel={3}>
      <MilestoneTracker
        label="Steps of this order" hideStateWords
        steps={order.steps.map((step) => {
          const current = step.state === 'current'
          return {
            id: step.id, label: current && step.id === 'answer' && wants ? `Wants ${wants}` : step.label, state: step.state, date: step.state === 'done' && step.at ? boughtWords(step.at, now) : null,
            note: step.note ?? (current && step.id === 'shipped' && order.row.shipBy ? `Ship by ${order.row.shipBy.words}` : null), yourTurn: current && waits?.turn === 'YOU' && waits.verbs.length > 0,
          }
        })}
      />
    </Card>
  )
}

function Items({ order }: { order: OrderWindowData }) {
  const mayOpen = useMayOpen()
  const wants = wantedSize(order.needs)
  const { currency } = order.row.total
  const between = betweenWords(order)
  return (
    <Card header={order.lines.length > 1 ? `Items (${order.lines.length})` : 'Item'} headingLevel={3} padded={false}>
      <ul className={s.items}>
        {order.lines.map((line) => {
          const other = order.sizeChange.lines.find((one) => one.lineId === line.id)?.ordered ?? null
          return (
            <li key={line.id} className={s.item}>
              <Thumbnail src={line.image} alt="" size="lg" />
              <span className={s.grow}>
                <span className={s.name}>{line.productId && mayOpen('/products') ? <Link className={`${s.link} ${s.tap}`} href={`/products/${encodeURIComponent(line.productId)}`} title="Open the product">{productWords(line)}</Link> : productWords(line)}</span>
                <span className={s.sub}>{line.size && <>Size <b>{line.size}</b> </>}× {line.quantity} · {line.sku}</span>
              </span>
              {other && <Tag tone="info">Ordered {other.size ?? other.sku}, we send {line.size}</Tag>}
              {wants && order.lines.length === 1 && !other && <Tag tone="warning">Wants {wants}</Tag>}
              <span className={`${s.name} ${s.right}`}>{line.amount === null ? NOT_KNOWN : moneyWords(line.amount, currency)}</span>
            </li>
          )
        })}
      </ul>
      {between && <p className={`${s.note} ${s.sizes}`}>{between}</p>}
      {order.sizes.filter((table) => table.cells.length > 0).map((table) => (
        <div key={table.productId} className={s.sizes}>
          <h4 className={s.sizesHead}>{order.sizes.length > 1 ? `All sizes: ${[table.name, table.colour].filter(Boolean).join(' · ')}` : 'All sizes'}{table.kept && <span>{table.kept}</span>}</h4>
          <SizeStockTable sizes={table} />
          {table.measuresFrom === null && <p className={`${s.note} ${s.gap}`}>No size table of this product yet: no centimetres to show.</p>}
        </div>
      ))}
      {order.notRead.includes('the stock of the sizes') && <p className={`${s.note} ${s.sizes}`}>The stock of the sizes could not be read just now.</p>}
    </Card>
  )
}

function Buyer({ order, acts, held }: { order: OrderWindowData; acts: OrderActs; held: string | null }) {
  const mayOpen = useMayOpen()
  const narrow = useNarrow()
  const { buyer, row } = order
  const size = narrow ? 'md' as const : 'xs' as const
  const copy = async () => {
    const copied = await copyWords([buyer.name, ...buyer.address, buyer.country && countryWords(buyer.country), buyer.phone].filter(Boolean).join('\n'))
    if (copied) acts.offer('Address copied.')
    else acts.fail('Your browser did not let Nexus copy. Pick the address and press Ctrl C.')
  }
  const back = async () => { const problem = await act.channelsAddress(row.id); if (problem) acts.fail(problem); else acts.offer(`The label uses the address of ${row.channelName} again.`); changedOrder(row.id) }
  return (
    <Card header="Buyer" headingLevel={3} headerAction={buyer.decision ? <Pill tone={buyer.decision.tone} dot size="sm">{buyer.decision.id === 'BLOCKED' ? 'Blocked' : buyer.decision.id === 'OLD_MARK' ? 'Marked Rejected' : buyer.decision.id === 'CHECK' ? 'Check first' : 'Safe'}</Pill> : undefined}>
      <KeyValue
        columns={2} phoneColumns={2} labelCase="sentence"
        items={[
          { label: 'Name', value: buyer.name ?? row.buyer ?? NOT_KNOWN },
          { label: 'Ships to', value: buyer.address.length || buyer.country ? <>{buyer.address.map((line, i) => <span key={i} className={s.block}>{line}</span>)}{buyer.country && <span className={s.block}>{countryWords(buyer.country)}</span>}</> : NOT_KNOWN, hint: buyer.addressChanged ? 'Changed in Nexus' : undefined },
          { label: 'Writes in', value: buyer.language ?? NOT_KNOWN },
          { label: 'Before', value: beforeWords(buyer) },
          ...(buyer.email ? [{ label: 'E-mail', value: buyer.email }] : []), ...(buyer.phone ? [{ label: 'Phone', value: buyer.phone }] : []),
        ]}
      />
      {buyer.decision && buyer.decision.id !== 'SAFE' && <p className={`${s.note} ${s.gap}`}>{buyer.decision.words}.</p>}
      {row.channel === 'AMAZON' && <p className={`${s.note} ${s.gap}`}>Amazon hides who this buyer is: no e-mail, no other orders.</p>}
      <div className={s.kvBtns}>
        <Button size={size} touch={narrow} heldReason={buyer.address.length ? null : 'There is no address to copy.'} onClick={() => void copy()}><Copy size={12} aria-hidden />Copy address</Button>
        {buyer.addressChanged && <Button size={size} touch={narrow} heldReason={held} onClick={() => void back()}>Use the address of {row.channelName}</Button>}
        {buyer.id && mayOpen(ordersHref('buyers')) ? <Button size={size} touch={narrow} asChild><Link href={`${ordersHref('buyers')}?buyer=${encodeURIComponent(buyer.id)}`}><UserRound size={12} aria-hidden />Open buyer</Link></Button> : null}
      </div>
    </Card>
  )
}

export function Overview({ order, acts }: { order: OrderWindowData; acts: OrderActs }) {
  const { has } = useAuth()
  return (
    <div className={s.grid}>
      <div className={s.col}><Where order={order} /><Items order={order} /></div>
      <div className={s.col}><Buyer order={order} acts={acts} held={order.actions.address.held} /><MoneyCard order={order} /><Notes store={orderNotes(order.row.id)} notes={order.notes} acts={acts} held={has('orders.edit') ? null : NO_RIGHT} /></div>
    </div>
  )
}
