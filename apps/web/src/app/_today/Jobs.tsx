'use client'

/**
 * "Needs you": one row for each kind of work, most urgent first, with the number of its own page and ONE button. The first rows
 * open: what is late can get its label, a waiting order its answer and a chat its words without leaving Today.
 */
import { useMemo, useState, type ReactNode } from 'react'
import { BadgeCheck, CheckCircle2, ClipboardList, KeyRound, MessageSquare, PackageCheck, PackageOpen, Plug, RefreshCw, ShieldCheck, ShoppingBag, Star, Tag as TagIcon, Truck, Undo2, type LucideIcon } from 'lucide-react'
import type { OrderRow } from '@nexus/shared/orders'
import type { TodayLine, TodayLineId, TodayView } from '@nexus/shared/today'
import { Card, EmptyState, Thumbnail } from '@/design-system/components'
import { Button, ExpandToggle, Pill, Skeleton } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import type { Read } from '../insights/_lib/useAnswer'
import { dueOf, moreLinesWords, plural, productWords } from '../orders/_lib/words'
import { LabelsWindow, type LabelOrder } from '../orders/_window/LabelsWindow'
import { openOrder } from '../orders/_window/orderDoor'
import { useOrderActs } from '../orders/_window/useOrderActs'
import { QuickAnswer } from './QuickAnswer'
import s from './today.module.css'

const ICON: Record<TodayLineId, LucideIcon> = { ship: PackageOpen, courier: PackageCheck, waits: ShoppingBag, messages: MessageSquare, signins: KeyRound, channels: Plug, returns: Undo2, prices: TagIcon, buy: RefreshCw, suppliers: ClipboardList, approvals: ShieldCheck, reviews: Star, tracking: Truck }
/** The lines whose work can be done here; they are open at first. A phone opens the first of them only. */
const OPENS: readonly TodayLineId[] = ['ship', 'messages', 'waits']
const NO_RIGHT = 'You do not have the right to print labels. Ask the owner.'

export function Jobs({ read, has, narrow, now, changed }: { read: Read<TodayView> & { again: () => void }; has: (right: string) => boolean; narrow: boolean; now: Date; changed: () => void }) {
  const view = read.data
  const acts = useOrderActs((order, tab, hint) => openOrder(order.id, tab, hint))
  const [labels, setLabels] = useState<LabelOrder[] | null>(null)
  const [picked, setPicked] = useState<Partial<Record<TodayLineId, boolean>>>({})
  const lines = useMemo(() => view?.lines.filter((line) => line.state !== 'NO_RIGHT') ?? [], [view])
  const hidden = view?.lines.filter((line) => line.state === 'NO_RIGHT').map((line) => line.label.toLowerCase()) ?? []
  const open = lines.filter((line) => line.state === 'OPEN')
  const firstOpen = open.find((line) => OPENS.includes(line.id))?.id
  const mayPrint = has('outbound.manage') ? null : NO_RIGHT
  const size = narrow ? 'md' as const : 'sm' as const
  const label = (row: OrderRow): LabelOrder => ({ id: row.id, number: row.number, who: row.buyer })

  /** `said`: the words of `hot`, for the hint of a line that is cut. */
  const mini = (row: OrderRow, title: string, hot: ReactNode, button: ReactNode, said: string, end?: string) => (
    <li key={row.id} className={s.row}>
      <Thumbnail src={row.lines[0]?.image ?? null} alt="" />
      <span className={s.words}><Button variant="link" inline className={s.open} onClick={() => openOrder(row.id)}><span className={s.sized}><span className={s.rowTitle} title={title}>{title}</span>{end && <span className={s.size}>{end}</span>}</span></Button><span className={s.rowSub} title={[said, `${row.channelName}${row.market ? ` ${row.market}` : ''}`, row.buyer].filter(Boolean).join(' · ')}>{hot} · {[`${row.channelName}${row.market ? ` ${row.market}` : ''}`, row.buyer].filter(Boolean).join(' · ')}</span></span>
      <span className={s.btn}>{button}</span>
    </li>
  )
  const body = (line: TodayLine): ReactNode => {
    if (line.id === 'ship' && view?.print?.first.length) {
      return <ul className={s.rows}>{view.print.first.map((row) => {
        const due = dueOf(row, now)
        const said = due ? due.late ? due.words : `Ship by ${due.words.replace(/^To/, 'to')}` : 'No ship-by day'
        const [first] = row.lines
        // Colour, size and "+2 more" stand beside the name, not in the part of a long name that is cut.
        return mini(row, first?.name ?? productWords(first), <span className={s.hot} data-tone={due?.tone}>{said}</span>, <Button size={size} touch={narrow} heldReason={mayPrint} aria-label={`Print the label of ${row.number}`} onClick={() => setLabels([label(row)])}>Print label</Button>, said, [[first?.colour, first?.size].filter(Boolean).join(' '), moreLinesWords(row)].filter(Boolean).join(' · '))
      })}</ul>
    }
    if (line.id === 'waits' && view?.waiting?.length) {
      return <ul className={s.rows}>{view.waiting.slice(0, 2).map((row) => {
        const verb = row.need?.verbs[0]
        return mini(row, row.need?.title ?? row.number, <span className={s.hot} data-tone={row.need?.tone}>{row.need?.short}</span>, verb ? <Button size={size} touch={narrow} heldReason={verb.held ?? (acts.busy ? 'One moment…' : null)} aria-label={`${verb.label}: ${row.number}`} onClick={() => acts.press(verb, row)}>{verb.label}</Button> : <Button size={size} touch={narrow} onClick={() => openOrder(row.id)}>Open</Button>, row.need?.short ?? '')
      })}</ul>
    }
    const chat = line.id === 'messages' ? /[?&]chat=([^&]+)/.exec(line.examples[0]?.href ?? '')?.[1] : undefined
    return chat ? <QuickAnswer key={chat} threadId={decodeURIComponent(chat)} canSend={has('messages.send')} narrow={narrow} onSent={changed} /> : null
  }

  return (
    <Card>
      <div className={s.head}><h2>Needs you</h2>{view && <span className={s.headNote}>{open.length ? `${plural(open.length, 'job')}, most urgent first` : 'Nothing waits'}</span>}</div>
      {!view && (read.error ? <div className={s.state}><EmptyState title={read.noRight ? 'You cannot see this page' : 'Not read'} description={read.noRight ? 'Ask an owner for the right to see Today.' : read.error} action={read.noRight ? undefined : <Button variant="primary" onClick={read.again}>Try again</Button>} /></div>
        : <div className={s.grey} aria-busy="true">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} height={42} />)}</div>)}
      {view && open.length === 0 && lines.length === 0 && <div className={s.state}><EmptyState icon={<BadgeCheck size={22} aria-hidden />} title="Nothing waits for you" description="New work comes to this list by itself." /></div>}
      {lines.length > 0 && (
        <ul className={s.jobs}>
          {lines.map((line) => {
            const Icon = ICON[line.id]
            const inside = line.state === 'OPEN' ? body(line) : null
            const isOpen = !!inside && (picked[line.id] ?? (OPENS.includes(line.id) && (!narrow || line.id === firstOpen)))
            const examples = !inside ? line.examples.map((one) => [one.words, one.detail].filter(Boolean).join(': ')).join(' · ') : ''
            const words = [line.words, examples].filter(Boolean).join(' · ')
            const canPrint = line.id === 'ship' && !!view?.print?.orders.length
            return (
              <li key={line.id} className={`${s.job} ${line.state === 'OPEN' ? '' : s.quiet}`} data-tone={line.tone}>
                <div className={s.jobHead}>
                  <span className={s.glyph} aria-hidden><Icon size={17} /></span>
                  <span className={s.count}>{line.count === null ? '—' : line.count.toLocaleString('en-GB')}</span>
                  <span className={s.words}>
                    <span className={s.title}><span className={s.phoneCount}>{line.count === null ? '' : `${line.count} · `}</span>{line.label}</span>
                    <span className={s.sub} title={words}>{words}</span>
                  </span>
                  <span className={s.tag}>{line.state === 'NOT_READ' ? <Pill tone="warning" dot size="sm">Not read</Pill> : line.tag && !(narrow && line.id === 'waits') && <Pill tone={line.tone} dot size="sm">{line.tag}</Pill>}</span>
                  <span className={s.jobBtn}>
                    {line.state === 'NOT_READ' ? <Button size={size} touch={narrow} heldReason={read.reading ? 'Reading…' : null} onClick={read.again}>Read again</Button>
                      : canPrint ? <Button size={size} touch={narrow} variant="primary" heldReason={mayPrint} onClick={() => setLabels(view!.print!.orders.map((one) => ({ id: one.id, number: one.number, who: one.buyer })))}>{line.button?.label}</Button>
                        : line.button && <Button asChild size={size} touch={narrow}><Link href={line.button.href}>{line.button.label}</Link></Button>}
                  </span>
                  <span className={s.fold}>{inside ? <ExpandToggle expanded={isOpen} label={`${isOpen ? 'Close' : 'Open'} ${line.label}`} onClick={() => setPicked((old) => ({ ...old, [line.id]: !isOpen }))} /> : null}</span>
                </div>
                {isOpen && <div className={s.body}>{inside}</div>}
              </li>
            )
          })}
        </ul>
      )}
      {view && view.allGood.length > 0 && <div className={s.good}><CheckCircle2 size={16} aria-hidden /><span><b>All good:</b> {view.allGood.join(' · ')}</span></div>}
      {hidden.length > 0 && <p className={s.note}>You do not have the right to see: {hidden.join(', ')}.</p>}
      {acts.windows}
      {labels && <LabelsWindow orders={labels} onClose={() => { setLabels(null); changed() }} />}
    </Card>
  )
}
