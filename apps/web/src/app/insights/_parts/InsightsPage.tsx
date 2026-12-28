'use client'

/**
 * The band of a tab and its four states. The band: period, compare, channel, market, "Updated 09:11", Export. The choice is ONE
 * for all tabs. On a phone the choices stand in two rows under the title.
 *
 * States: grey boxes while the first read runs (the choices stay) · a failed read keeps the last good numbers and says when
 * they were read · no right · a business without one order.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Download } from 'lucide-react'
import { Banner, DateField, EmptyState, Field, Listbox, Modal, useToast } from '@/design-system/components'
import { LiveNote } from '@/design-system/patterns'
import { Button, Skeleton } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { usePageKeys } from '@/lib/page-keys'
import { AreaPage } from '../../fulfillment/_area/AreaShell'
import type { CompareKey, PeriodKey, PeriodView } from '../_lib/answers'
import { saveFile } from '../_lib/api'
import { addMonth, compareOf, comparesFor, daysHint, daysOfPeriod, PERIODS, todayIn, versusWords } from '../_lib/choice'
import type { Read } from '../_lib/useAnswer'
import { clockWords, countryWords, rangeWords, roomFor } from '../_lib/words'
import { useInsights } from '../_shell/InsightsShell'
import { ChannelDot } from './parts'
import { useKeys } from './useKeys'
import f from './insights.module.css'

function OwnDates({ onClose }: { onClose: () => void }) {
  const { choice, set, timeZone } = useInsights()
  const today = todayIn(timeZone)
  const start = daysOfPeriod(choice.period ?? 'month', today, choice) ?? { first: today, last: today }
  const [first, setFirst] = useState(start.first)
  const [last, setLast] = useState(start.last)
  const wrong = !first || !last ? 'Choose both days' : first > last ? 'The first day must not be after the last day' : null
  return (
    <Modal open onClose={onClose} title="Own dates" subtitle="Both days are in." size="sm" sheet
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={wrong} onClick={() => { set({ period: 'custom', first, last }); onClose() }}>Show these days</Button></>}>
      <div className={f.dates}>
        <Field label="First day"><DateField value={first} onChange={setFirst} max={today} /></Field>
        <Field label="Last day"><DateField value={last} onChange={setLast} max={today} /></Field>
      </div>
    </Modal>
  )
}

/** "vs Nov" and not "vs last mo…": the list is 126 px wide on a phone. */
const shortCompare = (c: { value: CompareKey; short: string }, monthBefore: string | null) => (c.value === 'month' && monthBefore ? monthBefore : c.short)

function ChoiceLists({ tax, touch }: { tax?: boolean; touch: boolean }) {
  const { choice, set, choices, timeZone } = useInsights()
  const [own, setOwn] = useState(false)
  const size = touch ? 'md' : 'sm'
  const period = choice.period ?? (tax ? 'last_quarter' : 'month')
  const today = todayIn(timeZone)
  const periods = useMemo(() => PERIODS.map((p) => {
    const days = daysOfPeriod(p.value, today, choice)
    if (p.value === 'custom') return { ...p, label: period === 'custom' && days ? rangeWords(days.first, days.last) : p.label, trailing: period === 'custom' ? 'change' : 'both days in' }
    return { ...p, trailing: days ? daysHint(days, today) : '' }
  }), [today, choice, period])
  const compares = comparesFor(period, choice)
  const days = daysOfPeriod(period, today, choice), monthBefore = days ? versusWords({ key: 'month', firstDay: days.first, lastDay: addMonth(days.last, -1) }) : null
  // A channel or a market of an old address that sold nothing lately stays readable.
  const channels = choice.channel && !choices.channels.some((c) => c.channel === choice.channel) ? [...choices.channels, { channel: choice.channel, name: choice.channel }] : choices.channels
  const markets = choice.market && !choices.markets.some((m) => m.market === choice.market) ? [...choices.markets, { market: choice.market, name: countryWords(choice.market) }] : choices.markets
  return (
    <>
      <Listbox size={size} width={touch ? '100%' : roomFor([period === 'custom' ? periods.find((p) => p.value === 'custom')!.label : ''], 132, 46)} ariaLabel="Period" value={period} onChange={(v) => (v === 'custom' ? setOwn(true) : set({ period: v as PeriodKey, first: null, last: null }))} options={periods} searchable={false} />
      {!tax && <Listbox size={size} width={touch ? '100%' : 184} ariaLabel="Compare with" value={compareOf(period, choice.compare, choice)} onChange={(v) => set({ compare: v as CompareKey })} options={compares.map((c) => ({ value: c.value, label: touch ? shortCompare(c, monthBefore) : c.label }))} searchable={false} />}
      <Listbox size={size} width={touch ? '100%' : 130} ariaLabel="Channel" value={choice.channel} onChange={(v) => set({ channel: v })} emptyLabel="All channels" searchable={false}
        options={channels.map((c) => ({ value: c.channel, label: c.name, leading: <ChannelDot channel={c.channel} /> }))} />
      <Listbox size={size} width={touch ? '100%' : 138} ariaLabel="Market" value={choice.market} onChange={(v) => set({ market: v })} emptyLabel="All markets" searchable={markets.length > 8}
        options={markets.map((m) => ({ value: m.market, label: m.name }))} />
      {own && <OwnDates onClose={() => setOwn(false)} />}
    </>
  )
}

export interface InsightsPageProps<T extends { period: PeriodView }> {
  read: Read<T> & { again: () => void }
  /** The page's word in "Profit could not be read." */
  name: string
  tax?: boolean
  /** The file of what is on the screen: its address and its name; `make`: the page writes it itself. */
  file: { path: string; name: string; make?: () => void }
  className?: string
  /** Extra keys of the page beside E (Export). */
  keys?: Record<string, () => void>
  children: (data: T) => ReactNode
}

/** The band has no room for "checking every 60 s"; the tip says the rest. */
const LIVE_WORDS = { polling: () => 'every minute' }
/** The key that works on every tab; a tab with a list names its own beside it. */
const EXPORT = [{ keyLabel: 'e', label: 'Export' }]

function Loading() {
  return (
    <div className={f.page} aria-busy="true" aria-label="Reading the numbers">
      <div className={f.skeletonTiles}>{[0, 1, 2, 3].map((i) => <Skeleton key={i} height={84} />)}</div>
      <div className={f.skeletonBox}>{[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} height={24} />)}</div>
    </div>
  )
}

export function InsightsPage<T extends { period: PeriodView }>({ read, name, tax, file, className, keys, children }: InsightsPageProps<T>) {
  const { narrow, live, refresh, timeZone, setTimeZone } = useInsights()
  const { status, has } = useAuth()
  const { toast } = useToast()
  const [saving, setSaving] = useState(false)
  const zone = read.data?.period.timeZone
  useEffect(() => { if (zone) setTimeZone(zone) }, [zone, setTimeZone])

  const mayExport = status !== 'authed' || has('reports.export')
  const held = !mayExport ? 'You do not have the right to export. Ask an owner.' : saving ? 'Making the file…' : read.noRight ? 'You cannot see these numbers' : null
  const save = async () => {
    if (held) return
    if (file.make) { file.make(); return }
    setSaving(true)
    const problem = await saveFile(file.path, file.name)
    setSaving(false)
    if (problem) toast(`The file was not made. ${problem}`, 'danger', { duration: 8_000 })
  }
  useKeys({ e: () => void save(), ...keys })
  usePageKeys(narrow || held ? null : EXPORT)

  const exportButton = <Button size="sm" touch={narrow} heldReason={held} onClick={() => void save()}><Download size={14} aria-hidden /> Export</Button>
  const actions = narrow
    ? <><span className={f.phoneExport}>{exportButton}</span><div className={f.phoneChoices}><ChoiceLists tax={tax} touch /></div></>
    : <div className={f.head}><ChoiceLists tax={tax} touch={false} /><LiveNote updatedAt={read.at} live={live} pollSeconds={60} failed={!!read.error && !!read.data} reading={read.reading} onRefresh={refresh} labels={LIVE_WORDS} />{exportButton}</div>

  let body: ReactNode
  if (read.noRight) body = <div className={`${f.page} ${f.centre}`}><EmptyState title={`You cannot see ${name}`} description="These numbers are money from top to bottom. Ask an owner of this business for the right to see all money." /></div>
  else if (read.data) body = (
    <div className={[f.page, className, read.old ? f.old : ''].filter(Boolean).join(' ')} aria-busy={read.old || undefined}>
      {read.error && <Banner tone="danger" title={`${name} could not be read.${read.at ? ` Last read ${clockWords(read.at, timeZone)}.` : ''}`} action={<Button size="sm" onClick={read.again}>Try again</Button>}>{read.error}</Banner>}
      {children(read.data)}
    </div>
  )
  else if (read.error) body = <div className={`${f.page} ${f.centre}`}><EmptyState title={`${name} could not be read`} description={read.error} action={<Button variant="primary" onClick={read.again}>Try again</Button>} /></div>
  else body = <Loading />

  return <AreaPage actions={actions}><div data-insights-tab={name} style={{ display: 'contents' }}>{body}</div></AreaPage>
}
