'use client'

/**
 * One buyer on one page: the job that waits on top (tax data, "is this buyer safe?"), their orders, chats, addresses and notes. A
 * press on an order opens the one order window; Back comes here again. Blocking has the name and the day of who did it.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Copy, FileText, MapPin, MessageSquare, Merge, Tag as TagIcon } from 'lucide-react'
import type { BuyerDecision, BuyerDetail } from '@nexus/shared/buyers'
import { Banner, Card, KeyValue, Thumbnail, useNarrow } from '@/design-system/components'
import { NextStepHero } from '@/design-system/components/NextStepHero'
import { DetailModal } from '@/design-system/patterns'
import { Button, SegmentedControl, Skeleton, Tag } from '@/design-system/primitives'
import { useToastOverWindow } from '@/lib/toast-over-window'
import Link from '@/lib/workspaces/Link'
import { usePublishOrderList, type OrderList } from '../../fulfillment/outbound/_lib/orderList'
import { countryWords, euros } from '../../insights/_lib/words'
import { copyWords } from '../../messages/_lib/clipboard'
import { messagesHref } from '../../messages/_lib/messagesRoutes'
import { dateWords, momentWords } from '../../messages/_lib/timeWords'
import { ChannelMark } from '../../messages/_parts/ChannelMark'
import { boughtWords, moreLinesWords, pieceWords, plural, productWords, totalWords } from '../_lib/words'
import { StatePill } from '../_parts/cells'
import { useTold } from '../_parts/useTold'
import { useOrders } from '../_shell/OrdersShell'
import * as act from '../_window/acts'
import { Notes, type NoteStore } from '../_window/Notes'
import { openOrder } from '../_window/orderDoor'
import { TagWindow } from '../_window/TagWindow'
import { TaxFields, taxFormOf } from '../_window/TaxFields'
import { changedOrder } from '../_window/useOrder'
import w from '../_window/orderWindow.module.css'
import b from './buyers.module.css'
import { DECISION_WORDS, languageWords, monthWords, stateOf } from './words'
import { prefetchBuyer, useBuyer } from './useBuyer'

const FEW = 4
const NO_RIGHT = 'You do not have the right to change buyers. Ask the owner.'
const OPEN = new Set(['PENDING', 'TO_SHIP', 'NO_STOCK', 'WAITS_SIZE', 'WAITS_ADDRESS', 'ON_HOLD', 'CANCEL_ASKED', 'LABEL_READY'])

export interface BuyerWindowProps {
  buyerId: string
  /** The list it was opened from: J and K walk it. */
  ids: string[]; listName: string; offset: number; total: number | null
  /** The tags buyers have now. */
  tags: readonly string[]
  /** An order of this buyer is open: only that window stands, and this one is back when it closes. */
  away: boolean
  /** The person pressed "Add tax data". */
  wantsTax: boolean
  onGo: (id: string) => void; onClose: () => void
}

export function BuyerWindow({ buyerId, ids, listName, offset, total, tags, away, wantsTax, onGo, onClose }: BuyerWindowProps) {
  useToastOverWindow()
  const narrow = useNarrow()
  const { has } = useOrders()
  const { data: buyer, error, status, refresh } = useBuyer(buyerId)
  const [tagging, setTagging] = useState(false)
  const told = useTold()
  const held = has('customers.edit') ? null : NO_RIGHT
  const place = ids.indexOf(buyerId)
  const ready = !!buyer
  useEffect(() => { if (!ready) return; prefetchBuyer(ids[place + 1]); if (place > 0) prefetchBuyer(ids[place - 1]) }, [ready, ids, place])
  usePublishOrderList(useMemo<OrderList | null>(() => (buyer ? { name: `Orders of ${buyer.name ?? buyer.email}`, page: 'Buyers', rows: buyer.orderList.map((row) => ({ id: row.id, ref: row.number, who: row.channelName })) } : null), [buyer]))
  if (away) return null

  const write = () => { if (buyer?.newest) openOrder(buyer.newest.id, 'messages', { write: true }) }
  const setTags = async (name: string, on: boolean) => {
    if (!buyer) return
    const before = buyer.tags
    const next = on ? [...new Set([...before, name])] : before.filter((tag) => tag !== name)
    setTagging(false)
    const wrong = await act.buyerTags(buyer.id, next)
    if (wrong) told.fail(wrong); else told.done(on ? `Tag “${name}” is on.` : `Tag “${name}” is off.`, () => act.buyerTags(buyer.id, before))
    changedOrder(null)
  }
  return (
    <>
      <DetailModal
        open onClose={onClose} fixedHeight
        title={buyer ? <span className={w.title}>{buyer.name ?? buyer.email}</span> : error ? 'Buyer' : <Skeleton width={200} height={18} />}
        subtitle={buyer ? [[buyer.city, buyer.country && countryWords(buyer.country)].filter(Boolean).join(', ') || 'Place not known', plural(buyer.orders, 'order'), buyer.spentCents !== undefined && `bought for ${euros(buyer.spentCents)}`].filter(Boolean).join(' · ') : error ? null : <Skeleton width={260} height={14} />}
        meta={!buyer ? (error ? undefined : <Skeleton width={180} height={20} />) : <>{buyer.channels.map((one) => <ChannelMark key={one.id} channel={one.id} market={one.id === buyer.newest?.channel ? buyer.market : null} />)}{buyer.company && <Tag tone="neutral">Company</Tag>}{buyer.tags.map((tag) => <Tag key={tag} tone="info">{tag}</Tag>)}</>}
        actions={buyer && <><Button size="sm" touch={narrow} heldReason={!has('messages.view') ? 'You cannot read the chats. Ask the owner for the right.' : buyer.newest ? null : 'This buyer has no order to write about'} onClick={write}><MessageSquare size={13} aria-hidden /> Write</Button><Button size="sm" touch={narrow} heldReason={held} onClick={() => setTagging(true)}><TagIcon size={13} aria-hidden /> Tag</Button></>}
        nav={{ ids, current: buyerId, onGo, noun: 'buyer', listLabel: listName, offset, total: total ?? undefined }}
        lead={buyer ? <Lead buyer={buyer} held={held} narrow={narrow} /> : error ? <NextStepHero tone="danger" icon="alert" title={status === 404 ? 'This buyer is not here' : 'This buyer could not be read'} description={error} action={status === 404 ? undefined : <Button variant="primary" touch={narrow} onClick={() => void refresh()}>Try again</Button>} /> : undefined}
      >
        {!buyer ? (error ? null : <div className={w.grid} aria-hidden><div className={w.col}><Skeleton height={220} radius={12} /><Skeleton height={260} radius={12} /></div><div className={w.col}><Skeleton height={140} radius={12} /><Skeleton height={160} radius={12} /></div></div>) : (
          <>
            {error && <Banner tone="warning" title="The buyer could not be read again" action={<Button size="sm" onClick={() => void refresh()}>Try again</Button>}>What you see is the last read. {error}</Banner>}
            <Body key={buyer.id} buyer={buyer} held={held} narrow={narrow} wantsTax={wantsTax} />
          </>
        )}
      </DetailModal>
      {tagging && buyer && <TagWindow count={1} what="buyer" used={tags} has={buyer.tags} busy={false} onClose={() => setTagging(false)} onTag={(name, on) => void setTags(name, on)} />}
    </>
  )
}

/** A long address goes on in the next line behind the @, not in the middle of a word. */
const MailWords = ({ mail }: { mail: string }) => { const at = mail.lastIndexOf('@') + 1; return <>{mail.slice(0, at)}<wbr />{mail.slice(at)}</> }

function useDecide(buyer: BuyerDetail) {
  const told = useTold()
  const [busy, setBusy] = useState<BuyerDecision | null>(null)
  const was = buyer.decision?.id ?? null
  const decide = async (next: BuyerDecision) => {
    if (busy) return
    setBusy(next)
    const wrong = await act.decide(buyer.id, next)
    setBusy(null)
    if (wrong) told.fail(wrong)
    else told.done(next === 'BLOCKED' ? 'Blocked. No new label for this buyer.' : next === 'SAFE' ? 'Safe. Their orders can go.' : 'Their orders wait for your look.', was === 'OLD_MARK' ? undefined : () => act.decide(buyer.id, was))
    changedOrder(null)
  }
  return { busy, decide }
}

function Lead({ buyer, held, narrow }: { buyer: BuyerDetail; held: string | null; narrow: boolean }) {
  const { busy, decide } = useDecide(buyer)
  const state = stateOf(buyer)
  const wait = held ?? (busy ? 'One moment…' : null)
  if (buyer.taxMissing.length) {
    const order = buyer.taxOrder
    return (
      <NextStepHero tone="warning" title="The tax data is not complete" description={order ? `The invoice of ${order.number} (${totalWords(order)}) waits for it.` : 'The next invoice needs it.'}
        action={order ? <Button variant="primary" touch={narrow} onClick={() => openOrder(order.id, 'messages', { write: true })}>Ask the buyer</Button> : undefined} />
    )
  }
  if (buyer.decision?.id !== 'CHECK' && buyer.decision?.id !== 'OLD_MARK') return null
  const old = buyer.decision.id === 'OLD_MARK'
  return (
    <NextStepHero tone="warning" title={old ? 'This buyer was marked Rejected in the past' : 'Is this buyer safe?'} description={old ? 'Nobody noted by whom. It stops nothing: their parcels can ship.' : `${state?.why ?? 'Look before you ship'}. Their orders stand in “Needs you”.`}
      action={<span className={w.heroBtns}><Button variant="primary" touch={narrow} heldReason={wait} onClick={() => void decide('SAFE')}>{old ? 'Take the mark away' : 'Safe, ship it'}</Button><Button touch={narrow} heldReason={wait} onClick={() => void decide('BLOCKED')}>Block the buyer</Button></span>} />
  )
}

function Body({ buyer, held, narrow, wantsTax }: { buyer: BuyerDetail; held: string | null; narrow: boolean; wantsTax: boolean }) {
  const told = useTold()
  const now = new Date()
  const size = narrow ? 'md' as const : 'xs' as const
  const { busy, decide } = useDecide(buyer)
  const [all, setAll] = useState(false)
  const [taxOpen, setTaxOpen] = useState(wantsTax || buyer.company || buyer.taxMissing.length > 0 || !!buyer.tax.partitaIva)
  const shown = all ? buyer.orderList : buyer.orderList.slice(0, FEW)
  const more = buyer.orders - shown.length
  const chosen: string = busy ?? (buyer.decision?.id === 'OLD_MARK' ? '' : buyer.decision?.id ?? 'SAFE')
  const notes = useMemo<NoteStore>(() => ({ add: (words) => act.addBuyerNote(buyer.id, words), change: (noteId, what) => act.changeBuyerNote(buyer.id, noteId, what), changed: () => changedOrder(null) }), [buyer.id])
  const [counting, setCounting] = useState(false)
  const count = async () => { setCounting(true); const wrong = await act.countAgain(buyer.id); setCounting(false); if (wrong) told.fail(wrong); else told.done('Counted again.'); changedOrder(null) }
  const open = buyer.orderList.find((row) => row.channel !== 'AMAZON' && row.ships === 'US' && OPEN.has(row.state))

  const join = async (other: { id: string; name: string | null; email: string }) => {
    const wrong = await act.joinBuyers(buyer.id, other.id)
    if (wrong) told.fail(wrong); else told.done(`${other.name ?? other.email} and this buyer are one now.`, () => act.takeApart(other.id))
    changedOrder(null)
  }
  const apart = async (other: { id: string; name: string | null; email: string }) => {
    const wrong = await act.takeApart(other.id)
    if (wrong) told.fail(wrong); else told.done(`${other.name ?? other.email} stands alone again.`, () => act.joinBuyers(buyer.id, other.id))
    changedOrder(null)
  }
  const item = (key: string, name: ReactNode, sub: ReactNode, end: ReactNode) => <div key={key} className={w.item}><span className={w.grow}><span className={w.name}>{name}</span><span className={w.sub}>{sub}</span></span>{end}</div>

  return (
    <div className={w.grid}>
      <div className={w.col}>
        {taxOpen && <TaxCard buyer={buyer} held={held} narrow={narrow} />}
        <Card header={`Orders (${buyer.orders})`} headingLevel={3} padded={false}>
          {shown.map((row) => (
            <div key={row.id} className={w.item}>
              <Thumbnail src={row.lines[0]?.image ?? null} alt="" />
              <span className={w.grow}><Button variant="link" inline className={w.tap} onClick={() => openOrder(row.id)}>{row.number}</Button><span className={w.sub}>{[productWords(row.lines[0]), row.lines[0] && pieceWords(row.lines[0]), moreLinesWords(row), boughtWords(row.boughtAt, now), narrow && totalWords(row)].filter(Boolean).join(' · ')}</span></span>
              <StatePill row={row} />{!narrow && <span className={`${w.name} ${w.right}`}>{totalWords(row)}</span>}
            </div>
          ))}
          {buyer.orderList.length === 0 && item('none', 'No order', 'Nothing is left of what they bought.', null)}
          {more > 0 && item('more', '', `${plural(more, 'older order')}${buyer.returns ? ` · ${buyer.returns} of ${buyer.orders} sent back` : ' · nothing sent back'}`, buyer.orderList.length > shown.length ? <Button size={size} touch={narrow} onClick={() => setAll(true)}>Show {buyer.orderList.length < buyer.orders ? `the newest ${buyer.orderList.length}` : `all ${buyer.orders}`}</Button> : null)}
        </Card>
        <Card header="Chats" headingLevel={3} padded={false}>
          {buyer.chats === null ? item('no', 'You cannot see the chats', 'Ask the owner for the right to read messages.', null)
            : buyer.chats.length === 0 ? item('none', 'No chat yet', 'Nobody wrote.', <Button size={size} touch={narrow} heldReason={buyer.newest ? null : 'There is no order to write about'} onClick={() => { if (buyer.newest) openOrder(buyer.newest.id, 'messages', { write: true }) }}>Write</Button>)
              : buyer.chats.map((chat) => item(chat.id, <span className={w.row}><ChannelMark channel={chat.channel} market={null} />{chat.words}</span>, momentWords(chat.lastAt, now), <Button size={size} touch={narrow} asChild><Link href={`${messagesHref('chats')}?view=all&chat=${encodeURIComponent(chat.id)}`}>Open</Link></Button>))}
        </Card>
        {(buyer.maybeSame.length > 0 || buyer.joinedWith.length > 0) && (
          <Card header="The same person" description="Orders, chats and notes stand together. Nothing changes at a channel." headingLevel={3} padded={false}>
            {buyer.joinedWith.map((other) => item(other.id, other.name ?? other.email, `${other.email}${other.at ? ` · joined ${dateWords(other.at)}` : ''}${other.by ? ` by ${other.by}` : ''}`, <Button size={size} touch={narrow} heldReason={held} onClick={() => void apart(other)}>Take apart</Button>))}
            {buyer.maybeSame.map((other) => item(other.id, `Maybe ${other.name ?? other.email}`, `${other.email} · ${other.why}`, <Button size={size} touch={narrow} heldReason={held} onClick={() => void join(other)}><Merge size={13} aria-hidden />Join</Button>))}
          </Card>
        )}
      </div>
      <div className={w.col}>
        <Card header="Can we ship to this buyer?" headingLevel={3}>
          <SegmentedControl ariaLabel="Can we ship to this buyer?" value={chosen} disabled={!!held} options={[{ value: 'SAFE', label: 'Safe' }, { value: 'CHECK', label: 'Check first' }, { value: 'BLOCKED', label: 'Blocked' }]} onChange={(next) => { if (next !== chosen) void decide(next as BuyerDecision) }} />
          <p className={`${w.note} ${w.gap} ${b.answer}`}>{buyer.decision?.id === 'BLOCKED' && !busy && <><b>{buyer.decision.words}.</b> </>}{chosen ? DECISION_WORDS[chosen as BuyerDecision] : 'Marked Rejected in the past. It stops nothing: choose one.'}{held && ` ${held}`}</p>
          {buyer.why.length > 0 && <p className={`${w.note} ${w.gap}`}><b>Why Nexus asks:</b> {buyer.why.join(', ')}.</p>}
          <div className={w.kvBtns}><Button size={size} touch={narrow} variant="quiet" heldReason={held ?? (counting ? 'Counting…' : null)} title="Their orders, the money and the risk" onClick={() => void count()}>Count again</Button></div>
        </Card>
        <Card header="What we know" headingLevel={3}>
          <KeyValue columns={2} phoneColumns={2} labelCase="sentence" items={[
            { label: 'First order', value: buyer.firstOrderAt ? monthWords(buyer.firstOrderAt) : 'Not known' }, { label: 'Sent back', value: buyer.returns ? `${buyer.returns} of ${buyer.orders}` : 'Nothing' },
            { label: 'Usual size', value: buyer.sizes ?? 'Not known' }, { label: 'Writes in', value: languageWords(buyer.language) ?? 'Not known' }, { label: 'E-mail', value: <span className={b.address}><MailWords mail={buyer.email} /></span> }, { label: 'Phone', value: buyer.phone ?? 'Not known' },
          ]} />
          {!taxOpen && <div className={w.kvBtns}><Button size={size} touch={narrow} heldReason={held} onClick={() => setTaxOpen(true)}><FileText size={13} aria-hidden />Add tax data</Button></div>}
        </Card>
        <Card header="Addresses" headingLevel={3}>
          {buyer.addresses.length === 0 && <p className={w.note}>No address of this buyer is known.</p>}
          {buyer.addresses.slice(0, 3).map((one, i) => {
            const words = [...one.lines, one.country && countryWords(one.country)].filter(Boolean).join('\n')
            return (
              <div key={words} className={b.place}>
                <p className={b.address}><b>{one.lines[0]}</b><br />{[...one.lines.slice(1), one.country && countryWords(one.country)].filter(Boolean).join(', ')}<br />last used {momentWords(one.lastAt, now)}</p>
                <div className={b.btns}>
                  <Button size={size} touch={narrow} onClick={() => void copyWords(words).then((ok) => (ok ? told.done('Address copied.') : told.fail('The browser did not allow it. Mark the words and copy them.')))}><Copy size={13} aria-hidden />Copy</Button>
                  {i === 0 && <Button size={size} touch={narrow} heldReason={open ? null : 'An address belongs to an order, and no order of this buyer is open'} onClick={() => { if (open) openOrder(open.id) }}><MapPin size={13} aria-hidden />Change it in the open order</Button>}
                </div>
              </div>
            )
          })}
        </Card>
        <Notes store={notes} notes={buyer.notes} acts={{ offer: told.done, fail: told.fail }} held={held} />
      </div>
    </div>
  )
}

/** Saved once, every invoice from now on uses it. With an order that waits, the invoice is made in the same press. */
function TaxCard({ buyer, held, narrow }: { buyer: BuyerDetail; held: string | null; narrow: boolean }) {
  const told = useTold()
  const { has } = useOrders()
  const [form, setForm] = useState(() => taxFormOf(buyer.tax))
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<{ words: string; field: string | null } | null>(null)
  const start = taxFormOf(buyer.tax)
  const changed = (Object.keys(form) as (keyof typeof form)[]).some((key) => form[key] !== start[key])
  const complete = form.fiscalKind === 'B2C' || (!!form.partitaIva.trim() && !!(form.codiceDestinatario.trim() || form.pecEmail.trim()))
  const order = buyer.taxOrder
  const withInvoice = !!order && has('orders.edit')
  const save = async (invoice: boolean) => {
    if (busy) return
    setBusy(true); setProblem(null)
    const answer = await act.saveTax(`/buyers/${encodeURIComponent(buyer.id)}/tax`, { ...form, ...(order ? { orderId: order.id } : {}) })
    if (!answer.data) { setBusy(false); setProblem({ words: answer.error, field: typeof answer.body?.field === 'string' ? answer.body.field : null }); return }
    let words = answer.data.orders ? `Tax data saved. ${plural(answer.data.orders, 'order')} without an invoice ${answer.data.orders === 1 ? 'uses' : 'use'} it.` : 'Tax data saved.'
    if (invoice && order) {
      const made = await act.makeInvoices([order.id])
      if (made.error !== null || !(made.data.newlyIssued || made.data.alreadyIssued)) told.fail(`The tax data is saved, but the invoice of ${order.number} was not made. ${made.error ?? made.data.errors[0]?.error ?? ''}`)
      else words = `Tax data saved. The invoice of ${order.number} is made.`
    }
    setBusy(false)
    told.done(words)
    changedOrder(null)
  }
  const wait = held ?? (busy ? 'Saving…' : null)
  return (
    <Card header="Tax data for the invoice" description="For their next orders, and for the ones that have not left yet. Older orders stay as they are." headingLevel={3}>
      <TaxFields form={form} onForm={setForm} problem={problem} onEnter={() => { if (!wait && changed) void save(false) }} />
      <div className={w.kvBtns}>
        {withInvoice && <Button size={narrow ? 'md' : 'sm'} touch={narrow} variant="primary" heldReason={wait ?? (complete ? null : 'Fill in the red fields first')} onClick={() => void save(true)}>Save and make the invoice</Button>}
        <Button size={narrow ? 'md' : 'sm'} touch={narrow} heldReason={wait ?? (changed ? null : 'Nothing is changed')} onClick={() => void save(false)}>{withInvoice ? 'Only save' : 'Save'}</Button>
        {problem && !problem.field && <span className={w.wrong} role="alert" title={problem.words}>Not saved. {problem.words}</span>}
      </div>
    </Card>
  )
}
