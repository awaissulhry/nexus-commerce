'use client'

/**
 * This month: every budget with what it cost, where it ends and what the two helpers do. A change is a draft until "Look and
 * save"; a month budget and a helper stay in Nexus. The list stands from one read of one month; the next look, the campaigns
 * and the share of all sales are read after it, each with its own "not read".
 */
import { useEffect, useMemo, useState, type ComponentType, type ReactNode } from 'react'
import { sideBySide } from '../../_parts/words'
import { Lightbulb, Moon, Undo2 } from 'lucide-react'
import { adsMonthPlus, type AdsMonthAnswer } from '@nexus/shared/ads-month'
import type { AdsManagerAnswer, AdsManagerCampaignLine } from '@nexus/shared/ads-manager'
import type { AdsPlacesSummary } from '@nexus/shared/ads-places'
import { BarList } from '@/design-system/charts/bar-list'
import { Banner, EmptyState, Listbox, type Metric } from '@/design-system/components'
import { EditModeBar, type ReviewChange } from '@/design-system/patterns'
import { ModeCell, modeColumn, switchColumn, type ColDef } from '@/design-system/grid'
import { Button } from '@/design-system/primitives'
import { AdsLink, ChannelMark, useWhere } from '../../_frame'
import { heldSays, heldTitle } from '../../_shared/ebayMonth'
import { Card } from '../../_parts/Card'
import { ListCard } from '../../_parts/ListCard'
import { Tiles } from '../../_parts/money/Fit'
import { headRoom } from '../../_parts/money/room'
import { fitWidth } from '../../_parts/fitWidth'
import { euro0, many, pct } from '../../_parts/money/format'
import { boxOf, EditNum, Num2 } from '../../_parts/money/parts'
import { Review } from '../../_parts/money/Review'
import { useRead, type Read } from '../../rules-automation/dayparting/_data/api'
import { BarNum, Curve, LowTag, Unsaved } from '../_parts'
import { sendSaves } from '../_data/save'
import { asksWords, guardWords,
  campaignWords, curveOf, dayWords, endAt, firstFault, goesOnWords, haltOf, haltWords, hasPaused, backWords, keptOffWords, lineOf, listWords, monthFault, monthLong, monthName, pausedWhy, placeWords, reviewOf, savesOf, shopOf, sums, sumWords, TAG_HELD, notFitting, troubleWords, willGoOver, withChange, withoutPlan,
  type MonthDraft, type MonthField, type MonthLine, type MonthSave,
} from '../_model/month'
import { EngineLine } from './Engine'
import { LimitList } from './LimitList'
import { ChannelList } from './ChannelList'

export const STEPS = [{ value: 'OFF', label: 'Off' }, { value: 'AUTO', label: 'Auto' }]
export const BYS = [{ value: 'markets', label: 'Markets' }, { value: 'products', label: 'Products' }, { value: 'portfolios', label: 'Portfolios' }, { value: 'channels', label: 'Channels' }]
const CELL = 'nds-ag-cell nds-ag-cell-clip', SLIM = { suppressHeaderMenuButton: true }
export interface TabProps {
  answer: AdsMonthAnswer
  read: Read<AdsMonthAnswer>
  /** The address of the page: a word of it, and how to change it. */
  q: URLSearchParams
  put: (next: Record<string, string | null>) => void
  held: string | null
  /** How many changes are not saved, for the question before a person leaves. */
  onDirty: (n: number) => void
  say: (s: Said | null) => void
}
export interface Said { tone: 'success' | 'warning' | 'danger'; title: string; words?: ReactNode; back?: () => void }

/** The columns that both this month and a month to come have. */
export function modeCol(held: string | null, pending: (l: MonthLine) => boolean): ColDef<MonthLine> {
  const mode = modeColumn<MonthLine>('pace', { header: 'Keep the pace', steps: STEPS }), Cell = ModeCell as unknown as ComponentType<Record<string, unknown>>
  return { ...mode, width: 128, ...SLIM, cellRenderer: (p: { data: MonthLine }) => (p.data.pace === 'NONE' ? <span className="ads-muted">Not on {shopOf(p.data.row.channel)}</span> : p.data.row.tag ? <span className="ads-muted" title={TAG_HELD}>Only counted</span> : p.data.held ? <span className="ads-muted" title={p.data.held}>Only read</span> : held ? <span className="ads-muted" title={held}>{p.data.pace === 'AUTO' ? 'Auto' : 'Off'}</span> : <span className="ads-m-sw"><Cell {...(mode.cellRendererParams as object)} {...(p as object)} />{pending(p.data) && <Unsaved />}</span>) }
}
export function stopCol(held: string | null, pending: (l: MonthLine) => boolean): ColDef<MonthLine> {
  const sw = switchColumn<MonthLine>('stop', { header: 'Stop at limit', label: (l) => `Stop at the limit, ${placeWords(l.row)}`, disabledReason: (l) => l.held ?? (l.row.tag ? TAG_HELD : held) }), Cell = sw.cellRenderer as ComponentType<Record<string, unknown>>
  return { ...sw, width: 116, ...SLIM, cellRenderer: (p: { data: MonthLine }) => (p.data.row.standing ? <span className="ads-muted" title={`${p.data.row.heldSince ? `Stopped since ${dayShort(p.data.row.heldSince)}. ` : ''}At the limit only Nexus stops: it changes nothing more in this market until the next month. The ads go on.`}>{!p.data.cap ? 'No limit' : p.data.row.heldSince ? 'Stopped' : 'Only Nexus'}</span>
    : <span className="ads-m-sw"><Cell {...(sw.cellRendererParams as object)} {...(p as object)} />{pending(p.data) ? <Unsaved /> : p.data.row.settingsLimitCents != null && !p.data.stop && <em title={`This switch is Off, but your month limit of ${euro0(p.data.row.settingsLimitCents, p.data.row.currency)} in Ads settings stops the market too`}>{euro0(p.data.row.settingsLimitCents, p.data.row.currency)} stops</em>}</span>) }
}
export const whereCol = (minWidth = 192): ColDef<MonthLine> => ({ colId: 'name', headerName: 'Where', flex: 1, minWidth, cellClass: CELL, valueGetter: (p) => p.data && placeWords(p.data.row), cellRenderer: (p: { data: MonthLine }) => <span className="ads-m-rn"><ChannelMark channel={p.data.row.channel.toLowerCase()} size={18} /><span className="ads-two-line"><b>{shopOf(p.data.row.channel)} {p.data.row.name}</b><em>{p.data.row.tag ? `“${p.data.row.tag}”, only counted` : campaignWords(p.data.row)}</em></span></span> })
/** A box of a budget in the list. The cell holds no state: it asks for the draft of its line. */
export const budgetCol = (field: 'budget' | 'next', header: string, none: string, held: string | null, edit: (l: MonthLine, f: MonthField, v: number | null) => void, box = 92): ColDef<MonthLine> => ({
  colId: field, headerName: header, width: box + 28, ...SLIM, cellClass: 'nds-ag-cell', valueGetter: (p) => p.data?.[field],
  cellRenderer: (p: { data: MonthLine }) => { const l = p.data, was = (field === 'budget' ? l.row.plan.budgetCents : l.row.next?.budgetCents) ?? null; return <EditNum value={l[field] ?? null} was={was} quiet bad={monthFault(l[field])} held={l.held ?? held} none={none} unit="€" currency={l.row.currency} w={box} label={`${header} budget, ${placeWords(l.row)}`} onChange={(v) => edit(l, field, v)} /> },
})

export function MonthTab({ answer: m, read, q, put, held, onDirty, say }: TabProps) {
  const where = useWhere(), by = BYS.some((b) => b.value === q.get('by')) ? q.get('by')! : 'markets', openRow = (id: string, t?: string) => put({ open: id, t: t ?? null })
  const [draft, setDraft] = useState<MonthDraft>({}), [look, setLook] = useState(false), [who, setWho] = useState('all')
  const name = monthName(m.month), after = adsMonthPlus(m.month, 1), next = monthName(after, m.month), first = dayWords(after, 1), left = m.days - m.done
  const rows = useMemo(() => m.rows.filter((r) => where.has(r.channel, r.market)), [m.rows, where]), lines = useMemo(() => rows.map((r) => lineOf(r, draft, m)), [rows, draft, m]), whole = lines.filter((l) => !l.row.tag)
  // A change of a market that is not looked at any more would be saved unseen.
  const mine = useMemo(() => Object.fromEntries(Object.entries(draft).filter(([k]) => rows.some((r) => k.startsWith(`${r.id}:`)))), [draft, rows]), n = Object.keys(mine).length, wrong = firstFault(rows, mine)
  useEffect(() => { onDirty(n); return () => onDirty(0) }, [n, onDirty])
  const edit = (l: MonthLine, f: MonthField, v: number | boolean | null) => setDraft((d) => withChange(d, l.row, f, v))

  // ── the list ──
  const flags = { pace: q.get('f.pace')?.split(',').filter(Boolean) ?? [], stop: q.get('f.stop')?.split(',').filter(Boolean) ?? [], bad: q.get('f') === 'bad' }
  const paceOf = (l: MonthLine) => l.pace, stopOf = (l: MonthLine) => (l.stop ? 'on' : 'off'), fitsFilter = (l: MonthLine, skip?: string) => (skip === 'pace' || !flags.pace.length || flags.pace.includes(paceOf(l))) && (skip === 'stop' || !flags.stop.length || flags.stop.includes(stopOf(l))) && (!flags.bad || willGoOver(l))
  const shown = lines.filter((l) => fitsFilter(l)), count = (f: (l: MonthLine) => boolean, skip: string) => lines.filter((l) => fitsFilter(l, skip) && f(l)).length
  const pending = useMemo(() => (f: MonthField) => (l: MonthLine) => `${l.id}:${f}` in draft, [draft])
  const cols = useMemo((): ColDef<MonthLine>[] => { /* as wide as what is saved: a column does not move while somebody types */ const still = m.rows.map((r) => lineOf(r, {}, m)), wide = (min: number, big: (l: MonthLine) => string | null, small: (l: MonthLine) => string | null) => Math.max(fitWidth(still.map(big), { min }), fitWidth(still.map(small), { min: 0, px: 11.5, weight: 400 })), cash = (l: MonthLine, v: number | null | undefined) => (v == null ? null : euro0(v, l.row.currency)); return ([
    whereCol(wide(186, () => null, (l) => `${campaignWords(l.row)}${' '.repeat(9)}`)),
    budgetCol('budget', name, 'No limit', held, edit, boxOf(still.map((l) => l.budget))),
    { colId: 'spent', headerName: 'Spent', width: wide(132, (l) => `${cash(l, l.row.spendCents) ?? ''} 0000%`, () => null), ...SLIM, cellClass: 'nds-ag-cell', valueGetter: (p) => p.data?.row.spendCents, cellRenderer: ({ data: l }: { data: MonthLine }) => { if (l.row.tag) return <span className="ads-muted" title={TAG_HELD}>Not counted alone</span>; if (l.row.spendCents == null) return <span className="ads-muted">{m.done ? 'Not read' : 'Tomorrow'}</span>; const part = l.cap ? (l.row.spendCents / l.cap) * 100 : null; return <BarNum value={euro0(l.row.spendCents, l.row.currency)} sub={part == null ? 'no limit' : pct(part)} part={part} mark={(m.done / m.days) * 100} bad={!l.fits} /> } },
    { colId: 'end', headerName: 'Ends at', width: wide(/* "Stopped, 27 Dec" and "Give bids back…" */ still.some((l) => haltOf(l.row)) ? 152 : 124, (l) => (l.fits ? cash(l, l.look.endsCents) : `${cash(l, l.look.overCents)} over`), (l) => `else ${cash(l, Math.abs(l.look.overCents ?? 0))} over`), ...SLIM, cellClass: 'nds-ag-cell', valueGetter: (p) => p.data?.look.endsCents, cellRenderer: ({ data: l }: { data: MonthLine }) => {
      const { currency } = l.row, halt = haltOf(l.row), over = l.look.overCents
      if (halt) return <span className="ads-m-low"><LowTag says={`Stopped, ${dayShort(halt.since)}`} title={`${haltWords([l.row])}. ${backWords(first, m.engine.state)} ${keptOffWords([l.row])} ${goesOnWords([l.row], true)}`.trim()} />{halt.low ? <Button size="xs" variant="link" onClick={() => put({ win: 'give', market: l.id })}>Give bids back…</Button> : <Button size="xs" variant="link" onClick={() => put({ win: 'paused', market: l.id })}>{halt.paused} paused…</Button>}</span>
      if (l.look.endsCents == null) return <span className="ads-muted">Not known yet</span>
      if (over == null) return <Num2 v={euro0(l.look.endsCents, currency)} s="no limit" />
      if (l.fits) return <Num2 v={euro0(l.look.endsCents, currency)} s={`${euro0(Math.max(0, -over), currency)} under`} />
      const day = l.look.emptyDay ? dayShortOf(m.month, l.look.emptyDay) : null
      return l.stops ? <Num2 v={<span className="ads-m-bad">Empty {day}</span>} s={`else ${euro0(over, currency)} over`} /> : <Num2 v={<span className="ads-m-bad">{euro0(over, currency)} over</span>} s={day ? `limit ${day}` : undefined} />
    } },
    { colId: 'left', headerName: 'Left a day', width: wide(100, (l) => cash(l, l.look.leftPerDayCents), (l) => (l.look.perDayCents == null ? null : `now ${cash(l, l.look.perDayCents)}`)), ...SLIM, cellClass: 'nds-ag-cell', valueGetter: (p) => p.data?.look.leftPerDayCents, cellRenderer: ({ data: l }: { data: MonthLine }) => (l.look.leftPerDayCents == null ? <span className="ads-muted">–</span> : <Num2 v={euro0(l.look.leftPerDayCents, l.row.currency)} s={l.look.perDayCents == null ? undefined : `now ${euro0(l.look.perDayCents, l.row.currency)}`} />) },
    modeCol(held, pending('pace')), stopCol(held, pending('stop')),
    budgetCol('next', monthName(after), 'Not set', held, edit, boxOf(still.map((l) => l.next))),
    { colId: 'repeat', headerName: 'Every month', width: 102, ...SLIM, sortable: false, valueGetter: () => 'Planned', cellRenderer: () => <span className="ads-muted" title="Nothing copies a month today. Until then, copy it with the arrow to the next month">Planned</span> },
    { colId: 'last', headerName: monthName(adsMonthPlus(m.month, -1)), headerTooltip: `Spent in ${monthLong(adsMonthPlus(m.month, -1))}, and how much of its budget`, width: wide(106, (l) => cash(l, l.row.last.spendCents), () => '1000% used'), ...SLIM, cellClass: 'nds-ag-cell', valueGetter: (p) => p.data?.row.last.spendCents, cellRenderer: ({ data: l }: { data: MonthLine }) => (l.row.last.spendCents == null ? <span className="ads-muted">–</span> : <Num2 v={euro0(l.row.last.spendCents, l.row.currency)} s={l.row.last.budgetCents ? `${pct((l.row.last.spendCents / l.row.last.budgetCents) * 100)} used` : 'no budget'} />) },
    { colId: 'limits', headerName: 'Campaigns with a limit', width: 170, hide: true, type: 'rightAligned', valueGetter: (p) => p.data?.row.withLimit }, { colId: 'pct', headerName: 'Used, %', width: 110, hide: true, type: 'rightAligned', valueGetter: (p) => (p.data?.cap && p.data.row.spendCents != null ? Math.round((p.data.row.spendCents / p.data.cap) * 100) : null), valueFormatter: (p) => pct(p.value as number | null) },
    { colId: 'state', headerName: 'Against the plan', width: 156, hide: true, valueGetter: (p) => p.data && planWords(p.data, m) },
  ] satisfies ColDef<MonthLine>[]).map((c): ColDef<MonthLine> => ({ ...headRoom(c), equals: () => false })) }, [m, name, next, first, held, pending, put]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── what the page reads after the list ──
  const money = useRead<AdsPlacesSummary>(`places/summary?${new URLSearchParams(where.query)}`), tacos = money.data?.shop.sums ?? null
  const from = `${m.month}-01`, to = `${m.month}-${String(Math.max(1, m.done)).padStart(2, '0')}`
  const users = useRead<AdsManagerAnswer<AdsManagerCampaignLine>>(m.done > 0 ? `manager/lines?${new URLSearchParams({ ...where.query, level: 'campaigns', from, to, sort: 'spend', size: '25', status: 'on,sleeping,paused,archived,ended' })}` : null)

  // ── the words on top ──
  const bad = notFitting(whole), stopped = whole.filter((l) => haltOf(l.row)), late = whole.filter((l) => l.row.brands?.paused?.campaigns.some((c) => c.late)), asks = whole.filter((l) => l.row.brands?.paused?.campaigns.some((c) => c.asks)), begun = withoutPlan(whole, (l) => l.budget).filter((l) => l.row.last.budgetCents != null), names = (ls: MonthLine[]) => listWords(ls.map((l) => placeWords(l.row)))
  const sum = (f: (l: MonthLine) => number | null | undefined) => sums(whole, f), spent = sum((l) => l.row.spendCents), caps = sum((l) => (l.budget != null && l.budget > 0 ? l.budget : null)), ends = sum((l) => l.look.endsCents), free = sum((l) => l.look.lineCents), one = caps.length === 1 && spent.length <= 1 ? { cap: caps[0]!.cents, spent: spent[0]?.cents ?? 0, end: ends[0]?.cents ?? null, currency: caps[0]!.currency } : null
  const withCap = sum((l) => (l.cap ? l.look.leftPerDayCents : null)), rate = sum((l) => l.look.perDayCents), days = whole[0] ? whole.reduce<number[]>((a, l) => (l.row.dailySpendCents ?? []).map((v, i) => (a[i] ?? 0) + (v ?? 0)), []) : []
  /** Counted in "Left for each day", and no budget of this month. */
  const onlyLimit = sum((l) => (l.budget == null && l.cap ? l.cap : null))
  const tiles: Metric[] = [
    { label: `Budget of ${name}`, value: sumWords(caps), accent: 'var(--nds-primary)', hint: ['AMAZON', 'EBAY'].flatMap((c) => { const s = sums(whole.filter((l) => l.row.channel === c), (l) => l.budget); return s.length ? [`${shopOf(c)} ${sumWords(s)}`] : [] }).concat(onlyLimit.length ? [`only a limit of Ads settings: ${sumWords(onlyLimit)}`] : []).join(' · ') || 'No budget is set' },
    { label: 'Spent so far', value: m.done ? sumWords(spent) : '–', accent: 'var(--nds-viz-cat-1)', hint: !m.done ? 'Amazon tells a day the next morning' : one ? `${pct((one.spent / one.cap) * 100)} of the money, ${pct((m.done / m.days) * 100)} of the month` : `${many(m.done, 'day')} of ${m.days}`, ...(one && days.length > 2 ? { trend: { values: days.map((v) => v / 100), label: 'Spend each day', format: (v: number) => euro0(v * 100, one.currency) } } : {}), onClick: () => put({ tab: 'moves', by: null, open: null }) },
    { label: 'The month ends at', value: ends.length ? sumWords(ends) : '–', accent: 'var(--nds-success)', hint: !ends.length ? 'Known after the first day' : one?.end != null ? `${euro0(Math.abs(one.cap - one.end), one.currency)} ${one.cap >= one.end ? 'under' : 'over'}. Without the stop: ${sumWords(free)}` : `Without the stop: ${sumWords(free)}` },
    { label: 'Left for each day', value: withCap.length ? sumWords(withCap) : '–', accent: 'var(--nds-warning)', hint: `${many(left, 'day')} left${rate.length ? `. You spend ${sumWords(rate)} a day now` : ''}` },
    { label: 'Ads cost of all shop sales', value: tacos?.length ? (tacos.every((t) => t.tacos === undefined) ? '–' : tacos.map((t) => pct(t.tacos, 1)).join(' · ')) : money.error ? '–' : tacos ? '–' : '…', accent: 'var(--nds-viz-cat-6)', hint: money.error ? 'Not read' : tacos?.length === 0 ? 'The shop sales are not known here' : tacos?.every((t) => t.tacos === undefined) ? 'You need the permission to see the sales of the shop' : 'Here, 30 days (TACoS)', href: '/marketing/ads' },
  ]
  const looks = where.places.filter((p) => !['AMAZON', 'EBAY'].includes(p.channel.toUpperCase()) && p.numbers.cost?.length)
  /** eBay at its month limit: Nexus stands still there, the ads go on. */
  const waits = whole.filter((l) => l.row.heldSince)

  // ── the cards under the list ──
  const kinds = [...new Set(whole.map((l) => l.row.currency).filter((c): c is string => !!c))], choice = who.startsWith('all:') || whole.some((l) => l.id === who) ? who : kinds.length > 1 ? `all:${sums(whole, (l) => l.cap ?? l.row.spendCents)[0]?.currency ?? kinds[0]}` : 'all'
  const picked = choice === 'all' ? whole : choice.startsWith('all:') ? whole.filter((l) => l.row.currency === choice.slice(4)) : whole.filter((l) => l.id === choice), cap = picked.reduce((a, l) => a + (l.cap ?? 0), 0), pickedOne = picked.length === 1 ? picked[0]! : null, currency = picked[0]?.row.currency ?? null
  const [three, seven] = [endAt(picked, m.days, m.done, 3), endAt(picked, m.days, m.done, 7)], lasts = pickedOne && !pickedOne.fits ? `${pickedOne.look.emptyDay ? `The limit comes about ${dayWords(m.month, pickedOne.look.emptyDay)}` : 'It goes over'}${pickedOne.stops ? `. Then very low bids until ${first}.` : ', and nothing stops it.'}` : !cap ? 'There is no limit here.' : seven != null && seven > cap ? 'Only just: with the speed of the whole month yes, with the speed of the last days no.' : 'Yes, also with the speed of the last days.'
  const top = (users.data?.lines ?? []).filter((l) => l.currency === (currency ?? l.currency) && (!pickedOne || l.place === pickedOne.row.place) && l.numbers.spendCents).slice(0, 6), totals = (users.data?.totals ?? []).filter((t) => t.currency === (currency ?? t.currency)), all = totals.reduce((a, t) => a + (t.numbers.spendCents ?? 0), 0), used = pickedOne ? pickedOne.row.spendCents ?? 0 : all, part = used ? (top.reduce((a, l) => a + (l.numbers.spendCents ?? 0), 0) / used) * 100 : null

  const banner = stopped.length ? <Banner tone="warning" icon={<Moon size={18} aria-hidden />} title={`Nexus stopped ${names(stopped)}${stopped.length === 1 ? ` on ${dayLong(haltOf(stopped[0]!.row)!.since)}` : ''}`} action={<span className="ads-row tight"><Button size="sm" onClick={() => openRow(stopped[0]!.id)}>Raise the budget…</Button>{stopped.some((l) => l.row.stopped) && <Button size="sm" heldReason={held} onClick={() => put({ win: 'give', market: stopped.map((l) => l.id).join(',') })}><Undo2 size={13} aria-hidden /> Give all bids back…</Button>}{stopped.some((l) => hasPaused(l.row)) && <Button size="sm" onClick={() => put({ win: 'paused', market: stopped.map((l) => l.id).join(',') })}>See what is paused…</Button>}</span>}>
      {stopped.length === 1 ? `Its ${euro0(stopped[0]!.cap, stopped[0]!.row.currency)} are spent. ` : 'Their money is spent. '}{haltWords(stopped.map((l) => l.row))}. {pausedWhy(stopped.map((l) => l.row))} {backWords(first, m.engine.state)} {keptOffWords(stopped.map((l) => l.row))} <b>{goesOnWords(stopped.map((l) => l.row), true)}</b>{stopped.some((l) => l.row.closed) && ` ${many(stopped.reduce((a, l) => a + l.row.closed, 0), 'campaign')} are closed for Nexus: they go on.`}
    </Banner>
    : bad.length > 0 && <Banner tone="warning" title={bad.length === 1 ? `${placeWords(bad[0]!.row)} does not fit the month` : `${bad.length} of ${many(whole.filter((l) => l.cap).length, 'budget')} do not fit the month`} action={<Button size="sm" onClick={() => openRow(bad[0]!.id)}>Look at {bad.length === 1 ? 'it' : bad[0]!.row.name}</Button>}>{bad.map((l) => troubleWords(l, m.month)).join('. ')}.</Banner>

  return (<>
    {begun.length > 0 && <Banner tone="warning" title={`${name} has begun: ${names(begun)} ${begun.length === 1 ? 'has' : 'have'} no budget`} action={<Button size="sm" heldReason={held} onClick={() => setDraft((d) => begun.reduce((x, l) => withChange(x, l.row, 'budget', l.row.last.budgetCents ?? null), d))}>Copy {monthName(adsMonthPlus(m.month, -1), m.month)}…</Button>}>{guardWords(begun)} The numbers of last month come into the boxes. Set the helpers beside them, then look and save.</Banner>}
    {late.length > 0 && <Banner tone="danger" title={`${names(late)}: still paused by Nexus`} action={<Button size="sm" onClick={() => put({ win: 'paused', market: late.map((l) => l.id).join(',') })}>{late.reduce((n, l) => n + l.row.brands!.paused!.campaigns.length, 0) === 1 ? 'See it…' : 'See them…'}</Button>}>The limit does not hold them any more, for longer than a day, but Amazon does not have them on again. Nexus asks on by itself.</Banner>}
    {asks.length > 0 && <Banner tone="danger" title={`${names(asks)}: ${asksWords(asks.map((l) => l.row))}`} action={<Button size="sm" onClick={() => put({ win: 'paused', market: asks.map((l) => l.id).join(',') })}>{asks.reduce((n, l) => n + l.row.brands!.paused!.campaigns.length, 0) === 1 ? 'See it…' : 'See them…'}</Button>}>Amazon gave no answer, so Nexus does not know if it was Nexus or a person who switched {asks.reduce((n, l) => n + l.row.brands!.paused!.campaigns.filter((c) => c.asks).length, 0) === 1 ? 'it off. It stays' : 'them off. They stay'} off until you choose.</Banner>}
    {banner}
    {waits.length > 0 && <Banner tone="warning" title={heldTitle(listWords(waits.map((l) => l.row.name)), waits.length)} action={<Button size="sm" onClick={() => openRow(waits[0]!.id)}>Raise the limit…</Button>}>{heldSays(waits.length, waits.some((l) => l.row.shopStopped))}</Banner>}
    <EngineLine m={m} where={where} held={held} open={q.get('win') === 'next'} market={q.get('market')} onLook={(on) => put({ win: on ? 'next' : null, market: null })} />
    <Tiles metrics={tiles} linkAs={AdsLink} />
    {looks.length > 0 && <p className="ads-small ads-sub">Not in these budgets: {looks.map((p) => `${p.name} ${sideBySide((p.numbers.cost ?? []).map((c) => euro0(c.spendCents, c.currency)))}`).join(', ')} in 30 days. They keep their own budgets, Nexus only reads them.</p>}
    {by === 'markets' ? <>
      <ListCard<MonthLine> key="markets" noun="budgets" remember="budget-month" views={BYS} view={by} onView={(v) => put({ by: v === 'markets' ? null : v })} rows={shown} total={lines.length} cols={cols} kind="two-line" pager={false} searchWords="Search a market" searchIn={(l) => placeWords(l.row)} onOpen={(l) => openRow(l.id)}
        handlers={{ onMode: held ? undefined : (l: MonthLine, v: string) => edit(l, 'pace', v === 'AUTO'), onSwitch: held ? undefined : (l: MonthLine, v: boolean, f: string) => edit(l, f as MonthField, v) }} cardSub={(l) => (l.row.tag ? 'Only counted' : campaignWords(l.row))}
        filters={[
          { key: 'pace', label: 'Keep the pace', kind: 'multiselect', value: flags.pace, onChange: (v) => put({ 'f.pace': v.join(',') || null }), options: [{ value: 'AUTO', label: 'Auto', count: count((l) => l.pace === 'AUTO', 'pace') }, { value: 'OFF', label: 'Off', count: count((l) => l.pace === 'OFF', 'pace') }, { value: 'NONE', label: 'Not there', count: count((l) => l.pace === 'NONE', 'pace') }] },
          { key: 'stop', label: 'Stop at the limit', kind: 'multiselect', value: flags.stop, onChange: (v) => put({ 'f.stop': v.join(',') || null }), options: [{ value: 'on', label: 'On', count: count((l) => l.stop, 'stop') }, { value: 'off', label: 'Off', count: count((l) => !l.stop, 'stop') }] },
          { key: 'bad', label: 'Does not fit', kind: 'toggle', value: flags.bad, onChange: (v) => put({ f: v ? 'bad' : null }) },
        ]} onClear={() => put({ f: null, 'f.pace': null, 'f.stop': null })} actions={<Button size="sm" onClick={() => put({ win: 'msg' })}>Tell me early…</Button>}
        rowMenu={(l) => [{ id: 'o', label: 'Open', onSelect: () => openRow(l.id) }, ...(l.row.standing ? [] : [{ id: 'd', label: 'Money for each day…', onSelect: () => openRow(l.id, 'days') }]), { id: 'l', label: l.row.standing ? 'Its campaigns' : 'Lowest and highest for campaigns…', onSelect: () => openRow(l.id, 'camps') }, { id: 'p', label: 'Past months', onSelect: () => openRow(l.id, 'past') }, { id: 's', separator: true as const }, ...(l.row.stopped ? [{ id: 'g', label: 'Give all bids back now…', disabled: !!held, onSelect: () => put({ win: 'give', market: l.id }) }] : []), ...(hasPaused(l.row) ? [{ id: 'b', label: 'What Nexus paused…', onSelect: () => put({ win: 'paused', market: l.id }) }] : []), { id: 'x', label: 'Take the limit away…', disabled: !!(held ?? l.held) || l.row.plan.budgetCents == null, onSelect: () => { edit(l, 'budget', null); setLook(true) } }]} rowMenuName={(l) => `More for ${placeWords(l.row)}`}
        nothing={<EmptyState title={rows.length ? 'Nothing fits these filters' : 'No budget here'} description={rows.length ? 'Take one away.' : 'Say how much each market may spend in a month. Nexus shows every day if it fits, and stops at the limit if you want.'} />} />
      <p className="ads-m-note"><Lightbulb size={14} aria-hidden /><span><b>Keep the pace</b>: when a month would go over, every 30 minutes each campaign gets its part of the money that is left. Most budgets go down, some go up. A change over −30% or +50% in one day is not sent at all. <b>Stop at the limit</b>: all bids go very low until the 1st. Only what very low bids do not stop (Sponsored Brands, and Display that pays for views) is paused. <b>Every month</b> (planned): the next month gets the same budget and helpers. On eBay one limit stands for every month, and it stops only Nexus, not the ads.</span></p>
    </> : by === 'channels' ? <ChannelList m={m} lines={whole} looks={looks} onView={(v) => put({ by: v === 'markets' ? null : v })} /> : <LimitList key={by} by={by === 'products' ? 'products' : 'portfolios'} m={m} held={held} onView={(v) => put({ by: v === 'markets' ? null : v })} onDirty={onDirty} say={say} />}
    <div className="ads-m-side wide">
      <Card title={`${pickedOne ? placeWords(pickedOne.row) : kinds.length > 1 ? `All budgets in ${currency}` : 'All budgets'}: does the money last?`} sub={<>{m.done ? <>{lasts} Spend until yesterday: a shop tells the cost of a day the next morning.{three != null && seven != null && <><br />With the last 3 days it ends at <b>{euro0(three, currency)}</b>, with the last 7 days at <b>{euro0(seven, currency)}</b>.{cap > 0 && ` The limit is ${euro0(cap, currency)}.`} Not counted: that Nexus stops a market at its limit.</>}</> : `No day of ${name} is over. The curve begins tomorrow.`}</>}
        right={<Listbox size="sm" width={186} ariaLabel="Whose money" value={choice} onChange={setWho} options={[...(kinds.length > 1 ? kinds.map((c) => ({ value: `all:${c}`, label: `All in ${c}` })) : [{ value: 'all', label: 'All budgets' }]), ...whole.map((l) => ({ value: l.id, label: placeWords(l.row) }))]} />}>
        {picked.length > 0 && <Curve data={curveOf(picked, m.days, m.done)} capCents={cap} currency={currency} height={340} done={m.done} />}
      </Card>
      <Card title="Who uses the money" sub={users.data ? (top.length ? `${top.length} of ${many(pickedOne ? pickedOne.row.campaigns : totals.reduce((a, t) => a + t.lines, 0), 'campaign')}${part == null ? '' : ` use ${pct(part)}`}` : 'Nothing was spent here') : users.error ? 'Not read' : m.done ? 'Reading' : `${name} has just begun`} right={<Button size="sm" onClick={() => put({ tab: 'campaigns', by: null, open: null })}>All campaigns</Button>}>
        {users.error && !users.data ? <p className="ads-sub">The campaigns could not be read. <Button size="sm" variant="link" onClick={() => void users.again()}>Try again</Button></p>
          : top.length > 0 && <BarList label="Campaigns by spend this month" format={(v) => euro0(v * 100, currency)} items={top.map((l) => ({ id: l.key, label: l.name, sub: l.numbers.acos == null ? 'No sale from its ads' : `ACoS ${pct(l.numbers.acos)}${l.settings?.targetAcosPct ? `, goal ${pct(l.settings.targetAcosPct)}` : ''}`, value: (l.numbers.spendCents ?? 0) / 100, tone: l.numbers.acos == null ? 'warning' as const : 'cat-1' as const }))} />}
      </Card>
    </div>
    {n > 0 && <EditModeBar message={<><b>{many(n, 'change')}</b>, not saved{wrong && <span className="ads-m-bad"> · {wrong}</span>}</>} count={n} applyLabel="Look and save…" applyHeldReason={wrong ?? undefined} onApply={() => setLook(true)} onDiscard={() => setDraft({})} />}
    {look && <MonthReview m={m} changes={() => reviewOf(lines, mine, m.month)} saves={() => savesOf(rows, mine, m.month)} onSent={(gone) => { setDraft((d) => Object.fromEntries(Object.entries(d).filter(([k]) => !gone.includes(k)))); void read.again() }} onClose={() => setLook(false)} />}
  </>)
}

/** "Look and save" of a month: what is saved stays in Nexus, so there is nothing to wait for. */
export function MonthReview({ m, changes, saves, onSent, onClose }: { m: AdsMonthAnswer; changes: () => ReviewChange[]; saves: () => MonthSave[]; onSent: (keys: string[]) => void; onClose: () => void }) {
  // What is looked at is what is sent: the page may read again while the window stands.
  const [fixed] = useState(() => ({ changes: changes(), saves: saves() })), [back, setBack] = useState<(() => Promise<Record<string, { ok: boolean; words: string }>>) | null>(null)
  const works = m.engine.state === 'on' ? 'The two helpers act at their next look, in at most 30 minutes.' : 'The helpers do not work for real now: the line on the page says why.'
  return <Review size={'xl ads-m-top' as 'xl'} title={`Look at ${many(fixed.changes.length, 'change')}`} saveLabel={`Save ${fixed.changes.length}`} summary={`${m.kind === 'next' ? `This is the plan of ${monthName(m.month)}. It starts on ${dayWords(m.month, 1)}.` : `Budgets of a month stay in Nexus. ${works}`}`} changes={fixed.changes} labels={{ undo: 'Take back', undoing: 'One moment…' }}
    send={async () => { const s = await sendSaves(fixed.saves); setBack(() => s.back); return s.results }} back={back ? async () => back() : undefined}
    onSent={(r) => onSent(Object.entries(r).filter(([, x]) => x.ok).map(([k]) => k))} onClose={onClose} />
}

const dayOf = (iso: string) => new Date(iso)
export const dayShort = (iso: string): string => dayOf(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
export const dayLong = (iso: string): string => dayOf(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })
const dayShortOf = (month: string, day: number): string => new Date(`${month}-${String(day).padStart(2, '0')}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
/** "Too fast", "On track", "Slower than planned": against the part of the money that these days may use. */
function planWords(l: MonthLine, m: AdsMonthAnswer): string {
  if (!l.cap) return 'No budget'
  if (l.row.spendCents == null) return 'Not known yet'
  const share = l.row.spendCents / l.cap - m.done / m.days
  return share > 0.1 || !l.fits ? 'Too fast' : share < -0.1 ? 'Slower than planned' : 'On track'
}
