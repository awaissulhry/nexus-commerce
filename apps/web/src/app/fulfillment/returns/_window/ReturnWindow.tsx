'use client'

/**
 * The ONE return window: over every list of Returns, and from the one order window. On top the next step with its button; under it every
 * other action in sight (a grey one says why, and what to do in its place); then the two facts side by side: the goods left, the money
 * right. J and K walk the list it was opened from. What stands here is the server's own answer (`GET /returns/desk/:id`).
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ExternalLink, MessageSquare, PackageCheck, Printer, Repeat2, Scale, Send, ShoppingBag, Undo2, XCircle, type LucideIcon } from 'lucide-react'
import type { WindowActId } from '@nexus/shared/returns'
import { Banner, useNarrow } from '@/design-system/components'
import { NextStepHero } from '@/design-system/components/NextStepHero'
import { DetailModal } from '@/design-system/patterns'
import { Button, Skeleton, Tag } from '@/design-system/primitives'
import { useToastOverWindow } from '@/lib/toast-over-window'
import { ChannelMark } from '../../../messages/_parts/ChannelMark'
import { openOrder } from '../../../orders/_window/orderDoor'
import w from '../../../orders/_window/orderWindow.module.css'
import { usePhonePage } from '../../../orders/_window/usePhonePage'
import { useReturnActs } from '../_asks/useReturnActs'
import { cash, dayIn, photosOf } from '../_lib/words'
import { DueWords, StepPill } from '../_parts/cells'
import { Goods } from './Goods'
import { HistoryPart } from './HistoryPart'
import { MessagesPart } from './MessagesPart'
import { MoneyPart } from './MoneyPart'
import { Overview } from './Overview'
import { RETURN_TABS, useReturnList, type ReturnTab } from './returnDoor'
import { prefetchReturn, useReturn } from './useReturn'
import s from './returnWindow.module.css'

export interface ReturnWindowProps {
  returnId: string
  tab: ReturnTab
  onGo: (id: string) => void
  onTab: (tab: ReturnTab) => void
  onClose: () => void
  /** Opened from its order: no list to walk, and no button that opens that order again. */
  inOrder?: boolean
}
const ACTS: Array<{ id: Exclude<WindowActId, 'close'>; icon: LucideIcon }> = [
  { id: 'approve', icon: Send }, { id: 'decline', icon: XCircle }, { id: 'label', icon: Printer }, { id: 'check', icon: PackageCheck }, { id: 'pay', icon: Undo2 }, { id: 'swap', icon: Repeat2 }, { id: 'claim', icon: Scale }, { id: 'write', icon: MessageSquare },
]
const DUE: Record<string, string> = { answer: 'Answer by', way: 'Until', pay: 'Pay by', check: 'Until', look: 'Until', done: 'Until', amazon: 'Until' }

/** The address follows a moment later: the window moves in the moment of the press. */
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
const Grey = () => <div className={s.grid} aria-hidden><div className={s.col}><Skeleton height={230} radius={12} /><Skeleton height={140} radius={12} /></div><div className={s.col}><Skeleton height={200} radius={12} /><Skeleton height={170} radius={12} /></div></div>

export function ReturnWindow(props: ReturnWindowProps) {
  useToastOverWindow()
  const [id, go] = useQuick(props.returnId, props.onGo)
  const [tab, setTab] = useQuick<ReturnTab>(props.tab, props.onTab)
  const narrow = useNarrow()
  const list = useReturnList()
  const { data, error, status, refresh } = useReturn(id)
  const acts = useReturnActs({ onMade: go })
  const walk = !props.inOrder
  const known = walk ? list?.rows.find((row) => row.id === id) ?? null : null
  // The row of the list draws the head at once; the window's own read says the rest.
  const row = data?.row ?? known

  const ids = useMemo(() => (walk ? list?.rows.map((one) => one.id) ?? [] : []), [walk, list])
  const place = ids.indexOf(id)
  const ready = !!data
  useEffect(() => { if (!ready || place < 0) return; prefetchReturn(ids[place + 1]); if (place > 0) prefetchReturn(ids[place - 1]) }, [ready, ids, place])

  const top = usePhonePage(narrow, ready, tab)

  const now = new Date()
  const size = narrow ? 'md' as const : 'sm' as const
  const press = (act: WindowActId) => {
    if (!row) return
    if (act === 'write') setTab('messages')
    else if (act === 'check') acts.station(row)
    else if (act === 'approve' || act === 'decline' || act === 'label' || act === 'pay' || act === 'swap' || act === 'claim' || act === 'close') acts.ask(act, row)
  }

  let lead: ReactNode
  // In the same box from the first moment, so that a phone draws the frame once.
  if (!data) lead = <div className={`${s.lead} ${w.lead}`}>{error ? <NextStepHero tone="danger" icon="alert" title={status === 404 ? 'This return is not here' : 'This return could not be read'} description={error} action={status === 404 ? undefined : <Button variant="primary" touch={narrow} onClick={() => void refresh()}>Try again</Button>} /> : <NextStepHero loading labels={{ reading: 'Reading the return…' }} />}</div>
  else {
    const verb = data.row.verb
    lead = (
      <div ref={top} className={`${s.lead} ${w.lead}`}>
        <NextStepHero
          tone={data.next.tone === 'success' ? 'neutral' : data.next.tone} title={data.next.title} description={data.next.words}
          action={verb && (verb.id !== 'check' || !data.acts.check.held) ? <span className={s.heroBtns}><Button variant="primary" touch={narrow} heldReason={verb.held ?? null} onClick={() => acts.press(data.row)}>{verb.label}</Button></span> : undefined}
        />
        {!(narrow && tab === 'messages') && (
          <div className={s.acts} role="group" aria-label="What you can do with this return">
            {ACTS.filter(({ id: act }) => !(act === 'write' && tab === 'messages')).map(({ id: act, icon: Icon }) => <Button key={act} size={size} touch={narrow} heldReason={data.acts[act].held} onClick={() => press(act)}><Icon size={14} aria-hidden />{data.acts[act].label}</Button>)}
          </div>
        )}
      </div>
    )
  }

  const photos = row ? photosOf(row).length : 0
  const names: Record<ReturnTab, { label: string; count?: number | null }> = {
    overview: { label: 'Overview' }, goods: { label: 'Check and photos', count: photos || null }, money: { label: 'Money and papers' }, messages: { label: 'Messages', count: data?.buyer.messages || null }, history: { label: 'History' },
  }
  return (
    <>
      <DetailModal
          open onClose={props.onClose} fixedHeight
          title={<span className={`${s.title} ${w.title}`}>{row?.number ?? (error ? 'Return' : <Skeleton width={160} height={18} />)}</span>}
          subtitle={row ? [row.buyer ?? 'Buyer not known', `asked ${dayIn(row.askedAt, now)}`, row.paid ? `${cash(row.paid)} paid` : 'price not known'].join(' · ') : null}
          meta={row && (
            <>
              <StepPill row={row} />{row.channel !== 'UNKNOWN' && <ChannelMark channel={row.channel} market={row.market} />}<Tag tone="neutral">{row.ships === 'AMAZON' ? 'Amazon ships' : 'We shipped it'}</Tag>
              {row.clock && <span className={s.due}>{DUE[row.step]} <DueWords row={row} within /></span>}
            </>
          )}
          actions={(
            <>
              {row?.order && !props.inOrder && <Button size="sm" touch={narrow} onClick={() => openOrder(row.order!.id)}><ShoppingBag size={13} aria-hidden /> Order {row.order.number}</Button>}
              {data?.link && <Button size="sm" touch={narrow} asChild><a href={data.link.url} target="_blank" rel="noopener noreferrer"><ExternalLink size={13} aria-hidden /> {data.link.words}</a></Button>}
            </>
          )}
          lead={lead}
          nav={ids.length < 2 || place < 0 ? undefined : { ids, current: id, onGo: go, noun: 'return', listLabel: list?.name, offset: list?.offset, total: list?.total }}
          tabs={RETURN_TABS.map((one) => ({ id: one, label: names[one].label, count: names[one].count ?? null }))} activeTab={tab} onTabChange={(next) => setTab(next as ReturnTab)} tabsLabel="Return sections"
        >
          {!data ? (error ? null : <Grey />) : (
            <>
              {error && <Banner tone="warning" title="The return could not be read again" action={<Button size="sm" onClick={() => void refresh()}>Try again</Button>}>What you see is the last read. {error}</Banner>}
              {data.notRead.length > 0 && <Banner tone="warning" title="A part could not be read">{data.notRead.join(', ')}. The rest is here.</Banner>}
              {tab === 'overview' && <Overview key={id} data={data} acts={acts} onTab={setTab} />}
              {tab === 'goods' && <Goods key={id} data={data} acts={acts} />}
              {tab === 'money' && <MoneyPart key={id} data={data} acts={acts} />}
              {tab === 'messages' && <MessagesPart key={id} data={data} />}
              {tab === 'history' && <HistoryPart key={id} data={data} />}
            </>
          )}
      </DetailModal>
      {acts.windows}
    </>
  )
}
