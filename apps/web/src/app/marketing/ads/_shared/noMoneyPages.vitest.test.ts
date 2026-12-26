/**
 * Every page of the ads that shows money, drawn whole (with its effects, every tab and every list) with the real answers of the server for
 * three people: the owner, one who sees what the ads cost and sold (that is all the money an Operations manager sees), and one who sees no
 * money at all. The server takes the amounts out of the answers; a page may not break on that, and may not make a zero, "no sale" or
 * "none" of it.
 *
 * The answers stand in noMoneyAnswers.json. apps/api/src/routes/ads-money-rights.vitest.test.ts keeps them true: it asks the server the
 * same questions and compares. A page that asks something new: run this file with NEXUS_WRITE_ANSWERS=1 (it writes the question down), then
 * that one with NEXUS_WRITE_ANSWERS=1 (it writes the answer).
 */
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { act, createElement, type ComponentType, type ReactElement, type ReactNode } from 'react'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { patched, type Patch } from '@/lib/testing/patched'
import { read, smallPage, type SmallNode } from '@/lib/testing/small-dom'
import { CHANGE_NEEDS_MONEY } from './whole'

// The questions of a page hold the first and the last hour of a day of the person who looks: here always in Rome, on every machine.
vi.hoisted(() => { process.env.TZ = 'Europe/Rome' })
const page = vi.hoisted(() => ({ who: 'all' as string, moved: new Set<() => void>(), /** Parts of a page that are still loaded. */ parts: 0, go: (_: string) => {} }))
vi.mock('next/navigation', async () => {
  const { useMemo, useSyncExternalStore } = await import('react'), at = () => globalThis.location.pathname + globalThis.location.search
  const use = () => useSyncExternalStore((f) => { page.moved.add(f); return () => { page.moved.delete(f) } }, at, at), go = (href: string) => page.go(href), router = { push: go, replace: go, prefetch() {}, back() {}, refresh() {}, forward() {} }
  return { useRouter: () => router, usePathname: () => use().split('?')[0], useSearchParams: () => { const u = use(); return useMemo(() => new URLSearchParams(u.split('?')[1] ?? ''), [u]) }, useParams: () => ({}), notFound() { throw new Error('not found') }, redirect() {}, permanentRedirect() {}, useSelectedLayoutSegment: () => null, useSelectedLayoutSegments: () => [], useServerInsertedHTML() {} }
})
vi.mock('next/dynamic', async () => {
  const { createElement: make, lazy, Suspense } = await import('react')
  return { default: (load: () => Promise<{ default?: ComponentType } | ComponentType>) => { const L = lazy(async () => { page.parts++; const m = await load().finally(() => { page.parts-- }) as { default?: ComponentType }; return { default: m.default ?? (m as unknown as ComponentType) } }); return (p: object) => make(Suspense, { fallback: null }, make(L as ComponentType, p)) } }
})
vi.mock('next/link', async () => { const { createElement: make } = await import('react'); return { default: ({ href, children, prefetch: _p, replace: _r, scroll: _s, ...rest }: { href: unknown; children?: ReactNode; [k: string]: unknown }) => make('a', { ...rest, href: String(href) }, children) } })
// A person of this test holds every right to work with the ads. Which money they see is the question here.
vi.mock('@/lib/auth/AuthProvider', () => { const has = (p: string) => !p.startsWith('financials.') || page.who === 'all' || (page.who === 'spend' && p === 'financials.adspend.view'); return { usePermission: has, useAuth: () => ({ user: { id: 'u1', permissions: [] }, status: 'authenticated', has }), Can: ({ permission, children, fallback = null }: { permission: string; children: ReactNode; fallback?: ReactNode }) => (has(permission) ? children : fallback), AuthProvider: ({ children }: { children: ReactNode }) => children } })
/** The grid as a plain table: every row and every column, also the ones that a person switches on, each drawn by the page's own renderer. */
vi.mock('ag-grid-react', async () => {
  const { createElement: make, useLayoutEffect, useRef } = await import('react')
  type Col = { colId?: string; field?: string; headerName?: string; children?: Col[]; valueGetter?: (p: object) => unknown; valueFormatter?: (p: object) => string; cellRenderer?: unknown; cellRendererSelector?: (p: object) => { component?: unknown; params?: object } | undefined; cellRendererParams?: object }
  const flat = (cs: Col[]): Col[] => cs.flatMap((c) => (c.children ? flat(c.children) : [c]))
  const Gui = ({ of }: { of: () => unknown }) => { const ref = useRef<HTMLSpanElement>(null); useLayoutEffect(() => { ref.current!.replaceChildren(of() as Node) }); return make('span', { ref }) }
  const Cell = ({ c, data, context, i }: { c: Col; data: object; context: unknown; i: number }) => {
    const base = { data, node: { data, id: String(i), rowPinned: undefined, isSelected: () => false }, rowIndex: i, colDef: c, column: { getColId: () => c.colId ?? c.field ?? '', getColDef: () => c }, context, api: undefined }
    const value = typeof c.valueGetter === 'function' ? c.valueGetter(base) : c.field ? (data as Record<string, unknown>)[c.field] : undefined, chosen = c.cellRendererSelector?.({ ...base, value }), draw = chosen?.component ?? c.cellRenderer
    const p = { ...base, value, valueFormatted: typeof c.valueFormatter === 'function' ? c.valueFormatter({ ...base, value }) : undefined, ...(c.cellRendererParams ?? {}), ...(chosen?.params ?? {}) }
    // The cell of the buttons is a memo that measures itself in the real grid: it has no words of its own, and its value is the line.
    if (typeof draw !== 'function') return make('span', null, String(p.valueFormatted ?? (typeof value === 'object' ? '' : value ?? '')))
    return (draw as { prototype?: { getGui?: unknown } }).prototype?.getGui ? make(Gui, { of: () => { const r = new (draw as new () => { init(p: object): void; getGui(): unknown })(); r.init(p); return r.getGui() } }) : make(draw as ComponentType<object>, p)
  }
  const Table = ({ rowData, pinnedBottomRowData, columnDefs, context }: { rowData?: object[] | null; pinnedBottomRowData?: object[] | null; columnDefs?: Col[] | null; context?: unknown }) => make('table', null, make('tbody', null, ...[...rowData ?? [], ...pinnedBottomRowData ?? []].map((data, i) => make('tr', { key: i }, ...flat(columnDefs ?? []).map((c, j) => make('td', { key: j }, make(Cell, { c, data, context, i })))))))
  return { AgGridReact: Table, useGridCellEditor() {}, useGridFilter() {} }
})

/** `other`: who got another status than the owner, as 403. */
type Answer = { status: number; all: unknown; none?: Patch; spend?: Patch; other?: Partial<Record<string, number>> }
const FILE = path.join(__dirname, 'noMoneyAnswers.json'), writes = process.env.NEXUS_WRITE_ANSWERS === '1', answers = JSON.parse(readFileSync(FILE, 'utf8')) as Record<string, Answer | null>
const asked = new Set<string>(), fresh = new Set<string>(), said: string[] = []
let waits = 0, root: { render(x: ReactElement): void; unmount(): void } | null = null, dom: ReturnType<typeof smallPage>

const READS = /\/(hourly-plans\/(touch|writes|hours)|money-pages\/(hours|empty-hours)|rule-maker\/try)$/
beforeAll(async () => {
  dom = smallPage('http://localhost:3000/marketing/ads', page.moved); page.go = dom.go
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-20T13:30:00Z') })
  // What a page asks a moment later (the comparison, a search that waits for the typing to end) belongs to it: nobody waits for that here.
  const wait = globalThis.setTimeout; vi.stubGlobal('setTimeout', (f: () => void, ms?: number, ...a: never[]) => wait(f, ms && ms <= 1000 ? Math.min(ms, 2) : ms, ...a))
  const words = (a: unknown[]) => a.map((x) => (x instanceof Error ? x.stack ?? x.message : String(x))).join(' ')
  vi.spyOn(console, 'error').mockImplementation((...a) => { const t = words(a); if (!/not wrapped in act|not configured to support act|unique "key"|cannot be a (child|descendant)|cannot contain|non-boolean attribute|does not recognize/.test(t)) said.push(t.slice(0, 600)) })
  vi.stubGlobal('fetch', async (input: unknown, init: { method?: string; body?: string } = {}) => {
    const u = new URL(String((input as { url?: string }).url ?? input), 'http://localhost:3000'), method = (init.method ?? 'GET').toUpperCase(), key = `${method} ${u.pathname.replace(/^\/backend/, '')}${u.search}${init.body ? ` ${init.body}` : ''}`
    if (method !== 'GET' && !READS.test(u.pathname)) return new Response('{"ok":true}', { status: 200 })
    asked.add(key)
    const a = answers[key]
    if (!a) fresh.add(key)
    waits++; await Promise.resolve(); setTimeout(() => { waits-- }, 0)
    return new Response(JSON.stringify(a ? patched(a.all, page.who === 'all' ? undefined : a[page.who as 'none']) : { error: 'nobody wrote this answer down' }), { status: a ? a.other?.[page.who] ?? a.status : 503, headers: { 'content-type': 'application/json' } })
  })
}, 60_000)
afterAll(() => { if (writes) writeFileSync(FILE, `{\n${[...asked].sort().map((k) => `${JSON.stringify(k)}: ${JSON.stringify(answers[k] ?? null)}`).join(',\n')}\n}\n`); vi.useRealTimers() })

/**
 * Until nothing moves any more. While a part of the page is still loaded or a question is still open it goes on waiting, however slow the
 * machine is (the time of the test itself ends it); a page that only keeps moving gets 400 looks.
 */
const settle = async () => { let was = '', same = 0; const open = () => waits > 0 || page.parts > 0; for (let looks = 0, all = 0; same < 3 && looks < 400 && all < 20_000; all++) { if (!open()) looks++; await act(async () => { await new Promise((r) => setTimeout(r, 5)) }); const now = dom.document.body.textContent; if (!open() && now === was) same++; else same = 0; was = now } }
async function draw(who: string, href: string, of: ReactElement): Promise<{ words: string; said: string[]; broke: string[] }> {
  const { createRoot } = await import('react-dom/client'), { WhereProvider } = await import('../_where/WhereProvider'), { AdsMarketplaceProvider } = await import('../_shell/MarketplaceContext')
  // One that broke may break once more when it goes: the next one starts on an empty page anyway.
  try { if (root) await act(async () => root!.unmount()) } catch { /* it is gone */ }
  page.who = who; said.length = 0; dom.document.body.replaceChildren(); dom.go(href)
  const box = dom.document.body.appendChild(dom.document.createElement('div'))
  root = createRoot(box as unknown as Element, { onUncaughtError: (e) => { said.push(`BROKE ${String((e as Error)?.stack ?? e).slice(0, 700)}`) } })
  try { await act(async () => root!.render(createElement(AdsMarketplaceProvider, null, createElement(WhereProvider, null, of)))); await settle() } catch (e) { said.push(`BROKE ${String((e as Error)?.stack ?? e).slice(0, 700)}`) }
  return { ...read(dom.document.body as SmallNode), broke: [...said] }
}

const P = '/marketing/ads', M = `${P}/campaigns`, R = `${P}/rules-automation`
const pages: Record<string, () => Promise<unknown>> = {
  manager: async () => (await import('../campaigns/_manager/AdManager')).AdManager, one: async () => (await import('../campaigns/_one/OneCampaign')).OneCampaign, portfolio: async () => (await import('../campaigns/_one/OnePortfolio')).OnePortfolio,
  bids: async () => (await import('../rules-automation/bid/Bids')).Bids, hours: async () => (await import('../rules-automation/dayparting/HourlyBids')).HourlyBids, plan: async () => (await import('../rules-automation/dayparting/HourlyPlan')).HourlyPlan,
  budgets: async () => (await import('../rules-automation/budget/Budgets')).Budgets, schedule: async () => (await import('../rules-automation/budget/BudgetSchedule')).BudgetSchedule, places: async () => (await import('../rules-automation/placement/Placements')).Placements,
  harvest: async () => (await import('../rules-automation/keyword-harvest/Harvest')).Harvest, waste: async () => (await import('../rules-automation/negative-targeting/Negatives')).Negatives, maker: async () => (await import('../rules-automation/_maker/RuleMakerPage')).RuleMakerPage,
  overview: async () => (await import('../_overview/Overview')).Overview, month: async () => (await import('../budget-manager/BudgetManager')).BudgetManager, asks: async () => (await import('../suggestions/Suggestions')).Suggestions,
  log: async () => (await import('../changelog/ChangeLog')).ChangeLog, health: async () => (await import('../health/Health')).Health, rank: async () => (await import('../rules-automation/keyword-tracker/RankShare')).RankShare,
  create: async () => (await import('../create/_start/Create')).Create, start: async () => (await import('../create/makers')).MakerAt,
  products: async () => (await import('../products/_list/Products')).Products, product: async () => (await import('../products/_one/ProductPage')).ProductPage, works: async () => (await import('../what-works/_works/WhatWorks')).WhatWorks,
  letter: async () => (await import('../letter/_letter/Letter')).Letter, calendar: async () => (await import('../calendar/_cal/Calendar')).Calendar, room: async () => (await import('../rules-automation/control-room/_room/ControlRoom')).ControlRoom,
  goals: async () => (await import('../ai-advertising/AiAdvertising')).AiAdvertising, goal: async () => (await import('../ai-advertising/new-goal/GoalMaker')).GoalPage, analytics: async () => (await import('../analytics/Analytics')).Analytics,
  reporting: async () => (await import('../reporting/Reporting')).Reporting, settings: async () => (await import('../settings/Settings')).Settings,
}
const SHEET = 'name,on,budget,spend,sales,acos,orders,roas,cpc,who,bwho,ads,portfolio,place,used,usedAvg,views,clicks,ctr,cvr,top,may,rules,goal,bids,limits,places,type,units,cpa,aov,asp,sameSales,other,otherPct,nS,kM'
const one = (id: string, channel = 'AMAZON', groupId?: string) => ({ id, channel, ...(groupId ? { groupId } : {}) })
type View = [page: string, href: string, props?: object]
const each = (words: readonly string[], f: (w: string) => View): View[] => words.map(f)
const VIEWS: View[] = [
  ...each(['products', 'portfolios', 'groups', 'keywords', 'searches', 'ads'], (l) => ['manager', `${M}?level=${l}`]), ['manager', `${M}?level=campaigns&cols=${SHEET}`], ['manager', `${M}?level=campaigns&graph=1`], ['manager', `${M}?chs=ebay&level=campaigns`], ['manager', `${M}?chs=ebay&level=ads`],
  ...each(['keywords', 'searches', 'blocked', 'products', 'groups', 'automation', 'settings', 'history'], (t) => ['one', `${M}/words?tab=${t}`, one('words')]), ...each(['keywords', 'products', 'settings'], (t) => ['one', `${M}/words/ad-groups/g-words?tab=${t}`, one('words', 'AMAZON', 'g-words')]),
  ...each(['products', 'automation', 'settings', 'history'], (t) => ['one', `${P}/ebay/campaigns/rates?tab=${t}`, one('rates', 'EBAY')]), ...each(['keywords', 'settings'], (t) => ['one', `${P}/ebay/campaigns/keys?tab=${t}`, one('keys', 'EBAY')]),
  ...each(['campaigns', 'pageone', 'words', 'automation', 'products', 'history'], (t) => ['portfolio', `${P}/portfolios/PF-1?tab=${t}`, { id: 'PF-1' }]),
  ['bids', `${R}/bid?mks=IT`], ['bids', `${R}/bid?mks=IT&view=keywords`], ['bids', `${R}/bid?mks=IT&asks=1`], ...each(['what', 'history', 'effect'], (t) => ['bids', `${R}/bid?mks=IT&rule=r-bid&tab=${t}`]), ...each(['why', 'history', 'goal'], (t) => ['bids', `${R}/bid?mks=IT&view=keywords&bid=t-words&tab=${t}`]),
  ['hours', `${R}/dayparting`], ['hours', `${R}/dayparting?view=campaigns`], ['hours', `${R}/dayparting?plan=hours`], ['plan', `${R}/dayparting/new`], ['plan', `${R}/dayparting/new?plan=hours`],
  ['budgets', `${R}/budget`], ['budgets', `${R}/budget?view=schedules`], ['budgets', `${R}/budget?view=schedules&schedule=plan`], ['budgets', `${R}/budget?rule=r-budget`], ['schedule', `${R}/budget/new-schedule?schedule=plan`], ['schedule', `${R}/budget/new-schedule?campaigns=words`],
  ['places', `${R}/placement`], ['places', `${R}/placement?view=rules`], ['places', `${R}/placement?row=words`], ['harvest', `${R}/keyword-harvest?show=all&mks=IT`], ['harvest', `${R}/keyword-harvest?view=sources&mks=IT`],
  ...each(['wasting', 'stopped', 'words', 'rules'], (v) => ['waste', `${R}/negative-targeting?view=${v}&show=all&mks=IT`]), ['maker', `${R}/bid/new-bid?ruleId=r-bid`, { kind: 'bid' }], ['maker', `${R}/budget/new-budget?ruleId=r-budget`, { kind: 'budget' }],
  ['overview', P], ...each(['portfolio', 'campaign', 'channel', 'market', 'day'], (v) => ['overview', `${P}?by=${v}`]), ...each(['share', 'clicks', 'profit'], (v) => ['overview', `${P}?chart=${v}`]), ['overview', `${P}?chs=amazon`], ['overview', `${P}?chs=ebay`], ...each(['money', 'days', 'camps'], (t) => ['overview', `${P}?open=lamp&tab=${t}`]),
  ...each(['plan', 'gap-cost', 'gap-no_ad', 'gap-rules', 'ebay-pause'], (w) => ['overview', `${P}?win=${w}`]),
  ['month', `${P}/budget-manager`], ...each(['products', 'portfolios', 'channels'], (b) => ['month', `${P}/budget-manager?by=${b}`]), ...each(['open=amazon-IT', 'win=next', 'm=2026-02', 'tab=campaigns', 'tab=campaigns&view=map', 'tab=campaigns&open=words', 'tab=campaigns&open=words&t=groups', 'tab=pools', 'tab=pools&open=a:pool', 'tab=moves'], (q) => ['month', `${P}/budget-manager?${q}`]),
  ['asks', `${P}/suggestions`], ...each(['view=alone', 'view=you', 'view=no', 'view=old', 'open=rule:s1', 'open=rule:s3', 'tab=budget', 'win=limits'], (q) => ['asks', `${P}/suggestions?${q}`]),
  ['log', `${P}/changelog`], ...each(['view=runs', 'view=controls', 'view=weeks', 'view=weeks&week=2026-03-09'], (q) => ['log', `${P}/changelog?${q}`]), ['health', `${P}/health`], ...each(['days=30', 'view=quiet', 'view=fixed'], (q) => ['health', `${P}/health?${q}`]),
  ...each(['view=keywords', 'view=market', 'view=rules'], (q) => ['rank', `${R}/keyword-tracker?at=IT&${q}`]),
  ['create', `${P}/create`], ...each(['before', 'excel'], (t) => ['create', `${P}/create?tab=${t}`]), ...each(['simple', 'super-wizard', 'quick', 'guided', 'single', 'replicate', 'sponsored-brands', 'sponsored-display', 'ebay-general', 'ebay-priority', 'ebay-smart', 'ebay-offsite'], (m) => ['start', `${P}/create/${m}`, { maker: m }]),
  ['products', `${P}/products`], ...each(['view=money', 'view=ads', 'win=cost'], (q) => ['products', `${P}/products?${q}`]), ...each(['plan', 'sizes', 'words', 'money', 'stock', 'history'], (t) => ['product', `${P}/products/lamp?tab=${t}`, { id: 'lamp' }]), ['product', `${P}/products/lamp?win=stage`, { id: 'lamp' }],
  ['works', `${P}/what-works`], ['letter', `${P}/letter`], ['letter', `${P}/letter?week=2026-03-02`], ['calendar', `${P}/calendar`],
  ['room', `${R}/control-room`], ...each(['tab=campaigns', 'tab=campaigns&by=portfolio', 'tab=next', 'tab=map', 'win=trouble', 'win=nobody', 'open=rule:r-bid', 'open=rule:r-bid&in=limits', 'open=rule:r-bid&in=did'], (q) => ['room', `${R}/control-room?${q}`]),
  ['goals', `${P}/ai-advertising`], ...each(['open=lamps', 'open=lamps&gtab=waiting', 'open=lamps&gtab=built', 'open=lamps&gtab=did', 'open=lamps&gtab=limits', 'asks=1', 'tab=brain', 'tab=brain&open=lamp:IT', 'tab=brain&open=lamp:IT&btab=would', 'tab=brain&open=lamp:IT&btab=camps', 'tab=brain&open=lamp:IT&btab=limits'], (q) => ['goals', `${P}/ai-advertising?${q}`]),
  ['goal', `${P}/ai-advertising/new-goal`], ['goal', `${P}/ai-advertising/new-goal?mode=edit&goal=lamps`],
  ...each(['market', 'ours', 'audiences'], (t) => ['analytics', `${P}/analytics?tab=${t}`]), ...each(['business', 'brand', 'explorer', 'hours', 'reports'], (t) => ['reporting', `${P}/reporting?tab=${t}`, { reports: 12 }]),
  ...each(['start', 'connections', 'trust', 'limits', 'limits&open=IT', 'automation', 'alerts', 'people'], (t) => ['settings', `${P}/settings?tab=${t}`]),
]
/**
 * What a person wrote into a rule or a plan is no number of the business: its limits, its checks and the budget it sets stay readable. So does
 * the price in the shop, the tax of the country in it and the price without it, and the brakes that Nexus has from the start (500 in one hour, or in one change).
 */
const READABLE = /€\s?(163\.63|873\.83|14\.09|61\.13|427\.93|513\.71|19\.13|389\.41|509\.59|167\.64|91\.89|417\.70|30\.23|137\.41)|[−-]€0\.00|€500(?!\d)/g
/** The rule maker's own words, and what the shops take at least: the same for everybody. */
const EXAMPLE = /For example|under 20 clicks or €10|(of|out of) (€100|100 €)|Often used|€5 spent|Spent in 60 days €20 |on €50|at (least|most) €\d|Set to €10\b|or €10\)|lowest is €1\b|under €1\.00|€0\.0[25]\b/
/** What a new campaign starts with before anybody typed: the same plain numbers for everybody. No amount of the test's business is one of them. */
const START = /€\s?(0\.00|0\.05|3\.00|0|0\.40|5\.00|6|12|12\.00|20|30|37\.50|150\.00|152|365|412\.50|1,140|4,560|12,540)(?![\d.]*\d)/g
const AMOUNT = /[€£$]\s?\d|\d\s?€/, ZERO = /€\s?0(\.00)?(?![\d.])/g, NONSENSE = /\bNaN\b|\bundefined\b|\bnull\b|Infinity|[–—] → [–—]|\[object/
const count = (t: string, w: RegExp) => (t.match(w) ?? []).length

describe('the pages of the ads, for who may see all, some and none of the money', () => {
  it.each(VIEWS)('%s %s', async (of, href, props) => {
    const it = createElement(await pages[of]!() as ComponentType<object>, props ?? {}), all = await draw('all', href, it)
    expect(all.broke).toEqual([]); expect(all.words.length).toBeGreaterThan(200)
    for (const who of ['none', 'spend'] as const) {
      const got = await draw(who, href, it), lines = [...got.words.split('\n'), ...got.said], whole = [got.words, ...got.said].join('\n'), owner = [all.words, ...all.said].join('\n')
      expect(got.broke, `${who}: the page broke`).toEqual([])
      expect(lines.filter((l) => NONSENSE.test(l)), `${who}: this says nothing`).toEqual([])
      for (const [w, what] of [[ZERO, 'a zero'], [/no sale\b/gi, '"no sale"']] as const) expect(count(whole, w), `${who}: ${what} more often than the owner sees it`).toBeLessThanOrEqual(count(owner, w))
      // A rule is changed with its money limit: who did not get it reads why the save is held, and never a start value in its place.
      if (of === 'maker') { expect([who, whole.includes(CHANGE_NEEDS_MONEY)]).toEqual([who, who === 'none']); if (who === 'none') expect(whole).not.toMatch(/\[?100\.00\]?/) }
      // Rank & share counts a search without an ad cost as 0: for who may not see money that is hidden too.
      if (who === 'none' && of === 'rank') expect(count(whole, ZERO), 'a zero of hidden money').toBe(0)
      if (who === 'none') expect(lines.filter((l) => AMOUNT.test(l.replace(READABLE, '').replace(of === 'start' || of === 'goal' ? START : /$^/, '')) && !EXAMPLE.test(l)), 'an amount of money').toEqual([])
    }
    if (!writes) expect([...fresh], 'questions without an answer in the file').toEqual([])
  }, 60_000)
})
