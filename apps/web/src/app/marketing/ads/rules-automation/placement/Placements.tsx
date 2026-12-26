'use client'

/**
 * Placements: the three places of every Sponsored Products campaign, what each costs and brings, who sets it, and the rules
 * that change it. A % typed in the list is a draft until "Look and save"; a place that an hourly plan, the Brain or a lock
 * holds is no box, and says who holds it.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Clock, Inbox, LockKeyhole } from 'lucide-react'
import { Banner, EmptyState, Listbox, type MenuItemDef, type Metric } from '@/design-system/components'
import { EditModeBar, type FilterDimension } from '@/design-system/patterns'
import type { ColDef } from '@/design-system/grid'
import { Button, SegmentedControl } from '@/design-system/primitives'
import { usePermission } from '@/lib/auth/AuthProvider'
import { useRouter, useSearchParams } from '@/lib/workspaces/navigation'
import { AdsLink, AdsPage, marketName, useWhere } from '../../_frame'
import { Card } from '../../_parts/Card'
import { fieldKeys } from '../../_parts/fieldKeys'
import { ListCard } from '../../_parts/ListCard'
import { NotRead, ReadingLines } from '../../_parts/states'
import { Name, Tiles } from '../../_parts/money/Fit'
import { acosOf, euro, euro0, many, pct } from '../../_parts/money/format'
import { Facts, useLeave, WhoTag } from '../../_parts/money/parts'
import type { Results } from '../../_parts/money/Review'
import { headRoom } from '../../_parts/money/room'
import { MODES, MODE_WORD } from '../bid/rules/bidRulesModel'
import { AskWindow } from '../_money/AskWindow'
import { pickMode, ruleInMarkets, type ModeDraft, type RuleLine } from '../_money/rules'
import { RulesView } from '../_money/RulesView'
import { useRuleTasks, type Said } from '../_money/RuleTasks'
import { RuleWindow } from '../_money/RuleWindow'
import { useMoneyRules } from '../_money/useMoneyRules'
import { relativeWords, whenSaid } from '../dayparting/_model/clock'
import { makerHref } from '../_maker/kinds'
import { useSavedRule } from '../_maker/OpenMaker'
import { inMarkets } from '../budget/_data/board'
import { at, bestOf, deadOf, OWNERS, ownerOf, placeName, PLACES, shutOf, splitOf, verdictOf, weakOf, type PlaceCamp, type PlaceKey } from './_data/places'
import { usePlaces } from './_data/usePlaces'
import { filterOf, modernQuery, type FilterKey, FILTERS } from './_model/address'
import { editsOf, put as putDraft, typed, type Draft } from './_model/draft'
import { LockWindow } from './_parts/LockWindow'
import { PlaceCell, placeRoom } from './_parts/PlaceCell'
import { PlaceWindow } from './_parts/PlaceWindow'
import { LessWindow, SendReview, SetWindow } from './_parts/Send'
import { SplitCard } from './_parts/SplitCard'
import '../dayparting/hours.css'
import '../_maker/maker.css'
import '../../_parts/money/money.css'

const PATH = '/marketing/ads/rules-automation/placement', HOURLY = '/marketing/ads/rules-automation/dayparting', TITLE = 'Placements', SUB = 'Your ad can stand at the top of the search, lower down, or on a product page. Pay more where it sells.'
const VIEWS = [{ value: 'campaigns', label: 'Campaigns' }, { value: 'rules', label: 'Rules' }], DAYS = [7, 30, 60], LOOK_ONLY = 'You may look, not change'
type Win = null | { kind: 'review' } | { kind: 'set'; ids: string[] } | { kind: 'less'; ids: string[] | null } | { kind: 'lock'; ids: string[] }

/** A cell never draws over the next one: its words end in dots, or its column is wide enough. */
const CELL = 'nds-ag-cell nds-ag-cell-clip'
export function Placements() {
  const where = useWhere(), params = useSearchParams(), router = useRouter(), may = usePermission('ads.campaigns.manage'), query = params?.toString() ?? '', modern = useMemo(() => modernQuery(query), [query])
  useEffect(() => { if (modern !== null) router.replace(`${PATH}${modern ? `?${modern}` : ''}`, { scroll: false }) }, [modern, router])
  const page = { title: TITLE, subtitle: SUB, where: { only: ['amazon'] } }
  if (modern !== null || !where.ready) return <AdsPage {...page}><ReadingLines rows={8} label="the places" /></AdsPage>
  if (where.only('ebay')) return <AdsPage {...page} where><Card title="Places on eBay"><EmptyState title="eBay has no places" description="eBay does not let you pay more for the top. There you set a rate, or a bid for a keyword: eBay decides where the ad stands. Both stand on the page Bids." action={<span className="ads-row tight"><Button variant="primary" asChild><AdsLink href="/marketing/ads/rules-automation/bid">Open rates and bids</AdsLink></Button><Button onClick={() => where.set({ channels: ['amazon'], markets: null, places: null })}>Show Amazon</Button></span>} /></Card></AdsPage>
  return <Amazon held={may ? null : LOOK_ONLY} />
}

function Amazon({ held }: { held: string | null }) {
  const where = useWhere(), params = useSearchParams(), router = useRouter(), q = useMemo(() => new URLSearchParams(params?.toString() ?? ''), [params]), days = DAYS.includes(Number(q.get('days'))) ? Number(q.get('days')) : 30
  const { board, options, byId, asked, productOf } = usePlaces(days), rules = useMoneyRules('placement', asked), b = board.data
  const [win, setWin] = useState<Win>(null), [said, setSaid] = useState<Said | null>(null), [draft, setDraft] = useState<Draft>({}), [modes, setModes] = useState<ModeDraft>({})
  const put = useCallback((next: Record<string, string | null>) => { const p = new URLSearchParams(window.location.search); for (const [k, v] of Object.entries(next)) { if (v) p.set(k, v); else p.delete(k) } const text = p.toString(); router.replace(`${PATH}${text ? `?${text}` : ''}`, { scroll: false }) }, [router])
  const view = q.get('view') === 'rules' ? 'rules' : 'campaigns', tab = q.get('tab'), row = q.get('row'), openRule = q.get('rule'), archived = q.get('archived') === '1', on = (k: string) => q.get(k) === '1', flip = (k: string) => (v: boolean) => put({ [k]: v ? '1' : null }), chosen = (k: FilterKey) => filterOf(q, k), filter = (k: FilterKey) => (v: string[]) => put({ [`f.${k}`]: v.join(',') || null })
  const open = useCallback((id: string, t?: string) => put({ row: id, rule: null, tab: t ?? null }), [put]), show = useCallback((id: string, t?: string) => put({ rule: id, row: null, tab: t ?? null }), [put]), clear = () => put({ ...Object.fromEntries(FILTERS.map((k) => [`f.${k}`, null])), locked: null, unmeasured: null, waits: null, archived: null })

  // ── the chosen markets ──
  const markets = useMemo(() => (where.choice.markets === null && where.choice.places === null ? null : [...new Set(where.places.filter((p) => p.channel.toLowerCase() === 'amazon').flatMap((p) => p.market ?? []))]), [where.choice, where.places]), inside = useMemo(() => inMarkets(markets), [markets]), whereWords = !markets ? 'all markets' : markets.map((m) => marketName(m)).join(' and ') || 'the chosen markets', allMarkets = () => where.set({ markets: null, places: null })
  const camps = useMemo(() => (b?.campaigns ?? []).filter(inside.camp).sort((x, y) => spendOf(y) - spendOf(x) || x.name.localeCompare(y.name)), [b, inside]), live = useMemo(() => camps.filter((c) => c.status === 'ENABLED'), [camps])
  const mineRules = useMemo(() => rules.lines?.filter((l) => ruleInMarkets(l.rule, markets)).map((l): RuleLine => { const pick = modes[l.id]; return pick ? { ...l, mode: { ...l.mode, set: pick, acts: pick, heldBy: null }, pending: true } : l }) ?? null, [rules.lines, markets, modes])

  const again = useCallback(() => { void board.again(); void rules.again() }, [board.again, rules.again]), tasks = useRuleTasks({ kind: 'placement', lines: rules.lines ?? [], say: setSaid, after: again, saved: (ids) => setModes((d) => Object.fromEntries(Object.entries(d).filter(([id]) => !ids.includes(id)))) })
  // While a percent is on its way to Amazon the page looks again by itself, until it stands there.
  const onItsWay = useMemo(() => camps.some((c) => Object.values(c.places).some((n) => n?.coming != null)), [camps]), look = board.again
  useEffect(() => { if (!onItsWay) return; const t = setInterval(() => void look(), 30_000); return () => clearInterval(t) }, [onItsWay, look])
  const edits = useMemo(() => editsOf(draft, byId), [draft, byId]), wrong = edits.find((e) => e.fault)?.fault ?? null, moded = Object.keys(modes).length, leave = useLeave(edits.length + moded)
  const onView = (v: string) => leave.guard(() => { setDraft({}); setModes({}); put({ view: v === 'campaigns' ? null : v, 'f.mode': null, archived: null, waits: null }) })
  useSavedRule((id, kind) => setSaid({ tone: 'success', title: kind === 'created' ? 'The rule is made' : 'Your changes are saved', words: `${rules.lines?.find((l) => l.id === id)?.name ? `“${rules.lines.find((l) => l.id === id)!.name}” is in the list. ` : ''}Nothing changed at Amazon because of this.` }))
  // The maker sends a saved rule here by its id: it stands in the view of the rules.
  useEffect(() => { if (openRule && view !== 'rules') put({ view: 'rules' }) }, [openRule, view, put])

  /** After a window that sent something: when a part was refused, one line above the list says which and why. */
  const after = (r: Results | null, retry = false) => {
    setWin(null)
    const all = Object.entries(r ?? {}), bad = all.filter(([, x]) => !x.ok), name = (key: string) => { const i = key.lastIndexOf(':'), c = byId.get(key.slice(0, i)); return c ? `“${c.name}”, ${placeName(key.slice(i + 1) as PlaceKey).toLowerCase()}` : 'One place' }
    if (bad.length) setSaid({ tone: 'warning', title: `${all.length - bad.length} of ${many(all.length, 'place')} ${all.length - bad.length === 1 ? 'is' : 'are'} changed, ${bad.length} ${bad.length === 1 ? 'is' : 'are'} refused`, words: `${bad.slice(0, 3).map(([k, x]) => `${name(k)}: ${x.words}`).join(' ')}${bad.length > 3 ? ` And ${bad.length - 3} more.` : ''} ${bad.length === 1 ? 'It has' : 'They have'} the old % still.`, ...(retry ? { action: { label: 'Try again', run: () => setWin({ kind: 'review' }) } } : {}) })
  }

  // ── the filters ──
  const hit = (want: readonly string[], has: readonly (string | null | undefined)[]) => !want.length || has.some((x) => want.includes(String(x ?? ''))), [who, bad, product, portfolio, campaign, status, mode] = FILTERS.map(chosen) as [string[], string[], string[], string[], string[], string[], string[]]
  const rows = useMemo(() => camps.filter((c) => hit(who, [ownerOf(c)]) && hit(bad, PLACES.filter((p) => ['loses', 'noSale'].includes(verdictOf(c, p.key))).map((p) => p.key)) && hit(product, productOf.get(c.id) ?? []) && hit(portfolio, [c.portfolioId]) && hit(campaign, [c.id]) && hit(status, [c.status]) && (!on('locked') || !!c.lock?.places) && (!on('unmeasured') || c.seenPct == null)), [camps, q, productOf])
  const shownRules = mineRules?.filter((l) => l.rule.archived === archived && hit(mode, [l.rule.mode.set]) && hit(product, l.rule.campaignIds.flatMap((id) => productOf.get(id) ?? [])) && hit(portfolio, l.rule.campaignIds.map((id) => byId.get(id)?.portfolioId)) && hit(campaign, l.rule.campaignIds) && (!on('waits') || l.rule.waiting > 0)) ?? null
  const portfolios = (options.data?.portfolios ?? []).map((p) => ({ value: p.externalPortfolioId, label: p.name })), products = (options.data?.productLines ?? []).map((p) => ({ value: p.id, label: p.name })), names = [...camps].sort((x, y) => x.name.localeCompare(y.name)).map((c) => ({ value: c.id, label: c.name })), archive = mineRules?.filter((l) => l.rule.archived).length ?? 0, folderOf = useCallback((id: string | null) => (id ? options.data?.portfolios.find((p) => p.externalPortfolioId === id)?.name ?? '' : ''), [options.data])
  const multi = (key: FilterKey, label: string, opts: Array<{ value: string; label: string; count?: number }>): FilterDimension => ({ key, label, kind: 'multiselect', options: opts, value: chosen(key), onChange: filter(key), searchable: opts.length > 8 })

  // ── the columns ──
  const see = useRef({ draft, folderOf, edit: (_c: PlaceCamp, _k: PlaceKey, _v: number | null) => {}, held, lock: (_ids: string[]) => {} }); see.current = { draft, folderOf, held, edit: (c, k, v) => setDraft((d) => putDraft(d, c, k, v)), lock: (ids) => setWin({ kind: 'lock', ids }) }
  const wide = useMemo(() => Object.fromEntries(PLACES.map((p) => [p.key, placeRoom(b?.campaigns ?? [], p.key)])) as Record<PlaceKey, number>, [b])
  const cols = useMemo((): ColDef<PlaceCamp>[] => ([
    { colId: 'name', headerName: 'Campaign', flex: 1, minWidth: 230, cellClass: CELL, autoHeight: true, valueGetter: (p) => p.data?.name, cellRenderer: ({ data: c }: { data: PlaceCamp }) => { const t = totalsOf(c); return <span className="ads-two-line ads-m-say"><b><Name full={c.name} /></b><em>{t.spend == null ? `${many(t.orders, 'order')}` : `${euro0(t.spend, c.currency)} spent · ACoS ${pct(acosOf(t.spend, t.sales))}`}{c.limitAcosPct != null && `, limit ${pct(c.limitAcosPct)}`}</em></span> } },
    ...PLACES.map((pl): ColDef<PlaceCamp> => ({ colId: pl.key, headerName: pl.name, width: wide[pl.key], cellClass: CELL, suppressKeyboardEvent: fieldKeys, valueGetter: (p) => p.data && at(p.data, pl.key).pct, cellRenderer: ({ data: c }: { data: PlaceCamp }) => <PlaceCell c={see.current.held ? { ...c, noWrite: c.noWrite ?? { kind: 'closed', why: see.current.held } } : c} place={pl.key} value={typed(see.current.draft, c, pl.key)} onChange={(v) => see.current.edit(c, pl.key, v)} /> })),
    { colId: 'who', headerName: 'Who sets it', width: 186, cellClass: CELL, valueGetter: (p) => p.data && ownerOf(p.data), cellRenderer: ({ data: c }: { data: PlaceCamp }) => { const o = ownerOf(c), under = o === 'Hourly plan' && c.plan ? <Name full={c.plan.name} href={`${HOURLY}${c.plan.id ? `?plan=${c.plan.id}` : ''}`} /> : o === 'Locked' ? <>{c.plan ? 'The plan waits' : `by ${c.lock!.by ?? 'a person'}`}{!see.current.held && <> <Button size="xs" variant="link" onClick={() => see.current.lock([c.id])}>Open…</Button></>}</> : (o === 'Closed' || o === 'Only read') && c.plan ? 'The plan cannot write' : c.last && ['Rule', 'You'].includes(o) ? `${c.last.name && o === 'Rule' ? c.last.name : ''}${c.last.name && o === 'Rule' ? ', ' : ''}${relativeWords(c.last.at)}` : null; return <span className="ads-two-line"><span>{o === 'Locked' ? <span className="ads-m-lockt"><LockKeyhole size={11} aria-hidden /><WhoTag who="Locked" title={[c.lock?.at ? `Since ${whenSaid(c.lock.at)}` : '', c.lock?.note ?? ''].filter(Boolean).join('. ') || undefined} /></span> : <WhoTag who={o} title={c.noWrite?.why ?? c.brain ?? undefined} />}</span>{under && <em>{under}</em>}</span> } },
    { colId: 'bid', headerName: 'Middle bid', width: 112, hide: true, type: 'rightAligned', valueGetter: (p) => p.data?.middleBidCents, valueFormatter: (p) => euro(p.value as number | null, p.data?.currency) }, { colId: 'best', headerName: 'Best place', width: 136, hide: true, valueGetter: (p) => { const k = p.data && bestOf(p.data); return k ? placeName(k) : 'Not known' } }, { colId: 'market', headerName: 'Market', width: 104, hide: true, valueGetter: (p) => (p.data?.marketplace ? marketName(p.data.marketplace) : '') }, { colId: 'port', headerName: 'Portfolio', width: 150, hide: true, valueGetter: (p) => see.current.folderOf(p.data?.portfolioId ?? null) },
    { colId: 'spend', headerName: `Spend`, width: 110, hide: true, type: 'rightAligned', valueGetter: (p) => p.data && totalsOf(p.data).spend, valueFormatter: (p) => euro0(p.value as number | null, p.data?.currency) }, { colId: 'last', headerName: 'Last change', width: 140, hide: true, valueGetter: (p) => p.data?.last?.at ?? '', valueFormatter: (p) => (p.value ? relativeWords(p.value as string) : 'Never') }, { colId: 'status', headerName: 'Status', width: 100, hide: true, valueGetter: (p) => (p.data?.status === 'ENABLED' ? 'On' : 'Paused') },
  ] satisfies ColDef<PlaceCamp>[]).map((c): ColDef<PlaceCamp> => ({ ...headRoom(c), equals: () => false })), [wide.top, wide.rest, wide.page])
  // A cell reads its new number from the draft: only the campaigns that have one, or had one, are drawn again.
  const shown = useMemo(() => { const ids = new Set(edits.map((e) => e.c.id)); return rows.map((c) => (ids.has(c.id) ? { ...c } : c)) }, [rows, edits])
  const menu = (c: PlaceCamp): MenuItemDef[] => [
    { id: 'o', label: 'Open', onSelect: () => open(c.id) }, ...(c.noWrite?.kind === 'read' ? [] : [{ id: 'm', label: 'Pay less in the weak places…', onSelect: () => open(c.id, 'move') }]), { id: 'h', label: 'History', onSelect: () => open(c.id, 'history') }, { id: 's', separator: true },
    ...(c.plan ? [{ id: 'p', label: 'Open the hourly plan', onSelect: () => router.push(`${HOURLY}${c.plan!.id ? `?plan=${c.plan!.id}` : ''}`) }, ...(held ? [] : [{ id: 'x', label: 'Take out of the hourly plan…', onSelect: () => router.push(`${HOURLY}?view=campaigns&out=${c.id}`) }])] : held || c.noWrite ? [] : [{ id: 'p', label: 'Add to an hourly plan…', onSelect: () => router.push(`${HOURLY}?view=campaigns&put=${c.id}`) }]),
    { id: 'l', label: c.lock?.places ? 'Open the lock…' : 'Lock the places…', ...(held || c.noWrite?.kind === 'read' ? { disabled: true, description: held ?? c.noWrite!.why } : {}), onSelect: () => setWin({ kind: 'lock', ids: [c.id] }) },
  ]

  // ── the tiles, the facts, the split ──
  /** What waits in the chosen markets: a rule for all markets asks in each of them. */
  const waiting = useMemo(() => rules.waiting?.filter((a) => (mineRules ?? []).some((l) => l.id === a.rule && !l.rule.archived) && (!markets || inside.camp(byId.get(a.campaign) ?? { marketplace: null }))) ?? null, [rules.waiting, mineRules, markets, inside, byId])
  const split = useMemo(() => splitOf(live), [live]), dead = useMemo(() => deadOf(live), [live]), weak = useMemo(() => weakOf(live), [live]), noMoney = !!b && b.campaigns.every((c) => Object.values(c.places).every((p) => p?.spendCents === undefined)), mine = new Set(camps.map((c) => c.id)), changes = (b?.changes ?? []).filter((x) => mine.has(x.campaignId)), week = changes.filter((x) => x.kind !== 'you').reduce((a, x) => a + x.week, 0), yours = changes.filter((x) => x.kind === 'you'), byDay = [...new Set((b?.changes ?? []).map((x) => x.day))].sort().slice(-7)
  const planned = live.filter((c) => ownerOf(c) === 'Hourly plan'), pagesToo = planned.filter((c) => c.plan?.range.page).length, only = live.filter((c) => c.noWrite?.kind === 'read').length, closed = live.filter((c) => c.noWrite?.kind === 'closed').length, locks = live.filter((c) => c.lock?.places).length, waits = markets ? waiting?.length : mineRules?.reduce((a, l) => a + (l.rule.archived ? 0 : l.rule.waiting), 0)
  const tiles: Metric[] = !b ? ['Waiting for you', 'An hourly plan decides', 'Clicks, no sale', 'Places changed, 7 days'].map((label) => ({ label, value: board.error ? '–' : '…', hint: board.error ? 'Not read' : 'Reading' })) : [
    { label: 'Waiting for you', value: waits ?? (rules.error ? '–' : '…'), accent: 'var(--nds-warning)', hint: waits == null ? 'Reading' : waits ? 'Look and say yes or no' : 'No rule asks now', onClick: waits ? () => put({ asks: 'all' }) : undefined },
    { label: 'An hourly plan decides', value: `${planned.length} of ${live.length}`, accent: 'var(--nds-primary)', hint: planned.length ? `Always top and rest${pagesToo ? `, in ${pagesToo} product pages too` : ''}` : 'No plan sets a place', onClick: () => put({ view: null, 'f.who': 'Hourly plan' }) },
    { label: 'Clicks, no sale', value: split.currency && !noMoney ? euro0(dead.reduce((a, x) => a + x.spend, 0), split.currency) : dead.length, accent: 'var(--nds-danger)', hint: `${split.currency && !noMoney ? 'in ' : ''}${many(dead.length, 'place')}, ${b.days} days`, onClick: dead.length ? () => put({ view: null, 'f.bad': 'top,rest,page' }) : undefined },
    { label: 'Places changed, 7 days', value: week + yours.reduce((a, x) => a + x.week, 0), accent: 'var(--nds-success)', hint: `${week} by rules and others, ${yours.reduce((a, x) => a + x.week, 0)} by you. Hourly plans not counted`, ...(byDay.length > 2 ? { trend: { values: byDay.map((d) => changes.filter((x) => x.day === d).reduce((a, x) => a + x.week, 0)), label: 'Places changed each day' } } : {}), href: '/marketing/ads/changelog' },
  ]
  const rule = openRule ? rules.lines?.find((l) => l.id === openRule) : null, camp = row ? byId.get(row) : null, elsewhere = view === 'rules' ? (rules.lines?.length ?? 0) - (mineRules?.length ?? 0) : (b?.campaigns.length ?? 0) - camps.length, failed = view === 'rules' ? !rules.lines && rules.error : !b && board.error, readOnly = !!markets && live.length > 0 && only === live.length, newRule = makerHref('placement')
  const switcher = <div className="ads-row"><SegmentedControl size="sm" ariaLabel="View" options={VIEWS} value={view} onChange={onView} /></div>, make = held ? <Button variant="primary" heldReason={held}>New rule</Button> : <Button variant="primary" asChild><AdsLink href={newRule}>New rule</AdsLink></Button>

  return (
    <AdsPage title={TITLE} subtitle={SUB} where={{ only: ['amazon'] }} actions={<Listbox size="sm" width={132} ariaLabel="Days" value={String(days)} onChange={(v) => put({ days: v === '30' ? null : v })} options={DAYS.map((x) => ({ value: String(x), label: `Last ${x} days` }))} />}>
      {b?.test && <Banner tone="info" title="Amazon is in test mode">Changes are saved and counted here, and nothing goes to Amazon.</Banner>}
      {board.error && b && <Banner tone="warning" title={`These numbers are from ${whenSaid(new Date(board.at ?? Date.now()))}`} action={<Button size="sm" onClick={again}>Try again</Button>}>Newer ones could not be read. Your rules and plans go on as before.</Banner>}
      <Tiles metrics={tiles} linkAs={AdsLink} />
      {b && <Facts items={[
        { v: live.length, w: `${live.length === 1 ? 'campaign' : 'campaigns'} on, with places${markets ? ` in ${whereWords}` : ''}` }, { v: live.filter((c) => PLACES.some((p) => at(c, p.key).clicks)).length, w: `had a click in ${b.days} days` }, { v: live.length - only - closed, w: `Nexus may write to${only ? `. ${only} ${only === 1 ? 'is' : 'are'} only read` : ''}${closed ? `${only ? ',' : '.'} ${closed} closed` : ''}` },
        { v: planned.length, w: `set by hourly plans${b.plans.changes7d ? `: ${b.plans.changes7d.toLocaleString('en-GB')} changes in 7 days${b.plans.lastAt ? `, last ${whenSaid(b.plans.lastAt).replace(/^(Today|Yesterday)/, (t) => t.toLowerCase())}` : ''}` : ''}` }, { v: live.length - planned.length, w: 'where a rule or you have the last word' },
        { v: locks, w: <>locked by a person{locks > 0 && <>. <AdsLink className="ads-link" href={`${PATH}?locked=1`}>Show</AdsLink></>}</> }, { v: yours.reduce((a, x) => a + x.month, 0), w: 'changes by you in 30 days' },
      ]} />}
      {b && live.length > 0 && <SplitCard s={split} b={b} held={held} weakCount={weak.length} hidden={noMoney} onLess={() => setWin({ kind: 'less', ids: null })} />}
      {readOnly ? <Banner tone="info" title={`Nexus may only read ${whereWords}`} action={<Button size="sm" onClick={allMarkets}>Show all markets</Button>}>You see all numbers. A change is made at Amazon. <AdsLink className="ads-link" href="/settings/advertising">Let Nexus write</AdsLink></Banner>
        : markets && elsewhere > 0 && <Banner tone="info" title={`${elsewhere} ${view === 'rules' ? (elsewhere === 1 ? 'rule' : 'rules') : elsewhere === 1 ? 'campaign' : 'campaigns'} in other markets ${elsewhere === 1 ? 'is' : 'are'} hidden`} action={<Button size="sm" onClick={allMarkets}>Show all markets</Button>}>The list, the facts and the bars are only from {whereWords}.</Banner>}

      {/* Right above the list, where the person who pressed is. */}
      {said && <Banner tone={said.tone} title={said.title} onDismiss={() => setSaid(null)} action={said.action ? <Button size="sm" onClick={() => { const a = said.action!; setSaid(null); a.run() }}>{said.action.label}</Button> : undefined}>{said.words}</Banner>}
      {failed ? <NotRead what={view === 'rules' ? 'Your placement rules' : 'The places'} onRetry={again}>Your ads go on as before. Nexus tries again every minute.</NotRead>
        : view === 'rules' && rules.lines?.length === 0 ? <div className="ads-card">{switcher}<EmptyState icon={<Inbox size={22} />} title="No placement rule yet" description="A rule pays more for the places that sell, and less for the places that do not. It asks you first." action={make} /></div>
        : view === 'campaigns' && b && !camps.length ? <div className="ads-card">{switcher}<EmptyState icon={<Inbox size={22} />} title={markets ? `No campaign with places in ${whereWords}` : 'No campaign with places yet'} description="Here stand your Sponsored Products campaigns." action={markets ? <Button onClick={allMarkets}>Show all markets</Button> : <Button asChild><AdsLink href="/marketing/ads/campaign-builder">Make a campaign</AdsLink></Button>} /></div>
        : view === 'campaigns' ? <ListCard<PlaceCamp> key="campaigns" noun="campaigns" remember="placements" views={VIEWS} view={view} onView={onView} rows={b ? shown : null} total={camps.length} cols={cols} kind="two-line" searchIn={(c) => `${c.name} ${folderOf(c.portfolioId)} ${c.plan?.name ?? ''}`} onOpen={(c) => open(c.id)} hrefOf={(c) => `${PATH}?row=${c.id}`} rowMenu={menu} rowMenuName={(c) => `More for ${c.name}`} onClear={clear}
            nothing={<EmptyState title="Nothing fits these filters" description="Take one away, or clear them all." action={<Button size="sm" onClick={clear}>Clear the filters</Button>} />}
            filters={[multi('who', 'Who sets it', OWNERS.map((o) => ({ value: o, label: o, count: camps.filter((c) => ownerOf(c) === o).length })).filter((o) => o.count || who.includes(o.value))), multi('bad', 'Loses money at', PLACES.map((p) => ({ value: p.key, label: p.name }))), multi('product', 'Product', products)]}
            more={[multi('portfolio', 'Portfolio', portfolios), multi('campaign', 'Campaign', names), multi('status', 'Campaign status', [{ value: 'ENABLED', label: 'On' }, { value: 'PAUSED', label: 'Paused' }]), { key: 'locked', label: 'Locked', kind: 'toggle', value: on('locked'), onChange: flip('locked') }, { key: 'unmeasured', label: 'Share at the top not measured', kind: 'toggle', value: on('unmeasured'), onChange: flip('unmeasured') }]}
            bulk={(cs) => { const can = cs.filter((c) => PLACES.some((p) => !shutOf(c, p.key))), ids = cs.map((c) => c.id), n = cs.length - can.length; return <><Button size="sm" variant="primary" heldReason={held ?? (can.length ? null : 'None of them can be changed here')} onClick={() => setWin({ kind: 'set', ids })}>Set places of {can.length}…</Button>{n > 0 && <span className="ads-sub">{n} left out: closed, locked, or set by a plan</span>}<Button size="sm" heldReason={held} onClick={() => setWin({ kind: 'less', ids })}>Pay less in the weak places…</Button><Button size="sm" heldReason={held} onClick={() => router.push(`${newRule}?campaigns=${ids.join(',')}`)}>Make a rule for them…</Button><Button size="sm" heldReason={held} onClick={() => setWin({ kind: 'lock', ids: cs.filter((c) => c.noWrite?.kind !== 'read').map((c) => c.id) })}>Lock…</Button></> }}
            cardSub={(c) => { const o = ownerOf(c); return o === 'Locked' ? 'Locked by a person' : o === 'Hourly plan' ? `Hourly plan: ${c.plan?.name ?? ''}` : o === 'Nobody' ? 'Nobody changed it yet' : o === 'Only read' || o === 'Closed' ? o : `Set by ${o === 'You' ? 'you' : o}` }} card={{ who: { role: 'hidden' } }} />
        : <><RulesView kind="placement" lines={shownRules} total={(mineRules ?? []).filter((l) => l.rule.archived === archived).length} archivedCount={archive} archived={archived} onArchived={(v) => put({ archived: v ? '1' : null })} views={{ views: VIEWS, view, onView }} onClear={clear} open={show} held={held} newHref={newRule} tasks={tasks} onMode={(l, n) => setModes((x) => pickMode(x, l.rule, n))}
              filters={[multi('mode', 'Mode', MODES.map((m) => ({ value: m, label: MODE_WORD[m] }))), multi('portfolio', 'Portfolio', portfolios), multi('product', 'Product', products)]} more={[multi('campaign', 'Campaign', names), { key: 'waits', label: 'Waits for me', kind: 'toggle', value: on('waits'), onChange: flip('waits') }, { key: 'archived', label: `Show archived (${archive})`, kind: 'toggle', value: archived, onChange: flip('archived') }]} />
            {planned.length > 0 && <p className="ads-help"><Clock size={14} aria-hidden /><span>In {many(planned.length, 'campaign')} an hourly plan sets top of search <b>and</b> rest of search, every 15 minutes.{pagesToo > 0 && ` In ${pagesToo} of them product pages too, because the plan has a level with several places.`} There a rule leaves these places alone, and Auto stays closed for a rule that wants them.</span></p>}</>}

      {!b && board.error && !failed && <NotRead what="The campaigns and their places" onRetry={again}>So the tiles are empty. Everything goes on as before. Nexus tries again every minute.</NotRead>}
      {edits.length > 0 && <EditModeBar message={<><b>{many(edits.length, 'place')}</b> changed, not sent{wrong && <span className="ads-m-bad"> {wrong}</span>}</>} count={edits.length} applyLabel="Look and save…" onApply={() => { if (!wrong) setWin({ kind: 'review' }) }} onDiscard={() => setDraft({})} />}
      {!edits.length && moded > 0 && <EditModeBar message={<><b>{many(moded, 'rule')}</b> with a new mode, not saved</>} count={moded} applyLabel="Look and save…" onApply={() => tasks.askModes(modes)} onDiscard={() => setModes({})} />}

      {win?.kind === 'review' && <SendReview edits={edits} onSent={(went) => { setDraft((d) => Object.fromEntries(Object.entries(d).filter(([k]) => !went.includes(k)))); again() }} onClose={(r) => after(r, true)} />}
      {win?.kind === 'set' && <SetWindow rows={win.ids.flatMap((id) => byId.get(id) ?? [])} onSent={again} onClose={after} />}
      {win?.kind === 'less' && <LessWindow campaigns={live} asked={win.ids} onSent={again} onClose={() => setWin(null)} />}
      {win?.kind === 'lock' && win.ids.length > 0 && <LockWindow rows={win.ids.flatMap((id) => byId.get(id) ?? [])} onDone={again} onClose={() => setWin(null)} />}
      {q.get('asks') && <AskWindow kind="placement" rules={mineRules ?? []} lines={waiting} error={rules.asksError} onRetry={again} cut={rules.cut} tab={q.get('asks')!} onTab={(t) => put({ asks: t })} held={held} onAuto={(l) => tasks.askModes({ [l.id]: 'AUTO' })} onChanged={again} onClose={() => put({ asks: null })} />}
      {rule && asked && <RuleWindow key={rule.id} kind="placement" line={rule} asks={rules.waiting} asksError={rules.asksError} campaigns={asked} held={held} tasks={tasks} tab={tab} onTab={(t) => put({ tab: t })} nav={{ ids: (shownRules ?? []).some((l) => l.id === rule.id) ? shownRules!.map((l) => l.id) : [rule.id], onGo: (id) => show(id) }} after={again} onClose={() => put({ rule: null, tab: null })} />}
      {camp && b && <PlaceWindow key={camp.id} c={camp} b={b} portfolio={folderOf(camp.portfolioId)} tab={tab} onTab={(t) => put({ tab: t === 'now' ? null : t })} nav={{ ids: rows.some((c) => c.id === camp.id) ? rows.map((c) => c.id) : [camp.id], onGo: (id) => open(id) }} held={held} onLock={() => setWin({ kind: 'lock', ids: [camp.id] })} onSent={again} onClose={() => put({ row: null, tab: null })} />}
      {((row && b && !camp) || (openRule && rules.lines && !rule)) && <Banner tone="warning" title={row ? 'This campaign has no places here' : 'This rule is not there any more'} onDismiss={() => put({ row: null, rule: null, tab: null })}>{row ? 'Only Sponsored Products campaigns that are not archived have places.' : 'Somebody deleted it. The places stay as they are.'}</Banner>}
      {tasks.window}{leave.window}
    </AdsPage>
  )
}
const spendOf = (c: PlaceCamp) => PLACES.reduce((a, p) => a + (at(c, p.key).spendCents ?? 0), 0)
const totalsOf = (c: PlaceCamp) => { const known = PLACES.some((p) => at(c, p.key).spendCents !== undefined), sum = (f: (n: ReturnType<typeof at>) => number) => PLACES.reduce((a, p) => a + f(at(c, p.key)), 0); return { spend: known ? sum((n) => n.spendCents ?? 0) : null, sales: known ? sum((n) => n.salesCents ?? 0) : null, orders: sum((n) => n.orders) } }
