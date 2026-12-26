'use client'

/**
 * Negative targeting: money that is spent and never sells. Four views (what wastes, what is stopped and what that saved, single
 * words, and the rules that do it), one look for all four. The address holds what is open (`address.ts`), so a link opens the
 * same thing for everybody.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter, useSearchParams } from '@/lib/workspaces/navigation'
import { Ban, Eye, History, Info, ShieldCheck, Store, Undo2 } from 'lucide-react'
import { Banner, EmptyState, Modal, ToastProvider } from '@/design-system/components'
import { Tiles } from '../../_parts/money/Tiles'
import type { FilterDimension } from '@/design-system/patterns'
import { Button, Pill, Skeleton } from '@/design-system/primitives'
import { usePermission } from '@/lib/auth/AuthProvider'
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
import { retidyModes, type ModeDraft } from '../_rules/ruleChanges'
import { inMarkets } from '../_rules/ruleLines'
import { lineOf, RulesList } from '../_rules/RulesList'
import { useRuleTasks, type Said } from '../_rules/useRuleTasks'
import type { Waiting } from '../_rules/useWaiting'
import { useAdsSync } from '../_shared/adsBus'
import { useScopeFilter } from '../_shared/scopeFilter/useScopeFilter'
import { dayWords, relWords } from '../bid/_shared/format'
import { scopeDims } from '../bid/_shared/scopeDims'
import { BRAIN_ID, isBrain, MODE_WORD, type BidRuleRow } from '../bid/rules/bidRulesModel'
import { kindsOf, modernAddress, rowTabOf, ruleShowOf, ruleTabOf, safeTabOf, showOf, stopShowOf, stopTabOf, viewOf, wordShowOf, wordTabOf, type RuleShow, type View } from './address'
import { askerId, askLines, negativeAsks } from './negativeAsks'
import { negativePage } from './rules/negativePage'
import { HARVEST_ID, isNeg, rowOfRule, stopped7, type NegRow } from './rules/rules'
import { readNegRules } from './rules/rulesApi'
import { HARVEST_PAGE, NegativeRuleWindow, PRODUCT_SETTINGS, TopWindow } from './rules/RuleWindow'
import type { WasteRulesAnswer } from './rules/ruleTypes'
import { SafeWindow } from './SafeWindow'
import { News } from './tabs'
import { useDetail } from '../_searches/useDetail'
import { useNegatives } from './useNegatives'
import { EndWindow } from './waste/EndWindow'
import { FreeWindow } from './waste/FreeWindow'
import { ACCOUNTS, countsOf, fits, holdOf, kindOf, plural, stopHeld, wastedOf, type Row, type Show } from './waste/rows'
import { fitsStop, savedSum, stopCounts, STOP_WORD, type StoppedItem, type StopShow } from './waste/stopped'
import { StoppedList, type StopOpens } from './waste/StoppedList'
import { StoppedWindow } from './waste/StoppedWindow'
import { StopWindow } from './waste/StopWindow'
import { useWasteTasks, type Any, type WordItem } from './waste/useWasteTasks'
import { readProtected } from './waste/wasteApi'
import type { Where } from './waste/wasteTypes'
import { ROOM, WasteList, type Opens } from './waste/WasteList'
import { WasteWindow } from './waste/WasteWindow'
import { BlockWindow } from './words/BlockWindow'
import { fitsWord, wordCounts, WORD_SHOW, type WordShow } from './words/words'
import { WordsList, type WordOpens } from './words/WordsList'
import { WordWindow } from './words/WordWindow'
import '../_rules/rules.css'
import './negatives.css'

const TITLE = 'Negative targeting', SUB = 'Clicks that cost money and never sell. Stop them here.'
const VIEWS = [{ value: 'wasting', label: 'Wasting' }, { value: 'stopped', label: 'Stopped' }, { value: 'words', label: 'Words' }, { value: 'rules', label: 'Rules' }], WHERE = { only: ['amazon', 'ebay'] } as const
const OPEN = ['row', 'word', 'rule', 'asks', 'protected'] as const, SHUT: Record<string, string | null> = { row: null, word: null, rule: null, asks: null, protected: null, tab: null }
const MAKER = 'negative-targeting'
/** One window over the page: the ones that hold picked rows live here, not in the address. */
type Win = { kind: 'stop' | 'free'; rows: Row[] } | { kind: 'end'; rows: StoppedItem[] } | { kind: 'block'; words: WordItem[]; where?: Where }

export function Negatives() {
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
  const { on: amazon, markets } = useMemo(() => whereAsked('amazon', where), [where]), onlyEbay = !amazon && whereAsked('ebay', where).on
  const market = markets?.length === 1 ? markets[0]! : 'all', several = markets && markets.length !== 1 ? markets : null, filter = useScopeFilter(market), { readMarkets, ready: accounts, error: accountsUnread } = useAdsMarketplace(), noAccount = accounts && !accountsUnread && !readMarkets.length, on = amazon && !noAccount
  const codes = useMemo(() => (market !== 'all' ? [market] : several ?? readMarkets), [market, several, readMarkets])

  // ── who may do what ──
  const seesMoney = usePermission('financials.adspend.view'), canCampaigns = usePermission('ads.campaigns.manage'), canAutomation = usePermission('ads.automation.manage'), canBids = usePermission('ads.bids.edit'), canBudgets = usePermission('ads.budgets.edit'), blocks = useWriteBlockOf(), pageBlock = useWriteBlock([market]), blockOf = useCallback((m: string) => blocks([m]), [blocks])
  const mayAds = canCampaigns ? null : 'You can see ads here, not change them', mayRules = canAutomation ? null : 'Needs the permission to change ads automation', heldFor = (r: BidRuleRow) => mayRules ?? (r.market ? blockOf(r.market) : pageBlock)
  // Taking a protection away opens the word for every rule: the server asks for all of these.
  const mayFree = mayAds ?? (canAutomation && canBids && canBudgets && seesMoney ? null : 'To take a protection away you need the permissions for automation, bids, budgets and ad spend')

  // ── what the address holds ──
  const shut = codes.length > 0 && codes.every((m) => blockOf(m)), home: Show = shut ? 'read' : 'wasting', view = viewOf(q.get('view')), raw = q.get('show'), show = showOf(raw) ?? home, sShow = stopShowOf(raw) ?? 'all', wShow = wordShowOf(raw) ?? 'all', rShow = ruleShowOf(raw)
  const rowId = q.get('row'), wordId = q.get('word'), ruleId = q.get('rule'), asksAt = q.get('asks'), safeAt = q.get('protected') === '1', kinds = kindsOf(q.get('kind')), by = q.get('by')?.split(',').filter(Boolean) ?? [], making = q.get('builder') === 'new' || !!q.get('ruleId'), stoppedRow = !!rowId && (rowId.startsWith('neg:') || view === 'stopped')
  const [words, setWords] = useState(() => q.get('q') ?? ''), [first, setFirst] = useState('')
  useEffect(() => { const t = window.setTimeout(() => { if ((new URLSearchParams(window.location.search).get('q') ?? '') !== words) put({ q: words || null }) }, 300); return () => window.clearTimeout(t) }, [words, put])

  // ── the reads ──
  const [win, setWin] = useState<Win | null>(null), opened = rowId ?? wordId ?? ruleId ?? asksAt ?? (safeAt ? '1' : null), busyHere = !!opened || !!win || making
  const n = useNegatives({ on, market, several, filter, need: { all: show === 'all' && view === 'wasting', words: view === 'words' || !!wordId, stopped: view === 'stopped' || stoppedRow }, blockOf, paused: busyHere })
  const [rulesRead, setRules] = useState<{ key: string; a: WasteRulesAnswer } | null>(null), [rulesError, setRulesError] = useState<string | null>(null), rulesTicket = useRef(0)
  const loadRules = useCallback(async () => { if (!on) return null; const mine = ++rulesTicket.current; try { const a = await readNegRules(market === 'all' ? null : market); if (mine !== rulesTicket.current) return null; setRules({ key: market, a }); setRulesError(null); return a } catch (e) { if (mine === rulesTicket.current) setRulesError((e as Error).message); return null } }, [on, market])
  useEffect(() => { void loadRules() }, [loadRules])
  useAdsSync(['ads.rule.changed', 'ads.suggestion.changed'], () => { void loadRules() }, false)
  const [safeRound, setSafeRound] = useState(0), safe = useDetail(on ? 'protected' : null, readProtected, safeRound)
  const reachesFilter = useCallback((r: BidRuleRow) => !filter.reach || isBrain(r) || r.scope.all || r.scope.campaigns.some((c) => filter.reach!.campaigns.has(c.id)), [filter.reach])
  const rules = useMemo(() => (rulesRead?.key === market && !filter.pending ? rulesRead.a.rules.map((w) => rowOfRule(w, n.halted)).filter((r) => isBrain(r) || (inMarkets(r, several) && reachesFilter(r))) : null), [rulesRead, market, several, filter.pending, reachesFilter, n.halted])
  const all = useMemo(() => rules ?? [], [rules]), byId = useMemo(() => new Map<string, BidRuleRow>(all.map((r) => [r.id, r])), [all]), plain = useMemo(() => all.filter((r) => !isBrain(r) && !r.archived), [all]), brain = all.find((r) => r.id === BRAIN_ID) ?? null, harvest = all.find((r) => r.id === HARVEST_ID) ?? null, ruleName = useCallback((id: string) => rulesRead?.a.rules.find((r) => r.id === id)?.name ?? null, [rulesRead])
  const others = (rulesRead?.key === market ? rulesRead.a.totals.otherMarkets ?? 0 : 0) + (several && rulesRead ? rulesRead.a.rules.filter((w) => w.source === 'rule' && !w.archived && w.market && !several.includes(w.market)).length : 0)

  // ── the lists ──
  const loadAll = useCallback(async () => { await Promise.all([n.load(), loadRules()]) }, [n.load, loadRules]) // eslint-disable-line react-hooks/exhaustive-deps
  const t = useWasteTasks({ after: loadAll, late: view === 'stopped' ? 'Open the row: its history can take it back.' : 'You can take it back under “Stopped”.', onLook: (list: Any[]) => { const rows = list.filter((r): r is Row => 'w' in r); if (rows.length) setWin({ kind: 'stop', rows }) } }), clearActs = t.clear
  const base = useMemo(() => n.rows?.filter((r) => (!kinds.length || kinds.includes(kindOf(r.w) === 'target' ? 'keyword' : kindOf(r.w))) && (!by.length || by.includes(r.w.waiting ? askerId(r) : r.w.owner.kind === 'RULE' ? r.w.owner.id ?? '' : r.w.owner.kind.toLowerCase()))) ?? null, [n.rows, kinds.join(), by.join()]) // eslint-disable-line react-hooks/exhaustive-deps
  // What was just changed stays where it stood, until another list is opened.
  const rows = useMemo(() => { if (!base) return null; const m = new Map(base.map((r) => [r.id, r])); for (const a of Object.values(t.acts)) if ('w' in a.row) m.set(a.row.id, a.row); return [...m.values()].filter((r) => fits(r, show)) }, [base, t.acts, show])
  const counts = useMemo(() => (base ? countsOf(base, n.all.a ? base.filter((r) => fits(r, 'all')).length : kinds.length || by.length ? null : n.total) : null), [base, n.all.a, n.total, kinds.length, by.length])
  const halted = useMemo(() => { const m = n.halted?.filter((r) => (!kinds.length || kinds.includes(kindOf(r.s) === 'target' ? 'keyword' : kindOf(r.s))) && (!by.length || by.includes(r.s.owner.kind === 'RULE' ? r.s.owner.id ?? '' : r.s.owner.kind.toLowerCase()))) ?? null; if (!m) return null; const x = new Map(m.map((r) => [r.id, r])); for (const a of Object.values(t.acts)) if ('s' in a.row && !a.row.id.startsWith('change:')) x.set(a.row.id, a.row); return [...x.values()] }, [n.halted, t.acts, kinds.join(), by.join()]) // eslint-disable-line react-hooks/exhaustive-deps
  const list = useMemo(() => { if (!n.list) return null; const x = new Map(n.list.map((r) => [r.id, r])); for (const a of Object.values(t.acts)) if ('v' in a.row) x.set(a.row.id, a.row); return [...x.values()] }, [n.list, t.acts])
  const sCounts = useMemo(() => (halted ? stopCounts(halted) : null), [halted]), wCounts = useMemo(() => (list ? wordCounts(list) : null), [list])
  const waiting = useMemo(() => (n.rows ?? []).filter((r) => r.w.waiting), [n.rows]), lines = useMemo(() => (n.rows ? askLines(n.rows, mayAds) : null), [n.rows, mayAds]), wait: Waiting = { lines, error: n.work.error && !n.rows ? n.work.error : null, cut: n.work.a?.cut ? 'Only the first 5,000 rows were read: a question of a later one may be missing.' : null, again: () => void n.load() }
  const ready = useMemo(() => (base ?? []).filter((r) => r.group === 'wasting' && !t.acts[r.id] && !stopHeld(r)), [base, t.acts])

  // ── windows: each adds one step to the history, so Back closes it ──
  const pushed = useRef(false)
  useEffect(() => { if (!opened) pushed.current = false }, [opened])
  const show1 = useCallback((next: Record<string, string | null>) => { const at = new URLSearchParams(window.location.search), fresh = !OPEN.some((x) => at.has(x)); if (fresh) pushed.current = true; put({ ...SHUT, ...next }, fresh) }, [put])
  const close = useCallback(() => { if (pushed.current) { pushed.current = false; router.back() } else put(SHUT) }, [put, router])
  const goView = (v: View, more: Record<string, string | null> = {}) => { setWords(''); clearActs(); put({ view: v === 'wasting' ? null : v, show: null, q: null, by: null, kind: null, ...SHUT, ...more }) }
  const goShow = (v: Show) => { clearActs(); put({ view: null, show: v === home ? null : v, ...SHUT }) }
  const clearAll = useCallback(() => { setWords(''); filter.clear({ q: null, by: null, kind: null }) }, [filter])
  const wasteOrder = useRef<() => string[]>(() => []), stopOrder = useRef<() => string[]>(() => []), wordOrder = useRef<() => string[]>(() => []), rulesOrder = useRef<() => string[]>(() => [])
  const nav = (order: () => string[], current: string, key: string, noun: string) => { const ids = order(); return { ids: ids.includes(current) ? ids : [current], current, onGo: (id: string) => put({ [key]: id }), noun } }, cell = (id: string | null, col: string) => () => (id ? document.querySelector<HTMLElement>(`.ag-row[row-id="${CSS.escape(id)}"] [col-id="${col}"]`) : null)
  const inBusiness = useWorkspaceHref(), away = (href: string) => { window.open(inBusiness(href), '_blank', 'noopener') }, accountsOpen = () => away(ACCOUNTS)
  const openRow = (id: string, tab?: string) => show1({ row: id, tab: tab ?? null, ...(view === 'wasting' ? {} : { view: null, show: null }) }), openStopped = (id: string) => { if (view !== 'stopped') { clearActs(); setWords('') } show1({ row: id, tab: null, ...(view === 'stopped' ? {} : { view: 'stopped', show: null, q: null, by: null, kind: null }) }) }, openRule = (id: string) => { if (view !== 'rules') { clearActs(); setWords('') } show1({ rule: id, tab: null, ...(view === 'rules' ? {} : { view: 'rules', show: null, q: null, by: null, kind: null }) }) }
  const openSafe = (typed: string[] = [], tab: string | null = null) => { setFirst(typed.join(', ')); show1({ protected: '1', tab }) }
  /** What helps when Nexus may not stop a row. */
  const mend = (r: Row) => {
    const fix = holdOf(r.w.verb.held)?.fix
    if (fix?.kind === 'skip7') void t.skip([r], 7)
    else if (fix?.kind === 'harvest') away(`${HARVEST_PAGE}?show=harvested&q=${encodeURIComponent(r.w.text)}`)
    else if (fix?.kind === 'searches') { goView('wasting', { show: 'all', kind: 'search' }); filter.set('adGroup', [r.w.adGroup.id]) }
    else if (fix?.kind === 'keyword') { const own = n.rows?.find((x) => x.w.kind !== 'TERM' && x.w.adGroup.id === r.w.adGroup.id && x.w.text.toLowerCase() === r.w.text.toLowerCase()); if (own && fix.label.endsWith('…')) setWin({ kind: 'stop', rows: [own] }); else if (r.w.adGroup.href) away(r.w.adGroup.href); else if (r.w.campaign.href) away(r.w.campaign.href) }
    else if (r.w.campaign.href) away(r.w.campaign.href)
  }
  const opens: Opens = { row: (id, tab) => openRow(id, tab), stop: (x) => setWin({ kind: 'stop', rows: x }), free: (x) => setWin({ kind: 'free', rows: x }), protect: (w) => openSafe(w), mend, rule: openRule, accounts: accountsOpen }
  const stopOpens: StopOpens = { row: (id, tab) => show1({ row: id, tab: tab ?? null }), end: (x) => setWin({ kind: 'end', rows: x }), harvest: (r) => away(`${HARVEST_PAGE}?show=harvested&q=${encodeURIComponent(r.s.text)}`), accounts: accountsOpen }
  const wordOpens: WordOpens = { row: (id, tab) => show1({ word: id, tab: tab ?? null }), block: (x, w) => setWin({ kind: 'block', words: x, where: w }), protect: (w) => openSafe(w) }

  // ── the rules: drafts, saves, the maker ──
  const [draft, setDraft] = useState<ModeDraft>({}), [said, setSaid] = useState<Said | null>(null), [backing, setBacking] = useState(false), [saved, setSaved] = useState<{ id: string; kind: SavedKind } | null>(null)
  useSavedRule(useCallback((id: string, k: SavedKind) => setSaved({ id, kind: k }), []))
  const freshRules = useCallback(async () => { const a = await loadRules(); return a ? { rules: a.rules.map((w) => rowOfRule(w, null)) } : null }, [loadRules]), afterRules = useCallback(async () => { const a = await freshRules(); if (a) setDraft((d) => retidyModes(d, new Map(a.rules.map((r) => [r.id, r])))); void n.work.load() }, [freshRules, n.work.load])
  const tasks = useRuleTasks({ page: negativePage, byId, freshRules, after: afterRules, onSaid: setSaid, clearDraft: useCallback((ids: string[]) => setDraft((d) => Object.fromEntries(Object.entries(d).filter(([id]) => !ids.includes(id)))), []) })
  const ruleFits = useCallback((r: BidRuleRow, x: RuleShow) => (x === 'arch' ? !!r.archived : !r.archived && (x === '' || (x === 'on' ? r.mode.set !== 'OFF' : x === 'did' ? negativePage.changed(r).n > 0 : x === 'held' ? !!r.mode.heldBy : r.mode.set === x))), [])
  const ruleLines = useMemo(() => (rules ? all.filter((r) => !isBrain(r) && ruleFits(r, rShow)).map((r) => lineOf(negativePage, r, draft, null, r.market ? blockOf(r.market) : null)) : null), [rules, all, rShow, draft, blockOf, ruleFits]), rule = ruleId ? byId.get(ruleId) ?? null : null, archived = all.filter((r) => r.archived).length

  // ── the tiles ──
  const reads = <Skeleton width={34} height={20} />, failed = !!n.work.error && !n.rows, v = (x: number | null | undefined) => x ?? (failed ? '–' : reads), unread = failed ? 'Not read' : 'Reading…', wasting = base?.filter((r) => fits(r, 'wasting')) ?? null, wasted = wasting ? wastedOf(wasting) : null, days = n.work.a?.criteria.windowDays ?? 60, until = n.work.a?.criteria.settledThrough ?? null
  const press = (active: boolean, go: () => void, some: unknown) => (some ? { onClick: go, active } : {}), flip = (x: Show) => goShow(view === 'wasting' && show === x ? home : x), pickRule = (x: RuleShow) => put({ show: rShow === x ? null : x }), rn = (x: number) => (rules ? x : rulesError ? '–' : reads), rNone = rulesError ? 'Not read' : 'Reading…', questions = counts?.waiting ?? null
  const alone = plain.filter((r) => r.mode.acts === 'AUTO').length, modesSay = (['ASK', 'WATCH', 'OFF'] as const).flatMap((m) => { const c = plain.filter((r) => r.mode.set === m).length; return c ? [`${c} ${{ ASK: c === 1 ? 'asks you' : 'ask you', WATCH: c === 1 ? 'watches' : 'watch', OFF: c === 1 ? 'is off' : 'are off' }[m]}`] : [] }).join(', '), did = plain.reduce((a, r) => a + (isNeg(r) ? stopped7(r.neg) : 0), 0)
  const saves = halted ? savedSum(halted) : null, noWords = safe.a?.words.length === 0
  const waitTile = { label: 'Waiting for you', value: v(questions), accent: 'var(--nds-warning)', hint: questions === null ? unread : questions ? 'Look and say yes or no' : 'Nothing waits now', ...press(false, () => show1({ asks: '1' }), questions) }
  const safeTile = { label: 'Protected words', value: safe.a ? safe.a.words.length : safe.error ? '–' : reads, accent: noWords ? 'var(--nds-warning)' : 'var(--nds-text-3)', hint: safe.a ? (noWords ? 'Add your brand first' : 'Never blocked, never paused') : safe.error ? 'Not read' : 'Reading…', ...press(false, () => openSafe(), safe.a || safe.error) }
  const tiles = noAccount ? ['Waiting for you', `Wasted, ${days} days`, 'Stopped, saved about', 'Clashes', 'Protected words'].map((label) => ({ label, value: '–', hint: 'No account yet' })) : view === 'rules' ? [waitTile,
    { label: 'Rules that work alone', value: rules ? `${alone} of ${plain.length}` : rn(0), accent: 'var(--nds-success)', hint: rules ? modesSay || 'No rule yet' : rNone, ...press(rShow === 'AUTO', () => pickRule('AUTO'), alone) }, { label: 'Stopped by rules, 7 days', value: rn(did), accent: 'var(--nds-primary)', hint: !rules ? rNone : did ? 'Every one can be taken back' : 'No rule stopped anything', ...press(rShow === 'did', () => pickRule('did'), did) }, safeTile,
  ] : [waitTile,
    { label: `Wasted, ${days} days`, value: wasting ? (wasting.length ? wasted ?? '–' : 'Nothing') : v(null), accent: 'var(--nds-danger)', hint: wasting ? (counts?.read ? `${wasting.length} to stop, ${counts.read} only read` : wasting.length ? plural(wasting.length, 'search or keyword', 'searches and keywords') : 'Nothing wastes now') : unread, ...press(view === 'wasting' && show === 'wasting', () => flip('wasting'), wasting?.length) },
    { label: 'Stopped, saved about', value: halted ? (halted.length ? saves ?? (seesMoney ? 'Not known yet' : '–') : 'Nothing') : n.stopped.error ? '–' : reads, accent: 'var(--nds-success)', hint: sCounts ? `${sCounts.blocked} blocked, ${sCounts.paused} kept paused` : n.stopped.error ? 'Not read' : 'Reading…', ...press(view === 'stopped', () => goView('stopped'), halted?.length) },
    { label: 'Clashes', value: v(counts?.clash), accent: 'var(--nds-primary)', hint: counts ? (counts.clash ? 'Blocks that do harm' : 'No block does harm') : unread, ...press(view === 'wasting' && show === 'clash', () => flip('clash'), counts?.clash) }, safeTile]

  // ── small pieces of the page ──
  const viewSwitch = { views: VIEWS, view, onView: (x: string) => goView(x as View) }, dims = scopeDims(filter), one = view === 'stopped' ? n.stopped : view === 'words' ? n.words : n.work
  const kind: FilterDimension = { key: 'kind', label: 'Kind', kind: 'multiselect', value: kinds, onChange: (x: string[]) => put({ kind: x.join(',') || null }), options: [{ value: 'search', label: 'What buyers typed' }, { value: 'keyword', label: 'My own keywords' }, { value: 'page', label: 'Product pages' }] }
  const who = (label: string): FilterDimension => ({ key: 'by', label, kind: 'multiselect', value: by, onChange: (x: string[]) => put({ by: x.join(',') || null }), options: [{ value: 'brain', label: 'The Brain' }, ...(view === 'stopped' ? [{ value: 'harvest', label: 'Harvest' }, { value: 'person', label: 'You and your people' }, { value: 'claude', label: 'Claude' }] : []), ...plain.map((r) => ({ value: r.id, label: r.name })), { value: 'none', label: view === 'stopped' ? 'Not known' : 'Nobody' }] })
  const saidLine = said && <div className="ads-h-news"><Banner tone={said.tone} title={<Wraps>{said.words}</Wraps>} onDismiss={() => setSaid(null)} action={said.back && <Button size="sm" heldReason={backing ? 'Taking back…' : null} onClick={() => void (async () => { setBacking(true); const r = await said.back!(); setBacking(false); setSaid(r) })()}><Undo2 size={13} aria-hidden /> Take back</Button>}>{said.back ? 'It counts from the next check.' : undefined}</Banner></div>
  const fresh = one.error && one.a ? { tone: 'danger' as const, word: 'Not updating' } : one.reading ? { tone: 'info' as const, word: 'Reading…' } : one.at ? { tone: 'success' as const, word: `Checked ${relWords(new Date(one.at).toISOString())}` } : null, freshPill = fresh && <span title={fresh.tone === 'danger' ? `The last try failed. You see the numbers of ${one.at ? relWords(new Date(one.at).toISOString()) : 'before'}.` : undefined}><Pill tone={fresh.tone} dot size="sm">{fresh.word}</Pill></span>
  const row = rowId && !stoppedRow ? n.rows?.find((r) => r.id === rowId) ?? (t.acts[rowId]?.row as Row | undefined) ?? null : null, stopped = rowId && stoppedRow ? n.halted?.find((r) => r.id === rowId) ?? (t.acts[rowId]?.row as StoppedItem | undefined) ?? null : null, word = wordId ? n.list?.find((r) => r.id === wordId) ?? (t.acts[wordId]?.row as WordItem | undefined) ?? null : null
  // A row that a link names and that no list holds yet stands in "All": it is read once.
  const [sought, setSought] = useState<string | null>(null), lost = !!rowId && !stoppedRow && !row && !!n.rows
  useEffect(() => { if (lost && !n.all.a && !n.all.reading && sought !== rowId) { setSought(rowId); if (show !== 'all') put({ show: 'all' }) } }, [lost, n.all.a, n.all.reading, sought, rowId, show, put])
  const wholeRules = !filter.active && !n.work.a?.cut && !several, nothingWastes = view === 'wasting' && !!n.rows && show === 'wasting' && !rows?.length && !filter.active && !kinds.length && !by.length && !words
  const empty = nothingWastes ? <EmptyState icon={<Ban size={26} aria-hidden />} title="Nothing wastes money now" description="A search shows up here when it cost more than your limits and never sold. Nexus looks again with the next numbers of Amazon." action={<Button onClick={() => goView('stopped')}>See what is stopped</Button>} /> : counts && counts[show] === 0 ? <EmptyState title={EMPTY[show]} description="When there is one, it stands here." action={<Button size="sm" onClick={() => goShow('wasting')}>Show what wastes</Button>} /> : undefined
  const connect = <EmptyState icon={<Store size={26} aria-hidden />} title="Connect your Amazon Ads account first" description="Nexus reads your searches from Amazon Ads. It takes about 2 minutes, and the first numbers come in a few hours." action={<Button variant="primary" asChild><AdsLink href={ACCOUNTS}>Connect Amazon Ads</AdsLink></Button>} />
  const news = !opened && !win && <News t={t} />, limits = n.work.a?.criteria
  const say = view === 'stopped' ? <>Saved = what it cost a day before, times the days since, minus what it still cost. The first 14 days are too early. <b>So we say “about”.</b></> : view === 'words' ? <>One word can waste money in many searches. <b>Block the word once</b>, and all of them stop.</> : <>Waste = <b>no sale</b>, and more clicks and money than your limits{limits?.source === 'strategy' ? <> from <AdsLink className="ads-link" href="/marketing/ads/settings?tab=limits">Ads settings</AdsLink></> : ''}. {days} days{until ? <>, <b>until {dayWords(until)}</b></> : ''}.</>

  return (
    <AdsPage title={TITLE} subtitle={SUB} where={WHERE} actions={<Button size="sm" asChild><AdsLink href="/marketing/ads/changelog?what=block"><History size={13} aria-hidden /> Change log</AdsLink></Button>}>
      {onlyEbay ? <EmptyState icon={<Store size={26} aria-hidden />} title="eBay is planned here" description="Nexus cannot list on this page yet what wastes money on eBay, and no rule blocks there. In an eBay priority campaign you can block a search by hand." action={<div className="ads-row"><Button variant="primary" onClick={() => where.set({ channels: ['amazon'], places: null })}>Show Amazon</Button><Button asChild><AdsLink href="/marketing/ads/campaigns?chs=ebay">Open the eBay campaigns</AdsLink></Button></div>} /> : <>
        <Tiles minTileWidth={tileWidth(tiles)} metrics={tiles} />
        {mayAds && !noAccount && <Banner tone="info" icon={<Eye size={18} aria-hidden />} title="You can see ads here, not change them">To say yes, stop, switch on or protect, you need the permission “Manage campaigns”.{!seesMoney && ' Money is hidden: that is the permission “See ad spend”.'} The owner of the business gives them.</Banner>}
        {noWords && !mayAds && <Banner tone="warning" title="You have no protected words yet, so a rule could block your own name" action={<Button size="sm" onClick={() => openSafe()}><ShieldCheck size={13} aria-hidden /> Protect my words</Button>}>Give Nexus your brand and your product names first. Then no rule, no Brain and no Claude can block them.</Banner>}
        {!noAccount && view !== 'rules' && <div className="ads-dataline"><Info size={14} aria-hidden /><span className="say">{say}{where.has('ebay') && ' eBay is not in this list yet.'}</span>{freshPill}</div>}
        {others > 0 && view === 'rules' && markets && <div className="ads-b-line"><span><b>{plural(others, 'rule')}</b> {others === 1 ? 'works' : 'work'} only in other markets</span><Button size="sm" variant="link" onClick={() => where.set({ markets: null, places: null })}>Show all markets</Button></div>}
        {shut && <Banner tone="info" title={`Nexus may only read Amazon ${codes.map(marketName).join(', ')}`} action={<Button size="sm" asChild><AdsLink href={ACCOUNTS}>{codes.length === 1 ? `Open ${marketName(codes[0]!)}…` : 'Open them…'}</AdsLink></Button>}>You see everything here. Nexus cannot block or pause there until you open it.</Banner>}
        {filter.state === 'failed' && <NotRead what="The lists of the filters" onRetry={filter.retry}>You can work without them.</NotRead>}
        {view === 'wasting' && <WasteList rows={failed || noAccount ? [] : show === 'all' && !n.all.a ? (n.all.error ? [] : null) : rows} counts={noAccount ? null : counts} show={show} onShow={goShow} ruleName={ruleName} viewSwitch={viewSwitch} filter={filter} q={words} onQ={setWords} more={[kind, who('Who looks after it')]} clearAll={clearAll} t={t} opens={opens} order={wasteOrder} held={mayAds} freeHeld={mayFree} protectHeld={mayAds} unread={failed || noAccount || (show === 'all' && !!n.all.error)} ready={ready} news={news}
          nothing={noAccount ? connect : failed || (show === 'all' && n.all.error && !n.all.a) ? <NotRead what="The searches" onRetry={() => void n.load()}>This does not mean that nothing wastes money. {n.work.error ?? n.all.error}</NotRead> : empty} />}
        {view === 'stopped' && <StoppedList ruleName={ruleName} rows={noAccount || (n.stopped.error && !n.halted) ? [] : halted?.filter((r) => fitsStop(r, sShow)) ?? null} counts={noAccount ? null : sCounts} show={sShow} onShow={(x: StopShow) => { clearActs(); put({ show: x === 'all' ? null : x, ...SHUT }) }} viewSwitch={viewSwitch} filter={filter} q={words} onQ={setWords} more={[who('Stopped by'), kind]} clearAll={clearAll} t={t} opens={stopOpens} order={stopOrder} held={mayAds} unread={noAccount || (!!n.stopped.error && !n.halted)} news={news}
          nothing={noAccount ? connect : n.stopped.error && !n.halted ? <NotRead what="What is stopped" onRetry={() => void n.stopped.load()}>What is stopped stays stopped. {n.stopped.error}</NotRead> : sCounts && !sCounts[sShow] && !filter.active && !kinds.length && !by.length ? <EmptyState title={sShow === 'all' ? 'Nothing is stopped yet' : `Nothing stands under “${STOP_WORD[sShow]}”`} description="When there is one, it stands here, with what it saved." action={<Button size="sm" onClick={() => (sShow === 'all' ? goView('wasting') : put({ show: null }))}>{sShow === 'all' ? 'Show what wastes' : 'Show all'}</Button>} /> : undefined} />}
        {view === 'words' && <WordsList rows={noAccount || (n.words.error && !n.list) ? [] : list?.filter((r) => fitsWord(r, wShow)) ?? null} counts={noAccount ? null : wCounts} show={wShow} onShow={(x: WordShow) => { clearActs(); put({ show: x === 'all' ? null : x, ...SHUT }) }} viewSwitch={viewSwitch} filter={filter} q={words} onQ={setWords} clearAll={clearAll} t={t} opens={wordOpens} order={wordOrder} held={mayAds} protectHeld={mayAds} unread={noAccount || (!!n.words.error && !n.list)} news={news}
          nothing={noAccount ? connect : n.words.error && !n.list ? <NotRead what="The words" onRetry={() => void n.words.load()}>{n.words.error}</NotRead> : wCounts && !wCounts[wShow] && !filter.active ? <EmptyState title={wShow === 'all' ? 'No word costs money in more than one search' : `No word stands under “${WORD_SHOW[wShow]}”`} description="When there is one, it stands here." action={wShow === 'all' ? undefined : <Button size="sm" onClick={() => put({ show: null })}>Show all words</Button>} /> : undefined} />}
        {view === 'rules' && <>
          <ShowChips unread={!!rulesError && !rules} options={([['', 'All rules'], ['on', 'On'], ['ASK', MODE_WORD.ASK], ['AUTO', MODE_WORD.AUTO], ['WATCH', MODE_WORD.WATCH], ['OFF', MODE_WORD.OFF], ['did', 'Changed something, 7 days'], ['held', 'Held back'], ['arch', 'Archived']] as Array<[RuleShow, string]>).map(([value, w]) => ({ value, word: w, n: rules ? all.filter((r) => !isBrain(r) && ruleFits(r, value)).length : null }))} value={rShow} onChange={(x) => put({ show: x || null })} right={<span className="ads-row"><span className="ads-sub">A rule is archived, never deleted.</span>{freshPill}</span>} />
          {!opened && saidLine}
          <RulesList page={negativePage} room={ROOM} brainMenu={(r) => [{ id: 'h', label: 'History', onSelect: () => show1({ rule: r.id, tab: 'history' }) }]} lines={rulesError && !rules ? [] : ruleLines} unread={!!rulesError && !rules} brain={brain && !rShow ? lineOf(negativePage, brain, {}, null, pageBlock) : null} beside={harvest && !rShow ? lineOf(negativePage, harvest, {}, null, pageBlock) : null} total={rShow === 'arch' ? archived : rShow ? ruleLines?.length ?? 0 : plain.length} archivedCount={archived} viewSwitch={viewSwitch} filter={filter} modes={[]} shows={[]} archived={rShow === 'arch'} q={words}
            put={(x) => { if ('q' in x) setWords(x.q ?? ''); else if ('archived' in x) put({ show: x.archived ? 'arch' : null }); else if (x.show !== undefined) put({ show: x.show }) }} clearAll={clearAll} draft={draft} setDraft={setDraft} tasks={tasks} held={mayRules} newHeld={mayRules ?? pageBlock} newHref={makerHref(MAKER, { market })} open={(id, x) => show1({ rule: id, tab: x ?? null })} order={rulesOrder} chips={{ filters: [dims.product], more: [dims.portfolio, dims.campaign, dims.adGroup] }}
            nothing={rulesError && !rules ? <NotRead what="The rules" onRetry={() => void loadRules()}>Your rules run on as before. {rulesError}</NotRead> : rules && rShow && !ruleLines?.length ? <EmptyState title={rShow === 'arch' ? 'No rule is archived' : 'No rule is in this list'} description={rShow === 'arch' ? 'A rule that you archive stands here, and you can bring it back.' : 'When there is one, it stands here.'} action={<Button size="sm" onClick={() => put({ show: null })}>Show all rules</Button>} /> : rules && !plain.length && !filter.active && rShow !== 'arch' ? <EmptyState icon={<Ban size={26} aria-hidden />} title="No rules that stop waste yet" description="A rule looks every day and asks you, so you do not have to look." action={mayRules ? undefined : <Button variant="primary" asChild><AdsLink href={makerHref(MAKER, { market })}>New rule</AdsLink></Button>} /> : undefined} /></>}
      </>}

      {rowId && !stoppedRow && !noAccount && !onlyEbay && <WasteWindow r={row} loading={!n.rows && !n.work.error ? true : lost && !n.all.a && !n.all.error} error={n.work.error && !n.rows ? n.work.error : null} onRetry={() => (filter.active ? clearAll() : void n.load())} tab={rowTabOf(q.get('tab'))} onTab={(x) => put({ tab: x === 'overview' ? null : x })} nav={row ? nav(wasteOrder.current, rowId, 'row', 'row') : undefined} all={n.rows ?? []} ruleName={ruleName} safeWords={safe.a?.words.length ?? null} dataDay={until} t={t} opens={opens} held={mayAds} freeHeld={mayFree} protectHeld={mayAds} onSafe={() => openSafe()} onStopped={openStopped} onClose={close} returnFocusTo={cell(rowId, 'term')} />}
      {rowId && stoppedRow && !noAccount && !onlyEbay && <StoppedWindow ruleName={ruleName} r={stopped} loading={!n.halted && !n.stopped.error} onRetry={() => (filter.active ? clearAll() : void n.stopped.load())} tab={stopTabOf(q.get('tab'))} onTab={(x) => put({ tab: x === 'help' ? null : x })} nav={stopped ? nav(stopOrder.current, rowId, 'row', 'row') : undefined} t={t} opens={stopOpens} held={mayAds} onOpen={(id) => (id.startsWith('neg:') || n.halted?.some((r) => r.id === id) ? openStopped(id) : openRow(id))} brainHref={PRODUCT_SETTINGS} onClose={close} returnFocusTo={cell(rowId, 'term')} />}
      {wordId && !noAccount && !onlyEbay && <WordWindow r={word} loading={!n.list && !n.words.error} onRetry={() => (filter.active ? clearAll() : void n.words.load())} tab={wordTabOf(q.get('tab'))} onTab={(x) => put({ tab: x === 'overview' ? null : x })} nav={word ? nav(wordOrder.current, wordId, 'word', 'word') : undefined} lists={filter.api} t={t} opens={wordOpens} held={mayAds} protectHeld={mayAds} onRow={(id) => { clearActs(); setWords(''); show1({ view: null, show: null, q: null, row: id, word: null, tab: null }) }} onClose={close} returnFocusTo={cell(wordId, 'word')} />}
      {ruleId && !making && !onlyEbay && (rule && isNeg(rule) ? (isBrain(rule) ? <TopWindow news={saidLine || undefined} rule={rule as NegRow} tab={q.get('tab') ?? 'what'} onTab={(x) => put({ tab: x })} nav={nav(rulesOrder.current, ruleId, 'rule', 'rule')} market={market} w={wait} tasks={tasks} held={mayRules} decideHeld={mayAds} whole={false} halted={n.halted} t={t} onStopped={openStopped} onChanged={() => void loadAll()} onClose={close} returnFocusTo={cell(ruleId, 'rule')} />
        : <NegativeRuleWindow key={rule.id} news={saidLine || undefined} rule={rule} tab={ruleTabOf(q.get('tab')) ?? (rule.waiting && saved?.id !== rule.id ? 'waiting' : 'what')} onTab={(x) => put({ tab: x })} nav={nav(rulesOrder.current, ruleId, 'rule', 'rule')} market={market} w={wait} tasks={tasks} held={heldFor(rule)} decideHeld={mayAds} whole={wholeRules && (market === 'all' || rule.market === market)} halted={n.halted} t={t} onStopped={openStopped} onChanged={() => void loadAll()} onClose={close} returnFocusTo={cell(ruleId, 'rule')} saved={saved?.id === rule.id ? saved.kind : null} onSavedSeen={() => setSaved(null)} />)
          : <Modal open size="md" initialFocus="dialog" onClose={close} title={!rules && !rulesError ? 'Rule' : 'This rule is not in this list'} footer={rules || rulesError ? <><span className="ads-grow" /><Button onClick={close}>Close</Button><Button variant="primary" onClick={() => { if (rulesError) { void loadRules(); return } clearAll(); where.set({ markets: null, places: null }) }}>{rulesError ? 'Try again' : 'Show all markets'}</Button></> : undefined}>{!rules && !rulesError ? <ReadingLines rows={4} label="the rule" /> : <EmptyState title={rulesError ? 'The rules could not be read' : 'Nexus cannot find it here'} description={rulesError ?? 'It works in another market, your filters leave it out, or it is gone. Look in all markets, and in “Archived”.'} />}</Modal>)}
      {asksAt !== null && !onlyEbay && <AskWindow page={negativePage} calls={negativeAsks} title={() => { const x = questions ?? 0; return `${plural(x, 'search', 'searches')} ${x === 1 ? 'waits' : 'wait'} for you` }} note={`${lines && lines.length < waiting.length ? `${plural(waiting.length, 'row')} in ${plural(lines.length, 'question')}. ` : ''}${waiting.length > (questions ?? 0) ? `${plural(waiting.length - (questions ?? 0), 'more row')} in a market that Nexus may only read. ` : ''}A question of a rule goes away when the rule does not find it for 3 days. A question of the Brain ends after 24 hours.`} news={saidLine || undefined} rules={plain.map((r) => ({ ...r, waiting: lines?.filter((l) => l.group === r.id).length ?? 0 }))} w={wait} tab={asksAt} onTab={(x) => put({ asks: x === 'all' ? '1' : x })} held={mayAds} onAuto={(r) => void tasks.askModes({ [r.id]: 'AUTO' })} onChanged={() => void loadAll()} onClose={close} />}
      {safeAt && !onlyEbay && <SafeWindow key={first} read={safe.a} error={safe.error} again={async () => { setSafeRound((x) => x + 1); await n.load() }} first={first} tab={safeTabOf(q.get('tab'))} onTab={(x) => put({ tab: x === 'words' ? null : x })} rows={n.rows} markets={readMarkets} index={filter.index} t={t} held={mayAds} freeHeld={mayFree} onFree={(x) => setWin({ kind: 'free', rows: x })} onRow={(id) => openRow(id)} onClose={close} />}

      {win?.kind === 'stop' && <StopWindow rows={win.rows} t={t} onClose={() => setWin(null)} />}
      {win?.kind === 'free' && <FreeWindow rows={win.rows} t={t} onClose={() => setWin(null)} />}
      {win?.kind === 'end' && win.rows.length > 0 && <EndWindow rows={win.rows} t={t} onClose={() => setWin(null)} />}
      {win?.kind === 'block' && <BlockWindow words={win.words} start={win.where} lists={filter.api} held={mayAds} t={t} onClose={() => setWin(null)} />}
      {tasks.node}{t.node}
      {making && <OpenMaker slug="negative-targeting" ruleId={q.get('ruleId')} initialMarket={market} />}
    </AdsPage>
  )
}
const EMPTY: Record<Show, string> = { wasting: 'Nothing wastes money now', waiting: 'Nothing waits for you', ready: 'Nothing is new', on: 'Nobody switched anything on again', clash: 'No block does harm', held: 'Nexus may stop everything that wastes', protected: 'No protected word keeps waste safe', read: 'Nexus may change every market here', skipped: 'Nothing is skipped', all: 'No search was read yet' }
