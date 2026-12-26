'use client'

/** Limits by product (Nexus stops) and by portfolio (Amazon stops): what one of them may cost in a month, and what it cost. */
import { useEffect, useMemo, useState } from 'react'
import { sideBySide } from '../../_parts/words'
import { Lightbulb } from 'lucide-react'
import { adsMonthOutlook, type AdsMonthAnswer, type AdsMonthLimits } from '@nexus/shared/ads-month'
import type { AdsManagerAnswer, AdsManagerPortfolioLine } from '@nexus/shared/ads-manager'
import { EmptyState, Thumbnail } from '@/design-system/components'
import { EditModeBar } from '@/design-system/patterns'
import type { ColDef } from '@/design-system/grid'
import { SegmentedControl, Tag } from '@/design-system/primitives'
import { AdsLink, ChannelMark, marketName, useWhere } from '../../_frame'
import { ListCard } from '../../_parts/ListCard'
import { headRoom } from '../../_parts/money/room'
import { euro, euro0, many, pct } from '../../_parts/money/format'
import { EditNum, Num2 } from '../../_parts/money/parts'
import { allFailed, Review, type Results } from '../../_parts/money/Review'
import { NotRead, ReadingLines } from '../../_parts/states'
import { emitAdsChange } from '../../rules-automation/_shared/adsBus'
import { call, useRead } from '../../rules-automation/dayparting/_data/api'
import { strategyApi, type StrategyChangeBody } from '../../rules-automation/control-room/strategy/strategyApi'
import { BarNum } from '../_parts'
import { dayWords, listWords, monthFault, monthName } from '../_model/month'
import { BYS, type Said } from './MonthTab'
import { NEEDS_MONEY } from '../../_shared/whole'

const CELL = 'nds-ag-cell nds-ag-cell-clip', SLIM = { suppressHeaderMenuButton: true }
interface Row {
  id: string; name: string; sub: string; market: string | null; currency: string | null; imageUrl: string | null
  limit: number | null; spent: number | null
  /** Why its limit is not changed here. */
  held: string | null
  also: string[]; category: boolean
  /** What saves it. */
  save: ((cents: number | null) => Promise<{ ok: boolean; words: string; back?: () => Promise<{ ok: boolean; words: string }> }>) | null
}
type Line = Row & { typed: number | null; end: number | null; over: boolean; left: number | null; perDay: number | null }
const refused = (e: unknown) => ({ ok: false, words: `Not saved: ${e instanceof Error ? e.message : 'Nexus did not answer'}` })

export function LimitList({ by, m, held, onView, onDirty }: { by: 'products' | 'portfolios'; m: AdsMonthAnswer; held: string | null; onView: (v: string) => void; onDirty: (n: number) => void; say: (s: Said | null) => void }) {
  const where = useWhere(), product = by === 'products', month = monthName(m.month)
  const limits = useRead<AdsMonthLimits>(product ? 'money-pages/month/limits' : null, { every: 300_000 })
  const from = `${m.month}-01`, to = `${m.month}-${String(Math.max(1, m.done)).padStart(2, '0')}`
  const folders = useRead<AdsManagerAnswer<AdsManagerPortfolioLine>>(product ? null : `manager/lines?${new URLSearchParams({ ...where.query, level: 'portfolios', from, to, sort: 'spend', size: '200' })}`)
  const read = product ? limits : folders
  const [typed, setTyped] = useState<Record<string, number | null>>({}), [look, setLook] = useState(false), [f, setF] = useState<{ markets: string[]; only: 'has' | 'no' | 'over' | null }>({ markets: [], only: null })

  const rows = useMemo((): Row[] | null => {
    if (product) return limits.data?.items.filter((x) => where.has('AMAZON', x.market)).map((x): Row => ({
      id: x.key, name: x.name, sub: x.level === 'category' ? `Category, ${marketName(x.market)}` : x.sku ?? '', market: x.market, currency: x.currency, imageUrl: x.imageUrl, limit: x.limitCents ?? null, spent: x.spendCents ?? null, also: x.also, category: x.level === 'category',
      held: x.noWrite ?? (x.level === 'category' ? 'A limit of a category is changed in Ads settings' : null),
      save: x.level === 'category' ? null : async (cents) => {
        const body: StrategyChangeBody = { channel: 'AMAZON', market: x.market, level: 'product', productId: x.scopeId, op: 'set', values: { monthlySpendCapCents: cents }, expectVersion: x.version, reason: 'Set on the page Budget Manager' }
        try { const s = await strategyApi.save(body); return { ok: true, words: 'Saved', back: async () => { try { await strategyApi.save({ ...s.undo, expectVersion: s.version }); return { ok: true, words: 'As before' } } catch (e) { return { ...refused(e), words: `Not taken back: ${(e as Error).message}` } } } } } catch (e) { return refused(e) }
      },
    })) ?? null
    return folders.data?.lines.map((x): Row => {
      const own = x.cap && x.cap.policy !== 'month' ? x.cap : null
      return { id: x.key, name: x.name, sub: `${many(x.campaigns.on, 'campaign')} on${x.market ? `, ${marketName(x.market)}` : ''}`, market: x.market, currency: x.currency, imageUrl: null, limit: x.cap?.policy === 'month' ? x.cap.amountCents ?? null : null, spent: x.numbers.spendCents ?? null, also: [], category: false,
        held: !x.portfolio ? 'These campaigns are in no portfolio' : x.access.mayWrite === 'read' ? x.access.why : x.cap && x.cap.amountCents === undefined ? NEEDS_MONEY : own ? `It has a limit from ${own.from ?? 'the start'} to ${own.to ?? 'the end'}, not for a month: ${euro(own.amountCents, own.currency)}` : null,
        save: !x.portfolio ? null : async (cents) => {
          if (cents == null) return { ok: false, words: 'Not saved: Nexus cannot take a limit of a portfolio away yet. Do it at Amazon, or set a very high one.' }
          const put = (c: number) => call('PATCH', `portfolios/${encodeURIComponent(x.id)}`, { budget: { amount: c / 100, currencyCode: x.cap?.currency ?? x.currency ?? 'EUR', policy: 'monthlyRecurring' } })
          const a = await put(cents), old = x.cap?.policy === 'month' ? x.cap.amountCents : null
          return a.ok ? { ok: true, words: 'On its way to Amazon', ...(old ? { back: async () => { const b = await put(old); return b.ok ? { ok: true, words: 'The old limit is on its way' } : { ok: false, words: b.error } } } : {}) } : { ok: false, words: `Not saved: ${a.error}` }
        } }
    }) ?? null
  }, [product, limits.data, folders.data, where])

  const lines = useMemo(() => rows?.map((r): Line => {
    const t = r.id in typed ? typed[r.id]! : r.limit, cap = Number.isNaN(t) ? r.limit : t, o = adsMonthOutlook({ days: m.days, done: m.done, dailySpendCents: m.done && r.spent != null ? Array<number>(m.done).fill(r.spent / m.done) : [], capCents: cap, stops: false })
    return { ...r, typed: t, end: o.lineCents, over: cap != null && (o.overCents ?? 0) > cap * 0.02, left: o.leftPerDayCents, perDay: o.perDayCents }
  }) ?? null, [rows, typed, m])
  const changes = (lines ?? []).filter((l) => l.id in typed), wrong = changes.map((l) => monthFault(l.typed)).find(Boolean) ?? null
  useEffect(() => { onDirty(changes.length); return () => onDirty(0) }, [changes.length, onDirty])
  const type = (r: Row, v: number | null) => setTyped((x) => { const { [r.id]: _was, ...rest } = x; return Object.is(r.limit, v) ? rest : { ...rest, [r.id]: v } })
  const shown = lines?.filter((l) => (!f.markets.length || f.markets.includes(l.market ?? '')) && (f.only === null || (f.only === 'has' ? l.typed != null : f.only === 'no' ? l.typed == null : l.over))) ?? null
  const toggle = (key: 'has' | 'no' | 'over', label: string) => ({ key, label, kind: 'toggle' as const, value: f.only === key, onChange: (v: boolean) => setF((x) => ({ ...x, only: v ? key : null })) }), markets = [...new Set((rows ?? []).flatMap((r) => r.market ?? []))]

  const cols = useMemo((): ColDef<Line>[] => ([
    { colId: 'name', headerName: product ? 'Product' : 'Portfolio', flex: 1, minWidth: 240, cellClass: CELL, valueGetter: (p) => p.data?.name, cellRenderer: ({ data: l }: { data: Line }) => <span className="ads-m-rn">{product && !l.category ? <Thumbnail src={l.imageUrl} alt="" hoverPreview={false} /> : <ChannelMark channel="amazon" size={18} />}<span className="ads-two-line"><b>{l.name}</b><em>{l.sub}</em></span></span> },
    ...(product ? [{ colId: 'market', headerName: 'Market', width: 112, valueGetter: (p) => p.data?.market && marketName(p.data.market) } satisfies ColDef<Line>] : []),
    { colId: 'cap', headerName: 'Limit a month', width: 156, ...SLIM, cellClass: 'nds-ag-cell', valueGetter: (p) => p.data?.typed, cellRenderer: ({ data: l }: { data: Line }) => <EditNum value={l.typed} was={l.limit} quiet bad={monthFault(l.typed)} held={l.held ?? held} unit="€" currency={l.currency} w={104} none="No limit" label={`Limit of ${l.name}`} onChange={(v) => type(l, v)} /> },
    { colId: 'spent', headerName: `Spent in ${month}`, width: 196, ...SLIM, cellClass: 'nds-ag-cell', valueGetter: (p) => p.data?.spent, cellRenderer: ({ data: l }: { data: Line }) => { const part = l.typed && l.spent != null ? (l.spent / l.typed) * 100 : null; return l.spent == null ? <span className="ads-muted">Not read</span> : <BarNum value={euro0(l.spent, l.currency)} sub={part == null ? 'no limit' : pct(part)} part={part} mark={(m.done / m.days) * 100} bad={l.over} /> } },
    { colId: 'end', headerName: 'Ends at', width: 136, ...SLIM, cellClass: 'nds-ag-cell', valueGetter: (p) => p.data?.end, cellRenderer: ({ data: l }: { data: Line }) => (l.end == null ? <span className="ads-muted">Not known yet</span> : <Num2 v={euro0(l.end, l.currency)} s={!l.typed ? 'nothing stops it' : l.over ? <span className="ads-m-bad">{euro0(l.end - l.typed, l.currency)} over</span> : `${euro0(Math.max(0, l.typed - l.end), l.currency)} under`} />) },
    { colId: 'left', headerName: 'Left a day', width: 128, ...SLIM, cellClass: 'nds-ag-cell', valueGetter: (p) => p.data?.left, cellRenderer: ({ data: l }: { data: Line }) => (l.left == null ? <span className="ads-muted">No limit</span> : <Num2 v={euro0(l.left, l.currency)} s={l.perDay == null ? undefined : `you spend ${euro0(l.perDay, l.currency)}`} />) },
    { colId: 'who', headerName: 'At the limit', width: 228, ...SLIM, cellClass: CELL, valueGetter: (p) => p.data?.typed && 'Stops', cellRenderer: ({ data: l }: { data: Line }) => (!l.typed ? <span className="ads-muted">Goes on</span> : product ? <Num2 v="Its ad groups get low bids" s={l.also.length ? <span className="ads-warn" title={`These products stand in the same ad groups, so their ads stop too: ${listWords(l.also)}`}>also stops {l.also.length > 2 ? many(l.also.length, 'other product') : listWords(l.also)}</span> : 'no other product in them'} /> : <span>Amazon stops the ads</span>) },
  ] satisfies ColDef<Line>[]).map((c): ColDef<Line> => ({ ...headRoom(c), equals: () => false })), [product, held, month, m]) // eslint-disable-line react-hooks/exhaustive-deps

  const switcher = <div className="ads-row"><SegmentedControl size="sm" ariaLabel="View" options={BYS} value={by} onChange={onView} overflow="scroll" /></div>
  if (!where.places.some((p) => p.channel.toUpperCase() === 'AMAZON')) return <div className="ads-card">{switcher}<p className="ads-sub">These limits work only on Amazon. On eBay you set a rate for each listing.</p></div>
  if (read.error && !rows) return <div className="ads-card">{switcher}<NotRead what={product ? 'The limits of your products' : 'Your portfolios'} onRetry={() => void read.again()}>They hold as before.</NotRead></div>
  if (!rows) return <div className="ads-card">{switcher}<ReadingLines rows={6} label="the limits" /></div>
  const left = sideBySide(limits.data?.unattributed.map((u) => euro0(u.spendCents, u.currency)) ?? [])
  return <>
    <ListCard<Line> key={by} noun={product ? 'products in a market' : 'portfolios'} one={product ? 'product in a market' : 'portfolio'} remember={`budget-${by}`} views={BYS} view={by} onView={onView} rows={shown} total={rows.length} cols={cols} kind="two-line" searchWords={product ? 'Search a product or SKU' : 'Search a portfolio'} searchIn={(l) => `${l.name} ${l.sub} ${l.market ?? ''}`}
      filters={[...(markets.length > 1 ? [{ key: 'm', label: 'Market', kind: 'multiselect' as const, value: f.markets, onChange: (v: string[]) => setF((x) => ({ ...x, markets: v })), options: markets.map((x) => ({ value: x, label: marketName(x), count: rows.filter((r) => r.market === x).length })) }] : []), toggle('has', 'Has a limit'), toggle('no', 'No limit'), toggle('over', 'Does not fit')]} onClear={() => setF({ markets: [], only: null })}
      cardSub={(l) => (product && l.market ? `${marketName(l.market)} · ${l.sub}` : l.sub)} rowMenu={(l) => [{ id: 'x', label: 'Take the limit away…', disabled: !!(held ?? l.held) || l.limit == null || !product, description: product ? undefined : 'Planned: do it at Amazon', onSelect: () => { type(l, null); setLook(true) } }]} rowMenuName={(l) => `More for ${l.name}`}
      nothing={<EmptyState title={rows.length ? 'Nothing fits these filters' : product ? 'No product cost anything this month' : 'No portfolio here'} description={rows.length ? 'Take one away.' : product ? 'A product stands here when its ads cost something, or when it has a limit.' : 'Portfolios are made in the Ad Manager.'} />} />
    {product && <p className="ads-m-note"><Lightbulb size={14} aria-hidden /><span>A limit is for <b>one product in one market</b>. It counts only Sponsored Products of Amazon. At the limit the whole ad group gets very low bids, with every other product in it, until the 1st. The lower limit wins: the market or the product.{left ? ` ${left} of ads belong to no product Nexus knows.` : ''} <b>Planned</b>: one limit for a product in all markets. The same limits stand in <AdsLink className="ads-link" href="/marketing/ads/rules-automation/control-room?tab=limits">Ads settings</AdsLink>, for categories too.</span></p>}
    {changes.length > 0 && <EditModeBar message={<><b>{many(changes.length, 'limit')}</b> changed, not saved{wrong && <span className="ads-m-bad"> · {wrong}</span>}</>} count={changes.length} applyLabel="Look and save…" applyHeldReason={wrong ?? undefined} onApply={() => setLook(true)} onDiscard={() => setTyped({})} />}
    {look && <LimitReview lines={changes} month={m.month} product={product} onSent={(ok) => { setTyped((x) => Object.fromEntries(Object.entries(x).filter(([k]) => !ok.includes(k)))); void read.again() }} onClose={() => setLook(false)} />}
  </>
}

function LimitReview({ lines, month, product, onSent, onClose }: { lines: readonly Line[]; month: string; product: boolean; onSent: (ok: string[]) => void; onClose: () => void }) {
  const [fixed] = useState(lines), [backs, setBacks] = useState<Record<string, () => Promise<{ ok: boolean; words: string }>>>({})
  const say = (l: Line, v: number | null) => (v == null ? 'No limit' : euro(v, l.currency))
  return <Review size={'xl ads-m-top' as 'xl'} title={`Look at ${many(fixed.length, 'limit')}`} saveLabel={`Save ${fixed.length}`} labels={{ undo: 'Take back', undoing: 'One moment…' }}
    summary={product ? 'The limits stay in Nexus. They count from the 1st, and act in at most 30 minutes.' : 'The limits go to Amazon at once. Amazon itself stops the ads there.'}
    changes={fixed.map((l) => { const day = l.typed && l.perDay ? Math.ceil(l.typed / l.perDay) : null; return { id: l.id, where: l.market && product ? `${l.name}, ${marketName(l.market)}` : l.name, what: 'Limit a month', now: say(l, l.limit), next: say(l, l.typed), note: l.typed == null ? 'Nothing stops it then' : l.typed <= (l.spent ?? 0) ? <Tag tone="warning">It is spent already: it stops now</Tag> : l.over && day ? `Is reached about ${dayWords(month, Math.min(31, day))}` : l.also.length ? `Stops ${listWords(l.also)} too` : undefined } })}
    send={async () => { const out: Results = {}, ways: typeof backs = {}; for (const l of fixed) { const r = await l.save!(l.typed).catch(refused); out[l.id] = { ok: r.ok, words: r.words }; if ('back' in r && r.back) ways[l.id] = r.back } setBacks(ways); emitAdsChange('ads.budget.changed'); return out }}
    back={Object.keys(backs).length ? async (went) => { const out: Results = {}; for (const id of went) { const b = backs[id]; if (!b) Object.assign(out, allFailed([id], 'There was no limit before. Take it away at Amazon.')); else { const r = await b(); out[id] = { ...r, ...(r.ok ? { verb: 'taken back' } : {}) } } } emitAdsChange('ads.budget.changed'); return out } : undefined}
    onSent={(r) => onSent(Object.entries(r).filter(([, x]) => x.ok).map(([k]) => k))} onClose={onClose} />
}
