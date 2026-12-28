'use client'

/**
 * Bids: tiles → one list (the rules, or every keyword) → a window for one rule or one keyword → say yes, change and take back
 * here. What stands in the address opens again from a link, and Back closes a window (`address.ts`).
 *
 * The places come from the bar "Where": Amazon's rules and bids, eBay's beside them. One market is asked of the server as it
 * is; several markets are read for every market and kept to the chosen ones here (the bids: by the server).
 */
import dynamic from 'next/dynamic'
import type { AdsOverviewGaps } from '@nexus/shared/ads-overview'
import { isAdsTestMode } from '@nexus/shared/ads-places'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { History } from 'lucide-react'
import { EmptyState, MetricStrip, ToastProvider, type MenuItemDef } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { usePermission } from '@/lib/auth/AuthProvider'
import { useRouter, useSearchParams } from '@/lib/workspaces/navigation'
import { AdsLink, AdsPage, useWhere } from '../../_frame'
import { useOnlyChannel } from '../../_where/WhereProvider'
import { asked } from '../../_overview/parts'
import { NotRead, ReadingLines } from '../../_parts/states'
import { Swap } from '../../_parts/Swap'
import { useWriteBlock, useWriteBlockOf } from '../../_shell/WriteBlocked'
import { useAdsSync } from '../_shared/adsBus'
import { addApiParams } from '../_shared/scopeFilter/scopeFilterModel'
import { useScopeFilter } from '../_shared/scopeFilter/useScopeFilter'
import { makerHref } from '../_maker/kinds'
import { OpenMaker, useSavedRule, type SavedKind } from '../_maker/OpenMaker'
import { useRead } from '../dayparting/_data/api'
import { whereAsked } from '../../_parts/whereAsked'
import { bidToOf, brainTabOf, keywordShows, matchesOf, modernAddress, modesOf, ownersOf, ruleShows, ruleTabOf, viewOf } from './address'
import { KeywordsList, ROOM, useKeywords } from './bids/KeywordsList'
import { changeHeld } from './bids/adjustModel'
import { KeywordWindow, keywordTabOf } from './bids/KeywordWindow'
import { useBidTasks } from './bids/useBidTasks'
import { AskWindow } from '../_rules/AskWindow'
import { BRAIN_ID, brainIdleHere, isBrain, narrowBidRules, plural, type BidRuleRow } from './rules/bidRulesModel'
import { BrainWindow } from './rules/BrainWindow'
import { isEbay } from '../_rules/ebayRules'
import { OrderWindow } from '../_rules/OrderWindow'
import { fetchRules, marketQuery } from '../_rules/ruleApi'
import { retidyModes, type ModeDraft } from '../_rules/ruleChanges'
import { inMarkets, placesOf } from '../_rules/ruleLines'
import { RuleDetailPending } from './rules/RulePanel'
import { lineOf, RulesList } from '../_rules/RulesList'
import { RuleWindow } from './rules/RuleWindow'
import { bidAsks } from './rules/bidAsks'
import { bidPage } from './rules/bidPage'
import { useBidRuleTasks } from './rules/useBidRuleTasks'
import { useBidRules } from './rules/useBidRules'
import { useEbayRules } from './rules/useEbayRules'
import { EBAY_NEW_RULE, EBAY_SUB, EBAY_TITLE, EBAY_VIEWS, ebayTiles } from './ebay'
import { EbayReady } from './EbayReady'
import { useRuleTasks, type Said } from '../_rules/useRuleTasks'
import { useWaiting } from '../_rules/useWaiting'
import { bidTiles, type ClashAnswer } from './tiles'
import '../_rules/rules.css'
import './bids.css'

const TITLE = 'Bids', SUB = 'A bid is what you pay for one click. Here you see who sets it, and why.', VIEWS = [{ value: 'rules', label: 'Rules' }, { value: 'keywords', label: 'Keywords' }]
const WHERE = { only: ['amazon', 'ebay'] } as const
/** The listings of eBay come when a person looks at their rates. */
const EbayRates = dynamic(() => import('./EbayRates').then((m) => m.EbayRates), { ssr: false, loading: () => <ReadingLines rows={8} label="the rates of eBay" /> })

export function Bids() {
  const params = useSearchParams(), router = useRouter(), query = params?.toString() ?? '', modern = useMemo(() => modernAddress(query), [query])
  // An address of the page before is written in the words of this one, once.
  useEffect(() => { if (modern !== null) router.replace(modern ? `?${modern}` : '?', { scroll: false }) }, [modern, router])
  const { ready } = useWhere(), ebayAlone = useOnlyChannel('ebay')
  if (modern !== null || !ready) return <AdsPage title={ebayAlone ? EBAY_TITLE : TITLE} subtitle={ebayAlone ? EBAY_SUB : SUB} where={WHERE}><ReadingLines rows={8} label="the bids" /></AdsPage>
  return <ToastProvider><Page /></ToastProvider>
}

function Page() {
  const where = useWhere(), params = useSearchParams(), router = useRouter()
  const q = useMemo(() => new URLSearchParams(params?.toString() ?? ''), [params])
  const put = useCallback((next: Record<string, string | null>, push = false) => {
    // The bar "Where" and the filter write their own part of the address: only these words change here.
    const p = new URLSearchParams(window.location.search)
    for (const [k, v] of Object.entries(next)) { if (v) p.set(k, v); else p.delete(k) }
    const text = p.toString().replace(/%2C/g, ','), href = text ? `?${text}` : '?'
    if (push) router.push(href, { scroll: false }); else router.replace(href, { scroll: false })
  }, [router])

  // ── where ──
  const { on: amazon, markets } = useMemo(() => whereAsked('amazon', where), [where]), { on: ebay, markets: ebayMarkets } = useMemo(() => whereAsked('ebay', where), [where])
  const market = markets?.length === 1 ? markets[0]! : 'all', several = markets && markets.length !== 1 ? markets : null
  const filter = useScopeFilter(market)

  // ── what the address holds ──
  // The rates are a view of eBay alone: the listings of Amazon have none.
  const onlyEbay = !amazon && ebay, asksView = viewOf(q.get('view')), view = asksView === 'rates' && !onlyEbay ? 'rules' : asksView, modes = useMemo(() => modesOf(q.get('mode')), [q]), rShows = useMemo(() => ruleShows(q.get('show')), [q]), kShows = useMemo(() => keywordShows(q.get('show')), [q]), who = useMemo(() => ownersOf(q.get('who')), [q]), match = useMemo(() => matchesOf(q.get('match')), [q])
  const archived = q.get('archived') === '1', ruleId = q.get('rule'), bidId = q.get('bid'), asksAt = q.get('asks'), win = q.get('win'), making = q.get('builder') === 'new' || !!q.get('ruleId')
  // The search stands in the address a moment after the last key, so typing stays fast.
  const [words, setWords] = useState(() => q.get('q') ?? '')
  useEffect(() => { const t = window.setTimeout(() => { if ((new URLSearchParams(window.location.search).get('q') ?? '') !== words) put({ q: words || null }) }, 300); return () => window.clearTimeout(t) }, [words, put])

  // ── the rules ──
  const read = useBidRules(market, filter, several), eb = useEbayRules(ebay, ebayMarkets)
  const answer = useMemo(() => (read.answer && !filter.pending ? narrowBidRules(read.answer, filter.reach) : null), [read.answer, filter.pending, filter.reach])
  const rules = useMemo((): BidRuleRow[] | null => {
    if (amazon && !answer) return null
    const mine = amazon ? answer!.rules.filter((r) => !brainIdleHere(r, market) && inMarkets(r, several)) : []
    // eBay's rules know no portfolio and no product: with one of them picked they are not in the choice. With eBay alone that filter is not there.
    return [...mine, ...(amazon && filter.active ? [] : eb.rows.filter((r) => inMarkets(r, ebayMarkets)))]
  }, [amazon, answer, eb.rows, market, several, ebayMarkets, filter.active])
  const all = useMemo(() => rules ?? [], [rules]), byId = useMemo(() => new Map(all.map((r) => [r.id, r])), [all]), places = useMemo(() => placesOf(read.answer?.rules ?? []), [read.answer])
  const plain = useMemo(() => all.filter((r) => !isBrain(r) && !r.archived), [all]), brain = all.find(isBrain) ?? null
  const others = (answer?.totals.otherMarkets ?? 0) + (several ? (answer?.rules ?? []).filter((r) => !isBrain(r) && !r.archived && !inMarkets(r, several)).length : 0)

  // ── who may what ──
  const canCampaigns = usePermission('ads.campaigns.manage'), canAutomation = usePermission('ads.automation.manage'), canBids = usePermission('ads.bids.edit'), pageBlock = useWriteBlock([market]), blockOf = useWriteBlockOf()
  // A market of Amazon that Nexus only reads holds its rules and bids, each with the reason; eBay's know only the permissions.
  const mayRules = !canAutomation ? 'Needs the permission to change ads automation' : !canCampaigns ? 'Needs the permission to change campaigns' : null, mayDecide = !canCampaigns ? 'Needs the permission to change campaigns' : !canBids ? 'Needs the permission to change bids' : null, held = mayRules ?? pageBlock
  const blockOfRule = useCallback((r: BidRuleRow) => (isEbay(r) ? null : blockOf([market, r.market])), [blockOf, market]), heldFor = (r: BidRuleRow) => mayRules ?? blockOfRule(r), decideHeldFor = useCallback((r: BidRuleRow) => mayDecide ?? blockOfRule(r), [mayDecide, blockOfRule])

  // ── two want the same bid, and the changes of the week ──
  const lists = useMemo(() => addApiParams(new URLSearchParams(), filter.api).toString(), [filter.api]), clashQuery = [marketQuery(market), several ? `markets=${several.join(',')}` : '', lists].filter(Boolean).join('&')
  const clash = useRead<ClashAnswer>(amazon && !filter.pending ? `bids/clashes${clashQuery ? `?${clashQuery}` : ''}` : null, { keep: false }), clashIds = useMemo(() => new Set((clash.data?.rows ?? []).map((c) => c.targetId)), [clash.data])
  useAdsSync(['ads.rule.changed', 'ads.bid.changed', 'ads.suggestion.changed'], () => { void clash.again() }, false)

  // ── drafts, news, windows ──
  const [draft, setDraft] = useState<ModeDraft>({}), [may, setMay] = useState<Readonly<Record<string, 'AUTO' | 'MANUAL'>>>({}), [said, setSaid] = useState<Said | null>(null), [backing, setBacking] = useState(false)
  const loadRules = read.load, loadEbay = eb.load
  const after = useCallback(async () => { const [fresh] = await Promise.all([amazon ? loadRules() : null, ebay ? loadEbay() : null]); if (fresh) setDraft((d) => ({ ...retidyModes(Object.fromEntries(Object.entries(d).filter(([id]) => !isEbay({ id }))), new Map(fresh.rules.map((r) => [r.id, r]))), ...Object.fromEntries(Object.entries(d).filter(([id]) => isEbay({ id }))) })) }, [amazon, ebay, loadRules, loadEbay])
  const freshRules = useCallback(async () => { try { const a = await fetchRules(market, filter.api, several); read.put(a); return a } catch { return null } }, [market, several, filter.api, read])
  const ruleTasks = useRuleTasks({ page: bidPage, byId, freshRules, keeps: (id) => isEbay({ id }), after, onSaid: setSaid, clearDraft: useCallback((ids: string[]) => setDraft((d) => Object.fromEntries(Object.entries(d).filter(([id]) => !ids.includes(id)))), []) })
  const brainTasks = useBidRuleTasks(ruleTasks, { market, byId, after })
  const k = useKeywords({ on: view === 'keywords', amazon, ebay, market, markets, ebayMarkets, filter, may, openId: bidId })
  const bidTasks = useBidTasks({ market, canGoal: canCampaigns && canAutomation, ideaOf: k.ideaOf, after: k.load, onSaid: setSaid, clearMay: useCallback((ids: string[]) => setMay((m) => Object.fromEntries(Object.entries(m).filter(([id]) => !ids.includes(id)))), []) })
  const setPaused = read.setPaused
  useEffect(() => { setPaused(ruleTasks.busy || brainTasks.busy || making) }, [setPaused, ruleTasks.busy, brainTasks.busy, making])
  const tab = ruleTabOf(q.get('tab')), wait = useWaiting({ rules: plain, known: !!rules && where.ready && where.list.state !== 'reading' && !eb.reading, ebayAsks: eb.asks, market, markets: several, on: asksAt !== null || (!!ruleId && ruleId !== BRAIN_ID) || (view === 'keywords' && !!bidId && plain.some((r) => r.waiting > 0)), heldOf: decideHeldFor })

  const brainMenu = (row: BidRuleRow, no: string | null): MenuItemDef[] => {
    const at = (id: string, label: string, t: string): MenuItemDef => ({ id, label, onSelect: () => openRule(row.id, t) }), stop = brainTasks.stopView(row, no)
    return [at('c', 'Choose its campaigns…', 'camps'), at('h', 'What it did', 'did'), at('k', 'Clashes', 'clash'), at('e', 'Did it help?', 'help'),
      ...(stop ? [{ id: 's', separator: true as const }, { id: 'x', label: stop.action === 'stop' ? 'Stop the Brain…' : 'Start the Brain again…', disabled: !!stop.held, description: stop.held ?? undefined, onSelect: () => brainTasks.askStop(stop.action, row.stop ?? null) }] : [])]
  }

  // A window adds one step to the history, so Back closes it; its tabs and arrows take the place of that step.
  const pushed = useRef(false), opened = ruleId ?? bidId ?? asksAt ?? (win === 'order' ? win : null)
  useEffect(() => { if (!opened) pushed.current = false }, [opened])
  const show = useCallback((next: Record<string, string | null>) => { const first = !['rule', 'bid', 'asks', 'win'].some((x) => new URLSearchParams(window.location.search).has(x)); if (first) pushed.current = true; put({ rule: null, bid: null, asks: null, win: null, start: null, tab: null, ...next }, first) }, [put])
  const close = useCallback(() => { if (pushed.current) { pushed.current = false; router.back() } else put({ rule: null, bid: null, asks: null, win: null, start: null, tab: null }) }, [put, router])
  const openRule = useCallback((id: string, t?: string) => show({ rule: id, tab: t ?? null }), [show]), openBid = useCallback((id: string, t?: string) => show({ bid: id, tab: t ?? 'why' }), [show])
  const rulesOrder = useRef<() => string[]>(() => []), bidsOrder = useRef<() => string[]>(() => [])
  const goView = (v: string, more: Record<string, string | null> = {}) => { setWords(''); put({ view: v === 'rules' ? null : v, rate: null, show: null, mode: null, who: null, match: null, archived: null, q: null, rule: null, bid: null, tab: null, asks: null, win: null, ...more }) }
  const clearAll = useCallback(() => { setWords(''); filter.clear({ show: null, mode: null, who: null, match: null, archived: null, q: null }) }, [filter])
  const putList = useCallback((next: Record<string, string | null>) => { if ('q' in next) { setWords(next.q ?? ''); return } put(next) }, [put])

  // The button that opened a look may be gone after the save (the bar of the draft): the keyboard goes on at the news.
  const newsAt = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!said) return
    const t = window.setTimeout(() => { if (!document.activeElement || document.activeElement === document.body) newsAt.current?.querySelector('button')?.focus() }, 200)
    return () => window.clearTimeout(t)
  }, [said])

  // ── the tiles: one number for one word, on both views ──
  const noEbay = onlyEbay ? eb.error : null, gaps = useRead<AdsOverviewGaps>(onlyEbay && where.ready && where.list.state !== 'reading' ? `overview/gaps?${asked(where, null)}` : null)
  const ofRules = bidTiles({
    rules: rules !== null && !eb.reading && !noEbay ? plain : null, rulesError: noEbay, clash: clash.data, clashError: clash.error, onlyEbay, aloneOn: view === 'rules' && modes.join() === 'AUTO', changedOn: view === 'keywords' && kShows.includes('changed'),
    acts: {
      waiting: () => { const only = plain.filter((r) => r.waiting > 0); show({ asks: only.length === 1 ? only[0]!.id : '1' }) }, order: () => show({ win: 'order' }),
      alone: () => (view === 'rules' ? put({ mode: modes.join() === 'AUTO' ? null : 'AUTO' }) : goView('rules', { mode: 'AUTO' })), changed: () => (view === 'keywords' ? put({ show: kShows.includes('changed') ? null : 'changed' }) : goView('keywords', { show: 'changed' })),
    },
  })
  const ofEbay = onlyEbay ? ebayTiles(gaps.data ?? null, !!gaps.error, view === 'rates' ? q.get('rate') : null, (which) => (view === 'rates' && q.get('rate') === which ? put({ rate: null }) : goView('rates', { rate: which }))) : null
  const tiles = ofEbay ? [ofRules[0]!, ofEbay[0]!, ofRules[1]!, ofEbay[1]!] : ofRules
  // A rule of eBay is made in its own maker; with both shops chosen a person says for which one it is.
  const newRule = onlyEbay ? EBAY_NEW_RULE : !ebay ? makerHref('bid', { market }) : [{ label: 'Amazon', note: 'What a click costs', href: makerHref('bid', { market }) }, { label: 'eBay', note: 'The rate of a listing, or a keyword bid', href: EBAY_NEW_RULE }], newHeld = onlyEbay ? mayRules : held

  // Back from the maker: its rule is open and says so, once.
  const [saved, setSaved] = useState<{ id: string; kind: SavedKind } | null>(null)
  useSavedRule(useCallback((id: string, kind: SavedKind) => setSaved({ id, kind }), []))

  // ── the list of rules ──
  const lines = useMemo(() => (rules ? all.filter((r) => !isBrain(r) && !!r.archived === archived && (!modes.length || modes.includes(r.mode.set)) && (!rShows.includes('waiting') || r.waiting > 0) && (!rShows.includes('changed') || r.changed7d.bids > 0))
    .sort((a, b) => Number(isEbay(a)) - Number(isEbay(b)) || (places.get(a.id) ?? 0) - (places.get(b.id) ?? 0)).map((r) => lineOf(bidPage, r, draft, places.get(r.id) ?? null, blockOfRule(r))) : null), [rules, all, archived, modes, rShows, places, draft, blockOfRule])
  const brainLine = useMemo(() => (brain && !archived ? lineOf(bidPage, brain, {}, null, pageBlock) : null), [brain, archived, pageBlock]), rule = ruleId ? byId.get(ruleId) ?? null : null, ruleTab = tab ?? (rule?.waiting && saved?.id !== rule.id ? 'waiting' : 'what'), brainTab = brainTabOf(q.get('tab'))
  const nav = (order: () => string[], current: string, onGo: (id: string) => void, noun: string) => { const ids = order(); return { ids: ids.includes(current) ? ids : [current], current, onGo, noun } }
  const cell = (id: string | null) => () => (id ? document.querySelector<HTMLElement>(`.ag-row[row-id="${CSS.escape(id)}"] :is([col-id="rule"], [col-id="keyword"])`) : null)
  const bid = bidId ? k.byId.get(bidId) ?? null : null, bidTo = bidToOf(q.get('to')), askTask = bidTasks.ask
  // "Set it by hand" of a take-back that the rule may not do: the window to change this bid opens once, with the old number in it. Nothing is sent by that.
  useEffect(() => { if (!bid || bidTo === null) return; if (!changeHeld([bid], canBids)) askTask({ kind: 'change', rows: [bid], to: bidTo }); put({ to: null }) }, [bid, bidTo, canBids, askTask, put])
  const viewSwitch = { views: onlyEbay ? EBAY_VIEWS : VIEWS, view, onView: (v: string) => goView(v) }

  // What was just saved, with the way back: in the open window, else above the list.
  const news = said && <div ref={newsAt} className="ads-b-line" role="status" data-tone={said.tone}><span>{said.words}</span>{said.back && <Button size="xs" variant="link" heldReason={backing ? 'Taking back…' : null} onClick={() => void (async () => { setBacking(true); const r = await said.back!(); setBacking(false); setSaid(r) })()}><Swap now={backing ? 'Taking back…' : 'Take back'} all={['Taking back…']} /></Button>}<Button size="xs" variant="link" onClick={() => setSaid(null)}>Close</Button></div>
  return (
    <AdsPage title={onlyEbay ? EBAY_TITLE : TITLE} subtitle={onlyEbay ? EBAY_SUB : SUB} where={WHERE} actions={<Button size="sm" asChild><AdsLink href="/marketing/ads/changelog?what=bid"><History size={13} aria-hidden /> Change log</AdsLink></Button>}>
      <MetricStrip metrics={tiles} />
      {others > 0 && view === 'rules' && markets && <div className="ads-b-line"><span><b>{plural(others, 'rule')}</b> {others === 1 ? 'works' : 'work'} only in other markets</span><Button size="xs" variant="link" onClick={() => where.set({ markets: null, places: null })}>Show all markets</Button></div>}
      {!opened && news}
      {amazon && filter.state === 'failed' && <NotRead what="The lists of the filters" onRetry={filter.retry}>{filter.active ? 'You see all rules until they are read.' : 'You can work without them.'}</NotRead>}
      {amazon && read.err && read.answer && <NotRead what="The rules" onRetry={() => void read.load()}>You see the rules of before. {read.err}</NotRead>}
      {eb.error && <NotRead what="The eBay rules" onRetry={() => void eb.load()}>{onlyEbay ? '' : 'The list shows Amazon only. '}{eb.error}</NotRead>}
      {onlyEbay && view === 'rules' && <div className="ads-b-line"><span>Rules that take a listing out, or stop a keyword, stand on the page of all eBay rules.</span><AdsLink className="ads-link" href="/marketing/ads/ebay/automation">All eBay rules</AdsLink></div>}
      {view === 'rates' ? <EbayRates q={words} onWords={setWords} which={q.get('rate')} markets={ebayMarkets} testMode={where.places.some((p) => p.channel === 'EBAY' && isAdsTestMode(p.whyReadOnly))} views={viewSwitch.views} onView={viewSwitch.onView} onChanged={() => void gaps.again()} />
      : view === 'rules' ? (<>
        <RulesList page={bidPage} room={ROOM} brainMenu={brainMenu} unread={amazon && !!read.err && !read.answer} lines={amazon && read.err && !read.answer ? [] : lines} brain={brainLine} total={archived ? all.filter((r) => r.archived).length : plain.length} archivedCount={all.filter((r) => r.archived).length} viewSwitch={viewSwitch} filter={onlyEbay ? undefined : filter} modes={modes} shows={rShows} archived={archived} q={words} put={putList} clearAll={clearAll}
          draft={draft} setDraft={setDraft} tasks={ruleTasks} held={mayRules} newHeld={held} {...(onlyEbay ? { newHeld: mayRules } : {})} newHref={newRule} open={openRule} openOrder={(id) => show({ win: 'order', start: id })} order={rulesOrder}
          nothing={amazon && read.err && !read.answer ? <NotRead what="The rules" onRetry={() => void read.load()}>{read.err}</NotRead> : !all.some((r) => !isBrain(r)) && !filter.active ? <EmptyState title={onlyEbay ? 'No rule for a rate or a bid yet' : 'No bid rule yet'} description={onlyEbay ? 'A rule changes rates for you: for example, lower the rate of a listing whose ads cost too much.' : 'A rule changes bids for you: for example, lower the bid of a keyword that costs too much.'} action={newHeld ? undefined : <Button size="sm" variant="primary" asChild><AdsLink href={onlyEbay ? EBAY_NEW_RULE : makerHref('bid', { market })}>Make a rule</AdsLink></Button>} /> : undefined} />
        {onlyEbay && !archived && <EbayReady held={newHeld} />}
      </>) : <KeywordsList key={onlyEbay ? 'ebay' : 'all'} k={k} clashes={clashIds} viewSwitch={viewSwitch} onlyEbay={onlyEbay} filter={filter} who={who} shows={kShows} match={match} q={words} put={putList} clearAll={clearAll} tasks={bidTasks} may={may} setMay={setMay} open={openBid} order={bidsOrder} />}

      {ruleId && !making && (rule && isBrain(rule)
        ? <BrainWindow news={news} row={rule} tab={brainTab} onTab={(t) => put({ tab: t })} nav={nav(rulesOrder.current, ruleId, (id) => put({ rule: id, tab: null }), 'rule')} market={market} lists={lists} held={held} tasks={brainTasks} onClose={close} returnFocusTo={cell(ruleId)} />
        : rule ? <RuleWindow news={news} key={rule.id} rule={rule} tab={ruleTab} onTab={(t) => put({ tab: t })} nav={nav(rulesOrder.current, ruleId, (id) => put({ rule: id }), 'rule')} market={market} place={places.get(rule.id) ?? null} places={places.size} w={wait} tasks={ruleTasks} own={brainTasks} page={bidPage} held={heldFor(rule)} decideHeld={decideHeldFor(rule)} onChanged={() => void after()} onClose={close} returnFocusTo={cell(ruleId)} saved={saved?.id === rule.id ? saved.kind : null} onSavedSeen={() => setSaved(null)} />
          : <RuleDetailPending loading={!rules && !read.err} error={rules ? (filter.active ? 'Your filters leave this rule out.' : 'This rule is not in the list: it may work in another market, or be gone.') : read.err ? 'The rules could not be read.' : null} onRetry={() => { if (rules && filter.active) filter.clear(); else if (rules && markets) where.set({ markets: null, places: null }); else void read.load() }} onClose={close} returnFocusTo={cell(ruleId)} />)}
      {asksAt !== null && <AskWindow page={bidPage} calls={bidAsks} title={(n) => (n === 1 ? '1 bid change waits for you' : `${n} bid changes wait for you`)} subtitle="Take a tick away where you do not agree, or write your own number. A no changes nothing at the shop." news={news} rules={plain} w={wait} tab={asksAt} onTab={(t) => put({ asks: t === 'all' ? '1' : t })} held={mayDecide} onAuto={(r) => void ruleTasks.askModes({ [r.id]: 'AUTO' })} onChanged={() => void after()} onClose={close} />}
      {win === 'order' && <OrderWindow rules={read.answer?.rules ?? []} clashes={clash.data} error={clash.error} again={() => void clash.again()} start={q.get('start')} held={held} onKeywords={() => goView('keywords', { show: 'two' })} onSaved={(s) => { setSaid(s); void after() }} onClose={close} />}
      {bidId && view === 'keywords' && <KeywordWindow news={news} row={bid} loading={!k.rows && !k.error} onRetry={() => void k.load()} tab={keywordTabOf(q.get('tab'))} onTab={(t) => put({ tab: t })} nav={bid ? nav(bidsOrder.current, bidId, (id) => put({ bid: id }), 'keyword') : undefined} market={market} tasks={bidTasks} canGoal={canCampaigns && canAutomation} ask={wait.lines?.find((l) => l.target === bidId) ?? null} ruleOf={(id) => byId.get(id) ?? null} onAsks={(r) => show({ asks: r })} version={k.version} onClose={close} returnFocusTo={cell(bidId)} />}
      {ruleTasks.node}{brainTasks.node}{bidTasks.node}
      {making && <OpenMaker slug="bid" ruleId={q.get('ruleId')} initialMarket={market} />}
    </AdsPage>
  )
}
