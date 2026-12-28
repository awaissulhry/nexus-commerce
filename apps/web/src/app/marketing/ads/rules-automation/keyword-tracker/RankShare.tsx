'use client'

/**
 * Rank & share: people search; do they see us, or somebody else? Three views in one look: the words a person watches, every
 * search of Amazon's report, and the rules that change bids by them. A share belongs to one market, so the two lists show one.
 * What is open stands in the address (`address.ts`), so a link opens the same thing for everybody.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter, useSearchParams } from '@/lib/workspaces/navigation'
import { AlertTriangle, Eye, History, Info, ListPlus, Radar, Store, Undo2 } from 'lucide-react'
import { Tiles, joined } from '../../_parts/money/Fit'
import { Banner, EmptyState, Listbox, ToastProvider } from '@/design-system/components'
import type { FilterDimension } from '@/design-system/patterns'
import { Button, Pill, SegmentedControl, Skeleton, Toggle } from '@/design-system/primitives'
import { useAuth, usePermission } from '@/lib/auth/AuthProvider'
import { useWorkspaceHref } from '@/lib/workspaces/useWorkspace'
import { AdsLink, AdsPage, marketName, useWhere } from '../../_frame'
import { tileWidth } from '../../_parts/fitWidth'
import { ShowChips } from '../../_parts/ShowChips'
import { NotRead, ReadingLines } from '../../_parts/states'
import { whereAsked } from '../../_parts/whereAsked'
import { Wraps } from '../../_parts/Wraps'
import { useAdsMarketplace } from '../../_shell/MarketplaceContext'
import { useWriteBlock, useWriteBlockOf } from '../../_shell/WriteBlocked'
import { OpenMaker, useSavedRule, type SavedKind } from '../_maker/OpenMaker'
import { makerHref } from '../_maker/kinds'
import { AskWindow } from '../_rules/AskWindow'
import { fetchRules } from '../_rules/ruleApi'
import { retidyModes, type ModeDraft } from '../_rules/ruleChanges'
import { inMarkets, modesSaid } from '../_rules/ruleLines'
import { lineOf, RulesList } from '../_rules/RulesList'
import { useRuleTasks, type Said } from '../_rules/useRuleTasks'
import { useWaiting } from '../_rules/useWaiting'
import { NewsLine } from '../_searches/parts'
import { useDetail } from '../_searches/useDetail'
import { useOne } from '../_searches/useOne'
import { plural } from '../_searches/words'
import { useAdsSync } from '../_shared/adsBus'
import { useScopeFilter } from '../_shared/scopeFilter/useScopeFilter'
import { dayWords, relWords } from '../bid/_shared/format'
import { scopeDims } from '../bid/_shared/scopeDims'
import { bidAsks } from '../bid/rules/bidAsks'
import { MODE_WORD, type BidRuleRow } from '../bid/rules/bidRulesModel'
import { RuleDetailPending } from '../bid/rules/RulePanel'
import { useBidRuleTasks } from '../bid/rules/useBidRuleTasks'
import { ACCOUNTS } from '../negative-targeting/waste/rows'
import { AboutWindow } from './AboutWindow'
import { useLastPart } from '../../_today/useLastPart'
import { adDaysOf, LAND, modernAddress, ruleShowOf, ruleTabOf, showOf, viewOf, VIEWS as VIEW_NAMES, weekOf, winOf, wordTabOf, type RuleShow, type View, type Win } from './address'
import { BidWindow } from './BidWindow'
import { FileWindow } from './FileWindow'
import { ListsWindow } from './ListsWindow'
import { OlderViews } from './OlderViews'
import { PlacesFile } from './PlacesFile'
import { big, byWeek, changeWords, countsOf, fits, int, nextAbout, pct, searchText, SHOW_WORD, topFrom, totalsOf, weekAge, weekWords, type Row, type Show } from './rank'
import { RankList, ROOM, type Opens } from './RankList'
import { readMarkets as readReport, type Asked } from './rankApi'
import { RankRuleWindow } from './rules/RankRuleWindow'
import { rankPageOf } from './rules/rankPage'
import { TermWindow } from './TermWindow'
import { useRank } from './useRank'
import { useRankTasks, type Kind } from './useRankTasks'
import '../_rules/rules.css'
import './rank.css'

const TITLE = 'Rank & share', SUB = 'People search. Do they see you, or somebody else?', PLACEMENTS = '/marketing/ads/rules-automation/placement', LIMITS = '/marketing/ads/settings?tab=limits'
const VIEWS = [{ value: 'keywords', label: 'Keywords' }, { value: 'market', label: 'Market share' }, { value: 'rules', label: 'Rules' }], WHERE = { only: ['amazon', 'ebay'] } as const
const OPEN = ['word', 'rule', 'asks', 'win'] as const, SHUT: Record<string, string | null> = { word: null, rule: null, asks: null, win: null, tab: null }

export function RankShare() {
  const params = useSearchParams(), router = useRouter(), query = params?.toString() ?? '', modern = useMemo(() => modernAddress(query), [query])
  useEffect(() => { if (modern !== null) router.replace(modern ? `?${modern}` : '?', { scroll: false }) }, [modern, router])
  const { ready } = useWhere()
  if (modern !== null || !ready) return <AdsPage title={TITLE} subtitle={SUB} where={WHERE}><ReadingLines rows={8} label="the searches" /></AdsPage>
  return <ToastProvider><Page /></ToastProvider>
}

function Page() {
  const where = useWhere(), params = useSearchParams(), router = useRouter(), q = useMemo(() => new URLSearchParams(params?.toString() ?? ''), [params])
  const put = useCallback((next: Record<string, string | null>, push = false) => {
    // The bar "Where" and the filter write their own part of the address: only these words change here.
    const p = new URLSearchParams(window.location.search)
    for (const [k, v] of Object.entries(next)) { if (v) p.set(k, v); else p.delete(k) }
    const text = p.toString().replace(/%2C/g, ','), href = text ? `?${text}` : '?'
    if (push) router.push(href, { scroll: false }); else router.replace(href, { scroll: false })
  }, [router])

  const keepPart = useLastPart('rank-share', 'view', VIEW_NAMES.slice(1), put)

  // ── where: a share belongs to one market ──
  const { on: amazon, markets } = useMemo(() => whereAsked('amazon', where), [where]), onlyEbay = !amazon && whereAsked('ebay', where).on, { readMarkets, ready: accounts, error: accountsUnread } = useAdsMarketplace(), noAccount = accounts && !accountsUnread && !readMarkets.length
  const codes = useMemo(() => (markets?.length ? readMarkets.filter((m) => markets.includes(m)) : readMarkets), [markets, readMarkets]), landAsked = q.get(LAND)?.toUpperCase() ?? '', market = codes.includes(landAsked) ? landAsked : codes[0] ?? '', on = amazon && !noAccount && !!market
  const ruleMarket = markets?.length === 1 ? markets[0]! : 'all', several = markets && markets.length !== 1 ? markets : null, land = marketName(market)

  // ── who may do what ──
  const { user } = useAuth(), canCampaigns = usePermission('ads.campaigns.manage'), canAutomation = usePermission('ads.automation.manage'), canBids = usePermission('ads.bids.edit'), seesMoney = usePermission('financials.adspend.view'), blocks = useWriteBlockOf(), blockOf = useCallback((m: string) => blocks([m]), [blocks]), pageBlock = useWriteBlock([ruleMarket]), block = market ? blockOf(market) : null
  const mayAds = canCampaigns ? null : 'You can see ads here, not change them', bidHeld = mayAds ?? (seesMoney ? null : 'To set a bid you need the permission “See ad spend”'), mayRules = !canAutomation ? 'Needs the permission to change ads automation' : mayAds, mayDecide = mayAds ?? (canBids ? null : 'Needs the permission to change bids'), heldFor = (r: BidRuleRow) => mayRules ?? (r.market ? blockOf(r.market) : pageBlock), decideHeldFor = useCallback((r: BidRuleRow) => mayDecide ?? (r.market ? blockOf(r.market) : null), [mayDecide, blockOf])

  // ── what the address holds ──
  const view = viewOf(q.get('view')), show = showOf(q.get('show')), rShow = ruleShowOf(q.get('show')), week = weekOf(q.get('week')), adDays = adDaysOf(q.get('ads')), brand = q.get('brand') === '1', listAt = q.get('list'), wordId = q.get('word'), ruleId = q.get('rule'), asksAt = q.get('asks'), win = winOf(q.get('win')), making = !!q.get('ruleId') || q.get('builder') === 'new'
  const [words, setWords] = useState(() => q.get('q') ?? ''), [bidOn, setBidOn] = useState<Row | null>(null), [file, setFile] = useState<Row[] | null>(null), [first, setFirst] = useState<string[]>([])
  useEffect(() => { const t = window.setTimeout(() => { if ((new URLSearchParams(window.location.search).get('q') ?? '') !== words) put({ q: words || null }) }, 300); return () => window.clearTimeout(t) }, [words, put])

  // ── the reads ──
  const filter = useScopeFilter(market || 'all'), scope = useMemo(() => ({ line: filter.picks.product[0], portfolio: filter.picks.portfolio[0], campaign: filter.picks.campaign[0] }), [filter.key]) // eslint-disable-line react-hooks/exhaustive-deps
  const opened = wordId ?? ruleId ?? asksAt ?? win, busyHere = !!opened || !!bidOn || !!file || making
  const d = useRank({ on, market, week, adDays, scope, rules: on && view === 'rules', block, paused: busyHere }), about = useDetail(on && (win === 'about' || view === 'rules' || week === null) ? 'markets' : null, readReport)
  const rulesRead = useOne(on && view === 'rules', ruleMarket, () => fetchRules(ruleMarket, null, several, 'rank')), numbers = d.numbers.a, page = useMemo(() => rankPageOf(numbers), [numbers])
  useAdsSync(['ads.rule.changed', 'ads.suggestion.changed'], () => { void rulesRead.load() }, false)
  const x = d.weeks.a, a = d.share.a, lists = x?.lists ?? null, list = lists?.find((l) => l.id === listAt) ?? (listAt === 'all' ? null : lists?.find((l) => l.isDefault) ?? lists?.[0] ?? null)
  const foreign = !!listAt && listAt !== 'all' && !!lists && !lists.some((l) => l.id === listAt)

  // ── the two lists of searches ──
  const loadAll = useCallback(async () => { await Promise.all([d.load(), rulesRead.load()]) }, [d.load, rulesRead.load]) // eslint-disable-line react-hooks/exhaustive-deps
  const t = useRankTasks({ after: loadAll }), clearActs = t.clear, isMarket = view === 'market'
  const base = useMemo(() => {
    if (!d.rows) return null
    const kept = d.rows.filter((r) => brand || !r.branded || !!t.acts[r.id])
    // The market is what Amazon sent for this week; a list of words also holds the ones without a number.
    return isMarket ? kept.filter((r) => r.r && (!listAt || listAt === 'all' || (list && r.watched.includes(list.id)))) : kept.filter((r) => (listAt === 'all' ? r.watched.length > 0 : !!list && r.watched.includes(list.id)) || !!t.acts[r.id])
  }, [d.rows, brand, isMarket, listAt, list, t.acts])
  const rows = useMemo(() => base?.filter((r) => fits(r, show) || !!t.acts[r.id]).sort((p, n) => (n.searches ?? -1) - (p.searches ?? -1) || p.q.localeCompare(n.q)) ?? null, [base, show, t.acts]), counts = useMemo(() => (base ? countsOf(base) : null), [base]), sum = useMemo(() => (base && x ? totalsOf(base, x.weeks, a?.period.prior.asOf ?? null) : null), [base, x, a]), brands = useMemo(() => d.rows?.filter((r) => r.branded && (isMarket ? !!r.r : r.watched.length > 0)).length ?? 0, [d.rows, isMarket])

  // ── windows: each adds one step to the history, so Back closes it ──
  const pushed = useRef(false)
  useEffect(() => { if (!opened) pushed.current = false }, [opened])
  const open = useCallback((next: Record<string, string | null>) => { const at = new URLSearchParams(window.location.search), fresh = !OPEN.some((k) => at.has(k)); if (fresh) pushed.current = true; put({ ...SHUT, ...next }, fresh) }, [put])
  const close = useCallback(() => { if (pushed.current) { pushed.current = false; router.back() } else put(SHUT) }, [put, router])
  const goView = (v: View, more: Record<string, string | null> = {}) => { setWords(''); clearActs(); put({ view: v === 'keywords' ? null : v, show: null, q: null, ...SHUT, ...more }) }, goShow = (s: Show) => { clearActs(); put({ show: s === 'all' ? null : s, ...SHUT }) }
  const clearAll = useCallback(() => { setWords(''); filter.clear({ q: null, show: null }) }, [filter])
  const order = useRef<() => string[]>(() => []), rulesOrder = useRef<() => string[]>(() => []), nav = (of: () => string[], current: string, key: string, noun: string) => { const ids = of(); return { ids: ids.includes(current) ? ids : [current], current, onGo: (id: string) => put({ [key]: id }), noun } }, cell = (id: string | null, col: string) => () => (id ? document.querySelector<HTMLElement>(`.ag-row[row-id="${CSS.escape(id)}"] [col-id="${col}"]`) : null)
  const inBusiness = useWorkspaceHref(), accountsOpen = () => { window.open(inBusiness(ACCOUNTS), '_blank', 'noopener') }, openWin = (w: Win) => open({ win: w })
  const opens: Opens = { word: (id, tab) => open({ word: id, tab: tab ?? null }), bids: setBidOn, lists: (w = []) => { setFirst(w); openWin('lists') }, file: (r) => setFile(r ?? shownRows()), accounts: accountsOpen }
  /** The rows of the list as a person sees them: its order, and the words of the search box. */
  const shownRows = (): Row[] => { const by = new Map((rows ?? []).map((r) => [r.id, r])), ids = order.current(); return ids.length ? ids.flatMap((id) => by.get(id) ?? []) : (rows ?? []).filter((r) => searchText(r).toLowerCase().includes(words.trim().toLowerCase())) }

  // ── the rules ──
  const [draft, setDraft] = useState<ModeDraft>({}), [said, setSaid] = useState<Said | null>(null), [backing, setBacking] = useState(false), [saved, setSaved] = useState<{ id: string; kind: SavedKind } | null>(null)
  useSavedRule(useCallback((id: string, k: SavedKind) => setSaved({ id, kind: k }), []))
  const reached = useCallback((r: BidRuleRow) => !filter.reach || r.scope.all || r.scope.campaigns.some((c) => filter.reach!.campaigns.has(c.id)), [filter.reach]), rules = useMemo(() => (rulesRead.a && !filter.pending ? rulesRead.a.rules.filter((r) => inMarkets(r, several) && reached(r)) : null), [rulesRead.a, filter.pending, several, reached]), all = useMemo(() => rules ?? [], [rules]), byId = useMemo(() => new Map(all.map((r) => [r.id, r])), [all]), plain = useMemo(() => all.filter((r) => !r.archived), [all])
  const others = (rulesRead.a?.totals.otherMarkets ?? 0) + (several ? (rulesRead.a?.rules ?? []).filter((r) => !r.archived && !inMarkets(r, several)).length : 0)
  const freshRules = useCallback(async () => { try { return await fetchRules(ruleMarket, null, several, 'rank') } catch { return null } }, [ruleMarket, several]), afterRules = useCallback(async () => { const f = await freshRules(); if (f) setDraft((m) => retidyModes(m, new Map(f.rules.map((r) => [r.id, r])))); await Promise.all([rulesRead.load(), d.numbers.load()]) }, [freshRules, rulesRead.load, d.numbers.load])
  const tasks = useRuleTasks({ page, byId, freshRules, after: afterRules, onSaid: setSaid, clearDraft: useCallback((ids: string[]) => setDraft((m) => Object.fromEntries(Object.entries(m).filter(([id]) => !ids.includes(id)))), []) }), own = useBidRuleTasks(tasks, { market: ruleMarket, byId, after: afterRules })
  const wait = useWaiting({ rules: plain, known: !!rules, ebayAsks: [], market: ruleMarket, markets: several, on: asksAt !== null || !!ruleId, heldOf: decideHeldFor })
  const ruleFits = useCallback((r: BidRuleRow, s: RuleShow) => (s === 'arch' ? !!r.archived : !r.archived && (s === '' || (s === 'on' ? r.mode.set !== 'OFF' : s === 'did' ? page.changed(r).n > 0 : s === 'held' ? !!r.mode.heldBy : r.mode.set === s))), [page])
  const lines = useMemo(() => (rules ? all.filter((r) => ruleFits(r, rShow)).map((r) => lineOf(page, r, draft, null, r.market ? blockOf(r.market) : null)) : null), [rules, all, rShow, draft, blockOf, ruleFits, page]), rule = ruleId ? byId.get(ruleId) ?? null : null, archived = all.filter((r) => r.archived).length, pickRule = (s: RuleShow) => put({ show: rShow === s ? null : s })

  // ── the tiles ──
  const failed = !!d.error && !d.rows, reads = <Skeleton width={34} height={20} />, v = (n: string | number | null | undefined) => n ?? (failed ? '–' : reads), unread = failed ? 'Not read' : 'Reading…', press = (active: boolean, go: () => void, some: unknown) => (some ? { onClick: go, active } : {}), flip = (s: Show) => goShow(show === s ? 'all' : s), thin = !!a && (a.period.truncated || a.period.override.belowBar), shown = a?.period.asOf ?? null
  const trend = (values: Array<number | null>) => values.filter((n): n is number => n !== null), points = sum?.move ?? null, laterAsks = x?.waiting.length ?? 0, ruleAsks = plain.reduce((n, r) => n + r.waiting, 0), waiting = rules && x ? ruleAsks + laterAsks : null, strip = numbers?.strip, periods = strip?.periods.filter((p) => !markets || markets.includes(p.marketplace)) ?? [], used = periods.filter((p) => !p.refused && p.week), newest = used.map((p) => p.week!).sort().at(-1) ?? null, stripOf = strip ? (codes.length === 1 ? strip.byMarket[market] ?? null : strip) : null
  // A market without a list, or filters that leave nothing: the numbers are not known, they are not 0.
  const none = !!counts && !counts.all, noRow = 'Nothing here to count'
  const tiles = noAccount ? ['Our share of views', 'Searches that week', 'Losing share', 'No bid yet', 'Our ads at the very top'].map((label) => ({ label, value: '–', hint: 'No account yet' })) : view === 'rules' ? [
    { label: 'Waiting for you', value: v(rulesRead.error && !rules ? '–' : waiting), accent: 'var(--nds-warning)', hint: rulesRead.error && !rules ? 'Not read' : waiting === null ? 'Reading…' : !waiting ? 'Nothing to answer today' : ruleAsks ? (laterAsks ? `${ruleAsks} of rules, ${laterAsks} that you left for later` : 'Look and say yes or no') : 'Bids that you left for later', ...press(false, () => (ruleAsks ? open({ asks: '1' }) : goView('market', { show: 'waits' })), waiting) },
    { label: 'Rules at work', value: rules ? `${plain.filter((r) => r.mode.set !== 'OFF').length} of ${plain.length}` : rulesRead.error ? '–' : reads, accent: 'var(--nds-success)', hint: rules ? modesSaid(plain) || (plain.length ? 'All work alone' : 'No rule yet') : rulesRead.error ? 'Not read' : 'Reading…', ...press(rShow === 'on', () => pickRule('on'), plain.length) },
    { label: 'Report they use', value: strip ? (newest ? weekWords(newest) : 'None') : d.numbers.error ? '–' : reads, accent: 'var(--nds-primary)', hint: strip ? (newest ? `The next one comes about ${nextAbout(newest)}` : 'No week is new enough') : d.numbers.error ? 'Not read' : 'Reading…', ...press(false, () => openWin('about'), true) },
    { label: 'Keywords with a share', value: stripOf ? `${int(stripOf.measured)} of ${int(stripOf.enabledKeywords)}` : d.numbers.error ? '–' : reads, accent: 'var(--nds-text-3)', hint: stripOf ? 'The others are left alone' : d.numbers.error ? 'Not read' : 'Reading…', ...press(false, () => openWin('about'), true) },
    { label: 'Bids changed, 30 days', value: numbers ? numbers.bids30 : d.numbers.error ? '–' : reads, accent: 'var(--nds-success)', hint: numbers ? (numbers.bids30 ? 'By these rules' : 'These rules changed no bid') : d.numbers.error ? 'Not read' : 'Reading…', ...press(rShow === 'did', () => pickRule('did'), numbers?.bids30) },
  ] : [
    { label: 'Our share of views', value: v(sum && pct(sum.share)), accent: 'var(--nds-primary)', ...(sum && sum.share !== null && thin ? { delta: { value: 'too low, not a full week', tone: 'neutral' as const } } : points === null ? {} : points === 0 ? { delta: { value: 'as before', tone: 'neutral' as const } } : { delta: { value: `${points > 0 ? '+' : '−'}${Math.abs(points).toFixed(1)} pts`, positive: points > 0 } }), hint: none ? noRow : sum ? (sum.share === null ? 'No number this week' : `${big(sum.views)} views, middle: ${pct(sum.middle)}`) : unread, ...(sum && trend(sum.shareTrend).length > 1 ? { trend: { values: trend(sum.shareTrend).map((n) => n * 100), label: 'Our share, by week', format: (n: number) => `${n.toFixed(1)}%` } } : {}) },
    { label: 'Searches that week', value: v(sum && int(sum.searches)), accent: 'var(--nds-text-3)', ...(sum?.searchesMove != null && Math.abs(sum.searchesMove) >= 0.5 ? { delta: { value: changeWords(sum.searchesMove)!, tone: 'neutral' as const } } : {}), hint: none ? noRow : sum ? (sum.searches === null ? 'No number this week' : sum.searchesMove === null ? 'No week to compare' : Math.abs(sum.searchesMove) < 0.5 ? 'As many as the week before' : sum.searchesMove > 0 ? 'More than the week before' : 'Fewer than the week before') : unread, ...(sum && trend(sum.searchTrend).length > 1 ? { trend: { values: trend(sum.searchTrend), label: 'Searches, by week', format: int } } : {}) },
    { label: 'Losing share', value: none ? '–' : v(counts?.losing), accent: 'var(--nds-danger)', hint: none ? noRow : counts ? (counts.losing ? 'Others are seen more than last week' : 'No search lost more than 0.2 points') : unread, ...press(show === 'losing', () => flip('losing'), counts?.losing) },
    { label: 'No bid yet', value: none ? '–' : v(counts?.nobid), accent: 'var(--nds-warning)', hint: none ? noRow : counts ? (counts.nobid ? 'People search it, you do not bid on it' : 'You bid where you are seen') : unread, ...press(show === 'nobid', () => flip('nobid'), counts?.nobid) },
    { label: 'Our ads at the very top', value: x ? (x.top ? pct(x.top.avgShare, 0) : 'Not known') : v(null), accent: 'var(--nds-success)', hint: x ? (x.top ? `Amazon’s number for ${topFrom(x.top)}, until ${dayWords(x.top.newest)}` : 'Amazon sent no number in 7 days') : unread, ...press(false, () => router.push(PLACEMENTS), x?.top) },
  ]

  // ── small pieces of the page ──
  const viewSwitch = { views: VIEWS, view, onView: (n: string) => { keepPart(n === 'keywords' ? null : n); goView(n as View) } }, dims = scopeDims(filter), one = (k: 'product' | 'portfolio' | 'campaign'): FilterDimension => ({ key: k, label: dims[k].label, kind: 'listbox', options: (dims[k] as { options: { value: string; label: string }[] }).options, value: filter.picks[k][0] ?? '', onChange: (n: string) => filter.clear(n ? { [k]: n } : {}), searchable: true, heldReason: (dims[k] as { heldReason?: string }).heldReason }) as FilterDimension
  const listDim: FilterDimension = { key: 'list', label: 'List', kind: 'listbox', value: isMarket ? (listAt && listAt !== 'all' ? list?.id ?? '' : '') : listAt === 'all' ? 'all' : list?.id ?? '', onChange: (n: string) => { clearActs(); put({ list: n || null }) }, options: [...(isMarket ? [] : lists && lists.length > 1 ? [{ value: 'all', label: 'All my lists' }] : []), ...(lists ?? []).map((l) => ({ value: l.id, label: l.name, count: l.words.length }))] } as FilterDimension
  const fresh = rulesRead.error && rulesRead.a && view === 'rules' ? { tone: 'danger' as const, word: 'Not updating' } : d.error && d.rows ? { tone: 'danger' as const, word: 'Not updating' } : d.reading ? { tone: 'info' as const, word: 'Reading…' } : d.at ? { tone: 'success' as const, word: `Checked ${relWords(new Date(d.at).toISOString())}` } : null, pill = fresh && <span title={fresh.tone === 'danger' ? 'The last try failed. You see the numbers of before.' : undefined}><Pill tone={fresh.tone} dot size="sm">{fresh.word}</Pill></span>
  const saidLine = said && <div className="ads-h-news"><Banner tone={said.tone} title={<Wraps>{said.words}</Wraps>} onDismiss={() => setSaid(null)} action={said.back && <Button size="sm" heldReason={backing ? 'Taking back…' : null} onClick={() => void (async () => { setBacking(true); const r = await said.back!(); setBacking(false); setSaid(r) })()}><Undo2 size={13} aria-hidden /> Take back</Button>}>{said.back ? 'It counts from the next check.' : undefined}</Banner></div>
  const p = a?.period, weekOptions = p ? p.available.map((w) => ({ value: w.asOf, label: `Week ${weekWords(w.asOf)}${w.asOf === p.available[0]?.asOf ? ', the newest' : ''}`, ...(w.rows < p.threshold ? { note: `Not complete: ${w.rows} lines, a full week has about ${Math.round(p.threshold * 2)}` } : {}) })) : []
  const goWeek = (w: string) => put({ week: p && w === p.override.gateAsOf ? null : w }), usual = p?.override.gateAsOf ?? null, here = about.a?.markets.find((m) => m.market === market), silent = about.a?.report.silentNights ?? 0, asked: Asked = useMemo(() => ({ market, week, ...scope }), [market, week, scope])
  const weekLine = shown && p && <div className="ads-dataline"><Info size={14} aria-hidden /><span className="say"><b>One report a week</b>, {plural(weekAge(shown), 'day')} old. {isMarket ? <>Where do buyers leave? <AdsLink className="ads-link" href="/marketing/ads/analytics">Analytics</AdsLink></> : <>Your place in the normal results: <b>Amazon gives no number.</b></>}</span>
    <span className="ads-r-week"><Listbox size="sm" ariaLabel="Week" width={248} value={shown} onChange={goWeek} options={weekOptions} /></span><Button size="sm" variant="link" onClick={() => openWin('about')}>About these numbers</Button>{pill}{brands > 0 && <span className="ads-row tight end"><Toggle checked={brand} onChange={(n) => put({ brand: n ? '1' : null })} aria-label="Show my brand words" /> My brand words ({brands})</span>}</div>
  const banners = view !== 'rules' && p && <>
    {p.override.refused && <Banner tone="info" title={`This link asks for a week that ${land} does not have`} action={<Button size="sm" onClick={() => put({ week: null })}>Fine</Button>}>Amazon left it out, or the link is wrong. You see the week {usual ? weekWords(usual) : 'that Nexus has'}.</Banner>}
    {foreign && <Banner tone="info" title={`This link opens a list that ${land} does not have`} action={<Button size="sm" onClick={() => put({ list: null })}>Fine</Button>}>A list belongs to one market. You see {isMarket ? 'all searches' : list ? `“${list.name}”` : 'no list'}.</Banner>}
    {p.override.active && p.override.belowBar && <Banner tone="warning" icon={<AlertTriangle size={18} aria-hidden />} title={`You look at the week ${weekWords(p.override.active)}. It is not complete, so every share is too low`} action={usual && <Button size="sm" onClick={() => put({ week: null })}>Back to {weekWords(usual)}</Button>}>Amazon sent {p.rows} lines; a full week has about {Math.round(p.threshold * 2)}. No rule uses this week, and you cannot compare it with another one.</Banner>}
    {!p.override.active && p.truncated && shown && <Banner tone="warning" title={`No week of ${land} is good enough. This is the best there is: ${weekWords(shown)}`} action={here && !here.onSale ? <Button size="sm" asChild><AdsLink href="/products">Open your products</AdsLink></Button> : <Button size="sm" onClick={() => openWin('about')}>What does it mean?</Button>}>{here && !here.onSale ? `No product of yours is on sale at Amazon ${land}, so Amazon reports almost nothing. Put one on sale, and the numbers come.` : `It has ${p.rows} lines of about ${Math.round(p.threshold * 2)}, and it is ${plural(weekAge(shown), 'day')} old. Read each share as a sign, not as a number of today. No rule moves a bid with it.`}</Banner>}
    {!p.override.active && !p.truncated && p.rejection && shown && <Banner tone="info" title={`${land}: the newest week is not complete, so you see ${weekWords(shown)}`}>Nexus shows the next week as soon as it is full.</Banner>}
    {silent > 1 && shown && weekAge(shown) > 14 && <Banner tone="warning" title={`Amazon has sent no new line for ${plural(silent, 'night')}`} action={<Button size="sm" onClick={() => openWin('about')}>What can I do?</Button>}>You see the week {weekWords(shown)}: too old for the rules, so none moves a bid with it. Nexus asks again every night. Look if your brand is still registered at Amazon, and if the account is still connected.</Banner>}
    {filter.picks.portfolio.length > 0 && a!.scope.resolved.campaignsWithoutPortfolio > 0 && <Banner tone="info" title={`A view by portfolio cannot see ${a!.scope.resolved.campaignsWithoutPortfolio} of your ${a!.scope.resolved.campaignsInMarket} campaigns`}>They have no portfolio in Amazon Ads. Their products are not in these numbers.</Banner>}
  </>
  // The arrows of a window follow the list, and the list knows its order only a moment after it is drawn.
  const [, setDrawn] = useState(0), stands = !!rows || !!lines
  useEffect(() => { if (!opened || !stands) return; const w = window.setTimeout(() => setDrawn((n) => n + 1), 400); return () => window.clearTimeout(w) }, [opened, stands])
  const news = !opened && !bidOn && <NewsLine<Row, Kind> t={t} />, noList = view === 'keywords' && !!lists && !lists.length && listAt !== 'all', noWords = view === 'keywords' && !!list && !list.words.length, row = wordId ? d.rows?.find((r) => r.id === wordId) ?? t.acts[wordId]?.row ?? null : null
  const empty = noList ? <EmptyState icon={<Eye size={26} aria-hidden />} title={codes.length > 1 ? `${land} has no list yet` : 'You watch no words yet'} description={`Make a list of the words that matter in ${land}. Then you see each week if buyers see you.`} action={<div className="ads-row"><Button variant="primary" heldReason={mayAds} onClick={() => openWin('lists')}><ListPlus size={14} aria-hidden /> Make a list…</Button><Button onClick={() => goView('market')}>See all searches</Button></div>} />
    : noWords ? <EmptyState icon={<Eye size={26} aria-hidden />} title={`“${list!.name}” is empty`} description="Give it words, and you see each week if buyers see you." action={<Button variant="primary" heldReason={mayAds} onClick={() => openWin('lists')}>Add words…</Button>} />
      : isMarket && a && !shown ? <EmptyState icon={<Radar size={26} aria-hidden />} title={`Amazon sent no report for ${land} yet`} description="It needs your registered brand and a product on sale there. The first week comes about 10 days after it ends." action={<Button onClick={() => openWin('about')}>About these numbers</Button>} />
        : counts && !counts[show] && show !== 'all' ? <EmptyState title={`Nothing stands under “${SHOW_WORD[show]}”`} description="When there is one, it stands here." action={<Button size="sm" onClick={() => goShow('all')}>Show all</Button>} /> : undefined
  const connect = <EmptyState icon={<Store size={26} aria-hidden />} title="Connect your Amazon Ads account first" description="Nexus reads your searches from Amazon. It takes about 2 minutes, and the first week comes in some days." action={<Button variant="primary" asChild><AdsLink href={ACCOUNTS}>Connect Amazon Ads</AdsLink></Button>} />
  const refused = periods.filter((k) => k.refused), rulesSay = strip && <div className="ads-dataline ads-r-say"><Info size={14} aria-hidden /><span className="say">{used.length ? <>The rules use {byWeek(used).map(({ week: w, markets }, i) => <span key={w}>{i > 0 && ', '}<b>week {joined(weekWords(w))}</b> in {markets.map(marketName).join(', ').replace(/, ([^,]*)$/, ' and $1')}</span>)}. </> : <b>No market has a week that is new enough, so these rules move no bid. </b>}{refused.length > 0 && <><b>{refused.map((k) => marketName(k.marketplace)).join(', ')} {refused.length === 1 ? 'is' : 'are'} left out:</b> no full week that is new enough, so no bid moves there. </>}{stripOf && stripOf.measured > 0 && <>To choose a good limit: of your {int(stripOf.enabledKeywords)} keywords{codes.length === 1 ? ` in ${land}` : ''}, <b>{int(stripOf.measured)} have a share</b>. The middle one is <b>{pct(stripOf.medianPct, 2)}</b>, and <b>{int(stripOf.underOnePct)} are under 1%</b>.</>}</span><Button size="sm" variant="link" onClick={() => openWin('about')}>About these numbers</Button></div>
  const newRules = [{ label: 'Rule about our share', note: 'Bid more where buyers do not see us, less where we lead', href: makerHref('sov', { market: ruleMarket }) }, { label: 'Rule about searches', note: 'Bid more when more people search for a word', href: makerHref('keyword-tracker', { market: ruleMarket }) }]

  return (
    <AdsPage title={TITLE} subtitle={SUB} where={WHERE} actions={<>{amazon && codes.length > 1 && view !== 'rules' && <SegmentedControl size="sm" ariaLabel="Every market has its own words: which one?" value={market} onChange={(m) => { clearActs(); setWords(''); put({ [LAND]: m === codes[0] ? null : m, list: null, week: null, q: null, ...SHUT }) }} options={codes.map((m) => ({ value: m, label: marketName(m) }))} />}<Button size="sm" asChild><AdsLink href="/marketing/ads/changelog?what=bid"><History size={13} aria-hidden /> Change log</AdsLink></Button></>}>
      {onlyEbay ? <EmptyState icon={<Radar size={26} aria-hidden />} title="eBay tells nobody how often you are seen" description="eBay has no report about searches in the market and no number for your share or your place. So Nexus shows nothing here, and guesses nothing. These pages work for eBay:" action={<div className="ads-row"><Button asChild><AdsLink href="/marketing/ads/rules-automation/keyword-harvest?chs=ebay">Searches that sold on eBay</AdsLink></Button><Button asChild><AdsLink href="/marketing/ads/rules-automation/bid?chs=ebay&view=keywords">Your eBay keywords</AdsLink></Button><Button onClick={() => where.set({ channels: ['amazon'], places: null })}>Show Amazon</Button></div>} /> : <>
        <Tiles minTileWidth={tileWidth(tiles)} metrics={tiles} />
        {mayAds && !noAccount && <Banner tone="info" icon={<Eye size={18} aria-hidden />} title="You can see ads here, not change them">To set a bid, to watch a word or to answer a rule, you need the permission “Manage campaigns”. The owner of the business gives it.</Banner>}
        {!noAccount && block && view !== 'rules' && <Banner tone="info" title={`Nexus may only read Amazon ${land}`} action={<Button size="sm" asChild><AdsLink href={ACCOUNTS}>Open {land}…</AdsLink></Button>}>You see everything here. Nexus cannot set a bid there until you open it.</Banner>}
        {banners}
        {filter.state === 'failed' && <NotRead what="The lists of the filters" onRetry={filter.retry}>You can work without them.</NotRead>}
        {!noAccount && (view === 'rules' ? <>{rulesSay}{d.numbers.error && !numbers && <NotRead what="The numbers above the rules" onRetry={() => void d.numbers.load()}>Your rules run on as before. {d.numbers.error}</NotRead>}{others > 0 && markets && <div className="ads-b-line"><span><b>{plural(others, 'rule')}</b> {others === 1 ? 'works' : 'work'} only in other markets</span><Button size="sm" variant="link" onClick={() => where.set({ markets: null, places: null })}>Show all markets</Button></div>}</> : weekLine)}
        {view === 'rules' ? <>
          <ShowChips unread={!!rulesRead.error && !rules} options={([['', 'All rules'], ['on', 'On'], ['ASK', MODE_WORD.ASK], ['AUTO', MODE_WORD.AUTO], ['WATCH', MODE_WORD.WATCH], ['OFF', MODE_WORD.OFF], ['did', 'Changed something, 7 days'], ['held', 'Held back'], ['arch', 'Archived']] as Array<[RuleShow, string]>).map(([value, w]) => ({ value, word: w, n: rules ? all.filter((r) => ruleFits(r, value)).length : null }))} value={rShow} onChange={(s) => put({ show: s || null })} right={<span className="ads-row"><span className="ads-sub">A rule is archived, never deleted.</span>{pill}</span>} />
          {!opened && saidLine}
          <RulesList page={page} room={ROOM} brainMenu={() => []} lines={noAccount || (rulesRead.error && !rules) ? [] : lines} unread={noAccount || (!!rulesRead.error && !rules)} brain={null} total={rShow === 'arch' ? archived : rShow ? lines?.length ?? 0 : plain.length} archivedCount={archived} viewSwitch={viewSwitch} filter={filter} modes={[]} shows={[]} archived={rShow === 'arch'} q={words}
            put={(n) => { if ('q' in n) setWords(n.q ?? ''); else if ('archived' in n) put({ show: n.archived ? 'arch' : null }); else if (n.show !== undefined) put({ show: n.show }) }} clearAll={clearAll} draft={draft} setDraft={setDraft} tasks={tasks} held={mayRules} newHeld={mayRules ?? pageBlock} newHref={newRules} open={(id, tab) => open({ rule: id, tab: tab ?? null })} order={rulesOrder} chips={{ filters: [dims.product], more: [dims.portfolio, dims.campaign, dims.adGroup] }}
            nothing={noAccount ? connect : rulesRead.error && !rules ? <NotRead what="The rules" onRetry={() => void rulesRead.load()}>Your rules run on as before. {rulesRead.error}</NotRead> : rules && rShow && !lines?.length ? <EmptyState title={rShow === 'arch' ? 'No rule is archived' : 'No rule is in this list'} description={rShow === 'arch' ? 'A rule that you archive stands here, and you can bring it back.' : 'When there is one, it stands here.'} action={<Button size="sm" onClick={() => put({ show: null })}>Show all rules</Button>} /> : rules && !plain.length && !filter.active && rShow !== 'arch' ? <EmptyState icon={<Radar size={26} aria-hidden />} title="No rules about your share yet" description="A rule looks at each new report and asks you." action={mayRules ? undefined : <Button variant="primary" asChild><AdsLink href={newRules[0]!.href}>New rule</AdsLink></Button>} /> : undefined} />
        </> : <RankList key={`${view}${market}`} market={isMarket} week={shown} rows={failed || noAccount ? [] : rows} counts={noAccount ? null : counts} show={show} onShow={goShow} viewSwitch={viewSwitch} filters={[listDim, one('product')]} more={[one('portfolio'), one('campaign')]} q={words} onQ={setWords} clearAll={clearAll} t={t} opens={opens} order={order} list={list} held={mayAds} bidHeld={bidHeld} adDays={adDays} onAdDays={(n) => put({ ads: n === '30' ? null : n })} older={isMarket ? <OlderViews onOpen={(s) => router.replace(`?${s}`, { scroll: false })} /> : undefined} unread={failed || noAccount} news={news}
          nothing={noAccount ? connect : failed ? <NotRead what="The searches" onRetry={() => void d.load()}>This does not mean that nobody sees you. {d.error}</NotRead> : empty} />}
      </>}

      {wordId && on && <TermWindow r={row} loading={!d.rows && !d.error} onRetry={() => (filter.active || week ? filter.clear({ week: null }) : void d.load())} asked={asked} week={shown} tab={wordTabOf(q.get('tab'))} onTab={(n) => put({ tab: n === 'overview' ? null : n })} nav={row ? nav(order.current, wordId, 'word', isMarket ? 'search' : 'keyword') : undefined} t={t} opens={opens} list={list} held={mayAds} bidHeld={bidHeld} me={user?.id ?? null} onClose={close} returnFocusTo={cell(wordId, 'q')} />}
      {ruleId && !making && on && (rule ? <RankRuleWindow key={rule.id} news={saidLine || undefined} numbers={numbers} onFile={() => openWin('places')} rule={rule} tab={ruleTabOf(q.get('tab')) ?? (rule.waiting && saved?.id !== rule.id ? 'waiting' : 'what')} onTab={(n) => put({ tab: n })} nav={nav(rulesOrder.current, ruleId, 'rule', 'rule')} market={ruleMarket} w={wait} tasks={tasks} own={own} page={page} held={heldFor(rule)} decideHeld={decideHeldFor(rule)} onChanged={() => void afterRules()} onClose={close} returnFocusTo={cell(ruleId, 'rule')} saved={saved?.id === rule.id ? saved.kind : null} onSavedSeen={() => setSaved(null)} />
        : <RuleDetailPending loading={view === 'rules' && !rules && !rulesRead.error} error={view !== 'rules' ? null : rules ? 'This rule is not in this list: it works in another market, your filters leave it out, or it is gone. Look in “Archived” too.' : rulesRead.error} onRetry={() => { if (rules) { filter.clear({}); where.set({ markets: null, places: null }) } else void rulesRead.load() }} onClose={close} returnFocusTo={cell(ruleId, 'rule')} />)}
      {asksAt !== null && on && <AskWindow page={page} calls={bidAsks} title={(n) => (n === 1 ? '1 bid change waits for you' : `${n} bid changes wait for you`)} subtitle="Take a tick away where you do not agree, or write your own number. A no changes nothing at the shop." news={saidLine || undefined} rules={plain} w={wait} tab={asksAt} onTab={(n) => put({ asks: n === 'all' ? '1' : n })} held={mayDecide} onAuto={(r) => void tasks.askModes({ [r.id]: 'AUTO' })} onChanged={() => void afterRules()} onClose={close} />}
      {win === 'about' && on && <AboutWindow d={about.a} error={about.error} again={about.again} market={market} onFile={() => put({ win: 'places' })} onClose={close} />}
      {win === 'places' && on && <PlacesFile markets={readMarkets} held={mayAds} onClose={close} />}
      {win === 'lists' && on && <ListsWindow key={market} market={market} lists={lists} error={d.weeks.error} rows={d.rows ?? []} first={first} held={mayAds} again={d.load} onClose={() => { setFirst([]); close() }} />}
      {bidOn && <BidWindow key={bidOn.id} r={bidOn} asked={asked} t={t} held={bidHeld} limitsHref={LIMITS} onClose={() => setBidOn(null)} />}
      {file && a && <FileWindow f={{ market: isMarket, rows: file, total: base?.length ?? 0, share: a, list: isMarket ? null : list?.name ?? null, show: SHOW_WORD[show], brand, words, adDays, top: x?.top ?? null }} onClose={() => setFile(null)} />}
      {tasks.node}{own.node}
      {making && <OpenMaker slug="keyword-tracker" ruleId={q.get('ruleId')} initialMarket={market} />}
    </AdsPage>
  )
}
