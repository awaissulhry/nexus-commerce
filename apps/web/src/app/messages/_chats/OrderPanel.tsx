'use client'

/**
 * The order beside the chat: product, size, ship-by clock and why the parcel waits · every order action as a button that
 * shows (a grey one says why) · all sizes with their stock and centimetres · this buyer's earlier orders and chats · the
 * team's notes. Read with the chat; its own writes are Fulfillment's and Orders' own routes.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { Clock, Copy, CornerDownLeft, FileText, Link2, MapPin, PanelRightClose, PanelTopOpen, PauseCircle, PlayCircle, RotateCcw, Search, Truck, Undo2, Unlink, XCircle } from 'lucide-react'
import type { EarlierView, NoteView, OrderPanelView, OrderView } from '@nexus/shared/messages'
import { Thumbnail } from '@/design-system/components'
import { Button, Input, Tag, ToolbarButton } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { returnsSearchHref } from '../../fulfillment/_area/links'
import { orderAddress } from '../../orders/_window/orderTabs'
import { get } from '../_lib/api'
import { calledAs } from '../_lib/chatModel'
import { hasLeft, lineFacts, money, waitLine } from '../_lib/orderPanelModel'
import { clockAt, dateWords, momentWords, rowTime, sameDay } from '../_lib/timeWords'
import { SizeStockTable } from '../_parts/SizeStockTable'
import s from './orderPanel.module.css'

export interface OrderPanelProps {
  panel: OrderPanelView
  buyer: string
  /** The channel of the chat: Meta names no order, so the words are others there. */
  channel: string
  now: Date
  /** A chat without an order: a person may pick one. */
  canLink: boolean
  /** Nexus or a person tied the order to the chat, not the channel: it can be wrong. */
  canUnlink: boolean
  /** "Hold", "Release" … is running. */
  busy: string | null
  onCopy: (text: string, what: string) => void
  onHold: () => void
  onRelease: () => void
  onCancel: () => void
  onAddress: () => void
  onLink: (orderId: string | null, number: string | null) => void
  onOpenChat: (id: string) => void
  /** The one order window, here over the chat. */
  onOpenOrder: (id: string) => void
  chatHref: (id: string) => string
  onNote: (text: string) => Promise<string | null>
  onHide?: () => void
}

/** A plain press opens the window here; with Ctrl, Cmd or Shift the browser opens the address in a new tab. */
const inPlace = (open: () => void) => (event: MouseEvent) => { if (event.metaKey || event.ctrlKey || event.shiftKey) return; event.preventDefault(); open() }

function Head({ title, order, onCopy, onOpenOrder, onHide }: { title: string; order: OrderView | null; onCopy: OrderPanelProps['onCopy']; onOpenOrder: OrderPanelProps['onOpenOrder']; onHide?: () => void }) {
  return (
    <div className={s.head}>
      <h2 className={s.title}>{title}{order && <span className={s.number} title={order.buyerNumber && order.buyerNumber !== order.number ? `${order.buyerNumber} · ${order.number} at the channel` : order.number}>{order.buyerNumber ?? order.number}</span>}</h2>
      {order && <ToolbarButton icon={<Copy size={14} />} label="Copy the order number" size="sm" onClick={() => onCopy(order.buyerNumber ?? order.number, 'the order number')} />}
      {order && <Button size="sm" variant="quiet" className={`icon ${s.headLink}`} asChild><Link href={orderAddress(order.id)} onClick={inPlace(() => onOpenOrder(order.id))} aria-label="Open the whole order" title="Open the whole order"><PanelTopOpen size={14} aria-hidden /></Link></Button>}
      {onHide && <ToolbarButton icon={<PanelRightClose size={16} />} label="Hide the order" size="sm" tooltipAlign="end" onClick={onHide} />}
    </div>
  )
}

function OrderBlock({ order, now, busy, onCopy, onHold, onRelease, onCancel, onAddress }: { order: OrderView; now: Date } & Pick<OrderPanelProps, 'busy' | 'onCopy' | 'onHold' | 'onRelease' | 'onCancel' | 'onAddress'>) {
  const { actions } = order
  const first = order.lines[0]
  const facts = lineFacts(order.lines)
  const left = hasLeft(order)
  const waits = waitLine(order, now)
  const others = order.notes.filter((note) => !note.words.startsWith('On hold'))
  const held = (action: keyof typeof actions) => busy ?? actions[action].held
  const canRelease = actions.release.held === null
  const returns = returnsSearchHref(order.number)
  return (
    <section className={s.block} aria-label="Order">
      <div className={s.product}>
        <Thumbnail src={first?.image ?? null} size="lg" alt="" />
        <div className={s.productWords}>
          <div className={s.name} title={first?.name}>{first?.name ?? 'No product known'}</div>
          <div className={s.meta}>{facts.colour && <>{facts.colour} · </>}{facts.size && <>size <b>{facts.size}</b> · </>}{facts.count}</div>
        </div>
        <div className={s.price}>{money(order.total)}</div>
      </div>
      {order.lines.length > 1 && (
        <ul className={s.lines} aria-label="The other products of this order">
          {order.lines.slice(1).map((line) => <li key={line.id}><span title={line.name}>{line.quantity} × {line.name}</span>{line.size && <b>{line.size}</b>}</li>)}
        </ul>
      )}
      <div className={s.facts}>
        <span className={s.fact}><Truck size={14} aria-hidden />{order.shipsWords}</span>
        {order.shipBy && <span className={s.fact} data-tone={order.shipBy.tone}><Clock size={14} aria-hidden />Ship by {momentWords(order.shipBy.at, now)}</span>}
        <span className={s.grow} />
        {(left || !waits) && <Tag tone={order.statusWords.tone}>{order.statusWords.words}</Tag>}
      </div>
      {waits && <div className={s.hold}><PauseCircle size={15} aria-hidden /><span>{waits}</span></div>}
      {others.length > 0 && <div className={s.tags}>{others.map((note) => <Tag key={note.words} tone={note.tone}>{note.words}</Tag>)}</div>}
      <div className={s.actions}>
        {left ? (
          <>
            {order.tracking?.url
              ? <Button size="sm" asChild><a href={order.tracking.url} target="_blank" rel="noopener noreferrer" title={`${order.tracking.carrier ?? ''} ${order.tracking.number}`.trim()}><Truck size={14} aria-hidden />Tracking</a></Button>
              : <Button size="sm" heldReason={held('tracking')} onClick={() => order.tracking && onCopy(order.tracking.number, 'the tracking number')}><Truck size={14} aria-hidden />Tracking</Button>}
            {actions.refund.held ? <Button size="sm" heldReason={actions.refund.held}><Undo2 size={14} aria-hidden />Refund</Button> : <Button size="sm" asChild><Link href={returns} title="Refunds stand in Returns"><Undo2 size={14} aria-hidden />Refund</Link></Button>}
            {actions.return.held ? <Button size="sm" heldReason={actions.return.held}><RotateCcw size={14} aria-hidden />Return</Button> : <Button size="sm" asChild><Link href={returns} title="Opens Returns with this order"><RotateCcw size={14} aria-hidden />Return</Link></Button>}
          </>
        ) : (
          <>
            {canRelease ? <Button size="sm" heldReason={busy} onClick={onRelease}><PlayCircle size={14} aria-hidden />Release</Button> : <Button size="sm" heldReason={held('hold')} onClick={onHold}><PauseCircle size={14} aria-hidden />Hold</Button>}
            <Button size="sm" heldReason={held('cancel')} onClick={onCancel}><XCircle size={14} aria-hidden />Cancel</Button>
            <Button size="sm" heldReason={held('address')} onClick={onAddress}><MapPin size={14} aria-hidden />Address</Button>
          </>
        )}
      </div>
      {!left && order.status !== 'CANCELLED' && <p className={s.later}>Tracking, refund, return: when it has left.</p>}
      {left && order.tracking && <p className={s.later}>{[order.tracking.carrier, order.tracking.number].filter(Boolean).join(' · ')}{order.deliveredAt ? ` · delivered ${dateWords(order.deliveredAt)}` : ''}</p>}
    </section>
  )
}

interface Found { id: string; number: string; words: string }
/** Meta names no order, and an order's own chat is where its mails leave: here an order is only looked up and opened, never tied to the chat. */
const AT_META: Record<string, string> = { INSTAGRAM: 'Instagram', MESSENGER: 'Messenger', WHATSAPP: 'WhatsApp' }
/** A chat Nexus could not tie to an order: the likely ones first, else a search. */
function NoOrder({ panel, buyer, channel, canLink, busy, onLink, onOpenOrder }: Pick<OrderPanelProps, 'panel' | 'buyer' | 'channel' | 'canLink' | 'busy' | 'onLink' | 'onOpenOrder'>) {
  const [q, setQ] = useState('')
  const [found, setFound] = useState<{ q: string; rows: Found[]; error: string | null } | null>(null)
  useEffect(() => {
    const words = q.trim()
    if (words.length < 3) { setFound(null); return }
    const control = new AbortController()
    const timer = window.setTimeout(async () => {
      try {
        const answer = await get<{ orders?: { id: string; channelOrderId: string; customerName: string | null; firstItem?: { productName?: string | null } | null }[] }>(`/orders?search=${encodeURIComponent(words)}&limit=5`, control.signal)
        setFound({ q: words, error: answer.error, rows: (answer.data?.orders ?? []).slice(0, 5).map((o) => ({ id: o.id, number: o.channelOrderId, words: [o.customerName, o.firstItem?.productName].filter(Boolean).join(' · ') })) })
      } catch { /* A newer search took its place. */ }
    }, 250)
    return () => { window.clearTimeout(timer); control.abort() }
  }, [q])
  const pick = (id: string, number: string, words: string) => (
    <li key={id} className={s.pick}>
      <span className={s.earlierWords}><b>{number}</b><span title={words}>{words}</span></span>
      {AT_META[channel] ? <Button size="xs" onClick={() => onOpenOrder(id)}><PanelTopOpen size={12} aria-hidden />Open</Button>
        : <Button size="xs" heldReason={busy ?? (canLink ? null : 'You can read. Ask an owner for the right to change chats.')} onClick={() => onLink(id, number)}><Link2 size={12} aria-hidden />Link</Button>}
    </li>
  )
  return (
    <section className={s.block} aria-label="Find the order">
      {panel.candidates.length > 0 ? (
        <>
          <p className={s.quiet}>This chat can be about {panel.candidates.length === 1 ? 'this order' : 'one of these orders'}. Pick the right one.</p>
          <ul className={s.picks}>{panel.candidates.map((one) => pick(one.orderId, one.number, [one.words, one.at && dateWords(one.at)].filter(Boolean).join(' · ')))}</ul>
        </>
      ) : AT_META[channel] ? <p className={s.quiet}>{AT_META[channel]} does not say which order a chat is about. Ask for the order number, then search it here to open it.</p>
        : <p className={s.quiet}>Nexus knows no order of {calledAs(buyer) === 'the buyer' ? 'this buyer' : calledAs(buyer)}. Search one to link it to this chat.</p>}
      <Input size="sm" leadingIcon={<Search size={14} />} placeholder="Order number, name or e-mail" aria-label="Find an order" value={q} onChange={(event) => setQ(event.target.value)} />
      {found && (found.error ? <p className={s.quiet} role="alert">{found.error}</p> : found.rows.length === 0 ? <p className={s.quiet} role="status">No order matches “{found.q}”.</p> : <ul className={s.picks} aria-label="Orders found">{found.rows.map((row) => pick(row.id, row.number, row.words))}</ul>)}
    </section>
  )
}

function Earlier({ one, chatHref, onOpenChat, onOpenOrder }: { one: EarlierView } & Pick<OrderPanelProps, 'chatHref' | 'onOpenChat' | 'onOpenOrder'>) {
  const words = one.kind === 'CHAT' ? `Chat: “${one.words}”` : one.words
  const when = [one.at && dateWords(one.at), one.amount].filter(Boolean).join(' · ')
  const body = <span className={s.earlierWords}><b title={one.words}>{words}</b><span>{when}</span></span>
  return (
    <li className={s.earlier}>
      {one.kind === 'CHAT'
        ? <a className={s.earlierOpen} href={chatHref(one.id)} onClick={(event) => { if (event.metaKey || event.ctrlKey || event.shiftKey) return; event.preventDefault(); onOpenChat(one.id) }}>{body}</a>
        : <Link className={s.earlierOpen} href={orderAddress(one.id)} onClick={inPlace(() => onOpenOrder(one.id))}>{body}</Link>}
      <Tag tone={one.state.tone}>{one.state.words}</Tag>
    </li>
  )
}

function Notes({ notes, now, onNote }: { notes: readonly NoteView[]; now: Date; onNote: OrderPanelProps['onNote'] }) {
  const [text, setText] = useState('')
  const [saving, setSaving] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const field = useRef<HTMLInputElement>(null)
  const add = async () => {
    const words = text.trim()
    if (!words || saving) return
    // At once on the screen; the box is free for the next one only when it is saved.
    setSaving(words); setText(''); setProblem(null)
    const failed = await onNote(words)
    setSaving(null)
    if (failed) { setProblem(failed); setText(words) }
    field.current?.focus({ preventScroll: true })
  }
  const line = (key: string, by: string, when: string, words: string, waiting = false) => <li key={key} className={s.note} data-waiting={waiting ? '' : undefined}><FileText size={14} aria-hidden /><span><b>{by}, {when}:</b> {words}</span></li>
  const shown = [...notes].reverse()
  return (
    <section className={s.block} aria-label="Team notes">
      <h3 className={s.h}>Team notes<span className={s.hEnd}>The buyer never sees them</span></h3>
      {(shown.length > 0 || saving) && <ul className={s.notes}>{shown.map((note) => line(note.id, note.by, sameDay(note.at, now) ? clockAt(note.at) : rowTime(note.at, now), note.text))}{saving && line('saving', 'You', 'now', saving, true)}</ul>}
      {problem && <p className={s.problem} role="alert">{problem}</p>}
      <Input
        ref={field} size="sm" value={text} onChange={(event) => setText(event.target.value)} placeholder="Write a note, press Enter" aria-label="Write a team note"
        onKeyDown={(event: KeyboardEvent) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) void add() }}
        trailing={<ToolbarButton icon={<CornerDownLeft size={13} />} label="Add the note" size="sm" tooltipAlign="end" onClick={() => void add()} />}
      />
    </section>
  )
}

const Block = ({ title, end, children }: { title: string; end?: string | null; children: ReactNode }) => (
  <section className={s.block} aria-label={title}><h3 className={s.h}>{title}{end && <span className={s.hEnd}>{end}</span>}</h3>{children}</section>
)

export function OrderPanel(props: OrderPanelProps) {
  const { panel, buyer, now, canLink, canUnlink, busy, onCopy, onLink, chatHref, onOpenChat, onOpenOrder, onNote, onHide } = props
  const { order, sizes } = panel
  // A short answer stands beside the heading; a reason ("Amazon does not say …") is a line of its own.
  const short = panel.buyer.words.length <= 34
  return (
    <div className={s.panel}>
      <Head title={order ? 'Order' : 'No order yet'} order={order} onCopy={onCopy} onOpenOrder={onOpenOrder} onHide={onHide} />
      <div className={s.scroll}>
        {order ? <OrderBlock order={order} now={now} busy={busy} onCopy={onCopy} onHold={props.onHold} onRelease={props.onRelease} onCancel={props.onCancel} onAddress={props.onAddress} /> : <NoOrder panel={panel} buyer={buyer} channel={props.channel} canLink={canLink} busy={busy} onLink={onLink} onOpenOrder={onOpenOrder} />}
        {sizes && sizes.cells.length > 0 && (
          <Block title="All sizes" end={sizes.kept}>
            <SizeStockTable sizes={sizes} />
            {sizes.measuresFrom === null && <p className={s.later}>No size table of this product yet: no centimetres to show.</p>}
            {sizes.measuresFrom === 'GARMENT' && <p className={s.later}>Centimetres of the body, counted from the garment’s own size table.</p>}
          </Block>
        )}
        <Block title="This buyer" end={short ? panel.buyer.words : null}>
          {!short && <p className={s.quiet}>{panel.buyer.words}</p>}
          {panel.buyer.earlier.length === 0
            ? short && <p className={s.quiet}>No earlier orders and no earlier chats.</p>
            : <ul className={s.picks}>{panel.buyer.earlier.map((one) => <Earlier key={`${one.kind}:${one.id}`} one={one} chatHref={chatHref} onOpenChat={onOpenChat} onOpenOrder={onOpenOrder} />)}</ul>}
        </Block>
        {order && <Notes key={order.id} notes={panel.notes} now={now} onNote={onNote} />}
        {order && canLink && canUnlink && <div className={s.unlink}><Button size="xs" variant="quiet" muted heldReason={busy} onClick={() => onLink(null, order.number)}><Unlink size={12} aria-hidden />This is the wrong order</Button></div>}
      </div>
    </div>
  )
}
