'use client'

/**
 * The ONE order window of the app: Orders, Outbound, Messages, Buyers and Today open it. On top the one next step with its button;
 * under it every other action as a button that shows, and a grey one says why; then six tabs. J and K walk the list it was opened
 * from (`publishOrderList`), and the neighbour is read before the press.
 *
 * What stands here is the server's own answer (`GET /orders/:id/window`): the reasons, the buttons and what holds them. The
 * shipping step of an order that waits for nothing is Outbound's (`useShipping`), and so is the tab Parcels.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Copy, ExternalLink, FileText, MapPin, MessageSquare, MoreHorizontal, PauseCircle, PlayCircle, RotateCcw, Ruler, ShieldCheck, Tag as TagIcon, Undo2, XCircle, type LucideIcon } from 'lucide-react'
import { ORDER_PAYMENT_WORDS, type OrderWindowData, type WindowActionId } from '@nexus/shared/orders'
import { Banner, Menu, useNarrow } from '@/design-system/components'
import { NextStepHero } from '@/design-system/components/NextStepHero'
import { DetailModal } from '@/design-system/patterns'
import { Button, Skeleton, Tag } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { useToastOverWindow } from '@/lib/toast-over-window'
import Link from '@/lib/workspaces/Link'
import { moneyWords } from '../../fulfillment/_lib/money'
import { moneyButtonHeld } from '../../fulfillment/outbound/_ui/moneyButtonWords'
import { orderListRow, useOrderList } from '../../fulfillment/outbound/_lib/orderList'
import type { ParcelOrder } from '../../fulfillment/outbound/_order/ParcelsTab'
import { copyWords } from '../../messages/_lib/clipboard'
import { ChannelMark } from '../../messages/_parts/ChannelMark'
import { boughtWords, totalInWindow } from '../_lib/words'
import { DueWords, StatePill } from '../_parts/cells'
import { HistoryPart } from './HistoryPart'
import { MessagesTab } from './MessagesTab'
import { MoneyPart } from './MoneyPart'
import { Overview } from './Overview'
import { ParcelsPart } from './ParcelsPart'
import { ReturnsPart } from './ReturnsPart'
import { dropHint, hintOf, ORDER_TABS, type OrderHint, type OrderTab } from './orderTabs'
import { prefetchOrder, useOrder } from './useOrder'
import { useOrderActs, type ActId } from './useOrderActs'
import { useShipping, type Shipping } from './useShipping'
import { ACTION_WORDS, needWords, shownActions, wantedSize } from './windowWords'
import s from './orderWindow.module.css'

export interface OrderWindowProps {
  orderId: string
  tab: OrderTab
  onGo: (orderId: string) => void
  onTab: (tab: OrderTab) => void
  onClose: () => void
}

const ICON: Record<WindowActionId, LucideIcon> = { hold: PauseCircle, release: PlayCircle, ship_anyway: ShieldCheck, change_size: Ruler, address: MapPin, cancel: XCircle, refund: Undo2, return: RotateCcw, invoice: FileText, write: MessageSquare }
/** The state words of the tab names: the tab that a press of an action leads to. */
const PRESS: Record<Exclude<WindowActionId, 'invoice' | 'write' | 'change_size'>, ActId> = { hold: 'hold', release: 'release', ship_anyway: 'ship_anyway', address: 'address', cancel: 'cancel', refund: 'refund', return: 'return' }

/** The address follows a moment later: the window moves in the moment of the press, and a late answer of the address changes nothing. */
function useQuick<T extends string>(value: T, tell: (next: T) => void): [T, (next: T) => void] {
  const [shown, setShown] = useState(value)
  const asked = useRef<T[]>([])
  useEffect(() => {
    const at = asked.current.indexOf(value)
    if (at < 0) { asked.current = []; setShown(value); return }
    asked.current = asked.current.slice(at + 1)
  }, [value])
  return [shown, (next) => { asked.current.push(next); setShown(next); tell(next) }]
}

function Grey() {
  return <div className={s.grid} aria-hidden><div className={s.col}><Skeleton height={150} radius={12} /><Skeleton height={300} radius={12} /></div><div className={s.col}><Skeleton height={200} radius={12} /><Skeleton height={220} radius={12} /></div></div>
}

export function OrderWindow(props: OrderWindowProps) {
  useToastOverWindow()
  const [id, go] = useQuick(props.orderId, props.onGo)
  const [tab, setTab] = useQuick<OrderTab>(props.tab, props.onTab)
  const { onClose } = props
  const narrow = useNarrow()
  const { has } = useAuth()
  const list = useOrderList()
  const { data: order, error, status, refresh } = useOrder(id)
  const known = orderListRow(list, id)
  const row = order?.row ?? null
  const [hint, setHint] = useState<{ id: string; hint: OrderHint | null }>(() => ({ id: props.orderId, hint: hintOf(props.orderId) }))
  useEffect(() => { dropHint(props.orderId) }, [props.orderId])
  const [invoice, setInvoice] = useState(false)
  const show = (next: OrderTab, how?: OrderHint) => { setHint({ id, hint: how ?? null }); setInvoice(false); setTab(next) }
  const acts = useOrderActs((_order, next, how) => show(next, how))
  const mine = hint.id === id ? hint.hint : null

  // The neighbours of this order: read before J or K is pressed.
  const ids = useMemo(() => list?.rows.map((one) => one.id) ?? [], [list])
  const place = ids.indexOf(id)
  const ready = !!order
  useEffect(() => { if (!ready) return; prefetchOrder(ids[place + 1]); if (place > 0) prefetchOrder(ids[place - 1]) }, [ready, ids, place])
  // A phone reads the whole window as one page: a press on a tab brings the tabs to the top, and what is in it starts right below.
  const top = useRef<HTMLDivElement>(null)
  const opened = useRef(false)
  useLayoutEffect(() => {
    const lead = top.current, page = lead?.closest<HTMLElement>('.nds-modal')
    if (!narrow || !ready || !lead || !page) return
    if (!opened.current && tab === 'overview') { opened.current = true; return }
    opened.current = true
    page.scrollTop += lead.getBoundingClientRect().bottom - page.getBoundingClientRect().top
  }, [narrow, ready, tab])

  const { clear } = acts
  useEffect(() => { setInvoice(false); clear() }, [id, clear])

  const to = useRef({ parcels: () => {}, address: () => {}, answer: () => {}, anyway: () => {} })
  useEffect(() => { to.current = { parcels: () => { if (tab !== 'parcels') setTab('parcels') }, address: () => { if (row) acts.run('address', row) }, answer: () => { if (row) acts.run('answer_cancel', row) }, anyway: () => { if (row) acts.run('ship_anyway', row) } } })
  const doors = useMemo(() => ({ parcels: () => to.current.parcels(), address: () => to.current.address(), answer: () => to.current.answer(), anyway: () => to.current.anyway() }), [])
  const shipping = useShipping(id, row?.ships === 'US', row?.channelName ?? 'the channel', doors)

  const now = new Date()
  const size = narrow ? 'md' as const : 'sm' as const
  const need = order?.needs[0] ?? null
  const working = acts.busy ? 'One moment…' : null

  const heldOf = (action: WindowActionId): string | null => (action === 'invoice' || action === 'write' ? null : order?.actions[action].held ?? working)

  const press = (action: WindowActionId) => {
    if (!row || !order) return
    if (action === 'write') show('messages', { write: true })
    else if (action === 'invoice') { setTab('money'); setInvoice(true) }
    // The buyer asked for a size: the answer and the change are one press in the chat. Nobody asked: only the size changes.
    else if (action === 'change_size') { if (wantedSize(order.needs)) show('messages'); else acts.run('size_any', row) }
    else acts.run(PRESS[action], row)
  }

  const title = row?.number ?? known?.ref ?? (error ? 'Order' : <Skeleton width={220} height={18} />)
  const meta = !row ? (error ? null : <Skeleton width={320} height={20} />) : (
    <>
      <StatePill row={row} /><ChannelMark channel={row.channel} market={row.market} /><Tag tone="neutral">{row.ships === 'US' ? 'We ship' : 'Amazon ships'}</Tag>{row.prime && <Tag tone="info">Prime</Tag>}
      {row.payment && row.state !== 'NOT_PAID' && <Tag tone={row.payment === 'NOT_PAID' ? 'warning' : 'neutral'}>{ORDER_PAYMENT_WORDS[row.payment]}</Tag>}
      {row.shipBy && <span className={s.due}>Ship by <DueWords row={row} now={now} /></span>}
      {row.tags.map((tag) => <Tag key={tag.id} tone="info">{tag.name}</Tag>)}
      <Button size="xs" variant="quiet" touch={narrow} aria-label="Tag this order" title="Tag this order" onClick={() => acts.run('tag', row)}><TagIcon size={12} aria-hidden />{row.tags.length ? '' : 'Tag'}</Button>
    </>
  )
  const copyNumber = async () => { if (row && await copyWords(row.number)) acts.offer('Order number copied.') }
  const actions = row && (
    <>
      <Button size="sm" touch={narrow} onClick={() => void copyNumber()}><Copy size={13} aria-hidden /> Copy number</Button>
      {row.link && <Button size="sm" touch={narrow} asChild><a href={row.link.url} target="_blank" rel="noopener noreferrer"><ExternalLink size={13} aria-hidden /> {row.link.words}</a></Button>}
    </>
  )

  let lead: ReactNode = null
  if (!order) {
    lead = error ? <NextStepHero tone="danger" icon="alert" title={status === 404 ? 'This order is not here' : 'This order could not be read'} description={error} action={status === 404 ? undefined : <Button variant="primary" touch={narrow} onClick={() => void refresh()}>Try again</Button>} /> : (
      // As high as what comes, so that nothing moves when it is read: the next step, and the row of buttons.
      <div className={s.lead}><NextStepHero loading labels={{ reading: 'Reading the order…' }} /><Skeleton width={narrow ? '100%' : '70%'} height={narrow ? 44 : 28} /></div>
    )
  } else {
    lead = (
      <div ref={top} className={s.lead}>
        {/* On every tab, so that no button and no tab moves under the pointer. */}
        {order.inTrash ? (
          <NextStepHero tone="warning" icon="alert" title="This order is in the trash" description="No list and no ship queue shows it." action={<Button variant="primary" touch={narrow} heldReason={has('orders.edit') ? working : 'You do not have the right for this. Ask the owner.'} onClick={() => acts.run('put_back', order.row)}>Put back</Button>} />
        ) : need ? (
          <NextStepHero tone={need.tone === 'success' ? 'neutral' : need.tone} title={need.title} description={needWords(order.needs)}
            action={need.verbs.length ? <span className={s.heroBtns}>{need.verbs.map((verb, i) => <Button key={verb.id} variant={i === 0 ? 'primary' : 'secondary'} touch={narrow} heldReason={verb.held ?? working} onClick={() => acts.press(verb, order.row)}>{verb.label}</Button>)}</span> : undefined} />
        ) : <ShipHero order={order} shipping={shipping} narrow={narrow} />}
        <div className={s.acts} role="group" aria-label="What you can do with this order">
          {narrow
            // A phone: one press for the buyer, the others in one menu with the reason under each grey one. Eight buttons took half the screen.
            ? (
              <>
                <Button size={size} touch onClick={() => press('write')}><MessageSquare size={14} aria-hidden />{ACTION_WORDS.write}</Button>
                <Menu
                  touch className={s.more} label={<><MoreHorizontal size={14} aria-hidden /> More</>} triggerProps={{ 'aria-label': 'More to do with this order' }}
                  items={shownActions(order.actions).filter((action) => action !== 'write').map((action) => {
                    const Icon = ICON[action], held = heldOf(action)
                    return { id: action, label: ACTION_WORDS[action], icon: <Icon size={14} aria-hidden />, ...(held ? { disabled: true, description: held } : {}), onSelect: () => press(action) }
                  })}
                />
              </>
            )
            : shownActions(order.actions).map((action) => {
              const Icon = ICON[action]
              return <Button key={action} size={size} heldReason={heldOf(action)} onClick={() => press(action)}><Icon size={14} aria-hidden />{ACTION_WORDS[action]}</Button>
            })}
          {acts.wrong && !acts.windows && <span className={s.wrong} title={acts.wrong}>{acts.wrong}</span>}
        </div>
      </div>
    )
  }

  const count = (n: number | undefined) => n || null
  const names: Record<OrderTab, { label: string; count?: number | null }> = {
    overview: { label: 'Overview' }, messages: { label: 'Messages', count: count(order?.chats?.length) }, parcels: { label: 'Parcels', count: count(order?.parcels.length) }, money: { label: 'Money and papers' }, returns: { label: 'Returns', count: count(order?.returns.length) }, history: { label: 'History' },
  }

  return (
    <>
      <DetailModal
        open onClose={onClose} fixedHeight
        title={typeof title === 'string' ? <span className={s.title}>{title}</span> : title}
        subtitle={row ? `${row.buyer ?? 'Buyer not known'} · ordered ${boughtWords(row.boughtAt, now).replace(/^Today/, 'today')} · ${totalInWindow(row)}` : known?.who ?? (error ? null : <Skeleton width={240} height={14} />)}
        meta={meta} actions={actions} lead={lead}
        nav={ids.length < 2 ? undefined : { ids, current: id, onGo: go, noun: 'order', listLabel: list?.name, offset: list?.offset, total: list?.total }}
        tabs={ORDER_TABS.map((one) => ({ id: one, label: names[one].label, count: names[one].count ?? null }))} activeTab={tab} onTabChange={(next) => show(next as OrderTab)} tabsLabel="Order sections"
      >
        {!order ? (error ? null : <Grey />) : (
          <>
            {error && <Banner tone="warning" title="The order could not be read again" action={<Button size="sm" onClick={() => void refresh()}>Try again</Button>}>What you see is the last read. {error}</Banner>}
            {tab === 'overview' && <Overview key={id} order={order} acts={acts} />}
            {tab === 'messages' && <MessagesTab key={id} order={order} hint={mine} />}
            {tab === 'parcels' && <ParcelsPart key={id} order={order} shipping={shipping} wantsLabel={!!mine?.label} />}
            {tab === 'money' && <MoneyPart key={`${id}${invoice}`} order={order} acts={acts} askAtOnce={invoice && !order.papers.invoice} />}
            {tab === 'returns' && <ReturnsPart key={id} order={order} acts={acts} />}
            {tab === 'history' && <HistoryPart key={id} order={order} acts={acts} shipping={shipping} />}
          </>
        )}
      </DetailModal>
      {acts.windows}
      {shipping.windows}
    </>
  )
}

/** The next step of an order that waits for nothing: Outbound's own, with the price of the label on the button that buys it. */
function ShipHero({ order, shipping, narrow }: { order: OrderWindowData; shipping: Shipping; narrow: boolean }) {
  const { row } = order
  if (row.ships === 'AMAZON') return <NextStepHero tone="neutral" icon="ok" title="Amazon ships this order" description="Stock, parcel and most questions of the buyer are with Amazon. Nothing to do here." />
  const { hero, data } = shipping
  if (!hero || !data) {
    if (shipping.reading) return <NextStepHero loading labels={{ reading: 'Reading the next step…' }} />
    return <NextStepHero tone="neutral" icon="ok" title={row.stateWords} description="Nothing stops this order." />
  }
  const { action } = hero
  const working = shipping.busy ? 'One moment…' : null
  let button: ReactNode = null
  if (action?.kind === 'link') {
    button = <Button variant="primary" touch={narrow} asChild>{action.external ? <a href={action.href} target="_blank" rel="noopener noreferrer">{hero.label}</a> : <Link href={action.href}>{hero.label}</Link>}</Button>
  } else if (action?.kind === 'buy') {
    const parcel = (data as unknown as ParcelOrder).shipments.find((one) => one.id === action.shipmentId) ?? null
    const rate = parcel ? shipping.parcels.chosen(parcel) : null
    const price = rate ? { value: rate.rate.priceEur, currency: rate.rate.currencyCode ?? 'EUR' } : null
    const read = parcel ? shipping.parcels.rates[parcel.id] : undefined
    const held = read?.state === 'failed' ? `No price: ${read.why}` : read?.state === 'read' && !read.rates.length ? 'No price for this parcel: open Parcels to see why' : parcel ? shipping.parcels.heldFor(parcel.id) : null
    button = <Button variant="primary" touch={narrow} heldReason={working ?? moneyButtonHeld(price, held)} onClick={() => { if (parcel) shipping.parcels.buy(parcel, action.n) }}>Print label{price ? ` · ${moneyWords(price.value, price.currency)}` : ''}{action.of > 1 ? ` (parcel ${action.n})` : ''}</Button>
  } else if (action) {
    button = <Button variant="primary" touch={narrow} heldReason={working} onClick={() => shipping.step(action)}>{action.kind === 'create' ? 'Print label' : hero.label}</Button>
  }
  return <NextStepHero tone={hero.tone} icon={hero.icon} title={hero.title} description={hero.desc} action={button ?? undefined} />
}
