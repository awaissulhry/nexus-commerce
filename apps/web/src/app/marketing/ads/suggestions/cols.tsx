'use client'

/** The columns of the questions that wait, and of the ones that were answered. */
import { useState } from 'react'
import { CalendarClock, Diamond, LayoutGrid, MessageSquareText, RotateCcw, ShieldBan, Sparkles, Sprout, Target, type LucideIcon } from 'lucide-react'
import type { AdsTodayAsk, AdsTodayKind, AdsTodayShop } from '@nexus/shared/ads-today'
import type { ColDef } from '@/design-system/grid'
import { Button, Input, Tag, Tooltip } from '@/design-system/primitives'
import { usePermission } from '@/lib/auth/AuthProvider'
import { ChannelMark, marketName } from '../_frame'
import { count, money, percent, whenCap } from '../campaigns/_manager/format'
import { currencySymbol } from '../rules-automation/bid/_shared/format'
import { plainWords, serverWords } from '../_shared/serverWords'
import { NEEDS_MONEY } from '../_shared/whole'
import { ageWords, daysAgo, valueWords } from '../_today/values'
import { acosOf, boxStart, byName, byWords, groupOf, hiddenNext, KIND_ONE, monthWords, nameWords, nextWords, ownOf, shopName, volumeOf, whereWords, WHO, whyWords, type Group } from './ask'
import type { Told } from './send'

export const KIND_ICON: Readonly<Record<AdsTodayKind, LucideIcon>> = { bid: Target, budget: CalendarClock, place: LayoutGrid, new: Sprout, block: ShieldBan, ai: Sparkles, other: MessageSquareText }

/** What the cells ask the page for: the grid keeps its columns while a person writes. */
export interface Hands { textOf: (id: string) => string | undefined; onText: (id: string, text: string) => void; toldOf: (id: string) => Told | undefined }
type P = { data: AdsTodayAsk; context: { current: Hands } }

/** The new value, changed in the line. */
function NewValue({ a, hands }: { a: AdsTodayAsk; hands: Hands }) {
  // What stands here is what the page holds and a yes sends, also when it was written in the window of the question.
  const first = boxStart(a), [, draw] = useState(0), v = hands.textOf(a.id) ?? first, told = hands.toldOf(a.id), { own, bad } = ownOf(a, v)
  const put = (t: string) => { hands.onText(a.id, t); draw((n) => n + 1) }
  if (hiddenNext(a)) return <span className="ads-muted" title={NEEDS_MONEY}>–</span>
  if (!a.own || (told && !told.fresh)) return a.does === 'goal' && a.next ? <Tooltip label="A goal counts it again when you say yes. So you cannot write your own number here" portal><span tabIndex={0}><b>about {nextWords(a, null)}</b></span></Tooltip> : a.next ? <b title={nextWords(a, own)}>{nextWords(a, own)}</b> : <span className="ads-muted" title={a.does === 'keyword' || a.does === 'place' || a.does === 'bid' ? 'The rule counts it when you say yes, inside its limits' : undefined}>{a.does === 'look' ? '–' : 'Set by the rule'}</span>
  const eur = a.next!.unit === 'money', was = nextWords(a, null)
  return (
    <span className="ads-t-newval" data-bad={!!bad || undefined}>
      <Input size="xs" inputMode="decimal" maxLength={8} aria-label={`New value for ${nameWords(a)}`} aria-invalid={!!bad || undefined} title={bad ?? (own !== null ? 'Your own number: this yes does not count for Auto' : undefined)} prefix={eur ? currencySymbol(a.currency ?? 'EUR') : undefined} suffix={eur ? undefined : '%'} value={v} onChange={(e) => put(e.target.value)} />
      {v.trim() !== first && <Tooltip label={`Back to ${was}`} portal><Button size="xs" variant="quiet" aria-label={`Back to ${was}`} onClick={() => put(first)}><RotateCcw size={12} aria-hidden /></Button></Tooltip>}
    </span>
  )
}
function Month({ a }: { a: AdsTodayAsk }) {
  const m = monthWords(a), sees = usePermission('financials.adspend.view')
  if (!m && (!sees || a.noYes === 'no_money')) return <span className="ads-muted" title={NEEDS_MONEY}>–</span>
  if (!m) return <span className="ads-muted" title={a.numbers ? 'From these numbers no sum for a month can be told' : 'Nobody measured this one, so nothing can be counted'}>No numbers yet</span>
  return <span className="ads-two-line ads-t-end"><b className="ads-num">{a.money!.pure && <Diamond size={10} fill="currentColor" className="ads-t-pure" role="img" aria-label="Pure waste" />}{m.sum}</b><em>{m.under}</em></span>
}
export function Name({ a, icon }: { a: AdsTodayAsk; icon: boolean }) {
  const I = KIND_ICON[a.kind]
  return <span className="ads-t-kindcell">{icon && <I size={16} aria-label={KIND_ONE[a.kind]} />}<ChannelMark channel={a.channel} size={15} /><span className="ads-two-line"><b title={nameWords(a)}>{nameWords(a)}</b><em title={whereWords(a)}>{whereWords(a)}</em></span></span>
}
/** Two lines of words, all of them for the pointer and the keyboard. */
export const Sentence = ({ words, more, bad }: { words: string; /** What a pointer reads beside it. */ more?: string; bad?: boolean }) => <Tooltip label={more ? `${words}. ${more}` : words} portal><span className={bad ? 'ads-t-cut ads-t-bad' : 'ads-t-cut'} tabIndex={0}>{words}</span></Tooltip>
/** A yes that was refused says why here, where there is room for the reason. A reason that is a sentence has both lines; who asks then stands in its words. */
/** `line`: how many letters stand in one line of its column; a longer reason takes the line of the maker too. */
const Why = ({ a, told, line = 44 }: { a: AdsTodayAsk; told?: Told; line?: number }) => { const sees = usePermission('financials.adspend.view'); return (told && !told.ok ? <Sentence words={told.words} bad /> : !sees && !a.numbers && !a.why ? <span className="ads-two-line"><span title={NEEDS_MONEY}>Its numbers are hidden from you</span><em title={byWords(a)}>{byWords(a)}</em></span> : whyWords(a).length > line ? <Sentence words={whyWords(a)} more={byWords(a)} />
  : <span className="ads-two-line"><span title={plainWords(a.why, { currency: a.currency, shop: shopName(a) }) || whyWords(a)}>{whyWords(a)}</span><em title={byWords(a)}>{byWords(a)}</em></span>) }
/** ACoS beside the goal it is measured against: green under it, red over it. */
function Acos({ a }: { a: AdsTodayAsk }) {
  const v = acosOf(a)
  if (v == null) return <span className="ads-muted">{a.numbers?.salesCents === 0 && a.numbers.clicks ? 'No sale' : '–'}</span>
  return <span className={!a.goal ? undefined : v > a.goal.pct ? 'ads-t-bad' : 'ads-t-good'} title={a.goal ? `The goal is ${percent(a.goal.pct, 0)}, ${a.goal.from === 'campaign' ? 'of the campaign' : 'of the rule'}` : 'No goal is set here'}>{percent(v, 0)}</span>
}

const right = 'rightAligned', cell = 'nds-ag-cell'
type Col = ColDef<AdsTodayAsk>
const num = (colId: string, headerName: string, width: number, of: (a: AdsTodayAsk) => number | null | undefined, say: (v: number, a: AdsTodayAsk) => string): Col => ({ colId, headerName, width, hide: true, type: right, valueGetter: (p) => (p.data ? of(p.data) ?? null : null), valueFormatter: (p) => (p.value == null || !p.data ? '–' : say(p.value as number, p.data)) })
const per = (a: number | null | undefined, b: number | null | undefined, x = 1) => (a == null || !b ? null : (a / b) * x)

/** On a tablet: what it is and why give room, so that the new value stands beside the Yes and nobody has to slide the list to see it. `least`: a tablet that stands upright. */
export type Room = 'all' | 'small' | 'least'
const SMALL: Readonly<Record<Room, Readonly<Record<string, Partial<Col>>>>> = { all: {}, small: { name: { minWidth: 204 }, why: { width: 190 }, now: { width: 84 }, next: { width: 128 } }, least: { name: { minWidth: 160 }, why: { width: 116 }, now: { width: 80 }, next: { width: 122 } } }
/** `on`: columns a person had switched on in the table before (`columnsBefore.ts`). */
export const waitingCols = (all: boolean, group: Group, on: ReadonlySet<string> = new Set(), room: Room = 'all'): Col[] => colsOf(all, group).map((c) => ({ ...c, ...(c.hide && on.has(c.colId!) ? { hide: false } : {}), ...SMALL[room][c.colId!] }))
function colsOf(all: boolean, group: Group): Col[] {
  const by = (a: AdsTodayAsk) => groupOf(a, group)
  return [
    ...(group === 'none' ? [] : [{ colId: 'groupby', headerName: group === 'rule' ? 'Rule' : group === 'campaign' ? 'Campaign' : 'Kind', width: 178, sortable: false, cellClass: cell, valueGetter: (p) => (p.data ? by(p.data) : ''), cellRenderer: (p: { data: AdsTodayAsk; node?: { rowIndex: number | null }; api?: { getDisplayedRowAtIndex: (i: number) => { data?: AdsTodayAsk } | undefined } }) => {
      const before = p.node?.rowIndex ? p.api?.getDisplayedRowAtIndex(p.node.rowIndex - 1)?.data : undefined // a card on a phone has no table: it says its group
      return before && by(before) === by(p.data) ? <span className="ads-muted" aria-label={by(p.data)}>·</span> : <b title={by(p.data)}>{by(p.data)}</b>
    } } satisfies Col]),
    { colId: 'name', headerName: 'What', flex: 1, minWidth: group === 'none' ? 322 : 296, valueGetter: (p) => (p.data ? nameWords(p.data) : ''), cellRenderer: (p: P) => <Name a={p.data} icon={all} /> },
    { colId: 'why', headerName: 'Why', width: 296, valueGetter: (p) => (p.data ? whyWords(p.data) : ''), equals: () => false, cellRenderer: (p: P) => <Why a={p.data} told={p.context.current.toldOf(p.data.id)} /> },
    { colId: 'now', headerName: 'Now', width: 100, type: right, valueGetter: (p) => (p.data ? valueWords(p.data.now, p.data.currency, p.data.does === 'place') : ''), cellRenderer: (p: P) => <span className="ads-num">{valueWords(p.data.now, p.data.currency, p.data.does === 'place')}</span> },
    { colId: 'next', headerName: 'New', width: 148, valueGetter: (p) => (p.data ? nextWords(p.data, null) : ''), cellClass: cell, cellRenderer: (p: P) => <NewValue key={`${p.data.id}|${boxStart(p.data)}|${p.context.current.toldOf(p.data.id) ? 1 : 0}`} a={p.data} hands={p.context.current} /> },
    { colId: 'money', headerName: 'A month', width: 124, type: right, valueGetter: (p) => p.data?.money?.cents ?? null, cellRenderer: (p: P) => <Month a={p.data} /> },
    num('spend', 'Ads cost', 104, (a) => a.numbers?.spendCents, (v, a) => money(v, a.currency)), num('sales', 'Sales', 104, (a) => a.numbers?.salesCents, (v, a) => money(v, a.currency)),
    { colId: 'acos', headerName: 'ACoS', width: 96, hide: true, type: right, valueGetter: (p) => (p.data ? acosOf(p.data) : null), cellRenderer: (p: P) => <Acos a={p.data} /> },
    num('clicks', 'Clicks', 92, (a) => a.numbers?.clicks, count), num('orders', 'Orders', 92, (a) => a.numbers?.orders, count), num('views', 'Views', 100, (a) => a.numbers?.views, count),
    num('ctr', 'Clicks per 100 views', 164, (a) => per(a.numbers?.clicks, a.numbers?.views, 100), (v) => percent(v, 2)), num('cvr', 'Orders per 100 clicks', 166, (a) => per(a.numbers?.orders, a.numbers?.clicks, 100), (v) => percent(v, 1)), num('cpc', 'Price of a click', 134, (a) => per(a.numbers?.spendCents, a.numbers?.clicks), (v, a) => money(Math.round(v), a.currency)),
    num('roas', 'Sales for 1 of ads', 152, (a) => per(a.numbers?.salesCents, a.numbers?.spendCents), (v) => v.toFixed(1)), num('goal', 'ACoS goal', 106, (a) => a.goal?.pct, (v) => percent(v, 0)), { ...num('volume', 'Searches a week', 138, (a) => volumeOf(a)?.n, count), tooltipValueGetter: (p) => { const v = p.data && volumeOf(p.data); return v ? `In the week of ${v.week}` : null } },
    { colId: 'campaign', headerName: 'Campaign', width: 190, hide: true, cellClass: cell, valueGetter: (p) => p.data?.campaign?.name ?? '–' }, { colId: 'group', headerName: 'Ad group', width: 150, hide: true, cellClass: cell, valueGetter: (p) => p.data?.group?.name ?? '–' },
    { colId: 'product', headerName: 'Product', width: 170, hide: true, cellClass: cell, valueGetter: (p) => p.data?.product?.name ?? '–' }, { colId: 'market', headerName: 'Market', width: 110, hide: true, cellClass: cell, valueGetter: (p) => (p.data?.market ? marketName(p.data.market) : '–') },
    { colId: 'match', headerName: 'Match', width: 100, hide: true, cellClass: cell, valueGetter: (p) => (p.data?.match ? p.data.match.charAt(0) + p.data.match.slice(1).toLowerCase().replace(/_/g, ' ') : '–') }, { colId: 'ruleName', headerName: 'Rule or goal', width: 170, hide: true, cellClass: cell, valueGetter: (p) => (p.data ? byName(p.data) : '') },
    { colId: 'who', headerName: 'Who asks', width: 116, hide: true, cellClass: cell, valueGetter: (p) => (p.data ? WHO[p.data.by.kind] : '') }, { colId: 'window', headerName: 'Days it looked at', width: 142, hide: true, cellClass: cell, valueGetter: (p) => (p.data?.over ?? (p.data?.numbers ? `${p.data.numbers.days} days` : '–')) },
    { colId: 'scope', headerName: 'Where it is blocked', width: 158, hide: true, cellClass: cell, valueGetter: (p) => (p.data?.does === 'block' ? p.data.group?.name ?? p.data.campaign?.name ?? 'Its campaign' : '–') }, { colId: 'seen', headerName: 'Checked again', width: 142, hide: true, cellClass: cell, valueGetter: (p) => (p.data?.seenAt ? whenCap(p.data.seenAt) : '–') },
    { colId: 'age', headerName: 'Asked', width: 98, cellClass: cell, comparator: (_a, _b, x, y) => (x.data && y.data ? y.data.askedAt.localeCompare(x.data.askedAt) : 0), valueGetter: (p) => (p.data ? daysAgo(p.data.askedAt) : null), equals: () => false,
      cellRenderer: (p: P) => { const t = p.context.current.toldOf(p.data.id); return t?.ok ? <Tag tone={t.queued ? 'info' : t.words.startsWith('No') ? 'neutral' : 'positive'} title={t.note}>{t.words}</Tag> : <span title={whenCap(p.data.askedAt)}>{ageWords(p.data.askedAt)}</span> } },
  ]
}

/** Arrived · on its way · held back by Nexus' own check · refused by the shop: different things. */
export const SHOP: Readonly<Record<AdsTodayShop, { word: string; tone: 'positive' | 'info' | 'warning' | 'danger' | 'neutral' }>> = {
  arrived: { word: 'Arrived', tone: 'positive' }, on_its_way: { word: 'On its way', tone: 'info' }, held: { word: 'Held back', tone: 'warning' }, refused: { word: 'Refused', tone: 'danger' }, skipped: { word: 'Skipped', tone: 'neutral' }, not_known: { word: 'Not known', tone: 'neutral' }, test: { word: 'Test, not sent', tone: 'neutral' },
}
export const shopHint = (a: AdsTodayAsk): string | undefined => (a.done?.shop === 'skipped' ? 'When you said yes, it was right already. Nothing was sent.' : a.done?.shop === 'not_known' ? 'Nobody wrote down if the shop took it.' : a.done?.error ? serverWords(a.done.error, { currency: a.currency, shop: shopName(a) }) : undefined)
export const quietWords = (a: AdsTodayAsk): string => (a.quiet?.until ? `Quiet until ${whenCap(a.quiet.until).replace(/ \d\d:\d\d$/, '')}` : 'Quiet until you wake it up')
/** A no, too old or quiet: what happens next. */
export const nextFor = (a: AdsTodayAsk, view: string): string => (view === 'quiet' ? quietWords(a) : view === 'old' ? (a.from === 'goal' ? 'Goal is off: it asks again when on' : 'It is not true any more') : 'Asks again after 7 days, if it is still true')

export function doneCols(view: string, act: (a: AdsTodayAsk) => void, now: () => number, /** Why this person may not ask it again. */ held: (a: AdsTodayAsk) => string | null = () => null): Col[] {
  const button = (a: AdsTodayAsk) => {
    // A question of a goal ends with its goal, and comes back with it: there is nothing to press.
    if (view === 'old' && a.from === 'goal') return null
    if (view !== 'you') return <Button size="xs" heldReason={held(a)} onClick={() => act(a)}><RotateCcw size={12} aria-hidden /> {view === 'quiet' ? 'Wake it up' : 'Ask me again'}</Button>
    const d = a.done
    if (d?.returned) return <span className="ads-muted ads-small">Taken back</span>
    if (d?.shop === 'held' || d?.shop === 'refused') return <Button size="xs" heldReason={held(a)} onClick={() => act(a)}><RotateCcw size={12} aria-hidden /> Ask me again</Button>
    if (d?.back && (!d.back.until || Date.parse(d.back.until) > now())) return <Button size="xs" onClick={() => act(a)}>Take back…</Button>
    return <span className="ads-muted ads-small">{d?.shop === 'skipped' ? 'Nothing to take back' : 'Too late'}</span>
  }
  return [
    { colId: 'name', headerName: 'What', flex: 1, minWidth: 250, valueGetter: (p) => (p.data ? nameWords(p.data) : ''), cellRenderer: (p: P) => <Name a={p.data} icon /> },
    { colId: 'when', headerName: 'When', width: 142, cellClass: cell, sort: 'desc', valueGetter: (p) => p.data?.done?.at ?? p.data?.askedAt, cellRenderer: (p: P) => whenCap(p.data.done?.at ?? p.data.askedAt) },
    { colId: 'change', headerName: 'From → to', width: 190, cellClass: cell, valueGetter: (p) => (p.data ? `${valueWords(p.data.done?.from ?? p.data.now, p.data.currency, p.data.does === 'place')} → ${valueWords(p.data.done?.to ?? p.data.next, p.data.currency, p.data.does === 'place')}` : ''), cellRenderer: (p: P) => { const { data: a } = p, plus = a.does === 'place', from = a.done?.from ?? a.now; return <span className="ads-t-ba" title={a.done?.note ?? undefined}>{from && from.v !== 'shown' && <>{valueWords(from, a.currency, plus)} → </>}<b>{valueWords(a.done?.to ?? a.next, a.currency, plus)}</b></span> } },
    { colId: 'why', headerName: 'Why', width: 244, valueGetter: (p) => (p.data ? whyWords(p.data) : ''), cellRenderer: (p: P) => <Why a={p.data} line={34} /> },
    ...(view === 'you' ? [
      { colId: 'by', headerName: 'Who said yes', width: 130, hide: true, cellClass: cell, valueGetter: (p) => p.data?.done?.who ?? 'Not known' } as Col,
      { colId: 'shop', headerName: 'At the shop', width: 126, cellClass: cell, valueGetter: (p) => (p.data?.done?.shop ? SHOP[p.data.done.shop].word : 'Not known'), cellRenderer: (p: P) => { const s = SHOP[p.data.done?.shop ?? 'not_known']; return <Tag tone={s.tone} title={shopHint(p.data)}>{s.word}</Tag> } } as Col,
    ] : [{ colId: 'until', headerName: view === 'old' ? 'What happened' : 'What happens next', width: 270, cellClass: cell, valueGetter: (p) => (p.data ? nextFor(p.data, view) : '') } as Col]),
    { colId: 'back', headerName: '', width: 156, sortable: false, cellClass: cell, cellRenderer: (p: P) => button(p.data) },
  ]
}
