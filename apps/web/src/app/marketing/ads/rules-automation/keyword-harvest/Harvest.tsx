'use client'

/**
 * Keyword harvest: a search that sold becomes a keyword of its own, with its own bid. Three views (the searches, the rules that do
 * it, the ad groups they come from), one look for all three. The address holds what is open (`address.ts`), so a link opens the
 * same thing for everybody.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter, useSearchParams } from '@/lib/workspaces/navigation'
import { Eye, History, Info, Sprout, Store, Undo2 } from 'lucide-react'
import { Banner, EmptyState, MetricStrip, Modal, ToastProvider } from '@/design-system/components'
import type { FilterDimension } from '@/design-system/patterns'
import { Button, Pill, Skeleton } from '@/design-system/primitives'
import { usePermission } from '@/lib/auth/AuthProvider'
import { useWorkspaceHref } from '@/lib/workspaces/useWorkspace'
import { AdsLink, AdsPage, marketName, useWhere } from '../../_frame'
import { tileWidth } from '../../_parts/fitWidth'
import { ShowChips } from '../../_parts/ShowChips'
import { NotRead, ReadingLines } from '../../_parts/states'
import { Wraps } from '../../_parts/Wraps'
import { nothingTitle } from '../../_shared/lostWords'
import { useWriteBlock, useWriteBlockOf } from '../../_shell/WriteBlocked'
import { useAdsMarketplace } from '../../_shell/MarketplaceContext'
import { OpenMaker, type SavedKind, useSavedRule } from '../_maker/OpenMaker'
import { makerHref } from '../_maker/kinds'
import { AskWindow } from '../_rules/AskWindow'
import { lineOf, RulesList } from '../_rules/RulesList'
import { useRuleTasks, type Said } from '../_rules/useRuleTasks'
import type { Waiting } from '../_rules/useWaiting'
import type { ModeDraft } from '../_rules/ruleChanges'
import { useScopeFilter } from '../_shared/scopeFilter/useScopeFilter'
import { emitAdsChange, useAdsSync } from '../_shared/adsBus'
import { inMarkets } from '../_rules/ruleLines'
import { whereAsked } from '../../_parts/whereAsked'
import { dayWords, relWords } from '../bid/_shared/format'
import { scopeDims } from '../bid/_shared/scopeDims'
import { isBrain, MODE_WORD, type BidRuleRow } from '../bid/rules/bidRulesModel'
import { BRAIN_ID } from '../bid/rules/bidRulesModel'
import { modernAddress, ruleShowOf, ruleTabOf, showOf, sourceShowOf, sourceTabOf, termTabOf, viewOf, type RuleShow } from './address'
import { askerId, askLines, harvestAsks } from './harvestAsks'
import { HarvestTo, type Start } from './harvest-to/HarvestTo'
import { harvestPage, isRule } from './rules/harvestPage'
import { retidyHarvestModes } from './rules/harvestRuleChanges'
import { BrainWindow, HarvestRuleWindow } from './rules/RuleWindow'
import { readHarvestRules, pauseSources, resumeSources } from './_shared/harvestApi'
import type { HarvestRulesAnswer } from './_shared/types'
import { NewsLine } from './searches/parts'
import { ACCOUNTS, cash, countsOf, fits, plural, searches, stateOf, type Row, type Show } from './searches/searchModel'
import { ROOM, SearchesList, type Opens } from './searches/SearchesList'
import { SearchWindow } from './searches/SearchWindow'
import { useNumbers } from './searches/useNumbers'
import { useSearches } from './searches/useSearches'
import { useSearchTasks } from './searches/useSearchTasks'
import { BackWindow, LowerBid, SourceOn, YesWindow } from './searches/windows'
import { SourcesList, type SourceActs } from './sources/SourcesList'
import { SOURCE_SHOW } from './sources/sourcesModel'
import { useSources, type Source } from './sources/useSources'
import { AssignWindow, DetachWindow, SourceWindow, type Told } from './sources/windows'
import '../_rules/rules.css'
import './harvest.css'

const TITLE = 'Keyword harvest', SUB = 'A search sold? Make it a keyword of its own, with its own bid.'
const VIEWS = [{ value: 'searches', label: 'Searches' }, { value: 'rules', label: 'Rules' }, { value: 'sources', label: 'Sources' }], WHERE = { only: ['amazon', 'ebay'] } as const
const OPEN = ['term', 'rule', 'asks', 'source'] as const
/** One window over the page: the ones that hold ticked rows live here, not in the address. */
type Win = { kind: 'to'; rows: Row[]; start: Start } | { kind: 'back' | 'yes'; rows: Row[] } | { kind: 'lower' | 'on'; row: Row } | { kind: 'assign' | 'detach'; sources: Source[] }

export function Harvest() {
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

  // ── where ──
  const asked = useMemo(() => whereAsked('amazon', where), [where]), { on: amazon, markets } = asked, onlyEbay = !amazon && whereAsked('ebay', where).on
  const market = markets?.length === 1 ? markets[0]! : 'all', several = markets && markets.length !== 1 ? markets : null, filter = useScopeFilter(market), { readMarkets, ready: accounts, error: accountsUnread } = useAdsMarketplace(), noAccount = accounts && !accountsUnread && !readMarkets.length
  const codes = useMemo(() => (market !== 'all' ? [market] : several ?? readMarkets), [market, several, readMarkets]), ask = market !== 'all' ? market : several ? several.join(',') : 'all'

  // ── who may do what ──
  const seesMoney = usePermission('financials.adspend.view'), canCampaigns = usePermission('ads.campaigns.manage'), canAutomation = usePermission('ads.automation.manage'), blocks = useWriteBlockOf(), pageBlock = useWriteBlock([market]), blockOf = useCallback((m: string) => blocks([m]), [blocks])
  const mayAds = canCampaigns ? null : 'You can see ads here, not change them', mayRules = canAutomation ? null : 'Needs the permission to change ads automation', heldFor = (r: BidRuleRow) => mayRules ?? (r.market ? blockOf(r.market) : pageBlock)

  // ── what the address holds ──
  const shut = codes.length > 0 && codes.every((m) => blockOf(m)), home: Show = shut ? 'read' : 'todo', view = viewOf(q.get('view')), show = q.get('show') ? showOf(q.get('show')) : home, rShow = ruleShowOf(q.get('show')), sShow = sourceShowOf(q.get('show')), termId = q.get('term'), ruleId = q.get('rule'), sourceId = q.get('source'), asksAt = q.get('asks'), by = q.get('by')?.split(',') ?? [], kind = q.get('kind')?.split(',') ?? [], making = q.get('builder') === 'new' || !!q.get('ruleId')
  const [words, setWords] = useState(() => q.get('q') ?? '')
  useEffect(() => { const t = window.setTimeout(() => { if ((new URLSearchParams(window.location.search).get('q') ?? '') !== words) put({ q: words || null }) }, 300); return () => window.clearTimeout(t) }, [words, put])

  // ── the reads ──
  const [win, setWin] = useState<Win | null>(null), open = asksAt !== null || !!termId || !!ruleId || !!sourceId || !!win || making
  const s = useSearches({ on: amazon && !noAccount, market: ask, filter, show, blockOf, paused: open }), stamp = `${ask}|${s.answer?.freshness.dataDay ?? ''}`, numbers = useNumbers(stamp), one = useNumbers(stamp, true)
  const [rulesRead, setRules] = useState<{ key: string; a: HarvestRulesAnswer } | null>(null), [rulesError, setRulesError] = useState<string | null>(null), rulesTicket = useRef(0)
  const loadRules = useCallback(async () => { if (!amazon || noAccount) return null; const mine = ++rulesTicket.current; try { const a = await readHarvestRules(market === 'all' ? null : market); if (mine !== rulesTicket.current) return null; setRules({ key: market, a }); setRulesError(null); return a } catch (e) { if (mine === rulesTicket.current) setRulesError((e as Error).message); return null } }, [amazon, noAccount, market])
  useEffect(() => { void loadRules() }, [loadRules])
  useAdsSync(['ads.rule.changed', 'ads.suggestion.changed'], () => { void loadRules() }, false)
  const reachesFilter = useCallback((r: BidRuleRow) => !filter.reach || isBrain(r) || r.scope.all || r.scope.campaigns.some((c) => filter.reach!.campaigns.has(c.id)), [filter.reach])
  const rules = useMemo(() => (rulesRead?.key === market && !filter.pending ? rulesRead.a.rules.filter((r) => inMarkets(r, several) && reachesFilter(r)) : null), [rulesRead, market, several, filter.pending, reachesFilter])
  const all = useMemo(() => rules ?? [], [rules]), byId = useMemo(() => new Map(all.map((r) => [r.id, r])), [all]), plain = useMemo(() => all.filter(isRule), [all]), brain = all.find(isBrain) ?? null, ruleName = useCallback((id: string) => rulesRead?.a.rules.find((r) => r.id === id)?.name ?? null, [rulesRead])
  const others = (rulesRead?.key === market ? rulesRead.a.totals.otherMarkets ?? 0 : 0) + (several && rulesRead ? rulesRead.a.rules.filter((r) => isRule(r) && !inMarkets(r, several)).length : 0)

  // ── the searches ──
  const loadAll = useCallback(async () => { await Promise.all([s.load(), loadRules()]) }, [s.load, loadRules]) // eslint-disable-line react-hooks/exhaustive-deps
  const t = useSearchTasks({ after: loadAll, onLook: (rows) => setWin({ kind: 'to', rows, start: 'plan' }) }), clearActs = t.clear
  const searched = useMemo(() => s.rows && t.rowsOf(s.rows), [s.rows, t.rowsOf])
  const base = useMemo(() => searched?.filter((r) => (!by.length || by.includes(askerId(r) === 'you' && !r.c.waiting ? 'nobody' : askerId(r))) && (!kind.length || kind.includes(r.c.kind === 'asin' ? 'page' : 'search'))) ?? null, [searched, by.join(), kind.join()]) // eslint-disable-line react-hooks/exhaustive-deps
  // What was just changed stays where it stood, until another list is opened.
  const rows = useMemo(() => { if (!base) return null; const m = new Map(base.map((r) => [r.id, r])); for (const a of Object.values(t.acts)) m.set(a.row.id, a.row); return [...m.values()].filter((r) => fits(r, show)) }, [base, t.acts, show]), counts = useMemo(() => (base ? countsOf(base, s.answer?.totals ?? null, s.more) : null), [base, s.answer, s.more])
  const waiting = useMemo(() => (searched ?? []).filter((r) => r.group === 'waiting' || r.group === 'stale'), [searched]), stale = waiting.filter((r) => r.group === 'stale').length
  const lines = useMemo(() => (searched ? askLines(searched, mayAds) : null), [searched, mayAds]), wait: Waiting = { lines, error: s.error && !searched ? s.error : null, cut: s.answer?.cut ? 'Only the first 5,000 searches were read: a question of a later one may be missing.' : null, again: () => void s.load() }

  // ── the sources ──
  const src = useSources({ on: amazon && !noAccount && (view === 'sources' || !!sourceId), markets: codes, lost: accountsUnread, blockOf, filter }), [told, setTold] = useState<(Told & { busy?: boolean }) | null>(null), [turning, setTurning] = useState<ReadonlySet<string>>(new Set())
  const byRule: FilterDimension = { key: 'by', label: 'Rule', kind: 'multiselect', value: by, onChange: (v: string[]) => put({ by: v.join(',') || null }), options: plain.map((r) => ({ value: r.id, label: r.name })) }, sourceRows = by.length ? src.rows?.filter((r) => r.s.rules.some((x) => by.includes(x.id))) ?? null : src.rows
  const turn = useCallback(async (list: Source[], on: boolean) => {
    const ids = list.map((x) => x.id), flip = async (way: boolean): Promise<Told> => { const o = way ? await resumeSources(ids) : await pauseSources(ids); return o.ok ? { good: `Harvest is ${way ? 'on' : 'off'} in ${plural(ids.length, 'ad group')}`, say: way ? 'Rules and the Brain look there again at their next check.' : 'No rule, no person and no Brain takes a search from there. Keywords that were made stay.', bad: [] } : { good: '', bad: [o.words] } }
    setTold(null); setTurning(new Set(ids))
    const out = await flip(on)
    setTold({ ...out, ...(out.good ? { back: () => flip(!on) } : {}) }); emitAdsChange('ads.rule.changed'); await src.load(); setTurning(new Set())
  }, [src.load]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── windows: each adds one step to the history, so Back closes it ──
  const pushed = useRef(false), opened = termId ?? ruleId ?? asksAt ?? sourceId, none = { term: null, rule: null, asks: null, source: null, tab: null }
  useEffect(() => { if (!opened) pushed.current = false }, [opened])
  const show1 = useCallback((next: Record<string, string | null>) => { const at = new URLSearchParams(window.location.search), first = !OPEN.some((x) => at.has(x)); if (first) pushed.current = true; put({ term: null, rule: null, asks: null, source: null, tab: null, ...next }, first) }, [put])
  const close = useCallback(() => { if (pushed.current) { pushed.current = false; router.back() } else put({ term: null, rule: null, asks: null, source: null, tab: null }) }, [put, router])
  const goView = (v: string, more: Record<string, string | null> = {}) => { setWords(''); clearActs(); setTold(null); put({ view: v === 'searches' ? null : v, show: null, q: null, by: null, kind: null, ...none, ...more }) }
  const goShow = (v: Show) => { clearActs(); put({ view: null, show: v === home ? null : v, ...none }) }
  const clearAll = useCallback(() => { setWords(''); filter.clear({ q: null, by: null, kind: null }) }, [filter])
  const termsOrder = useRef<() => string[]>(() => []), rulesOrder = useRef<() => string[]>(() => []), sourcesOrder = useRef<() => string[]>(() => [])
  const nav = (order: () => string[], current: string, key: string, noun: string) => { const ids = order(); return { ids: ids.includes(current) ? ids : [current], current, onGo: (id: string) => put({ [key]: id }), noun } }, cell = (id: string | null, col: string) => () => (id ? document.querySelector<HTMLElement>(`.ag-row[row-id="${CSS.escape(id)}"] [col-id="${col}"]`) : null)
  const inBusiness = useWorkspaceHref()
  const backOf = (ids: string[]): boolean => { const mine = searched?.filter((r) => r.c.lastHarvest && ids.includes(r.c.lastHarvest.harvestId)) ?? []; if (mine.length !== ids.length) return false; setWin({ kind: 'back', rows: mine }); return true }
  const opens: Opens = { row: (id, tab) => show1({ term: id, tab: tab ?? null }), to: (list, start) => setWin({ kind: 'to', rows: list, start: start ?? 'plan' }), back: (list) => setWin({ kind: 'back', rows: list }), lower: (row) => setWin({ kind: 'lower', row }), look: (list) => setWin({ kind: 'yes', rows: list }), source: (row) => setWin({ kind: 'on', row }), accounts: () => { window.open(inBusiness(ACCOUNTS), '_blank', 'noopener') } }

  // ── the rules: drafts, saves, the maker ──
  const [draft, setDraft] = useState<ModeDraft>({}), [said, setSaid] = useState<Said | null>(null), [backing, setBacking] = useState(false), [saved, setSaved] = useState<{ id: string; kind: SavedKind } | null>(null)
  useSavedRule(useCallback((id: string, k: SavedKind) => setSaved({ id, kind: k }), []))
  const afterRules = useCallback(async () => { const a = await loadRules(); if (a) setDraft((d) => retidyHarvestModes(d, new Map(a.rules.map((r) => [r.id, r])))) }, [loadRules])
  const tasks = useRuleTasks({ page: harvestPage, byId, freshRules: loadRules, after: afterRules, onSaid: setSaid, clearDraft: useCallback((ids: string[]) => setDraft((d) => Object.fromEntries(Object.entries(d).filter(([id]) => !ids.includes(id)))), []) })
  const ruleFits = useCallback((r: BidRuleRow, x: RuleShow) => (x === 'arch' ? !!r.archived : !r.archived && (x === '' || (x === 'on' ? r.mode.set !== 'OFF' : x === 'did' ? harvestPage.changed(r).n > 0 : x === 'held' ? !!r.mode.heldBy : harvestPage.shown(r, {}).set === x))), [])
  const ruleLines = useMemo(() => (rules ? all.filter((r) => !isBrain(r) && ruleFits(r, rShow)).map((r) => lineOf(harvestPage, lines ? { ...r, waiting: lines.filter((l) => l.group === r.id).length } : r, draft, null, r.market ? blockOf(r.market) : null)) : null), [rules, all, rShow, draft, blockOf, ruleFits, lines]), rule = ruleId ? byId.get(ruleId) ?? null : null, archived = all.filter((r) => r.archived).length

  // ── the tiles ──
  // The keywords that rules made on each of the last 7 days, from the searches themselves.
  const perDay = useMemo(() => { const out = Array<number>(7).fill(0), now = Date.now(); for (const r of searched ?? []) { const h = r.c.lastHarvest, ago = h?.by.kind === 'RULE' ? Math.floor((now - Date.parse(h.at)) / 86_400_000) : 9; if (ago >= 0 && ago < 7) out[6 - ago]! += 1 } return out }, [searched])
  const reads = <Skeleton width={34} height={20} />, n = (v: number | null | undefined) => v ?? (s.error && !searched ? '–' : reads), unread = s.error && !searched ? 'Not read' : 'Reading…', harvested = base?.filter((r) => r.group === 'harvested') ?? null, state = (w: string) => harvested?.filter((r) => stateOf(r).word === w).length ?? 0
  const ready = base?.filter((r) => r.group === 'ready') ?? null, sums = new Map<string, number>()
  for (const r of ready ?? []) if (r.c.metrics.salesCents != null) sums.set(r.c.currency ?? r.c.market, (sums.get(r.c.currency ?? r.c.market) ?? 0) + r.c.metrics.salesCents)
  const sold = [...sums].map(([k]) => { const r = ready!.find((x) => (x.c.currency ?? x.c.market) === k)!; return cash(r.c, sums.get(k), true) }).join(' and '), asksOpen = () => show1({ asks: '1' }), days = s.answer?.freshness.windowDays ?? 60
  const press = (on: boolean, go: () => void, some: number | null) => (some ? { onClick: go, active: on } : {}), alone = plain.filter((r) => r.mode.acts === 'AUTO').length, modesSay = (['ASK', 'WATCH', 'OFF'] as const).flatMap((m) => { const c = plain.filter((r) => harvestPage.shown(r, {}).set === m).length; return c ? [`${c} ${{ ASK: c === 1 ? 'asks you' : 'ask you', WATCH: c === 1 ? 'watches' : 'watch', OFF: c === 1 ? 'is off' : 'are off' }[m]}`] : [] }).join(', ')
  const flip = (x: Show) => goShow(view === 'searches' && show === x ? home : x), pickRule = (x: RuleShow) => put({ show: rShow === x ? null : x }), made = plain.reduce((a, r) => a + harvestPage.changed(r).n, 0), heldN = plain.filter((r) => r.mode.heldBy).length, rn = (v: number) => (rules ? v : rulesError ? '–' : reads), rNone = rulesError ? 'Not read' : 'Reading…', srcN = (k: keyof typeof SOURCE_SHOW) => sourceRows?.filter(SOURCE_SHOW[k].fits).length ?? null, sn = (v: number | null) => v ?? (src.error ? '–' : reads)
  const waitTile = { label: 'Waiting for you', value: n(counts?.waiting), accent: 'var(--nds-warning)', hint: !counts ? unread : `${counts.waiting || stale ? 'Look and say yes or no' : 'Nothing waits now'}${stale ? `. ${stale} more ${stale === 1 ? 'is' : 'are'} out of date` : ''}`, ...press(false, asksOpen, (counts?.waiting ?? 0) + stale) }
  const shutOff = sourceRows?.filter((r) => !r.s.rules.length && r.block).length ?? 0
  const tiles = noAccount ? ['Waiting for you', 'Ready to harvest', 'Harvested', 'Worse than before'].map((label) => ({ label, value: '–', hint: 'No account yet' })) : view === 'rules' ? [waitTile,
    { label: 'Rules that work alone', value: rules ? `${alone} of ${plain.length}` : rn(0), accent: 'var(--nds-success)', hint: rules ? modesSay || 'No rule yet' : rNone, ...press(rShow === 'AUTO', () => pickRule('AUTO'), alone) }, { label: 'Keywords made by rules, 7 days', value: rn(made), accent: 'var(--nds-primary)', hint: !rules ? rNone : made ? 'Every one can be taken back' : 'No rule made one', trend: made ? { values: perDay, label: 'Keywords made by rules, by day' } : undefined, ...press(rShow === 'did', () => pickRule('did'), made) }, { label: 'Held back', value: rn(heldN), accent: 'var(--nds-danger)', hint: !rules ? rNone : heldN ? 'Something holds the whole rule' : 'Nothing holds a rule', ...press(rShow === 'held', () => pickRule('held'), heldN) },
  ] : view === 'sources' ? ([['with', 'With a rule', 'success', 'A rule looks at them'], ['without', 'Without a rule', 'warning', shutOff ? `${shutOff} more: Nexus may not change them` : 'Nobody asks you about these'], ['sold', `Ad groups that sell, ${src.days} days`, 'primary', `${(sourceRows?.reduce((a, r) => a + r.s.sellingTerms, 0) ?? 0).toLocaleString('en-GB')} of ${plural(sourceRows?.reduce((a, r) => a + r.s.terms, 0) ?? 0, 'search', 'searches')} sold there`], ['off', 'Harvest is off', 'text-3', 'You switched it off there']] as const).map(([k, label, tone, hint]) => ({ label, value: sn(srcN(k)), accent: `var(--nds-${tone})`, hint: src.rows ? hint : src.error ? 'Not read' : 'Reading…', ...press(sShow === k, () => put({ show: sShow === k ? null : k }), srcN(k)) }))
    : [waitTile, { label: 'Ready to harvest', value: n(counts?.ready), accent: 'var(--nds-success)', hint: counts ? (counts.ready ? `They sold ${sold || 'some'} in ${days} days` : 'Nothing is ready now') : unread, ...press(show === 'ready', () => flip('ready'), counts?.ready ?? 0) },
      { label: harvested?.some((r) => Date.parse(r.c.lastHarvest?.at ?? '') < Date.now() - days * 86_400_000) ? 'Harvested' : `Harvested, ${days} days`, value: n(counts?.harvested), accent: 'var(--nds-primary)', hint: counts ? (counts.harvested ? `${state('Better')} ${state('Better') === 1 ? 'does' : 'do'} better, ${state('Too early')} too early to say` : 'Nothing yet') : unread, ...press(show === 'harvested', () => flip('harvested'), counts?.harvested ?? 0) }, { label: 'Worse than before', value: n(counts?.worse), accent: 'var(--nds-danger)', hint: counts ? (counts.worse ? 'Take back, or lower the bid' : 'None does worse') : unread, ...press(show === 'worse', () => flip('worse'), counts?.worse ?? 0) }]

  const viewSwitch = { views: VIEWS, view, onView: (v: string) => goView(v) }, dims = scopeDims(filter)
  const more: FilterDimension[] = [{ key: 'by', label: 'Asked by', kind: 'multiselect', value: by, onChange: (v: string[]) => put({ by: v.join(',') || null }), options: [{ value: 'brain', label: 'The Brain' }, ...plain.map((r) => ({ value: r.id, label: r.name })), { value: 'nobody', label: 'Nobody' }] }, { key: 'kind', label: 'Kind', kind: 'multiselect', value: kind, onChange: (v: string[]) => put({ kind: v.join(',') || null }), options: [{ value: 'search', label: 'A search' }, { value: 'page', label: 'A product page' }] }]
  const saidLine = said && <div className="ads-h-news"><Banner tone={said.tone} title={<Wraps>{said.words}</Wraps>} onDismiss={() => setSaid(null)} action={said.back && <Button size="sm" heldReason={backing ? 'Taking back…' : null} onClick={() => void (async () => { setBacking(true); const r = await said.back!(); setBacking(false); setSaid(r) })()}><Undo2 size={13} aria-hidden /> Take back</Button>}>{said.back ? 'It counts from the next check.' : undefined}</Banner></div>
  const ruleNews = saidLine || t.news ? <>{saidLine}<NewsLine t={t} /></> : undefined
  const toldLine = told && <div className="ads-h-news"><Banner tone={told.bad.length ? 'warning' : 'success'} title={<Wraps>{told.good || nothingTitle(told.bad)}</Wraps>} onDismiss={() => setTold(null)} action={told.back && <Button size="sm" heldReason={told.busy ? 'One moment…' : null} onClick={() => void (async () => { setTold({ ...told, busy: true }); const r = await told.back!(); setTold({ ...r, back: undefined }); emitAdsChange('ads.rule.changed'); await src.load() })()}><Undo2 size={13} aria-hidden /> Take back</Button>}>{told.say}{told.bad.map((x) => <span key={x} className="no">{x}</span>)}</Banner></div>
  const fresh = s.error && searched ? { tone: 'danger' as const, word: 'Not updating' } : s.reading ? { tone: 'info' as const, word: 'Reading…' } : s.at ? { tone: 'success' as const, word: `Checked ${relWords(new Date(s.at).toISOString())}` } : null
  const freshPill = fresh && <span title={fresh.tone === 'danger' ? `The last try failed. You see the numbers of ${s.at ? relWords(new Date(s.at).toISOString()) : 'before'}.` : undefined}><Pill tone={fresh.tone} dot size="sm">{fresh.word}</Pill></span>
  const acts: SourceActs = { open: (id) => show1({ source: id }), assign: (list) => setWin({ kind: 'assign', sources: list }), detach: (list) => setWin({ kind: 'detach', sources: list }), turn: (list, on) => void turn(list, on), busy: turning }
  const term = termId ? searched?.find((r) => r.id === termId) ?? t.acts[termId]?.row ?? null : null, source = sourceId ? src.rows?.find((r) => r.id === sourceId) ?? null : null, failed = !!s.error && !searched, tab = ruleTabOf(q.get('tab')), others_ = others > 0 && view === 'rules' && markets
  const empty = !searched ? undefined : !base?.length && !filter.active && show === 'todo' ? <EmptyState icon={<Sprout size={26} aria-hidden />} title="Nothing to harvest today" description="A search shows up here when it sold often enough and has no keyword of its own. Nexus looks again with the next numbers of Amazon." action={<div className="ads-row"><Button variant="primary" asChild><AdsLink href={makerHref('keyword-harvesting', { market })}>Make a rule for me</AdsLink></Button><Button onClick={() => goView('sources')}>See where Nexus looks</Button></div>} /> : show !== 'todo' && counts && !counts[show] ? <EmptyState title={EMPTY[show]} description="When there is one, it stands here." action={<Button size="sm" onClick={() => goShow('todo')}>Show what is to do</Button>} /> : undefined

  return (
    <AdsPage title={TITLE} subtitle={SUB} where={WHERE} actions={<Button size="sm" asChild><AdsLink href="/marketing/ads/changelog?what=new,block"><History size={13} aria-hidden /> Change log</AdsLink></Button>}>
      {onlyEbay ? <EmptyState icon={<Store size={26} aria-hidden />} title="eBay is planned here" description="Nexus cannot list the searches of eBay on this page yet, and no rule harvests there. The keywords of your eBay campaigns stand in their own list." action={<div className="ads-row"><Button variant="primary" onClick={() => where.set({ channels: ['amazon'], places: null })}>Show Amazon</Button><Button asChild><AdsLink href="/marketing/ads/campaigns?chs=ebay">Open the eBay campaigns</AdsLink></Button></div>} /> : <>
        <MetricStrip minTileWidth={tileWidth(tiles)} metrics={tiles} />
        {mayAds && !noAccount && <Banner tone="info" icon={<Eye size={18} aria-hidden />} title="You can see ads here, not change them">To say yes, harvest, block or set a bid, you need the permission “Manage campaigns”.{!seesMoney && ' Money is hidden: that is the permission “See ad spend”.'} The owner of the business gives them.</Banner>}
        {!noAccount && view !== 'rules' && <div className="ads-dataline"><Info size={14} aria-hidden /><span className="say">Searches of {days} days{s.answer?.freshness.dataDay ? <>, <b>until {dayWords(s.answer.freshness.dataDay)}</b></> : ''}. Amazon sends late sales some days later.{where.has('ebay') && ' eBay is not in this list yet.'}</span>{freshPill}</div>}
        {others_ && <div className="ads-b-line"><span><b>{plural(others, 'rule')}</b> {others === 1 ? 'works' : 'work'} only in other markets</span><Button size="sm" variant="link" onClick={() => where.set({ markets: null, places: null })}>Show all markets</Button></div>}
        {shut && <Banner tone="info" title={`Nexus may only read Amazon ${codes.map(marketName).join(', ')}`} action={<Button size="sm" asChild><AdsLink href={ACCOUNTS}>{codes.length === 1 ? `Open ${marketName(codes[0]!)}…` : 'Open them…'}</AdsLink></Button>}>You see everything here. Nexus cannot harvest, block or pause there until you open it.</Banner>}
        {filter.state === 'failed' && <NotRead what="The lists of the filters" onRetry={filter.retry}>You can work without them.</NotRead>}
        {view === 'searches' ? <SearchesList rows={failed || noAccount ? [] : s.wait ? null : rows} counts={noAccount ? null : counts} show={show} onShow={goShow} pictures={s.answer?.pictures ?? {}} numbers={numbers} ruleName={ruleName} criteria={s.answer?.criteria ?? null} viewSwitch={viewSwitch} filter={filter} q={words} onQ={setWords} more={more} clearAll={clearAll} t={t} opens={opens} order={termsOrder} held={mayAds} unread={failed}
          news={!termId && !win && <NewsLine t={t} />} nothing={noAccount ? <EmptyState icon={<Store size={26} aria-hidden />} title="Connect your Amazon Ads account first" description="Nexus reads your searches from Amazon Ads. It takes about 2 minutes, and the first numbers come in a few hours." action={<Button variant="primary" asChild><AdsLink href={ACCOUNTS}>Connect Amazon Ads</AdsLink></Button>} /> : failed ? <NotRead what="The searches" onRetry={() => void s.load()}>This does not mean that there are none. {s.error}</NotRead> : empty} />
          : view === 'rules' ? <>
            <ShowChips unread={!!rulesError && !rules} options={([['', 'All rules'], ['on', 'On'], ['ASK', MODE_WORD.ASK], ['AUTO', MODE_WORD.AUTO], ['WATCH', MODE_WORD.WATCH], ['OFF', MODE_WORD.OFF], ['did', 'Changed something, 7 days'], ['held', 'Held back'], ['arch', 'Archived']] as Array<[RuleShow, string]>).map(([value, word]) => ({ value, word, n: rules ? all.filter((r) => !isBrain(r) && ruleFits(r, value)).length : null }))} value={rShow} onChange={(v) => put({ show: v || null })} right={<span className="ads-row"><span className="ads-sub">A rule is archived, never deleted.</span>{freshPill}</span>} />
            {!opened && saidLine}
            <RulesList page={harvestPage} room={ROOM} brainMenu={(r) => [{ id: 'h', label: 'History', onSelect: () => show1({ rule: r.id, tab: 'history' }) }]} lines={rulesError && !rules ? [] : ruleLines} unread={!!rulesError && !rules} brain={brain && !rShow ? lineOf(harvestPage, brain, {}, null, pageBlock) : null} total={rShow === 'arch' ? archived : rShow ? ruleLines?.length ?? 0 : plain.length} archivedCount={archived} viewSwitch={viewSwitch} filter={filter} modes={[]} shows={[]} archived={rShow === 'arch'} q={words}
              put={(x) => { if ('q' in x) setWords(x.q ?? ''); else if ('archived' in x) put({ show: x.archived ? 'arch' : null }); else if (x.show !== undefined) put({ show: x.show }) }} clearAll={clearAll} draft={draft} setDraft={setDraft} tasks={tasks} held={mayRules} newHeld={mayRules ?? pageBlock} newHref={makerHref('keyword-harvesting', { market })} open={(id, x) => show1({ rule: id, tab: x ?? null })} order={rulesOrder} chips={{ filters: [dims.product, dims.portfolio, dims.campaign, dims.adGroup], more: [] }}
              nothing={rulesError && !rules ? <NotRead what="The rules" onRetry={() => void loadRules()}>Your rules run on as before. {rulesError}</NotRead> : rules && rShow && !ruleLines?.length ? <EmptyState title={rShow === 'arch' ? 'No rule is archived' : 'No rule is in this list'} description={rShow === 'arch' ? 'A rule that you archive stands here, and you can bring it back.' : 'When there is one, it stands here.'} action={<Button size="sm" onClick={() => put({ show: null })}>Show all rules</Button>} /> : rules && !plain.length && !filter.active && rShow !== 'arch' ? <EmptyState icon={<Sprout size={26} aria-hidden />} title="No harvest rules yet" description="A rule looks for you and asks you, so you do not have to look." action={mayRules ? undefined : <Button variant="primary" asChild><AdsLink href={makerHref('keyword-harvesting', { market })}>New rule</AdsLink></Button>} /> : undefined} /></>
            : <SourcesList rows={noAccount || (src.error && !src.rows) ? [] : sourceRows} byRule={byRule} days={src.days} show={sShow} onShow={(v) => put({ show: v || null })} pictures={src.pictures} modeOf={(id) => { const r = byId.get(id); return r ? { OFF: 'is off', WATCH: 'only watches', ASK: 'asks you', AUTO: 'works alone' }[r.mode.acts] : null }} viewSwitch={viewSwitch} filter={filter} q={words} onQ={setWords} clearAll={clearAll} acts={acts} held={mayRules} order={sourcesOrder} unread={!!src.error && !src.rows} allSearches={(r) => { goView('searches'); filter.set('adGroup', [r.id]) }}
              news={!sourceId && <>{src.missing.length > 0 && <NotRead what={`The ad groups of ${src.missing.map(marketName).join(' and ')}`} onRetry={() => void src.load()}>The other markets stand here.</NotRead>}{toldLine}</>} nothing={src.error && !src.rows ? <NotRead what="The ad groups" onRetry={() => void src.load()}>{src.error}</NotRead> : undefined} />}
      </>}

      {termId && !noAccount && <SearchWindow line={term ? { id: term.id, r: t.acts[term.id]?.row ?? term, act: t.acts[term.id] ?? null, way: null, weeks: null, src: null } : null} loading={!searched && !s.error} onRetry={() => (filter.active ? clearAll() : void s.load())} tab={termTabOf(q.get('tab'))} onTab={(x) => put({ tab: x === 'overview' ? null : x })} nav={term ? nav(termsOrder.current, termId, 'term', 'search') : undefined} all={searched ?? []} numbers={one} criteria={s.answer?.criteria ?? null} ruleName={ruleName} dataDay={s.answer?.freshness.dataDay ?? null} t={t} opens={opens} onRule={(id) => show1({ view: 'rules', show: null, rule: id })} held={mayAds} onClose={close} returnFocusTo={cell(termId, 'term')} />}
      {ruleId && !making && (rule && isBrain(rule) ? <BrainWindow news={ruleNews} onBack={backOf} rule={rule} tab={q.get('tab') ?? 'what'} onTab={(x) => put({ tab: x })} nav={nav(rulesOrder.current, ruleId, 'rule', 'rule')} market={ask} w={wait} tasks={tasks} held={mayRules} decideHeld={mayAds} rows={searched ?? []} whole={false} onChanged={() => void loadAll()} onClose={close} returnFocusTo={cell(ruleId, 'rule')} />
        : rule ? <HarvestRuleWindow key={rule.id} news={ruleNews} onBack={backOf} rule={rule} tab={tab ?? (rule.waiting && saved?.id !== rule.id ? 'waiting' : 'what')} onTab={(x) => put({ tab: x })} nav={nav(rulesOrder.current, ruleId, 'rule', 'rule')} market={ask} w={wait} tasks={tasks} held={heldFor(rule)} decideHeld={mayAds} rows={searched ?? []} whole={!filter.active && !s.answer?.cut && (ask === 'all' || rule.market === ask)} onChanged={() => void loadAll()} onClose={close} returnFocusTo={cell(ruleId, 'rule')} saved={saved?.id === rule.id ? saved.kind : null} onSavedSeen={() => setSaved(null)} onBrain={() => show1({ rule: BRAIN_ID })} />
          : <Modal open size="md" initialFocus="dialog" onClose={close} title={!rules && !rulesError ? 'Rule' : 'This rule is not in this list'} footer={rules || rulesError ? <><span className="ads-grow" /><Button onClick={close}>Close</Button><Button variant="primary" onClick={() => { if (rulesError) { void loadRules(); return } clearAll(); where.set({ markets: null, places: null }) }}>{rulesError ? 'Try again' : 'Show all markets'}</Button></> : undefined}>{!rules && !rulesError ? <ReadingLines rows={4} label="the rule" /> : <EmptyState title={rulesError ? 'The rules could not be read' : 'Nexus cannot find it here'} description={rulesError ?? 'It works in another market, your filters leave it out, or it is gone. Look in all markets, and in “Archived”.'} />}</Modal>)}
      {asksAt !== null && <AskWindow page={harvestPage} calls={harvestAsks} title={() => { const x = waiting.length - stale; return `${searches(x)} ${x === 1 ? 'waits' : 'wait'} for you` }} note={`${lines && lines.length < waiting.length ? `${plural(waiting.length, 'search', 'searches')} in ${plural(lines.length, 'question')}. ` : ''}A question goes away when its rule does not find the search for 3 days.`} news={saidLine || undefined} rules={plain.map((r) => ({ ...r, waiting: lines?.filter((l) => l.group === r.id).length ?? 0 }))} w={wait} tab={asksAt} onTab={(x) => put({ asks: x === 'all' ? '1' : x })} held={mayAds} onAuto={(r) => void tasks.askModes({ [r.id]: 'AUTO' })} onChanged={() => void loadAll()} onClose={close} />}
      {sourceId && <SourceWindow r={source} loading={!src.rows && !src.error} tab={sourceTabOf(q.get('tab'))} onTab={(x) => put({ tab: x === 'searches' ? null : x })} nav={source ? nav(sourcesOrder.current, sourceId, 'source', 'ad group') : undefined} days={src.days} rules={byId} acts={acts} held={mayRules} t={t} onTo={(list) => opens.to(list, 'pick')} onLook={(list) => opens.to(list)} onTerm={(id) => show1({ view: null, show: null, term: id })} onRule={(id) => show1({ view: 'rules', show: null, rule: id })} onAll={(r) => { goView('searches'); filter.set('adGroup', [r.id]) }} news={<>{toldLine}<NewsLine t={t} /></>} onClose={close} returnFocusTo={cell(sourceId, 'adGroup')} />}

      {win?.kind === 'to' && <HarvestTo rows={win.rows} start={win.start} t={t} onClose={() => setWin(null)} onSent={(list, out) => void t.tell('harvest', list, out)} />}
      {win?.kind === 'back' && <BackWindow rows={win.rows} t={t} onClose={() => setWin(null)} />}
      {win?.kind === 'yes' && <YesWindow rows={win.rows} t={t} onClose={() => setWin(null)} />}
      {win?.kind === 'lower' && <LowerBid row={win.row} t={t} onClose={() => setWin(null)} />}
      {win?.kind === 'on' && <SourceOn row={win.row} onDone={(good) => { setTold({ good, bad: [] }); emitAdsChange('ads.rule.changed') }} onClose={() => setWin(null)} />}
      {win?.kind === 'assign' && <AssignWindow rows={win.sources} picks={src.rules} rules={byId} onDone={(x) => { setTold(x); emitAdsChange('ads.rule.changed'); void src.load() }} onClose={() => setWin(null)} />}
      {win?.kind === 'detach' && <DetachWindow rows={win.sources} picks={src.rules} onDone={(x) => { setTold(x); emitAdsChange('ads.rule.changed'); void src.load() }} onClose={() => setWin(null)} />}
      {tasks.node}{t.node}
      {making && <OpenMaker slug="keyword-harvesting" ruleId={q.get('ruleId')} initialMarket={market} />}
    </AdsPage>
  )
}
const EMPTY: Record<Show, string> = { todo: 'Nothing to do', waiting: 'Nothing waits for you', ready: 'Nothing is ready now', place: 'Every search has a place', harvested: 'Nothing is harvested yet', worse: 'No harvest does worse', stale: 'No question is out of date', notready: 'Nothing stands back', part: 'No harvest is half done', read: 'Nexus may change every market here', skipped: 'Nothing is skipped' }
