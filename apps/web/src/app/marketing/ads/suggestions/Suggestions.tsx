'use client'

/**
 * Suggestions: every yes or no in one place, for Amazon and eBay. The most money stands first, every line is ticked, one Yes sends
 * all of them as one press with one Stop. The questions and their answers: `useQuestions.ts`; their words: `ask.ts`; old saved links
 * go on working (`fromOld`).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { CircleCheckBig, Diamond, ExternalLink, RefreshCw, RotateCcw, SlidersHorizontal } from 'lucide-react'
import { ADS_TODAY_KINDS, type AdsTodayAsk, type AdsTodayFrom, type AdsTodayJudge, type AdsTodayKind, type AdsTodayKinds, type AdsTodayLog, type AdsTodayRule, type AdsTodayStep, type AdsTodayView } from '@nexus/shared/ads-today'
import type { AdsTopBar } from '@nexus/shared/ads-top-bar'
import { Banner, Disclosure, EmptyState, Listbox, Modal, Tabs, type MenuItemDef } from '@/design-system/components'
import { useNarrow } from '@/design-system/components/useNarrow'
import type { GridApi, RowVerb } from '@/design-system/grid'
import { type FilterDimension } from '@/design-system/patterns'
import { Button, FilterChip } from '@/design-system/primitives'
import { usePermission } from '@/lib/auth/AuthProvider'
import Link from '@/lib/workspaces/Link'
import { AdsLink, AdsPage, marketName, useWhere } from '../_frame'
import { useFrameFacts } from '../_frame/FrameFacts'
import { sinceWords } from '../_frame/frameFacts'
import { StopWindow } from '../_frame/StopWindow'
import { whenCap, ymd } from '../campaigns/_manager/format'
import { lowestOf } from '../campaigns/_manager/lowest'
import { useRead } from '../campaigns/_manager/read'
import { post } from '../campaigns/_manager/send'
import { ListCard } from '../_parts/ListCard'
import { NotRead, ReadingLines } from '../_parts/states'
import { Swap } from '../_parts/Swap'
import { useSmall } from '../_parts/useSmall'
import { whereAsked } from '../_parts/whereAsked'
import { emitAdsChange } from '../rules-automation/_shared/adsBus'
import { inBusiness } from '../_shared/inBusiness'
import { serverWords } from '../_shared/serverWords'
import { useNews } from '../_shared/useNews'
import { ChangeWindow, type WentBack } from '../_today/ChangeWindow'
import { aloneCols } from '../_today/changeCols'
import { titleOf, underOf } from '../_today/change'
import { testModeOf, testWords } from '../_today/testMode'
import { useAddress } from '../_today/useAddress'
import { listOf, plural } from '../_today/values'
import { AloneWindow } from './AloneWindow'
import { ALL, byName, chosen, fromOld, grouped, heldOf, isChosen, keyDoes, KIND_LABEL, linkedToNothing, nameWords, noYesWords, ownOf, partOf, searchIn, STRONG, whereWords, type Choice, type Group } from './ask'
import { AskOne } from './AskOne'
import { doneCols, waitingCols, type Hands } from './cols'
import { columnsBefore } from './columnsBefore'
import { DoneOne } from './DoneOne'
import { LimitsWindow } from './LimitsWindow'
import { APPROVALS, RULES } from './links'
import { NotDone } from './NotDone'
import { answer, keyword, ownKept } from './send'
import { kindsFor } from './shopKinds'
import { Judge, StepCells, StepLine } from './Steps'
import { useQuestions } from './useQuestions'
import { BigYes, goesAtOnce, YesBar } from './YesBar'
import '../_today/today.css'

type View = AdsTodayView | 'alone'
/** On a phone the question is the name of its card, also when the list is grouped. */
const CARD = { name: { role: 'title' as const } }
const VIEWS: Array<{ value: View; label: string }> = [{ value: 'waiting', label: 'Waiting' }, { value: 'alone', label: 'Done by itself' }, { value: 'you', label: 'Done by you' }, { value: 'no', label: 'Said no' }, { value: 'old', label: 'Too old' }, { value: 'quiet', label: 'Quiet' }]
const FROM_WORDS: Readonly<Record<AdsTodayFrom, string>> = { rule: 'the questions of the rules', goal: 'the questions of the AI goals', idea: 'the ideas of Nexus', ebay: 'the questions of the eBay rules', asked: 'the questions in Approvals' }
const NOUN: Readonly<Record<View, [string, string]>> = { waiting: ['questions', 'question'], alone: ['changes in 7 days', 'change in 7 days'], you: ['yes in 30 days', 'yes in 30 days'], no: ['no in 30 days', 'no in 30 days'], old: ['in 30 days', 'in 30 days'], quiet: ['quiet', 'quiet'] }
const FOOT: Readonly<Record<View, string>> = {
  waiting: '', alone: '', you: 'You can take a yes back as long as the button is there. The judge does not look at these: it only judges what Nexus did alone.',
  no: 'After a no, Nexus asks again after 7 days, but only if it is still true.', old: 'A question goes away by itself when it is not true any more for 3 days.', quiet: 'Quiet things come back on their day, or when you wake them up. Quiet holds the whole keyword or campaign, for all rules.',
}
/** What Nexus does alone, by the makers of the change log. */
const ALONE = 'rule,brain,schedule,budget,goal,engine'
const ALONE_KIND: Readonly<Record<AdsTodayKind, string>> = { bid: 'bid,start_bid,rate,rate_cap', budget: 'budget', place: 'place_top,place_rest,place_page,places', new: 'keyword_new', block: 'block', ai: '', other: '' }
const EMPTY = { title: 'Nothing waits for you', text: 'All questions are answered. Nexus looks again every 15 minutes, and the number in the menu tells you when something new comes.' }
const NONE: ReadonlySet<string> = new Set()
/** Why an idea is left out, in words. */
const LEFT: Readonly<Record<string, string>> = { notEnabled: 'its campaign is off', noTarget: 'no ACoS goal of yours', noTargetSetByYou: 'no ACoS goal of yours', brain: 'the Brain decides there', leverHeld: 'the Brain decides there, or you locked it', muted: 'on quiet', marketMuted: 'its market is on quiet', otherAds: 'Sponsored Brands or Display, change it at Amazon', atOwnLimit: 'at a limit of yours', lately: 'changed in the last 3 days, the numbers do not show it yet', overOwnLimit: 'far over your highest bid, change it on Bids' }
const leftWords = (by: Record<string, number>): string => listOf(Object.entries(by).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n}: ${LEFT[k] ?? k.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()}`))
const toOptions = (of: readonly string[]) => [...new Set(of)].sort((a, b) => a.localeCompare(b)).map((x) => ({ value: x, label: x }))

export function Suggestions() {
  const [q, put] = useAddress(fromOld), where = useWhere(), phone = useNarrow(), facts = useFrameFacts()
  const mayCampaigns = usePermission('ads.campaigns.manage'), mayRules = usePermission('ads.automation.manage')
  const held = mayCampaigns ? null : 'Needs the permission to change campaigns', heldRules = mayRules ? null : 'Needs the permission to change ads automation'
  const heldFor = (...asks: readonly AdsTodayAsk[]) => heldOf(asks, held, heldRules)
  const amazon = whereAsked('amazon', where), ebay = whereAsked('ebay', where), ready = where.ready && where.list.state !== 'reading', onlyEbay = ebay.on && !amazon.on
  const rawTab = q.get('tab') ?? 'all', tab = (ADS_TODAY_KINDS as readonly string[]).includes(rawTab) ? (rawTab as AdsTodayKind) : 'all', rawView = q.get('view') as View | null, view: View = VIEWS.some((v) => v.value === rawView) ? rawView! : 'waiting', lists = view === 'alone' ? 'waiting' : view

  // ── what there is, and what was said to it ──
  const openId = q.get('open'), win = q.get('win'), older = q.get('older') === '1', bar = useRead<AdsTopBar>('/advertising/top-bar'), testing = testModeOf(bar.data), inTest = testWords(testing, { amazon: amazon.on, ebay: ebay.on }), s = useQuestions({ ready, view: lists, older, amazon, ebay, test: testing.amazon, paused: !!openId || !!win }), { lines: all, told, parts, broken, reads } = s
  const kindsRead = useRead<AdsTodayKinds>('/advertising/today/kinds'), rulesAgain = kindsRead.again, judgeRead = useRead<AdsTodayJudge>('/advertising/today/judge')
  // The five answers come at their own time, and the most money stands first: shown one by one, the rows would jump. So the list waits for all
  // of them, but never longer than this; then it says what it still reads.
  const [patient, setPatient] = useState(true)
  useEffect(() => { if (!ready) return; setPatient(true); const t = window.setTimeout(() => setPatient(false), 5000); return () => window.clearTimeout(t) }, [ready, lists])
  const nothingYet = !ready || (s.reading.length > 0 && (patient || !parts.some((p) => p.data?.items.length))), allBroken = ready && broken.length > 0 && s.reading.length === 0 && !parts.some((p) => p.data)
  const [off, setOff] = useState(NONE), [text, setText] = useState<Record<string, string>>({}), [result, setResult] = useState(false), /** To be tried again, with eBay among them: its window first. */ [sure, setSure] = useState<AdsTodayAsk[] | null>(null), [said, setSaid] = useState<{ tone: 'success' | 'danger'; title: string; more?: ReactNode; /** The list where it was pressed can stand far below. */ show?: true } | null>(null), news = useNews([said?.show ? said.title : null], { block: 'nearest', again: said }), [doing, setDoing] = useState<string | null>(null), busy = !!s.busy || !!doing
  const place = `${tab}|${view}`, lastPlace = useRef(place), { settle } = s
  useEffect(() => { if (lastPlace.current !== place) { lastPlace.current = place; settle(); setSaid(null) } }, [place, settle])

  const [choice, setChoice] = useState<Choice>(() => ({ ...ALL, waste: q.get('waste') === '1', who: q.get('who') ? [q.get('who')!] : [], strong: q.get('strong') ? [q.get('strong')!] : [] }))
  const group = (['rule', 'campaign', 'kind'].includes(q.get('group') ?? '') ? q.get('group') : 'none') as Group, ruleIds = q.get('rule'), help = q.get('help')
  // A saved link of the page before names a campaign, an ad group, a portfolio or a product by its id: the filter takes its name, once it is read.
  const wanted = useRef({ campaign: q.get('campaign'), group: q.get('adGroup'), portfolio: q.get('portfolio'), product: q.get('line') ?? q.get('product') })
  useEffect(() => {
    for (const k of ['campaign', 'group', 'portfolio', 'product'] as const) {
      const id = wanted.current[k], name = id ? all.find((a) => a[k]?.id === id)?.[k]?.name : null
      if (!name) continue
      wanted.current[k] = null; setChoice((c) => ({ ...c, [k]: [name] })); put({ [k === 'group' ? 'adGroup' : k]: null, ...(k === 'product' ? { line: null } : {}) })
    }
  }, [all, put])
  // Nothing waits for the one of the link: say so, or the whole list looks like its answer.
  const [seenNone, setSeenNone] = useState(false), noneOf = !seenNone && !nothingYet && s.reading.length === 0 && broken.length === 0 ? linkedToNothing(wanted.current, all) : null
  const ofRule = useMemo(() => (ruleIds ? all.filter((a) => a.by.id === ruleIds) : all), [all, ruleIds]), inTab = useMemo(() => (tab === 'all' ? ofRule : ofRule.filter((a) => a.kind === tab)), [ofRule, tab])
  const rows = useMemo(() => { const x = inTab.filter((a) => chosen(a, choice)); return view === 'waiting' ? grouped(x, group) : x }, [inTab, choice, group, view])
  const open_ = useCallback((a: AdsTodayAsk) => !told.get(a.id)?.ok, [told]), waiting = useMemo(() => rows.filter(open_), [rows, open_]), picked = useMemo(() => waiting.filter((a) => !off.has(a.id) && a.from !== 'asked'), [waiting, off])
  const offNow = useMemo(() => new Set([...off, ...rows.filter((a) => !open_(a) || a.from === 'asked').map((a) => a.id)]), [off, rows, open_])

  const [starting, setStarting] = useState(false), halted = facts.state?.halted === true, stopped = halted ? 'Everything is stopped: press Start first' : null
  const badOne = picked.find((a) => ownOf(a, text[a.id]).bad)

  // ── the answers ──
  const own = useCallback((a: AdsTodayAsk) => ownOf(a, text[a.id]).own, [text])
  const lookAgain = () => { setSaid(null); s.lookAgain(); rulesAgain() }
  /** What moved loses its tick: the yes was one to the value of before. A number of the person's own stays in its field. */
  const yes = async (asks: readonly AdsTodayAsk[], many = false) => {
    setSaid(null)
    const t = await s.yes(asks, own, many), moved = asks.filter((a) => t.get(a.id)?.fresh || t.get(a.id)?.read)
    if (moved.length) { setOff((o) => new Set([...o, ...moved.map((a) => a.id)])); setText((x) => ownKept(x, moved, own)) }
    return t
  }
  /** One yes from the list. What goes at once, without a Stop, opens its window first: there it says so beside the button. */
  const yesOne = (a: AdsTodayAsk) => (goesAtOnce(a) ? go(a.id) : void yes([a]))
  const say = (what: 'no' | 'quiet', asks: readonly AdsTodayAsk[], days: number | null = null, many = false) => { setSaid(null); return s.say(what, asks, days, many) }
  const stop = async (which: typeof s.canStop) => { const { n, late } = await s.stop(which); setSaid(late ? { tone: 'danger', title: n ? 'Not all of it was stopped' : 'Nothing was stopped', more: late } : { tone: 'success', title: `Stopped. Nothing was sent, and ${n === 1 ? 'the question waits' : `the ${n} questions wait`} again.` }) }
  const undo = async (asks: readonly AdsTodayAsk[]) => { const why = await s.undo(asks); setSaid(why ? { tone: 'danger', title: 'Not all of them wait again', more: why } : null) }
  const quiet = (f: (days: number | null) => void, one = true): MenuItemDef[] => [{ id: '7', label: 'Quiet for 7 days', onSelect: () => f(7), description: one ? 'No rule asks about this keyword or campaign in that time. Its other questions go away too' : undefined }, { id: '30', label: 'Quiet for 30 days', onSelect: () => f(30) }, { id: 'x', label: 'Quiet for good', onSelect: () => f(null), description: 'You find it under “Quiet” and can wake it up' }]
  const forKeyword = (a: AdsTodayAsk): MenuItemDef[] => (!a.target || a.does !== 'bid' || heldFor(a) ? [] : [
    { id: 'low', label: 'Lowest bid until I say more', description: 'The ad stays on and costs almost nothing', onSelect: () => void byHand(a, { bidCents: lowestOf({ channel: 'AMAZON', market: a.market, currency: a.currency }, 'bid') ?? 2 }, `“${a.name}” goes to the lowest bid.`) },
    { id: 'pause', label: 'Pause this keyword…', description: 'It stops at Amazon until you start it again', onSelect: () => setPausing(a) },
  ])
  const [pausing, setPausing] = useState<AdsTodayAsk | null>(null)
  const byHand = async (a: AdsTodayAsk, change: Parameters<typeof keyword>[1], good: string) => { setDoing('hand'); const why = await keyword(a.target!, change); setPausing(null); if (why) { setDoing(null); setSaid({ tone: 'danger', title: 'Not done', more: why }); return } s.put([a], await answer('no', [a])); setDoing(null); setSaid({ tone: 'success', title: good, more: 'The question is answered with it. You find the change in the change log.' }); emitAdsChange('ads.bid.changed'); s.mine() }

  // ── the windows ──
  const order = useRef<() => string[]>(() => rows.map((r) => r.id)), doneOrder = useRef<() => string[]>(() => []), aloneOrder = useRef<() => string[]>(() => [])
  const go = (id: string | null) => put({ open: id, t: null }, id !== null && !openId)
  const one = openId ? all.find((a) => a.id === openId || a.ref === openId) ?? null : null
  const answered = !!openId && !one && view === 'waiting' && ready && s.reading.length === 0 && !busy && !s.kept.has(openId)
  const limits = win?.startsWith('limits') ? ((ADS_TODAY_KINDS as readonly string[]).includes(win.slice(7)) ? (win.slice(7) as AdsTodayKind) : tab === 'all' ? 'bid' : tab) : null
  const [aloneRule, setAloneRule] = useState<{ rule: AdsTodayRule; kind: AdsTodayKind } | null>(null)
  const ruleFor = (a: AdsTodayAsk) => (a.by.kind === 'rule' || a.by.kind === 'ebay_rule' ? kindsRead.data?.kinds.flatMap((k) => k.rules.map((rule) => ({ rule, kind: k.kind }))).find((x) => x.rule.id === a.by.id) ?? null : null)
  const alone = (a: AdsTodayAsk) => { const r = ruleFor(a); return r && r.rule.step !== 'AUTO' ? () => { put({ open: null }); setAloneRule(r) } : null }
  useEffect(() => { if (!win?.startsWith('alone') || !kindsRead.data) return; const k = kindsRead.data.kinds.find((x) => x.kind === win.slice(6)), rule = k?.rules.find((r) => r.step === 'ASK') ?? k?.rules.find((r) => r.step !== 'AUTO'); put({ win: null }); if (k && rule) setAloneRule({ rule, kind: k.kind }); else put({ win: `limits-${win.slice(6) || 'bid'}` }) }, [win, kindsRead.data, put])

  // ── "Done by itself": the change log, without the hourly plans ──
  const [days] = useState(() => ({ from: ymd(new Date(Date.now() - 6 * 86_400_000)), to: ymd(new Date()) })), [alonePage, setAlonePage] = useState(1)
  const aloneQuery = new URLSearchParams({ ...where.query, ...days, maker: tab === 'ai' ? 'goal' : ALONE, ...(tab !== 'all' && ALONE_KIND[tab] ? { what: ALONE_KIND[tab] } : {}), ...(help ? { help } : {}), per: '200', page: String(alonePage) })
  const log = useRead<AdsTodayLog>(view === 'alone' && ready ? `/advertising/today/log?${aloneQuery}` : null, { strict: true }), change = view === 'alone' && openId ? log.data?.items.find((c) => c.id === openId) ?? null : null
  useEffect(() => { setAlonePage(1) }, [tab, help, where.query])
  const wentBack = (w: WentBack | null, words: string) => { go(null); log.again(); setSaid(w ? { tone: 'success', title: w.n === 1 ? '1 change went back' : `${w.n} changes of this look went back`, more: w.asks ? `“${w.rule}” is on Ask me now.${w.note ? ` ${w.note}` : ''}` : w.note ?? (w.rule ? `“${w.rule}” may do the same again at its next look.` : 'The old value is on its way to the shop.') } : { tone: 'success', title: words }) }
  const [judging, setJudging] = useState(false)
  const setJudge = async (s: AdsTodayStep) => { setJudging(true); const mode = { OFF: 'OFF', WATCH: 'OBSERVE', ASK: 'PROPOSE', AUTO: 'AUTO' }[s], { status, body } = await post({ method: 'POST', path: '/api/advertising/automation/engine-switch/auto-undo', body: { mode, confirm: true } }).catch(() => ({ status: 0, body: {} as Record<string, unknown> })); setJudging(false); if (status >= 200 && status < 300) judgeRead.again(); else setSaid({ tone: 'danger', title: 'The switch did not move', more: serverWords((body as { error?: string }).error, { status }) }) }

  // ── the keys: J K move, A yes, E no, P quiet; in the lists of what was answered R asks again ──
  const table = useRef<GridApi<AdsTodayAsk> | null>(null)
  // The rows are the same after an answer: only these cells say something new.
  const drawn = [s.canStop.length, busy, held, stopped, rows.filter((a) => ownOf(a, text[a.id]).bad).length].join('|')
  useEffect(() => { table.current?.refreshCells({ columns: ['why', 'next', 'age', 'actions'], force: true }) }, [told, drawn])
  // A number written in the window of a question stands in its row behind it too.
  const texts = useRef(text); texts.current = text
  useEffect(() => { if (openId) table.current?.refreshCells({ columns: ['next'], force: true }) }, [text]) // eslint-disable-line react-hooks/exhaustive-deps
  const keys = useRef<(k: string) => void>(() => {})
  keys.current = (k) => {
    const g = table.current
    const does = keyDoes(k, view)
    if (!g || !does || one || win || busy || aloneRule || pausing) return
    const at = g.getFocusedCell()?.rowIndex ?? -1, a = at >= 0 ? g.getDisplayedRowAtIndex(at)?.data : undefined
    if (does === 'next' || does === 'back') { const last = g.getDisplayedRowCount() - 1, next = Math.min(last, Math.max(0, at < 0 ? 0 : at + (does === 'next' ? 1 : -1))), size = g.paginationGetPageSize(); if (last < 0) return; g.paginationGoToPage(Math.floor(next / size)); g.ensureIndexVisible(next); g.setFocusedCell(next, 'name'); return }
    if (does === 'again') { if (a && !heldFor(a)) void wake([a]); return }
    if (!a || !open_(a) || heldFor(a) || a.from === 'asked') return
    if (does === 'yes' && !noYesWords(a) && !stopped && !ownOf(a, text[a.id]).bad) yesOne(a)
    if (does === 'no') void say('no', [a])
    if (does === 'quiet') void say('quiet', [a], 7)
  }
  useEffect(() => {
    const on = (e: KeyboardEvent) => { const t = e.target as HTMLElement | null; if (e.metaKey || e.ctrlKey || e.altKey || t?.closest('input, textarea, select, [contenteditable], [role=dialog], [role=menu], [role=listbox]')) return; const k = e.key.toLowerCase(); if ('jkaepr'.includes(k) && k.length === 1) { e.preventDefault(); keys.current(k) } }
    window.addEventListener('keydown', on); return () => window.removeEventListener('keydown', on)
  }, [])

  // ── eBay looks once a day: a look now can change something, so it is asked ──
  const [ebayLook, setEbayLook] = useState(false), ebayAuto = (kindsRead.data?.kinds ?? []).flatMap((k) => k.rules).filter((r) => r.channel === 'ebay' && r.step === 'AUTO').length
  const letEbayLook = async () => { setDoing('ebay'); const { status, body } = await post({ method: 'POST', path: '/api/ebay-ads/automation/evaluate', body: {} }).catch(() => ({ status: 0, body: {} as Record<string, unknown> })); setDoing(null); setEbayLook(false); if (status >= 200 && status < 300) { lookAgain(); setSaid({ tone: 'success', title: 'The eBay rules looked now. New questions stand in the list.' }) } else setSaid({ tone: 'danger', title: 'The eBay rules did not look', more: serverWords((body as { error?: string }).error, { status, shop: 'eBay' }) }) }

  // ── the list ──
  const count = (k: AdsTodayKind | 'all') => (view === 'waiting' ? ofRule : all).filter((a) => (k === 'all' || a.kind === k) && open_(a)).length
  const kinds = ADS_TODAY_KINDS.filter((k) => !onlyEbay || !['place', 'ai'].includes(k) || k === tab), known = view !== 'alone' && !nothingYet
  const tabs = [{ id: 'all', label: 'All', count: known ? count('all') : undefined }, ...kinds.map((k) => ({ id: k, label: onlyEbay && k === 'bid' ? 'Rates and bids' : KIND_LABEL[k], count: known ? count(k) : undefined }))]
  const [had] = useState(columnsBefore), small = useSmall(1180), least = useSmall(900), room = least ? 'least' : small ? 'small' : 'all', cols = useMemo(() => waitingCols(tab === 'all', group, had, room), [tab, group, had, room]), changeCols = useMemo(() => aloneCols((c) => goRef.current(c.id)), []), goRef = useRef(go); goRef.current = go
  const actRef = useRef<(a: AdsTodayAsk) => void>(() => {}); actRef.current = (a) => { if (view === 'you' && a.done?.shop !== 'held' && a.done?.shop !== 'refused') go(a.id); else void wake([a]) }
  const dcols = useMemo(() => doneCols(view, (a) => actRef.current(a), () => Date.now(), (a) => heldOf([a], held, heldRules)), [view, held, heldRules])
  const wake = async (asks: readonly AdsTodayAsk[]) => { const t = await s.say(view === 'quiet' ? 'wake' : 'again', asks), bad = [...t.values()].filter((x) => !x.ok), n = t.size - bad.length; settle(); go(null); s.again(); setSaid(bad.length ? { tone: 'danger', title: `${plural(bad.length, 'question')} did not come back`, more: bad[0]!.words } : { tone: 'success', title: view === 'quiet' ? `${plural(n, 'thing')} awake again. When a rule still wants it, it asks at its next look.` : `${plural(n, 'question')} waits again under “Waiting”.` }) }
  const hands: Hands = { textOf: (id) => texts.current[id], onText: (id, t) => { texts.current = { ...texts.current, [id]: t }; setText((x) => ({ ...x, [id]: t })) }, toldOf: (id) => told.get(id) }
  const multi = (key: keyof typeof partOf, label: string, options = toOptions(inTab.flatMap((a) => partOf[key](a) ?? []))): FilterDimension => ({ key, label, kind: 'multiselect', value: choice[key], onChange: (v) => setChoice((c) => ({ ...c, [key]: v })), options: key === 'market' ? options.map((o) => ({ ...o, label: marketName(o.value) })) : options, searchable: true })
  const range = (key: 'money' | 'cost' | 'sales' | 'acos' | 'age', label: string, unit: '€' | '%' | '' = ''): FilterDimension => ({ key, label, kind: 'range', min: choice[key].min, max: choice[key].max, unit, onChange: (min, max) => setChoice((c) => ({ ...c, [key]: { min, max } })) })
  const clear = () => { setChoice(ALL); put({ rule: null, waste: null, who: null, strong: null }) }
  const strongOnes = inTab.filter((a) => a.strong === 'high' && open_(a)).length, onlyStrong = choice.strong.length === 1 && choice.strong[0] === STRONG.high, setStrong = (v: boolean) => { setChoice((x) => ({ ...x, strong: v ? [STRONG.high!] : [] })); put({ strong: v ? STRONG.high! : null }) }
  const filters = [multi('product', 'Product'), multi('who', 'Who asks'), multi('rule', 'Rule'), ...(view === 'waiting' ? [{ key: 'waste', label: 'Only pure waste', kind: 'toggle', value: choice.waste, onChange: (v: boolean) => { setChoice((c) => ({ ...c, waste: v })); put({ waste: v ? '1' : null }) } } as FilterDimension, { key: 'only-strong', label: `Only strong${strongOnes ? `, ${strongOnes}` : ''}`, kind: 'toggle', value: onlyStrong, onChange: setStrong } as FilterDimension] : [])]
  const moreFilters = [multi('portfolio', 'Portfolio'), multi('campaign', 'Campaign'), multi('group', 'Ad group'), range('money', 'Money a month', '€'), range('cost', 'Ads cost', '€'), range('sales', 'Sales', '€'), range('acos', 'ACoS', '%'), range('age', 'Asked for days'), { ...multi('strong', 'How strong', Object.values(STRONG).map((v) => ({ value: v, label: v }))), /* "Only strong" beside it says it already: one choice counts once. */ ...(onlyStrong && view === 'waiting' ? { value: [] } : {}) } as FilterDimension, multi('market', 'Market')]
  const setTab = (t: string) => put({ tab: t === 'all' ? null : t, open: null, help: null }), setView = (v: string) => put({ view: v === 'waiting' ? null : v, older: null, open: null, help: v === 'alone' ? help : null })
  const leftOut = reads.idea.data?.leftOut, elsewhere = reads.asked.data?.elsewhere ?? 0, cut = parts.filter((p) => p.data && p.data.total > p.data.items.length)
  const wide = where.choice.channels === null && where.choice.markets === null && where.choice.places === null
  const wentWell = (s.big?.ids ?? []).filter((id) => told.get(id)?.ok).length, notDone = (s.big?.ids ?? []).filter((id) => told.get(id) && !told.get(id)!.ok)
  const nothing = isChosen(choice) || ruleIds ? <EmptyState icon={<CircleCheckBig size={28} aria-hidden />} title="No question fits this choice" description="Other questions wait: take a filter away." action={<Button onClick={clear}>Show all questions</Button>} />
    : view !== 'waiting' ? <EmptyState title={view === 'quiet' ? 'Nothing is on quiet' : older ? 'Nothing here yet' : 'Nothing here in 30 days'} description={FOOT[view]} />
      : <EmptyState icon={<CircleCheckBig size={28} aria-hidden />} title={tab === 'other' ? 'No other questions today' : wide ? EMPTY.title : 'Nothing waits here'} description={tab === 'other' ? 'Here come questions about stock, products that compete with each other, and your share of the search.' : wide ? EMPTY.text : `${where.words}: all questions are answered. More may wait in other places.`}
        action={<span className="ads-row">{!wide && <Button onClick={where.clear}>Show all places</Button>}<Button onClick={() => setView('alone')}>See what Nexus did by itself</Button><Button asChild><AdsLink href={RULES}>Make a rule</AdsLink></Button></span>} />
  // How far Nexus goes, with the rules of the chosen shops alone.
  const kindLines = kindsFor(kindsRead.data?.kinds ?? null, { amazon: amazon.on, ebay: ebay.on })
  const facts_ = <StepCells kinds={kindLines} error={!!kindsRead.error} only={kinds} onKind={setTab} bidLabel={onlyEbay ? 'Rates and bids' : undefined} head={!phone} onLimits={() => put({ win: 'limits-bid' }, true)} />

  return (
    <AdsPage where title="Suggestions" subtitle="Nexus asks, you say yes or no. The most money stands first."
      actions={<><Button size="sm" title={`${reads.rule.at ? `Read ${whenCap(new Date(reads.rule.at).toISOString())}. ` : ''}Amazon rules look every 15 minutes, eBay rules once a day`} onClick={() => { lookAgain(); if (ebay.on && !held) setEbayLook(true) }}><RefreshCw size={13} aria-hidden /> Look again now</Button><Button size="sm" onClick={() => put({ win: `limits-${tab === 'all' ? 'bid' : tab}` }, true)}><SlidersHorizontal size={13} aria-hidden /> Limits</Button></>}>
      <Tabs ariaLabel="Kind" size="lg" overflow="scroll" tabs={tabs} active={tab} onChange={setTab} />
      {halted && <Banner tone="danger" title={`Everything is stopped ${sinceWords(facts.state!.haltedAt)}`} action={<Button size="sm" onClick={() => setStarting(true)}>Start again</Button>}>You can say no, or put a question on quiet. A yes is not possible and is not kept for later: press Start first.</Banner>}
      {inTest && <Banner tone="warning" title={`Test mode: nothing goes to ${inTest}`}>A yes is only written down, so that you can try everything.</Banner>}
      {held && <Banner tone="info" title="You may look, but not answer">{held}.</Banner>}
      {said && <div ref={news} tabIndex={-1} className="ads-news"><Banner tone={said.tone} title={said.title} onDismiss={() => setSaid(null)}>{said.more}</Banner></div>}
      {view === 'waiting' && s.news && <Banner tone="info" title={s.news.more ? `${plural(s.news.more, 'new question')} came in` : 'The questions changed'} action={<Button size="sm" onClick={lookAgain}><RefreshCw size={13} aria-hidden /> Show them</Button>}>The list stays as it is until you say so, so that no line jumps away under your hand.</Banner>}
      {noneOf && <Banner tone="info" title={`Nothing in this list is about ${noneOf}`} onDismiss={() => { wanted.current = { campaign: null, group: null, portfolio: null, product: null }; setSeenNone(true); put({ campaign: null, adGroup: null, portfolio: null, product: null, line: null }) }}>Your link asked for it. You see everything else here.</Banner>}
      {answered && <Banner tone="info" title="This question was answered already, or it is not true any more" action={<Button size="sm" onClick={() => put({ open: null, view: 'you', tab: null })}>See what became of it</Button>} onDismiss={() => go(null)}>You came from a letter or a message that is older.</Banner>}
      {ruleIds && view === 'waiting' && known && <p className="ads-sub">Only the questions of {ofRule[0] ? `“${byName(ofRule[0])}”` : 'one rule'}. <Button size="xs" variant="link" onClick={() => put({ rule: null })}>Show all questions</Button></p>}
      {view === 'alone' && onlyEbay ? <p className="ads-sub">eBay is not judged yet: it tells its sales up to 30 days late. Planned: did it help, 30 days after each change of a rate.</p>
        : view === 'alone' ? <Judge j={judgeRead.data} error={!!judgeRead.error} pick={help} onPick={(p) => put({ help: p })} onStep={(s) => void setJudge(s)} busy={judging} held={heldRules} />
        : tab === 'all' ? (phone ? <Disclosure summary="What may Nexus do alone?">{facts_}</Disclosure> : facts_)
          : <StepLine kind={tab} k={kindLines?.find((k) => k.kind === tab) ?? null} error={!!kindsRead.error} onLimits={() => put({ win: `limits-${tab}` }, true)} onAlone={() => setView('alone')} />}
      {!allBroken && broken.length > 0 && view !== 'alone' && <NotRead what={listOf(broken.map((b) => FROM_WORDS[b.from])).replace(/^./, (x) => x.toUpperCase())} onRetry={s.again}>They are not in this list. This does not mean that none waits.</NotRead>}
      {s.reading.length > 0 && !nothingYet && view !== 'alone' && <p className="ads-sub" role="status">Still reading {listOf(s.reading.map((p) => FROM_WORDS[p.from]))}…</p>}

      {view === 'alone' ? (log.error && !log.data ? <NotRead what="What Nexus did" onRetry={() => log.again()}>This does not mean that nothing changed.</NotRead> : <ListCard key="alone" noun={NOUN.alone[0]} one={NOUN.alone[1]} rows={log.data?.items ?? null} total={log.data?.total ?? 0} cols={changeCols} searchIn={(c) => `${titleOf(c)} ${underOf(c)} ${c.by ?? ''} ${c.why ?? ''}`} remember="today-alone" kind="two-line"
        views={VIEWS} view={view} onView={setView} onOpen={(c) => go(c.id)} order={aloneOrder} cardSub={underOf} nothing={<EmptyState title={help ? 'No change with this answer in 7 days' : 'Nexus did nothing alone in 7 days'} description={help ? 'The judge looks after a week, so its answers are often about older changes. Look at more days in the change log.' : 'Rules on Ask me wait for your yes. Rules on Auto show here what they did.'} action={help ? <Button onClick={() => put({ help: null })}>Show all</Button> : undefined} />} />)
        : allBroken ? <NotRead what="Your suggestions" onRetry={s.again}>This does not mean that nothing waits. Rules on Auto go on as before, and nothing that needs your yes happens without you. {broken[0]!.error}</NotRead>
          : nothingYet ? <ReadingLines rows={12} label="the suggestions" />
            : view === 'waiting' ? <div className="ads-t-allticked"><ListCard<AdsTodayAsk> key="waiting" noun="questions" rows={rows} total={inTab.length} cols={cols} searchIn={searchIn} remember={`today-questions${group === 'none' ? '' : '-grouped'}`} kind="two-line" searchWords="Search"
              views={VIEWS} view={view} onView={setView} filters={filters} more={moreFilters} onClear={clear} picks={phone ? undefined : { off: offNow, onOff: (next) => setOff(new Set([...next].filter((id) => { const a = rows.find((r) => r.id === id); return !a || (open_(a) && a.from !== 'asked') }))) }} table={table} handlers={hands as unknown as Record<string, unknown>} order={order} onOpen={(a) => go(a.id)}
              verbs={(a) => { const t = told.get(a.id), wait = s.canStop.find((x) => x.id === a.id); return a.from === 'asked' ? [] : t?.ok ? (wait ? [{ label: 'Stop', onClick: () => void stop(s.canStop.filter((x) => x.pressId === wait.pressId)), ariaLabel: () => `Stop: ${nameWords(a)}` }] : t.words.startsWith('No') || t.words === 'Quiet' ? [{ label: 'Undo', onClick: () => void undo([a]), ariaLabel: () => `Ask me again: ${nameWords(a)}` }] : []) : [
                { label: goesAtOnce(a) ? 'Yes…' : 'Yes', onClick: () => yesOne(a), disabled: () => noYesWords(a) ?? heldFor(a) ?? stopped ?? ownOf(a, text[a.id]).bad ?? (busy ? 'One moment' : null), ariaLabel: () => `Yes: ${nameWords(a)}` }, { label: 'No', onClick: () => void say('no', [a]), disabled: () => heldFor(a) ?? (busy ? 'One moment' : null), ariaLabel: () => `No: ${nameWords(a)}` }] as unknown as RowVerb<AdsTodayAsk>[] }}
              rowMenu={(a) => { const alone_ = alone(a); return a.from === 'asked' ? [{ id: 'ap', label: 'Answer it in Approvals', href: inBusiness(APPROVALS), target: '_blank' }] : [...(told.get(a.id)?.ok || heldFor(a) ? [] : quiet((d) => void say('quiet', [a], d))), { id: 's1', separator: true }, ...(alone_ && !heldRules ? [{ id: 'a', label: 'Always do this alone…', onSelect: alone_ }] : []), { id: 'o', label: 'Look at the question', onSelect: () => go(a.id) }, ...forKeyword(a)] }} rowMenuName={(a) => `More for ${nameWords(a)}`}
              card={CARD} cardSub={whereWords} actions={phone ? (strongOnes > 0 || onlyStrong) && <FilterChip pressed={onlyStrong} count={strongOnes} onClick={() => setStrong(!onlyStrong)}>Only strong</FilterChip> : <Listbox size="sm" width={158} ariaLabel="Put together by" value={group} onChange={(v) => put({ group: v === 'none' ? null : v })} options={[{ value: 'none', label: 'Not grouped' }, { value: 'rule', label: 'By rule' }, { value: 'campaign', label: 'By campaign' }, { value: 'kind', label: 'By kind' }]} />} nothing={nothing} />
              <div className="ads-t-note under"><span><Diamond size={10} fill="currentColor" className="ads-t-pure" aria-hidden />Pure waste: it never sold, so a yes costs you no sale.</span><span>Only a yes without a changed number counts for Auto.</span>
                {cut.map((p) => <span key={p.from}><b>You see {p.data!.items.length.toLocaleString('en-GB')} of {p.data!.total.toLocaleString('en-GB')}</b> of {FROM_WORDS[p.from]}: answer some, or choose one kind.</span>)}
                {!!leftOut?.total && (tab === 'all' || tab !== 'ai') && <span title={leftWords(leftOut.by)}>{plural(leftOut.total, 'more idea')} left out: {leftWords(leftOut.by)}.</span>}
                <span className="ads-t-keys">Keys: <kbd className="nds-kbd">J</kbd> <kbd className="nds-kbd">K</kbd> move · <kbd className="nds-kbd">A</kbd> yes · <kbd className="nds-kbd">E</kbd> no · <kbd className="nds-kbd">P</kbd> quiet</span></div>
              {elsewhere > 0 && (tab === 'all' || tab === 'other') && <p className="ads-sub ads-t-else">{plural(elsewhere, 'more question')} {elsewhere === 1 ? 'waits' : 'wait'} in Nexus Commerce. <Link className="ads-link" href={APPROVALS} target="_blank">Open Approvals <ExternalLink size={12} aria-hidden className="ads-t-out" /></Link></p>}
            </div>
              : <ListCard<AdsTodayAsk> key={view} noun={NOUN[view][0]} one={NOUN[view][1]} rows={rows} total={inTab.length} cols={dcols} table={table} searchIn={searchIn} remember={`today-${view}`} kind="two-line" searchWords="Search" views={VIEWS} view={view} onView={setView} filters={filters} more={moreFilters.filter((f) => !['money', 'strong'].includes(f.key))} onClear={clear} order={doneOrder} onOpen={(a) => go(a.id)} cardSub={whereWords} nothing={nothing}
                bulk={view === 'you' ? undefined : (list, done) => <Button size="sm" variant="primary" heldReason={heldFor(...list)} disabled={busy} onClick={() => void wake(list).then(done)}><RotateCcw size={13} aria-hidden /> {view === 'quiet' ? 'Wake up' : 'Ask me again:'} {list.length}</Button>} />}
      {view === 'alone' ? <p className="ads-sub">A bid can go back for 24 hours, a budget or a place for 7 days. The answer “did it help” comes after a week: then set the value by hand. {log.data && log.data.total > log.data.items.length && <><b>You see {log.data.items.length} of {log.data.total.toLocaleString('en-GB')}.</b> <Button size="xs" variant="link" onClick={() => setAlonePage(alonePage * 200 >= log.data!.total ? 1 : alonePage + 1)}>Show the next ones</Button> </>}<AdsLink className="ads-link" href="/marketing/ads/changelog">All changes, with the hourly plans</AdsLink></p> : view !== 'waiting' && known && <p className="ads-sub">{FOOT[view]}{view !== 'quiet' && <> {older ? 'You see all that Nexus kept, at most 1,000 of each kind.' : 'You see the last 30 days.'} <Button size="xs" variant="link" onClick={() => put({ older: older ? null : '1' })}>{older ? 'Show only 30 days' : 'Show older'}</Button></>}{!phone && view !== 'you' && rows.length > 0 && <> <span className="ads-t-keys">Keys: <kbd className="nds-kbd">J</kbd> <kbd className="nds-kbd">K</kbd> move · <kbd className="nds-kbd">R</kbd> {view === 'quiet' ? 'wake up' : 'ask me again'}</span></>}</p>}

      {view === 'waiting' && known && <YesBar s={s} picked={picked} of={waiting.length} held={heldFor(...picked)} heldYes={heldFor(...picked) ?? stopped ?? (badOne ? `“${nameWords(badOne)}”: ${ownOf(badOne, text[badOne.id]).bad}` : null)} test={testing} onYes={(asks) => void yes(asks, true)} onNo={() => void say('no', picked, null, true)} quiet={quiet((d) => void say('quiet', picked, d, true), false)}
        onStop={() => void stop(s.canStop.filter((w) => s.big!.ids.includes(w.id)))} onUndo={() => void undo(s.big!.ids.flatMap((id) => (told.get(id)?.ok ? s.kept.get(id) ?? [] : [])))} onGood={() => { if (notDone.length) setResult(true); else { settle(); s.again() } }} />}

      {one && view === 'waiting' && <AskOne a={one} ids={order.current()} onGo={(id) => put({ open: id })} onClose={() => go(null)} tab={q.get('t') ?? 'why'} onTab={(t) => put({ t: t === 'why' ? null : t })} text={text[one.id]} onText={(t) => setText((x) => ({ ...x, [one.id]: t }))} heldYes={heldFor(one) ?? stopped ?? (busy ? 'One moment' : null)} held={heldFor(one)} told={told.get(one.id)}
        onYes={() => void yes([one]).then((t) => { if (t.get(one.id)?.ok) go(null) })} onNo={() => void say('no', [one]).then((t) => { if (t.get(one.id)?.ok) go(null) })} quiet={quiet((d) => void say('quiet', [one], d).then(() => go(null)))} onAlone={heldRules ? null : alone(one)} more={forKeyword(one)} />}
      {one && view !== 'waiting' && view !== 'alone' && <DoneOne a={one} view={view} ids={doneOrder.current()} held={heldFor(one)} onGo={(id) => put({ open: id })} onClose={() => go(null)} onAgain={() => void wake([one])} onBack={(left) => { go(null); s.again(); setSaid({ tone: 'success', show: true, title: left?.part ? '1 yes went back, not all of it' : '1 yes went back', more: left ? `${left.words}.` : 'The old value is on its way to the shop.' }) }} />}
      {change && <ChangeWindow c={change} ids={aloneOrder.current()} onGo={(id) => put({ open: id })} onClose={() => go(null)} held={held} onDone={wentBack} />}
      {result && <NotDone went={wentWell} lines={notDone.map((id) => { const a = s.kept.get(id)!, t = told.get(id)!; return { ask: a, told: t, own: own(t.seen ?? a) } })} onLook={() => { setResult(false); settle(); s.again() }} onAgain={s.big?.say === 'yes' ? (asks) => { setResult(false); if (asks.some(goesAtOnce)) setSure(asks); else void yes(asks, true) } : null} />}
      {sure && <BigYes asks={sure} onClose={() => { setSure(null); setResult(true) }} onYes={(asks) => { setSure(null); void yes(asks, true) }} />}
      {limits && <LimitsWindow kind={limits} onKind={(k) => put({ win: `limits-${k}` })} kinds={kindLines} error={kindsRead.error} onRetry={() => kindsRead.again()} asks={all.filter(open_)} held={heldRules} onClose={() => put({ win: null })} onAuto={(rule, kind) => { put({ win: null }); setAloneRule({ rule, kind }) }} onSaid={(title, bad) => setSaid({ tone: bad ? 'danger' : 'success', title })} onChanged={() => { kindsRead.again(); s.again() }} />}
      {aloneRule && <AloneWindow rule={aloneRule.rule} kind={aloneRule.kind} judge={judgeRead.data} held={heldRules} onClose={() => setAloneRule(null)} onLimits={() => { const { kind } = aloneRule; setAloneRule(null); put({ win: `limits-${kind}` }, true) }} onDone={(title) => { setAloneRule(null); kindsRead.again(); setSaid({ tone: 'success', title }) }} />}
      {pausing && <Modal open onClose={() => setPausing(null)} size="sm" title={`Pause “${pausing.name}”?`} subtitle={pausing.campaign?.name} footer={<><Button onClick={() => setPausing(null)}>Cancel</Button><Button variant="primary" disabled={busy} onClick={() => void byHand(pausing, { status: 'PAUSED', applyImmediately: true }, `“${pausing.name}” is paused.`)}>Pause it</Button></>}><p>It stops at Amazon at once, until you start it again. The lowest bid does almost the same: the ad stays on and costs almost nothing.</p></Modal>}
      {ebayLook && <Modal open onClose={() => setEbayLook(false)} size="sm" title="Let the eBay rules look now too?" subtitle="They look by themselves once a day." footer={<><Button onClick={() => setEbayLook(false)}>Not now</Button><Button variant="primary" disabled={doing === 'ebay'} onClick={() => void letEbayLook()}><Swap now={doing === 'ebay' ? 'Looking…' : 'Let them look'} all={['Looking…', 'Let them look']} /></Button></>}><p>{ebayAuto ? `${plural(ebayAuto, 'eBay rule')} ${ebayAuto === 1 ? 'is' : 'are'} on Auto and may change rates or bids at eBay at once. ` : 'None of them is on Auto, so nothing changes at eBay. '}The others only ask. The questions of Amazon were read again already.</p></Modal>}
      {starting && <StopWindow mode="start" onClose={() => setStarting(false)} onDone={facts.readState} />}
    </AdsPage>
  )
}
