'use client'

/** The first tab: the goods and what the buyer says left, the money and the way back right. */
import { useState } from 'react'
import { Copy, MessageSquare, Printer, Trash2, Truck } from 'lucide-react'
import { gradeName, REASON_IDS, REASONS, type ReasonId, type ReturnWindow } from '@nexus/shared/returns'
import { Banner, Card, Listbox, Thumbnail, useNarrow } from '@/design-system/components'
import { MilestoneTracker } from '@/design-system/components/MilestoneTracker'
import { Button, Input, Pill, Tag } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import Link from '@/lib/workspaces/Link'
import { copyWords } from '../../../messages/_lib/clipboard'
import type { ReturnActs } from '../_asks/useReturnActs'
import { WAIT, usePress } from '../_asks/ask'
import { useSwapAnswer } from '../_asks/SwapAsks'
import { deskOf, drop, press } from '../_lib/api'
import { printPapers } from '../_lib/returnPaper'
import { useTold } from '../_lib/useTold'
import { buyerOf, cash, eur, firstName, moment, photosOf, pieceTitle, plural, quoted, saysOf } from '../_lib/words'
import { NameLine, Photos, pieceSub, SizeTile } from '../_parts/parts'
import type { ReturnTab } from './returnDoor'
import { changedReturn } from './useReturn'
import s from './returnWindow.module.css'

/** Why this person may only read here; null = they work on returns. */
function useMayNot(): string | null {
  const { status, has } = useAuth()
  return status === 'authed' && !has('returns.process') ? 'You do not have the right for this. Ask the owner.' : null
}

const GRADE_TONE = { NEW: 'success', LIKE_NEW: 'success', GOOD: 'info', DAMAGED: 'warning', UNUSABLE: 'danger' } as const

export function Overview({ data, acts, onTab }: { data: ReturnWindow; acts: ReturnActs; onTab: (tab: ReturnTab) => void }) {
  const narrow = useNarrow()
  const { row } = data
  const now = new Date()
  const next = data.way.findIndex((step) => !step.done)
  const photos = photosOf(row)
  return (
    <div className={s.grid}>
      <div className={s.col}>
        <Told data={data} />
        <Card header="The goods" headingLevel={3} padded={false} headerAction={<Pill tone={row.goods.tone} dot size="sm">{row.goods.words}</Pill>}>
          <div className={s.track}><MilestoneTracker label="The way of the goods" layout={narrow ? 'compact' : 'horizontal'} hideStateWords steps={data.way.map((step, i) => ({ id: step.id, label: step.name, state: step.done ? 'done' as const : i === next ? 'current' as const : 'todo' as const, note: step.sub ?? (step.at ? moment(step.at, now) : null) }))} /></div>
          {row.pieces.map((piece) => (
            <div className={s.item} key={piece.id}>
              <Thumbnail src={piece.image} alt="" size="lg" /><SizeTile size={piece.size} />
              <span className={s.grow}><NameLine name={pieceTitle(piece)} full={piece.name} /><span className={s.sub}>{pieceSub(piece)}</span></span>
              {piece.grade && <Tag tone={GRADE_TONE[piece.grade]}>{gradeName(piece.grade)}</Tag>}
              <span className={`${s.name} ${s.right}`}>{cash(piece.paid)}</span>
            </div>
          ))}
          {(photos.length > 0 || row.pieces.some((p) => p.note)) && (
            <div className={s.photoRow}><span className={s.sub}>Photos</span><Photos urls={photos.slice(0, 6)} label="Photo of the goods" />{row.pieces.flatMap((p) => (p.note ? [<span key={p.id} className={`${s.grow} ${s.sub}`}>{quoted(p.note)}</span>] : []))}</div>
          )}
        </Card>
        <Says data={data} onTab={onTab} />
        <Notes data={data} />
      </div>
      <div className={s.col}>
        <Card header="The money" headingLevel={3} headerAction={<Pill tone={row.money.tone} dot size="sm">{row.money.words}</Pill>}>
          <SumList data={data} />
          <div className={s.btns}>
            {!data.acts.pay.held && row.step === 'pay' && <Button size="sm" touch={narrow} onClick={() => acts.ask('pay', row)}>Change the amount</Button>}
            {row.money.code === 'closed' ? <Reopen data={data} /> : !data.acts.close.held && <Button size="sm" variant="quiet" touch={narrow} onClick={() => acts.ask('close', row)}>{data.acts.close.label}</Button>}
          </div>
          <MoreToPay data={data} />
          {data.money.note && <p className={`${s.note} ${s.foot}`}>{data.money.note}</p>}
        </Card>
        {data.swap && <SwapCard data={data} />}
        <Way data={data} acts={acts} />
      </div>
    </div>
  )
}

/** Paid once, and not all of it: what is left, and the page where a person pays it. */
export function MoreToPay({ data }: { data: ReturnWindow }) {
  const { more } = data.money
  return more && <p className={`${s.note} ${s.foot}`}>{more.words}{more.page && <> <Button variant="link" inline wrap asChild><a href={more.page.url} target="_blank" rel="noopener noreferrer">{more.page.words}</a></Button></>}</p>
}

export function SumList({ data }: { data: ReturnWindow }) {
  return (
    <dl className={s.sum}>
      {data.money.lines.map((line) => [<dt key={line.words}>{line.words}</dt>, <dd key={`${line.words}v`}>{line.amount}</dd>])}
      {data.money.total && [<dt key="t" className={s.now}>{data.money.total.words}</dt>, <dd key="tv" className={s.now}>{data.money.total.amount}</dd>]}
    </dl>
  )
}

/** What the channel heard from us, and what a person still has to say there. */
function Told({ data }: { data: ReturnWindow }) {
  const told = useTold()
  const { busy, run } = usePress()
  const { row } = data
  const open = data.told.filter((step) => step.tone === 'warning' || step.tone === 'danger' || (step.undoUntil && Date.parse(step.undoUntil) > Date.now()))
  if (!open.length) return null
  const done = (id: string) => run(async () => { const answer = await press(deskOf(row.id, `/steps/${encodeURIComponent(id)}/done`)); if (answer.error) told.fail(answer.error); else { changedReturn(row.id); told.done('Noted.') } })
  const undo = (id: string) => run(async () => { const answer = await press(deskOf(row.id, '/decision/undo'), { stepId: id }); if (answer.error) told.fail(answer.error); else { changedReturn(row.id, row.order?.id); told.done('It is as it was.') } })
  return (
    <>
      {open.map((step) => (
        <Banner key={step.id} tone={step.tone === 'danger' ? 'danger' : step.tone === 'warning' ? 'warning' : 'info'} title={step.words}
          action={step.undoUntil && Date.parse(step.undoUntil) > Date.now() ? <Button size="sm" heldReason={busy ? WAIT : null} onClick={() => void undo(step.id)}>Undo</Button> : <Button size="sm" heldReason={busy ? WAIT : null} onClick={() => void done(step.id)}>I have done it</Button>} />
      ))}
    </>
  )
}
function Reopen({ data }: { data: ReturnWindow }) {
  const told = useTold()
  const { busy, run } = usePress()
  return <Button size="sm" heldReason={busy ? WAIT : null} onClick={() => void run(async () => { const answer = await press(deskOf(data.row.id, '/reopen')); if (answer.error) told.fail(answer.error); else { changedReturn(data.row.id, data.row.order?.id); told.done('The return is open again.') } })}>Open it again</Button>
}

function Says({ data, onTab }: { data: ReturnWindow; onTab: (tab: ReturnTab) => void }) {
  const told = useTold()
  const narrow = useNarrow()
  const { busy, run } = usePress()
  const { row, buyer } = data
  const { en, own } = saysOf(row)
  const change = (reasonId: ReasonId | null) => run(async () => {
    const answer = await press<{ undo: ReasonId | null }>(deskOf(row.id, '/reason'), { reasonId })
    if (!answer.data) { told.fail(answer.error); return }
    const was = answer.data.undo
    changedReturn(row.id)
    told.done(`The reason is “${reasonId ? REASONS[reasonId] : 'the channel’s own'}” now.`, async () => (await press(deskOf(row.id, '/reason'), { reasonId: was })).error)
  })
  const mayNot = useMayNot()
  const facts = buyer.orders === null ? (row.channel === 'AMAZON' ? 'Amazon hides who the buyer is' : null) : buyer.orders <= 1 ? 'First order' : `${buyer.orders} orders, ${buyer.returns ?? 0} came back`
  return (
    <Card header={`What ${firstName(row)} says`} headingLevel={3} headerAction={<Listbox size="sm" value={row.reason.id === 'none' ? undefined : row.reason.id} onChange={(v) => void change(v as ReasonId)} options={REASON_IDS.filter((id) => id !== 'none').map((id) => ({ value: id, label: REASONS[id] }))} placeholder={REASONS.none} ariaLabel="Our word for the reason" searchable={false} disabled={busy || !!mayNot} width={190} />}>
      <p className={s.quote}>{own ? quoted(own) : `${row.reason.words}. ${firstName(row)} wrote no words.`}</p>
      {en && <p className={s.note}>In English: {en}</p>}
      <div className={s.btns}>
        <Button size="sm" touch={narrow} onClick={() => onTab('messages')}><MessageSquare size={13} aria-hidden />Open the chat</Button>
        {row.channel !== 'AMAZON' && row.buyer && <Button size="sm" touch={narrow} asChild><Link href={`/orders/all?search=${encodeURIComponent(row.buyer)}`}>Orders of this buyer</Link></Button>}
        {facts && <span className={s.note}>{facts}</span>}
      </div>
    </Card>
  )
}

function Notes({ data }: { data: ReturnWindow }) {
  const told = useTold()
  const narrow = useNarrow()
  const { busy, run } = usePress()
  const mayNot = useMayNot()
  const [text, setText] = useState('')
  const id = data.row.id
  const now = new Date()
  const add = () => run(async () => { const answer = await press(deskOf(id, '/notes'), { text: text.trim() }); if (answer.error) { told.fail(answer.error); return } setText(''); changedReturn(id) })
  const remove = (noteId: string) => run(async () => {
    const answer = await drop(deskOf(id, `/notes/${encodeURIComponent(noteId)}`))
    if (answer.error) { told.fail(answer.error); return }
    changedReturn(id)
    told.done('The note is gone.', async () => (await press(deskOf(id, `/notes/${encodeURIComponent(noteId)}/restore`))).error)
  })
  return (
    <Card header="Notes for the team" headingLevel={3}>
      {data.notes.length === 0 ? <p className={s.note}>No note yet.</p> : (
        <ul className={s.notes}>{data.notes.map((note) => <li key={note.id}><span className={s.noteWords}><b>{[note.by ?? 'Somebody', moment(note.at, now)].join(', ')}</b> · {note.text}</span><Button size="xs" variant="quiet" touch={narrow} aria-label="Take this note away" heldReason={mayNot ?? (busy ? WAIT : null)} onClick={() => void remove(note.id)}><Trash2 size={12} aria-hidden /></Button></li>)}</ul>
      )}
      <div className={s.noteRow}><Input size={narrow ? 'md' : 'sm'} value={text} maxLength={2000} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && text.trim()) void add() }} placeholder="Write a note. The buyer never sees it" aria-label="Write a note" disabled={!!mayNot} /><Button size={narrow ? 'md' : 'sm'} touch={narrow} heldReason={mayNot ?? (busy ? WAIT : text.trim() ? null : 'Write the note first.')} onClick={() => void add()}>Add</Button></div>
    </Card>
  )
}

function SwapCard({ data }: { data: ReturnWindow }) {
  const told = useTold()
  const { busy, goOn, stop } = useSwapAnswer(data.row, told.fail)
  const swap = data.swap!
  return (
    <Card header="The new size" headingLevel={3}>
      <p className={s.quote}>{swap.words}</p>
      {swap.asks && <p className={s.note}>{swap.asks.words}</p>}
      <div className={s.btns}>
        {swap.asks && <Button size="sm" heldReason={busy ? WAIT : swap.canStop} onClick={() => void goOn(swap.asks!.cents)}>Yes, send it</Button>}
        {swap.order && <Button size="sm" asChild><Link href={`/orders/all?order=${encodeURIComponent(swap.order.id)}`}>Order {swap.order.number}</Link></Button>}
        {/* Kept: always. Sent: only when its parcel was cancelled, else the server says which order to cancel first. */}
        {(swap.state === 'KEPT' || (swap.state === 'SENT' && swap.canStop === null)) && <Button size="sm" heldReason={busy ? WAIT : swap.canStop} onClick={() => void stop()}>{swap.asks ? 'No, stop the swap' : 'Stop the swap'}</Button>}
      </div>
    </Card>
  )
}

function Way({ data, acts }: { data: ReturnWindow; acts: ReturnActs }) {
  const told = useTold()
  const narrow = useNarrow()
  const { busy, run } = usePress()
  const { row, label } = data
  const now = new Date()
  const early = row.ships === 'US' && (row.goods.code === 'label' || row.goods.code === 'on_the_way' || row.goods.code === 'lost' || row.goods.code === 'not_seen')
  const here = () => run(async () => { const answer = await press(deskOf(row.id, '/here')); if (answer.error) told.fail(answer.error); else { changedReturn(row.id, row.order?.id); told.done('Noted: the parcel is here. It waits for its check.') } })
  return (
    <Card header="Label and way back" headingLevel={3}>
      <dl className={s.sum}>
        <dt>Carrier</dt><dd>{label?.carrier ?? (label ? 'Not known' : 'no label yet')}</dd>
        <dt>Tracking</dt><dd>{label?.tracking ?? '–'}</dd>
        {label?.lastScanAt && <><dt>Last scan</dt><dd>{moment(label.lastScanAt, now)}</dd></>}
        <dt>Costs us</dt><dd>{label?.paidBy === 'BUYER' ? `nothing, ${buyerOf(row) === 'the buyer' ? 'the buyer' : firstName(row)} pays` : label ? eur(label.costEur) : '–'}</dd>
        {label?.test && <><dt>Kind</dt><dd>Test label: no parcel can go with it</dd></>}
      </dl>
      {data.cost && <p className={`${s.note} ${s.foot}`}>{data.cost.total === null ? 'What this return costs is not known yet' : `This return costs us ${eur(data.cost.total)}${data.cost.sure ? '' : ', at least'}`}: {data.cost.words}.</p>}
      <div className={s.btns}>
        <Button size="sm" touch={narrow} onClick={() => printPapers([row])}><Printer size={13} aria-hidden />Print return paper</Button>
        <Button size="sm" touch={narrow} heldReason={label?.tracking ? null : 'There is no tracking number yet.'} onClick={() => void copyWords(label!.tracking!).then((ok) => (ok ? told.done('Tracking number copied.') : told.fail(`Copy it by hand: ${label!.tracking}`)))}><Copy size={13} aria-hidden />Copy tracking</Button>
        {label && (label.url || label.tracking) && <Button size="sm" touch={narrow} onClick={() => acts.ask('label', row)}>Label…</Button>}
        {row.goods.code === 'label' && <Button size="sm" touch={narrow} onClick={() => acts.ask('posted', row)}><Truck size={13} aria-hidden />The buyer posted it</Button>}
        {early && <Button size="sm" touch={narrow} heldReason={busy ? WAIT : null} onClick={() => void here()}>It is here</Button>}
      </div>
      {data.claims.length > 0 && <p className={`${s.note} ${s.foot}`}>{plural(data.claims.length, 'claim')}: {data.claims.map((claim, i) => <span key={claim.id}>{i > 0 && ', '}<Button variant="link" inline wrap asChild><Link href={`/fulfillment/returns/claims?id=${encodeURIComponent(claim.id)}`}>{claim.words}</Link></Button></span>)}</p>}
    </Card>
  )
}
