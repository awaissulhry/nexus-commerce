'use client'

/**
 * The presses of an order: one place for the row buttons of Needs you and Today, and for every button of the order window. A press
 * that can be taken back is done at once and offers Undo; one that cannot (cancel, a paid parcel, a refund) asks once, and says
 * first what it does. `windows` are the small windows a press opens; the page draws them.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { Verb, VerbId } from '@nexus/shared/order-needs'
import type { OrderRow, OrderWindowData } from '@nexus/shared/orders'
import { orderOnChannel } from '@nexus/shared/channel-links'
import { Banner, Modal, useToast } from '@/design-system/components'
import { Button, RadioCard } from '@/design-system/primitives'
import { useRouter } from '@/lib/workspaces/navigation'
import { CancelAnswer, ShippedAnswer, wentWords } from '../../fulfillment/outbound/_order/CancelAnswer'
import { ShipToModal } from '../../fulfillment/outbound/_shipto/ShipToModal'
import { formFromShipTo, type ShipTo } from '../../fulfillment/outbound/_shipto/shipToModel'
import { UndoWords } from '../../insights/_parts/UndoWords'
import { CancelWindow } from '../../messages/_chats/CancelWindow'
import { get } from '../../messages/_lib/api'
import { SteadyWords } from '../../_shared/steady-words/SteadyWords'
import * as act from './acts'
import { Foot } from './Foot'
import type { OrderHint, OrderTab } from './orderTabs'
import { lateAtAmazon } from './holdModel'
import { HoldWindow } from './HoldWindow'
import { NewReturn } from '../../fulfillment/returns/_asks/NewReturn'
import { PayOneReturn } from '../../fulfillment/returns/_asks/OneAsk'
import { stationAddress } from '../../fulfillment/returns/_lib/returnsRoutes'
import { SizeWindow } from './SizeWindow'
import { TagWindow } from './TagWindow'
import { TaxWindow } from './TaxWindow'
import { changedOrder, knownOrder, readOrder } from './useOrder'
import { mustShip } from '../_lib/words'
import s from './windows.module.css'

export type ActOrder = Pick<OrderRow, 'id' | 'number' | 'channel' | 'channelName' | 'market' | 'buyer' | 'shipBy'> & Partial<Pick<OrderRow, 'tags' | 'need' | 'ships' | 'state'>>
type Ask =
  | { kind: 'cancel'; buyerAsked: boolean } | { kind: 'answer' } | { kind: 'went'; went: act.Went } | { kind: 'hold'; noParcel: boolean } | { kind: 'tag' }
  | { kind: 'address'; shipTo: ShipTo | null } | { kind: 'tax' | 'size' | 'block'; data: OrderWindowData; size?: string | null } | { kind: 'return' } | { kind: 'payback'; returnId: string }
  | { kind: 'mcf' } | { kind: 'part' } | { kind: 'anyway' } | { kind: 'trash' }
/** Presses the window has beside the ones of the reasons. */
export type ActId = VerbId | 'hold' | 'return' | 'refund' | 'tag' | 'size_any' | 'trash' | 'put_back'

export interface OrderActs {
  /** `about` = the size, the SKU, the product a button names. */
  run: (id: ActId, order: ActOrder, about?: string | null) => void
  press: (verb: Verb, order: ActOrder) => void
  /** The order a press runs on now; null = none. */
  busy: string | null
  /** `after`: what is true once it is undone, when not everything goes back. */
  offer: (words: string, undo?: () => Promise<string | null>, after?: string) => void
  fail: (words: string) => void
  /** What went wrong at the last press; it stays until the next one. In the foot of the open window, else in the window of the order. */
  wrong: string | null
  /** Another order stands on the screen: what went wrong was not about it. */
  clear: () => void
  windows: ReactNode
}

const SPEEDS = [
  { id: 'Standard', title: 'Standard', what: 'The cheapest. 3 to 5 days' }, { id: 'Expedited', title: 'Faster', what: 'About 2 days' }, { id: 'Priority', title: 'Fastest', what: 'The next day, where Amazon can' },
] as const

function AskOnce({ title, sub, list, yes, no = 'No', tone, busy, problem, onClose, onYes, children }: { problem?: string | null; title: string; sub?: string; list?: string[]; yes: string; no?: string; tone?: 'danger'; busy: boolean; onClose: () => void; onYes: () => void; children?: ReactNode }) {
  return (
    <Modal open onClose={() => { if (!busy) onClose() }} size="md" sheet title={title} subtitle={sub}
      footer={<Foot problem={problem}><Button data-autofocus onClick={onClose}>{no}</Button><Button variant={tone ?? 'primary'} heldReason={busy ? 'One moment…' : null} onClick={onYes}><SteadyWords now={busy ? 'One moment…' : yes} all={[yes, 'One moment…']} /></Button></Foot>}>
      <div className={s.form}>{children}{list && <ul className="nds-grid-confirm-list">{list.map((line) => <li key={line}>{line}</li>)}</ul>}</div>
    </Modal>
  )
}

/** `open`: shows an order at a tab (the list opens the window, the window changes its tab). */
export function useOrderActs(open: (order: ActOrder, tab: OrderTab, hint?: OrderHint) => void): OrderActs {
  const { toast } = useToast()
  const router = useRouter()
  const [ask, setAsk] = useState<{ order: ActOrder; ask: Ask } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [speed, setSpeed] = useState<string>('Standard')

  const [wrong, setWrong] = useState<string | null>(null)
  const asking = useRef(false)
  useEffect(() => { asking.current = ask !== null }, [ask])
  const clear = useCallback(() => setWrong(null), [])
  const fail = useCallback((words: string) => { setWrong(words); if (!asking.current) toast(words, 'danger', { duration: 8_000 }) }, [toast])
  const offer = useCallback((words: string, undo?: () => Promise<string | null>, after?: string) => toast(undo ? <UndoWords words={words} undo={undo} after={after} /> : words, 'success', { duration: undo ? 10_000 : 5_000 }), [toast])

  /** One press: busy while it runs, the answer in words, then everybody who shows the order reads it again. */
  const step = useCallback(async (order: ActOrder, work: () => Promise<act.Problem>, done: string, undo?: () => Promise<act.Problem>): Promise<boolean> => {
    setBusy(order.id); setWrong(null)
    const problem = await work()
    setBusy(null)
    if (problem) fail(problem)
    else { setAsk(null); offer(done, undo && (async () => { const wrong = await undo(); changedOrder(order.id); return wrong })) }
    changedOrder(order.id)
    return !problem
  }, [fail, offer])

  /** What a window needs to know of the order, from what was read already when it is there. */
  const reading = useCallback(async (order: ActOrder): Promise<OrderWindowData | null> => {
    const known = knownOrder(order.id)
    if (known) return known
    setBusy(order.id)
    const answer = await readOrder(order.id)
    setBusy(null)
    if (!answer.data) fail(answer.error ?? 'This order could not be read.')
    return answer.data
  }, [fail])

  const decide = useCallback(async (order: ActOrder, decision: 'SAFE' | 'BLOCKED' | null) => {
    const data = await reading(order)
    if (!data) return
    const id = data.buyer.id
    if (!id) { fail('Amazon hides who this buyer is: nobody can keep a decision about them.'); return }
    const before = data.buyer.decision?.id === 'SAFE' ? 'SAFE' as const : data.buyer.decision?.id === 'CHECK' ? 'CHECK' as const : data.buyer.decision ? 'BLOCKED' as const : null
    const done = decision === 'SAFE' ? 'This buyer is safe. The order can ship.' : decision === 'BLOCKED' ? 'Blocked. Their open orders get no label until somebody presses “Ship anyway”.' : 'The old mark is gone.'
    // An old mark names nobody: putting it back would look like a new block by you.
    await step(order, () => act.decide(id, decision), done, data.buyer.decision?.id === 'OLD_MARK' ? undefined : () => act.decide(id, before))
  }, [reading, fail, step])

  const moveAway = useCallback((order: ActOrder) => step(order, async () => (await act.toTrash([order.id])).error, 'In the trash. It is in no list and in no ship queue now.', async () => (await act.fromTrash([order.id])).error), [step])

  const run = useCallback((id: ActId, order: ActOrder, about?: string | null) => {
    if (busy) return
    setWrong(null)
    const with_ = async (make: (data: OrderWindowData) => Ask) => { const data = await reading(order); if (data) setAsk({ order, ask: make(data) }) }
    switch (id) {
      case 'label': open(order, 'parcels', { label: true }); return
      case 'enter_tracking': open(order, 'parcels', { track: true }); return
      case 'check_void': case 'open_parcels': open(order, 'parcels'); return
      case 'reply': case 'copy_reply': case 'write': case 'open_messages': open(order, 'messages', { write: true }); return
      case 'ask_address': open(order, 'messages', { write: true, words: 'ask_address' }); return
      case 'change_size': open(order, 'messages'); return
      case 'keep_size': open(order, 'messages', { step: 'keep' }); return
      case 'size_any': void with_((data) => ({ kind: 'size', data, size: about })); return
      case 'look_channel': { const link = orderOnChannel({ channel: order.channel, marketplace: order.market, number: order.number }); if (link) window.open(link.url, '_blank', 'noopener,noreferrer'); return }
      case 'release': void step(order, () => act.release([order.id]), 'Released. It can ship now.'); return
      case 'wake': void step(order, () => act.wake([order.id]), 'It is back in the ship queue.'); return
      case 'hold': void with_((data) => ({ kind: 'hold', noParcel: data.parcels.length === 0 })); return
      case 'ship_anyway': setAsk({ order, ask: { kind: 'anyway' } }); return
      case 'mcf': setAsk({ order, ask: { kind: 'mcf' } }); return
      case 'ship_part': setAsk({ order, ask: { kind: 'part' } }); return
      case 'cancel_amazon': if (about) void step(order, () => act.cancelAtAmazon(about), 'Amazon cancelled it. No parcel leaves.'); return
      case 'cancel': case 'confirm_cancel': setAsk({ order, ask: { kind: 'cancel', buyerAsked: id === 'confirm_cancel' } }); return
      case 'answer_cancel': {
        if (order.need?.kind !== 'CANCELLED_BUT_SHIPPED') { setAsk({ order, ask: { kind: 'answer' } }); return }
        void (async () => {
          setBusy(order.id)
          const answer = await act.readWent(order.id)
          setBusy(null)
          if (answer.data?.went) setAsk({ order, ask: { kind: 'went', went: answer.data.went } })
          else { fail(answer.error ?? 'Somebody answered this already.'); changedOrder(order.id) }
        })()
        return
      }
      case 'look_change': void (async () => {
        setBusy(order.id)
        const answer = await act.lookAtChange(order.id)
        setBusy(null)
        if (answer.data) toast(answer.data.words, answer.data.state === 'DONE' ? 'success' : 'info', { duration: 7_000 })
        else fail(answer.error)
        changedOrder(order.id)
      })(); return
      case 'buyer_safe': void decide(order, 'SAFE'); return
      case 'block_buyer': void with_((data) => ({ kind: 'block', data })); return
      case 'clear_mark': void decide(order, null); return
      case 'tax': void with_((data) => ({ kind: 'tax', data })); return
      case 'address': void (async () => {
        setBusy(order.id)
        const answer = await get<{ shipTo?: ShipTo | null }>(`/orders/${encodeURIComponent(order.id)}`)
        setBusy(null)
        if (answer.data) setAsk({ order, ask: { kind: 'address', shipTo: answer.data.shipTo ?? null } })
        else fail(answer.error)
      })(); return
      case 'link_product': router.push(`/products?search=${encodeURIComponent(about ?? '')}`); return
      case 'open_product': router.push(about ? `/products/${encodeURIComponent(about)}` : '/products'); return
      case 'tag': setAsk({ order, ask: { kind: 'tag' } }); return
      case 'trash': if (mustShip(order)) setAsk({ order, ask: { kind: 'trash' } }); else void moveAway(order); return
      case 'put_back': void step(order, async () => (await act.fromTrash([order.id])).error, 'It is back in every list.', async () => (await act.toTrash([order.id])).error); return
      case 'return': setAsk({ order, ask: { kind: 'return' } }); return
      case 'refund': void (async () => {
        const data = await reading(order)
        if (!data) return
        // Money goes back for goods that come back: with no return yet, the return is the first step.
        const back = about ? data.returns.find((r) => r.id === about) : data.returns.find((r) => r.paidBackCents === null)
        setAsk({ order, ask: back ? { kind: 'payback', returnId: back.id } : { kind: 'return' } })
      })()
    }
  }, [busy, open, reading, step, moveAway, decide, fail, toast, router])

  const press = useCallback((verb: Verb, order: ActOrder) => { if (!verb.held) run(verb.id, order, verb.about) }, [run])
  const close = () => { setAsk(null); setWrong(null) }
  const working = busy !== null

  let windows: ReactNode = null
  if (ask) {
    const { order } = ask
    const now = ask.ask
    const who = order.buyer
    switch (now.kind) {
      case 'cancel': windows = (
        <CancelWindow order={order} buyerAsked={now.buyerAsked} onClose={close} onDone={(asked) => {
          setAsk(null)
          toast(asked ?? `Order ${order.number} is cancelled.`, asked ? 'info' : 'success', { duration: asked ? 12_000 : 7_000 })
          changedOrder(order.id)
        }} />
      ); break
      case 'went': windows = (
        <ShippedAnswer problem={wrong} number={order.number} channel={order.channelName} went={now.went} busy={working} onClose={close} onShipped={(takePieces) => void (async () => {
          setBusy(order.id); setWrong(null)
          const answer = await act.sayItShipped(order.id, takePieces)
          setBusy(null)
          if (answer.error !== null) fail(answer.error)
          else {
            setAsk(null)
            const undo = async () => { const wrong = await act.putPiecesBack(order.id); changedOrder(order.id); return wrong }
            offer(wentWords(answer.data), answer.data.took > 0 ? undo : undefined, 'The pieces are back in stock. The order stays shipped.')
          }
          changedOrder(order.id)
        })()} />
      ); break
      case 'answer': windows = <CancelAnswer problem={wrong} number={order.number} channel={order.channelName} open busy={working} onClose={close} onAnswer={(cancelled) => void step(order, () => act.answerCancel(order.id, cancelled), cancelled ? 'The order is cancelled. The stock is back.' : 'The order stands. It can ship.')} />; break
      case 'hold': windows = (
        <HoldWindow problem={wrong} number={order.number} who={who} shipBy={order.shipBy?.at ?? null} noParcel={now.noParcel} amazonLate={lateAtAmazon([order])} busy={working} onClose={close} onHold={({ reason, until, note }) => void (async () => {
          const held = await step(order, () => act.hold([order.id], reason, until), until ? 'On hold. It ends by itself before the ship-by time.' : 'On hold until you release it.', () => act.release([order.id]))
          if (held && note) { const wrong = await act.addNote(order.id, note); if (wrong) fail(`The note was not saved. ${wrong}`); changedOrder(order.id) }
        })()} />
      ); break
      case 'tag': windows = (
        <TagWindow problem={wrong} count={1} has={(knownOrder(order.id)?.row.tags ?? order.tags ?? []).map((t) => t.name)} busy={working} onClose={close} onTag={(name, on) => void step(order, async () => (await act.tagOrders([order.id], name, on)).error, on ? `Tag “${name}” is on this order.` : `Tag “${name}” is off.`, async () => (await act.tagOrders([order.id], name, !on)).error)} />
      ); break
      case 'address': windows = (
        <ShipToModal orderId={order.id} initial={formFromShipTo(now.shipTo)} onClose={close}
          onSaved={(warnings) => { setAsk(null); toast(warnings[0] ? `Address saved. ${warnings[0]}` : 'Address saved. The label uses it.', warnings[0] ? 'warning' : 'success', { duration: 7_000 }); changedOrder(order.id) }}
          onUnsure={() => changedOrder(order.id)} />
      ); break
      case 'tax': windows = (
        <TaxWindow path={`/orders/${encodeURIComponent(order.id)}/tax`} who={now.data.buyer.name} start={{ ...now.data.buyer.tax, fiscalKind: now.data.buyer.company ? 'B2B' : 'B2C' }} buyer={now.data.papers.buyer} onClose={close} onSaved={() => {
          setAsk(null)
          offer('Saved. The invoice will say it.')
          changedOrder(order.id)
        }} />
      ); break
      case 'size': windows = (
        <SizeWindow order={now.data} start={now.size} onClose={close} onWrite={() => { setAsk(null); open(order, 'messages', { write: true }) }} onDone={(answer, size) => {
          setAsk(null)
          if (answer.state === 'DONE') offer(answer.words || `Size ${size} is sent.`, async () => { const back = await act.undoSize(order.id, answer.changeId); changedOrder(order.id); return back.error })
          else toast(answer.words, 'warning', { duration: 12_000 })
          changedOrder(order.id)
        }} />
      ); break
      case 'block': windows = <AskOnce problem={wrong} title={`Block ${now.data.buyer.name ?? 'this buyer'}?`} list={['Their open orders get no label until somebody presses “Ship anyway”', 'New orders of theirs wait on hold too', 'Your name and the day stand beside it. You can take it back']} yes="Block the buyer" tone="danger" busy={working} onClose={close} onYes={() => void decide(order, 'BLOCKED')} />; break
      case 'anyway': windows = <AskOnce problem={wrong} title="Ship it although the buyer is blocked?" sub={`${order.number}${who ? ` · ${who}` : ''}`} list={['Only this order can ship', 'The buyer stays blocked: their next order waits again']} yes="Ship anyway" busy={working} onClose={close} onYes={() => void step(order, () => act.release([order.id], true), 'This order can ship. The buyer stays blocked.')} />; break
      case 'trash': windows = <AskOnce problem={wrong} title={`Move order ${order.number} to the trash?`} list={['It must still ship: in the trash no ship queue shows it', 'You can put it back any time']} yes="Move to trash" tone="danger" busy={working} onClose={close} onYes={() => void moveAway(order)} />; break
      case 'part': windows = <AskOnce problem={wrong} title="Ship what is here now?" sub={`${order.number}${who ? ` · ${who}` : ''}`} list={['One parcel leaves with what is here', 'The rest waits on hold for the stock, in a second parcel']} yes="Ship what we have" busy={working} onClose={close} onYes={() => void (async () => { if (await step(order, () => act.shipPart(order.id), 'Two parcels: the first can leave now.')) open(order, 'parcels') })()} />; break
      case 'mcf': windows = (
        <AskOnce problem={wrong} title="Let Amazon ship it?" sub={`${order.number}${who ? ` · ${who}` : ''}`} yes="Let Amazon ship" busy={working} onClose={close} onYes={() => void step(order, () => act.letAmazonShip(order.id, speed), 'Amazon has it. The tracking comes by itself.')}>
          <Banner tone="info" title="Amazon packs it from its own warehouse">Amazon asks money for it, as in its price list. Its stock goes down, yours does not.</Banner>
          <div role="radiogroup" aria-label="How fast" className={s.choices}>{SPEEDS.map((one) => <RadioCard key={one.id} name="mcf-speed" checked={speed === one.id} selected={speed === one.id} onChange={() => setSpeed(one.id)} title={one.title} description={one.what} />)}</div>
        </AskOnce>
      ); break
      // The questions of Returns: a return is written down and paid in the same way everywhere.
      case 'return': windows = <NewReturn orderId={order.id} onClose={close} onMade={(id, here) => { setAsk(null); changedOrder(order.id); if (here) router.push(stationAddress(id)); else open(order, 'returns') }} />; break
      case 'payback': windows = <PayOneReturn returnId={now.returnId} onClose={() => { changedOrder(order.id); close() }} />
    }
  }
  return { run, press, busy, offer, fail, wrong, clear, windows }
}
