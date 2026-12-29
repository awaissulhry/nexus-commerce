'use client'

/**
 * Today, the first page: "What needs me, and how is business?" The list of work with its buttons, then few true numbers. Each part
 * is read alone: one that fails says "Not read", and the others stand. Everybody moves and hides the parts for themselves.
 */
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { SlidersHorizontal } from 'lucide-react'
import { TODAY_PART_LABELS, TODAY_PARTS, type TodayChannel, type TodayLayout, type TodayPart, type TodaySales, type TodayView } from '@nexus/shared/today'
import { EmptyState, ToastProvider, useNarrow, useToast } from '@/design-system/components'
import { GridDensityProvider } from '@/design-system/grid'
import { LiveNote, PREFERENCES_DEFAULTS, PreferencesModal } from '@/design-system/patterns'
import { Button } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { useInvalidationChannel } from '@/lib/sync/invalidation-channel'
import { useRouter } from '@/lib/workspaces/navigation'
import { AreaPage, AreaShell } from '../fulfillment/_area/AreaShell'
import { usePublishOrderList, type OrderList } from '../fulfillment/outbound/_lib/orderList'
import { useAnswer } from '../insights/_lib/useAnswer'
import { get, send } from '../messages/_lib/api'
import { dayLine, SHOP_ZONE } from '../messages/_lib/timeWords'
import { useNow } from '../messages/_lib/useNow'
import { useOrderStream } from '../orders/_lib/useOrderStream'
import { OrderWindowHost } from '../orders/_window/OrderWindowHost'
import { ORDER_CHANGED } from '../orders/_window/useOrder'
import { firstPageFor } from './firstPage'
import { Happened, type HistoryAnswer } from './Happened'
import { Jobs } from './Jobs'
import { SetupCard } from './SetupCard'
import { Channels, NextDays, Sales, Strip } from './Side'
import { TODAY_AREA } from './todayRoutes'
import { shownParts, type CalendarAnswer } from './words'
import { addDays } from './days'
import s from './today.module.css'
import './today-frame.css'

const dayIn = (at: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: SHOP_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)

function Page() {
  const { status, has, isOwner } = useAuth()
  const { toast } = useToast()
  const authed = status === 'authed'
  const narrow = useNarrow()
  const now = useNow(30_000)
  const day = dayIn(now)
  const [tick, setTick] = useState(0)
  const refresh = useCallback(() => setTick((n) => n + 1), [])
  useInvalidationChannel([...ORDER_CHANGED], refresh)
  const live = useOrderStream(authed, refresh)

  const jobs = useAnswer<TodayView>(authed ? '/today' : null, tick)
  // What the business sells is Insights' number: without that right these two parts are not on the page, and not in "Customise".
  const turnover = !authed || has('insights.view')
  const seen = useCallback((part: TodayPart) => turnover || (part !== 'sales' && part !== 'channels'), [turnover])
  const sales = useAnswer<TodaySales>(authed && turnover ? '/today/sales' : null, tick)
  const channels = useAnswer<{ rows: TodayChannel[] }>(authed && turnover ? '/today/channels' : null, tick)
  const week = useAnswer<CalendarAnswer>(authed ? `/calendar?from=${day}&until=${addDays(day, 6)}` : null, 0)
  // Yesterday 17:00 of the shop: the clock of the zone, moved by its own distance to UTC.
  const since = useMemo(() => { const guess = Date.parse(`${addDays(day, -1)}T17:00:00Z`); const there = Date.parse(`${new Date(guess).toLocaleString('sv-SE', { timeZone: SHOP_ZONE }).replace(' ', 'T')}Z`); return new Date(guess - (there - guess)).toISOString() }, [day])
  const happened = useAnswer<HistoryAnswer>(authed ? `/change-history?since=${encodeURIComponent(since)}&pageSize=100` : null, 0)

  const [layout, setLayout] = useState<TodayLayout | null>(null)
  useEffect(() => { if (authed) void get<TodayLayout>('/today/layout').then((answer) => { if (answer.data) setLayout(answer.data) }) }, [authed])
  const [custom, setCustom] = useState(false)
  const keep = async (visible: string[]) => {
    const order = visible.filter((id): id is TodayPart => (TODAY_PARTS as readonly string[]).includes(id))
    const before = layout
    const next: TodayLayout = { order: [...order, ...TODAY_PARTS.filter((part) => !order.includes(part))], hidden: TODAY_PARTS.filter((part) => !order.includes(part) && (seen(part) || !!before?.hidden.includes(part))) }
    setLayout(next); setCustom(false)
    const answer = await send('PUT', '/today/layout', next)
    if (answer.error !== null) { setLayout(before); toast(`Your page was not kept. ${answer.error}`, 'danger', { duration: 8_000 }) }
  }

  usePublishOrderList(useMemo<OrderList | null>(() => {
    const view = jobs.data
    if (!view?.waiting?.length) return null
    return { name: 'Orders that wait', page: 'Today', rows: view.waiting.map((row) => ({ id: row.id, ref: row.number, who: row.buyer ?? row.channelName })), total: view.lines.find((line) => line.id === 'waits')?.count ?? view.waiting.length }
  }, [jobs.data]))

  const parts = shownParts(layout).filter(seen)
  const may = (right: string) => !authed || has(right)
  const draw: Record<TodayPart, React.ReactNode> = {
    needs: <Jobs key="needs" read={jobs} has={may} narrow={narrow} now={now} changed={refresh} />,
    sales: <Sales key="sales" read={sales} narrow={narrow} />, channels: <Channels key="channels" read={channels} narrow={narrow} />, week: <NextDays key="week" read={week} narrow={narrow} />, happened: <Happened key="happened" read={happened} narrow={narrow} now={now} />,
  }
  const beside = parts.filter((part) => part !== 'needs' && part !== 'happened')
  const wide = parts.includes('needs') && beside.length > 0
  const title = narrow ? dayLine(new Date(`${day}T12:00:00Z`), new Date(0)).replace(/^\w+ /, '').replace(/ \d{4}$/, '') : dayLine(new Date(`${day}T12:00:00Z`), new Date(0)).replace(/ \d{4}$/, '')
  return (
    <AreaPage title={`Today, ${title}`} actions={<><LiveNote className={s.fresh} updatedAt={jobs.at} live={live} pollSeconds={60} failed={!!jobs.error && !!jobs.data} reading={jobs.reading} onRefresh={refresh} touch={narrow} labels={narrow ? { polling: () => 'not live' } : undefined} /><Button size={narrow ? 'md' : 'sm'} touch={narrow} aria-label="Customise this page" onClick={() => setCustom(true)}><SlidersHorizontal size={14} aria-hidden />{narrow ? null : ' Customise'}</Button></>}>
      <div className={s.page} data-today-area="">
        {authed && isOwner && <SetupCard narrow={narrow} />}
        {narrow && parts.includes('sales') && <Strip read={sales} />}
        {wide ? <div className={s.cols}>{draw.needs}<div className={s.side}>{beside.map((part) => draw[part])}</div></div> : parts.filter((part) => part !== 'happened').map((part) => draw[part])}
        {parts.includes('happened') && draw.happened}
      </div>
      {custom && (
        <PreferencesModal
          open onClose={() => setCustom(false)} title="Customise Today" listLabel="Parts of the page" listHint="Tick what you want to see. Drag to change the order." showSticky={false} pageSizeChoices={[]} sortFieldOptions={[]}
          allColumns={TODAY_PARTS.filter(seen).map((part) => ({ key: part, label: TODAY_PART_LABELS[part] }))} defaultVisible={TODAY_PARTS.filter(seen)} value={{ ...PREFERENCES_DEFAULTS, visibleColumns: parts }} onConfirm={(next) => void keep(next.visibleColumns)}
        />
      )}
    </AreaPage>
  )
}

/** A person whose role has no Today goes to the first page they may open; one without any page reads whom to ask. */
function Elsewhere({ to }: { to: string | null }) {
  const router = useRouter()
  useEffect(() => { if (to) router.replace(to) }, [to, router])
  return to ? null : <div className={s.state}><EmptyState title="There is no page for you yet" description="Ask an owner to give your role the pages that you need." /></div>
}

export function Today() {
  const { status, has } = useAuth()
  if (status === 'authed' && !has('pages.dashboard')) return <Elsewhere to={firstPageFor(has)} />
  return (
    <ToastProvider>
      <GridDensityProvider value="compact"><Suspense><AreaShell area={TODAY_AREA} host={<OrderWindowHost />}><Page /></AreaShell></Suspense></GridDensityProvider>
    </ToastProvider>
  )
}
