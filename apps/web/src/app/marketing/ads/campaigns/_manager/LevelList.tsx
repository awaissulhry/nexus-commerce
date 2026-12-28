'use client'

/**
 * One list of the Ad Manager with everything a person does in it: the lines and their totals, the filters, what is ticked and
 * what is typed, the ⋯ of a line, and every window. The Ad Manager shows it for the chosen places; the page of one campaign,
 * one ad group or one portfolio shows the same list for what stands in it (`scope`). There is no second one.
 */
import dynamic from 'next/dynamic'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Bookmark, Columns3, Download, Info, Link2, Plus, RefreshCw, Rows3, Star } from 'lucide-react'
import type { AdsManagerCampaignLine, AdsManagerGroupLine, AdsManagerKeywordLine, AdsManagerLevel, AdsManagerPortfolioLine, AdsManagerProductLine, AdsManagerSearchLine } from '@nexus/shared/ads-manager'
import { EmptyState, Listbox, Menu, ToolbarButton, type MenuItemDef } from '@/design-system/components'
import { EditModeBar, PreferencesModal } from '@/design-system/patterns'
import { Button } from '@/design-system/primitives'
import { useRouter } from '@/lib/workspaces/navigation'
import { useWorkspaceHref } from '@/lib/workspaces/useWorkspace'
import { useWhere } from '../../_frame'
import { CAMPAIGN_COLUMNS, SETS, columnsOf, widthsFromOld, type SetId } from './columnSets'
import { planOf, heldWhy, shopHeldWhy, type Line, type Step } from './changes'
import { adColumns, campaignColumns, groupColumns, keywordColumns, portfolioColumns, productColumns, searchColumns, type CellWorld, type Col } from './columns'
import { EditHere, type EditAt } from './EditHere'
import { filterBar } from './filterBar'
import { count, dayWords, money, percent, readNumber } from './format'
import { levelWords } from './levels'
import { ManagerList } from './ManagerList'
import { RowMenu, type MenuAt } from './RowMenu'
import { Go, NotRead, Reading, useCopy } from './parts'
import { getJson, linesPath, useChoices, useCompare, useLines } from './read'
import { isLine, lineRow, productRows, totalRows, type Opened, type Row } from './rows'
import { searchUse } from './searchUse'
import type { Outcome } from './send'
import { wrote } from './send'
import { bidPlan, type SmallLine } from './small'
import { keepIn, stored } from './stored'
import { filtersOn, nextView, withView, type ManagerView } from './view'
import type { Opening } from './windows/Windows'

const Windows = dynamic(() => import('./windows/Windows').then((m) => m.Windows), { ssr: false })

const ADS = '/marketing/ads'
const WIDTHS_KEY = 'nexus.ads.manager.widths', OLD_WIDTHS = 'h10-am-col-widths-v1', OWN_KEY = 'nexus.ads.manager.columns', LEVEL_COLS_KEY = 'nexus.ads.manager.columns.levels'

/** Typed in the list and not saved: nothing of it went anywhere. */
export interface Draft { line: Line | SmallLine; budget?: number; acos?: number | null; bid?: number }

/** What the list stands in: then its lines need no name of it, and its filters do not ask for it. */
export interface Scope { in: 'campaign' | 'group' | 'portfolio'; id: string; name: string; channel: string; market: string | null; /** Its ad groups, for the filter; null while they are read. */ groups?: ReadonlyArray<{ id: string; name: string }> | null }

export interface LevelListIn {
  view: ManagerView
  set: (change: Partial<ManagerView>) => void
  replace: (query: string) => void
  /** The question to the API: the places, and what the list stands in. */
  query: Record<string, string>
  ready: boolean
  phone: boolean
  onlyEbay: boolean
  testMode: boolean
  scope?: Scope
  channels: readonly string[]
  /** Look at one channel only (the campaigns of a product there). */
  onChannel?: (channel: string) => void
  /** The choice of places is what makes the list empty: look at all of them. */
  onEverywhere?: () => void
  /** All products together: the numbers of the tiles. */
  whole?: { tacos?: string; profit?: string }
  /** How many lines the level has without a filter. */
  all?: number | null
  /** The rules stand open beside the list: lines can take one. */
  dock?: boolean
  /** Something was written: what else the page shows of it is read again. */
  onChanged?: (o: readonly Outcome[]) => void
  /** The buttons at the right of the bar, after the tools. */
  actions?: ReactNode
  /** What a line's ⋯ or a ticked bar can do only on this page. */
  /** Amazon's idea of each bid · who sets the rate of the listings. */
  ideas?: ReadonlyMap<string, number>
  rate?: CellWorld['rate']
  extra?: { menu?: (row: Row) => MenuItemDef[]; bulk?: (rows: Row[]) => ReactNode; act?: (what: string, row: Row, el: HTMLElement) => boolean; open?: (row: Row) => boolean }
  noun?: { one: string; many: string; search?: string }
  /** Sums the totals of ad groups carry beside the money. */
  sums?: CellWorld['sums']
  /** Columns this place has no use for, by id. */
  without?: readonly string[]
  empty?: ReactNode
}

export function useLevelList({ view, set, replace, query, ready, phone, onlyEbay, testMode, scope, channels, onChannel, onEverywhere, whole, all: allLines, dock = false, onChanged, actions, extra, noun, empty, ideas, rate, without, sums }: LevelListIn) {
  const router = useRouter(), inBusiness = useWorkspaceHref()
  const { level } = view
  const words = { ...levelWords(level, onlyEbay), ...(noun ? { ...noun, search: noun.search ?? levelWords(level, onlyEbay).search } : {}) }
  // The columns a person chose for this level: in the address, else the last ones of this browser.
  const [levelCols, setLevelCols] = useState<Partial<Record<AdsManagerLevel, string[]>>>({})
  useEffect(() => { setLevelCols(stored(LEVEL_COLS_KEY, (x) => (x ?? {}) as typeof levelCols, {})) }, [])
  const chosenCols = level === 'campaigns' ? null : view.cols ?? levelCols[level] ?? null
  const asking = useMemo(() => (level === 'keywords' && chosenCols && !view.cols ? { ...view, cols: chosenCols } : view), [view, level, chosenCols])
  const lines = useLines(asking, query, ready)
  const compare = useCompare(lines.data, view, query, !lines.waiting)
  const choices = useChoices(query, ready && !!lines.data && !scope)

  // ── what is ticked, typed, opened ──
  const [picked, setPicked] = useState<{ rows: Row[]; all: boolean }>({ rows: [], all: false })
  const [pickingAll, setPickingAll] = useState(false)
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [edit, setEdit] = useState<EditAt | null>(null)
  const [menu, setMenu] = useState<MenuAt<Row> | null>(null)
  const [opening, setOpening] = useState<Opening | null>(null)
  const [columnsOpen, setColumnsOpen] = useState(false)
  const [products, setProducts] = useState<Record<string, Opened | undefined>>({})
  const [shut, setShut] = useState<ReadonlySet<string>>(new Set())
  const [typed, setTyped] = useState<Record<string, string>>({})
  const [widths, setWidths] = useState<Record<string, number>>({})
  useEffect(() => { setWidths({ ...stored(OLD_WIDTHS, widthsFromOld, {}), ...stored(WIDTHS_KEY, (x) => x as Record<string, number>, {}) }) }, [])

  const asked = `${withView('', { ...view, graph: false })}|${JSON.stringify(query)}`
  useEffect(() => { setPicked({ rows: [], all: false }); setMenu(null); setEdit(null) }, [asked])
  useEffect(() => { setProducts({}); setShut(new Set()) }, [level, query, view.days])

  const again = useCallback(() => { lines.again(); setProducts({}) }, [lines.again])
  const told = useRef(onChanged); told.current = onChanged
  /** After a window did something: read again what it changed. */
  const changed = useCallback((outcomes: readonly Outcome[]) => {
    if (!outcomes.some((o) => wrote(o) || o.state === 'stopped' || o.state === 'back')) return
    const done = new Set(outcomes.filter((o) => wrote(o)).map((o) => o.step.line.key))
    setDrafts((d) => Object.fromEntries(Object.entries(d).filter(([k]) => !done.has(k))))
    lines.again(); setProducts({}); told.current?.(outcomes)
  }, [lines.again])

  // ── the lines ──
  const answer = lines.data
  const narrowedNow = filtersOn(view) > 0 || !!view.q
  const world = useRef<CellWorld>(null as unknown as CellWorld)
  const opened = useMemo(() => new Set([...Object.keys(products).filter((k) => products[k]), ...shut]), [products, shut])
  world.current = {
    phone, opened, draft: Object.fromEntries(Object.entries(drafts).map(([k, d]) => [k, { budget: d.budget, acos: d.acos, bid: d.bid }])), inside: scope?.in, ideas, rate, sums: narrowedNow ? undefined : sums,
    campaignHref: (l) => (l.channel === 'EBAY' ? `${ADS}/ebay/campaigns/${l.id}` : `${ADS}/campaigns/${l.id}`),
    groupHref: (l) => (l.channel === 'EBAY' ? `${ADS}/ebay/campaigns/${l.campaign.id}/ad-groups/${l.id}` : `${ADS}/campaigns/${l.campaign.id}/ad-groups/${l.id}`),
    portfolioHref: (id) => `${ADS}/portfolios/${id}`,
  }
  const rows = useMemo((): Row[] => {
    if (!answer) return []
    return answer.level === 'products' ? productRows(answer.lines as AdsManagerProductLine[], phone ? {} : products, shut) : answer.lines.map((l) => lineRow(l))
  }, [answer, products, shut, phone])
  const narrowed = narrowedNow
  const totals = useMemo((): Row[] => {
    if (!answer || !answer.totals.length) return []
    if (answer.level === 'products') return [{ kind: 'product-total', key: 'total', name: `${narrowed ? 'These' : 'All'} ${answer.page.lines} products`, answer, ...(narrowed || !whole ? {} : { whole }) }]
    return totalRows(answer.totals, narrowed, scope && words)
  }, [answer, narrowed, whole, !scope, words.many]) // eslint-disable-line react-hooks/exhaustive-deps

  const productChannels = useMemo(() => { const has = [...new Set([...(answer?.totals ?? []).map((t) => t.channel), ...channels.map((c) => c.toUpperCase())])].filter((c) => c === 'AMAZON' || c === 'EBAY' || (answer?.totals ?? []).some((t) => t.channel === c)); return has.length ? has.sort() : ['AMAZON'] }, [answer, channels])
  const channelKey = productChannels.join()
  const cols = useMemo((): Col[] => {
    const all = drawn()
    return without?.length ? all.filter((c) => !without.includes(c.colId ?? '')) : all
    function drawn(): Col[] {
    const o = { phone, sort: { sort: answer?.sorted.by ?? view.sort, dir: answer?.sorted.dir ?? view.dir } }
    switch (level) {
      case 'products': return arranged(productColumns(world, { ...o, channels: channelKey.split(',') }), chosenCols)
      case 'portfolios': return arranged(portfolioColumns(world, { ...o, dock }), chosenCols)
      case 'groups': return arranged(groupColumns(world, o), chosenCols)
      case 'keywords': return arranged(keywordColumns(world, o), chosenCols)
      case 'searches': return arranged(searchColumns(world, o), chosenCols)
      case 'ads': return arranged(adColumns(world, { ...o, onlyEbay }), chosenCols)
      default: return campaignColumns(view.set, view.cols, onlyEbay, world, o)
    }
    }
  }, [without?.join(), sums?.keywords, level, chosenCols, view.set, view.cols, view.sort, view.dir, answer?.sorted.by, answer?.sorted.dir, onlyEbay, phone, dock, channelKey, scope?.in, rate?.by])

  // ── filters ──
  const bar = useMemo(() => filterBar(level, view, choices.data, typed, {
    pick: (key, values) => { const filters = { ...view.filters }; if (values.length) filters[key] = values; else delete filters[key]; set({ filters }) },
    range: (key, r) => { const ranges = { ...view.ranges }; if (r) ranges[key] = r; else delete ranges[key]; set({ ranges }) },
    type: (key, words) => setTyped((t) => ({ ...t, [key]: words })),
  }, scope, onlyEbay), [level, view, choices.data, typed, set, scope?.in, scope?.groups, onlyEbay]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── one line's product: its campaigns, read when it is opened ──
  const expand = useCallback((p: AdsManagerProductLine) => {
    if (products[p.id]) { setProducts((x) => ({ ...x, [p.id]: undefined })); return }
    setProducts((x) => ({ ...x, [p.id]: { lines: null } }))
    const v: ManagerView = { ...nextView(view, { level: 'campaigns' }), sort: 'spend', dir: 'desc', filters: { product: [p.id] }, ranges: {}, set: 'money', size: 100 }
    getJson<{ lines: AdsManagerCampaignLine[] }>(linesPath(v, query)).then((a) => setProducts((x) => (x[p.id] ? { ...x, [p.id]: { lines: a.lines } } : x))).catch((e: unknown) => setProducts((x) => ({ ...x, [p.id]: { lines: null, error: e instanceof Error ? e.message : String(e) } })))
  }, [products, view, query])

  const campaignsOf = (p: AdsManagerProductLine, channel?: string) => { if (channel) onChannel?.(channel); set({ level: 'campaigns', filters: { product: [p.id] }, ranges: {} }) }
  // A window can come in two steps (reading, then its content): when the last one goes, the keyboard is back where it was.
  const opener = useRef<HTMLElement | null>(null)
  const open = (o: Opening) => { opener.current = document.activeElement as HTMLElement | null; setOpening(o) }
  const closeWindow = useCallback(() => {
    setOpening(null)
    window.setTimeout(() => { if (document.activeElement !== document.body) return; const el = opener.current?.isConnected ? opener.current : document.querySelector<HTMLElement>('main [role=tab][aria-selected=true]'); el?.focus({ preventScroll: true }) }, 60) // "Look and save" is gone after a save: then the tab of the list
  }, [])
  const openChange = (campaigns: Line[], what = 'budget') => open({ kind: 'change', ids: campaigns.map((c) => c.id), what })

  // ── presses in the cells ──
  const onAct = (what: string, row: Row, el: HTMLElement) => {
    if (what === 'menu') { setMenu({ row, at: el.getBoundingClientRect(), el }); return }
    if (extra?.act?.(what, row, el)) return
    if (row.kind === 'channel') { if (what === 'shut') setShut((s) => { const n = new Set(s); if (!n.delete(row.key)) n.add(row.key); return n }); return }
    if (row.kind === 'more') { campaignsOf(row.product, row.channel); return }
    if (!isLine(row)) return
    const l = row.line, rect = el.getBoundingClientRect()
    if (l.level === 'products') { if (what === 'expand') expand(l); else open({ kind: 'product', id: l.id, tab: what === 'goal' ? 'goal' : 'money' }); return }
    if (l.level === 'portfolios') { if (what === 'cap') open({ kind: 'cap', line: l }); return }
    if (l.level === 'searches') { open({ kind: what === 'keyword' ? 'keyword' : 'block', lines: [l] }); return }
    if (l.level === 'campaigns') {
      if (what === 'budget' || what === 'acos') { setEdit({ row, field: what, at: rect, el, value: what === 'budget' ? (drafts[l.key]?.budget ?? l.settings?.budgetCents ?? null) : drafts[l.key]?.acos !== undefined ? drafts[l.key]!.acos! : l.settings?.targetAcosPct ?? null }); return }
      if (what === 'shop') { open({ kind: 'shop', line: l }); return }
      openChange([l], what === 'flip' ? 'onoff' : what); return
    }
    if (what === 'bid') { const b = l.level === 'groups' ? l.startBid : l.level === 'keywords' ? l.bid : null; setEdit({ row, field: 'bid', at: rect, el, value: drafts[l.key]?.bid ?? b?.bidCents ?? null }); return }
    if (what === 'flip') { open({ kind: 'run', to: l.status === 'on' || l.status === 'sleeping' ? 'pause' : 'on', lines: [l] }); return }
    if (what === 'kept') { open({ kind: 'kept', line: l as AdsManagerKeywordLine }); return }
    if (what === 'open' && l.level === 'keywords') open({ kind: 'word', line: l, all: rows.filter(isLine).map((r) => r.line as AdsManagerKeywordLine) })
    if (what === 'open' && l.level === 'ads') onOpen(row) // the name on a phone: as a press on the row does in the table
  }
  const onOpen = (row: Row) => {
    if (extra?.open?.(row)) return
    if (row.kind === 'channel' || row.kind === 'more') { if (row.kind === 'more') campaignsOf(row.product, row.channel); return }
    if (!isLine(row)) return
    const l = row.line
    if (l.level === 'products') open({ kind: 'product', id: l.id, tab: 'money' })
    else if (l.level === 'portfolios') { if (l.portfolio) router.push(world.current.portfolioHref(l.id)) }
    else if (l.level === 'campaigns') router.push(world.current.campaignHref(l))
    else if (l.level === 'groups') router.push(world.current.groupHref(l))
    else if (l.level === 'keywords') onAct('open', row, document.body)
    else if (l.level === 'ads') open({ kind: 'ad', line: l, all: rows.filter(isLine).map((r) => r.line as typeof l) })
  }

  // ── what is typed, before it is saved ──
  const [redraw, setRedraw] = useState<{ keys: string[]; stamp: number }>({ keys: [], stamp: 0 })
  const keepDraft = (row: Row, field: EditAt['field'], text: string | null) => {
    setEdit(null)
    if (!isLine(row)) return
    const l = row.line as Line | SmallLine, n = text === null ? null : readNumber(text)
    if (text !== null && n === null) return
    setDrafts((d) => {
      const next: Draft = { ...d[l.key], line: l }
      if (field === 'acos') { if (n === ((l as Line).settings?.targetAcosPct ?? null)) delete next.acos; else next.acos = n }
      else if (n !== null) {
        const cents = Math.round(n * 100), now = field === 'budget' ? (l as Line).settings?.budgetCents : l.level === 'groups' ? l.startBid?.bidCents : l.level === 'keywords' ? l.bid?.bidCents : null
        if (cents === now) delete next[field]; else next[field] = cents
      }
      const all = { ...d, [l.key]: next }
      if (next.budget === undefined && next.acos === undefined && next.bid === undefined) delete all[l.key]
      return all
    })
  }
  const draftKeys = useRef<string[]>([])
  useEffect(() => { const now = Object.keys(drafts), keys = [...new Set([...now, ...draftKeys.current])]; draftKeys.current = now; if (keys.length) setRedraw((r) => ({ keys, stamp: r.stamp + 1 })) }, [drafts])
  useEffect(() => { if (ideas?.size) setRedraw((r) => ({ keys: (answer?.lines ?? []).map((l) => l.key), stamp: r.stamp + 1 })) }, [ideas]) // eslint-disable-line react-hooks/exhaustive-deps
  const draftSteps = useMemo((): Step[] => Object.values(drafts).flatMap((d): Step[] => {
    const plans = d.line.level === 'campaigns'
      ? [d.budget !== undefined && planOf(d.line, 'budget', { budget: { mode: 'set', value: d.budget / 100 } }), d.acos !== undefined && planOf(d.line, 'acos', { acos: d.acos })]
      : [d.bid !== undefined && bidPlan(d.line, d.bid)]
    return plans.flatMap((p) => (p && p.state === 'change' ? [p.step] : []))
  }), [drafts])

  // ── ticked lines ──
  const pickAll = async () => {
    setPickingAll(true)
    try {
      const pages = Math.min(3, Math.ceil(answer!.page.lines / 200)), all: Row[] = []
      for (let n = 1; n <= pages; n++) all.push(...(await getJson<typeof answer & object>(linesPath({ ...view, page: n, size: 200 }, query))).lines.map((l) => lineRow(l)))
      setPicked({ rows: all.slice(0, 500), all: true })
    } catch { /* the page's own ticks stay */ } finally { setPickingAll(false) }
  }
  const unpick = () => setPicked({ rows: [], all: false })
  const of = <L,>(l: AdsManagerLevel) => picked.rows.filter(isLine).map((r) => r.line).filter((x) => x.level === l) as unknown as L[]
  const n = picked.rows.length
  const doing = (words: string, run: () => void, more: { primary?: boolean; why?: string | null } = {}) => <Button key={words} size="sm" variant={more.primary ? 'primary' : undefined} heldReason={more.why ?? undefined} onClick={run}>{words}</Button>
  const bulk = (): ReactNode => {
    const mine = extra?.bulk?.(picked.rows)
    if (mine) return mine
    const run = (ls: SmallLine[]) => [doing('On…', () => open({ kind: 'run', to: 'on', lines: ls })), doing('Pause…', () => open({ kind: 'run', to: 'pause', lines: ls })), doing('Archive…', () => open({ kind: 'run', to: 'archive', lines: ls }))]
    if (level === 'campaigns' || (level === 'products' && of<Line>('campaigns').length === n)) {
      const cs = of<Line>('campaigns'), eb = cs.every((c) => c.channel === 'EBAY')
      const list: Array<[string, string]> = eb ? [...(cs.some((c) => c.kind === 'ebay_general') ? [['rate', 'Rate…'], ['rates', 'Rate limits…']] as Array<[string, string]> : [['budget', 'Budget…']] as Array<[string, string]>), ['onoff', 'On, pause…'], ['may', 'Nexus may write…']]
        : [['budget', 'Budget…'], ['onoff', 'On, sleep, pause…'], ['acos', 'Target ACoS…'], ['bids', 'Bid limits…'], ['places', 'Places…'], ['portfolio', 'Portfolio…'], ['may', 'Nexus may write…'], ['rule', 'Rules…'], ['type', 'More…']]
      return list.map(([k, words]) => doing(words, () => openChange(cs, k)))
    }
    if (level === 'products') { const ps = of<AdsManagerProductLine>('products'), ids = ps.map((p) => p.id); return <>{doing(`Goal and mode of ${ps.length}…`, () => open({ kind: 'goals', products: ps }), { primary: true })}{doing('Budgets…', () => open({ kind: 'change', products: ids, what: 'budget' }))}{doing('Sleep or pause…', () => open({ kind: 'change', products: ids, what: 'onoff' }))}<span className="am-small am-sub">{count(ps.reduce((a, p) => a + Object.values(p.campaigns).reduce((x, y) => x + y, 0), 0))} campaigns behind them</span></> }
    if (level === 'portfolios') { const ps = of<AdsManagerPortfolioLine>('portfolios').filter((p) => p.portfolio); return <>{doing('Change the cap…', () => open({ kind: 'cap', line: ps[0]! }), { why: ps.length === 1 ? null : 'One cap at a time' })}{doing('Put a rule on it…', () => open({ kind: 'where', portfolio: ps[0]! }), { why: ps.length === 1 ? null : 'A rule works in one place: pick one portfolio' })}{doing('Archive…', () => open({ kind: 'archive', lines: ps }), { why: ps.length ? null : '“No portfolio” is no portfolio' })}</> }
    if (level === 'searches') { const { lines: fresh, why: no } = searchUse(of<AdsManagerSearchLine>('searches')), why = no ?? fresh.map(heldWhy).find(Boolean) ?? null; return <>{doing(`Make ${fresh.length} ${fresh.length === 1 ? 'keyword' : 'keywords'}…`, () => open({ kind: 'keyword', lines: fresh }), { primary: true, why })}{doing(`Block ${fresh.length}…`, () => open({ kind: 'block', lines: fresh }), { why })}</> }
    if (level === 'keywords') { const ks = of<AdsManagerKeywordLine>('keywords'); return <>{doing(`Change bid of ${ks.length}…`, () => open({ kind: 'bids', lines: ks }), { primary: true })}{ks.some((k) => k.channel === 'AMAZON') && doing('Use Amazon’s idea…', () => open({ kind: 'bids', lines: ks, how: 'idea' }))}{run(ks).slice(0, 2)}{ks.some((k) => k.channel === 'AMAZON') && doing('Only I set it…', () => open({ kind: 'mode', to: 'MANUAL', lines: ks }))}{run(ks)[2]}</> }
    if (level === 'groups') { const gs = of<AdsManagerGroupLine>('groups'); return <>{doing(`Start bid of ${gs.length}…`, () => open({ kind: 'bids', lines: gs }), { primary: true })}{run(gs)}</> }
    return <>{run(of<SmallLine>('ads'))}</>
  }
  const pickAllOf = !picked.all && answer && level !== 'products' && answer.page.lines > n && <Go size="sm" variant="link" busy={pickingAll} onClick={() => void pickAll()}>Pick all {count(Math.min(500, answer.page.lines))}</Go>, unpickAll = <Button size="sm" variant="link" onClick={unpick}>Clear</Button>
  // On a phone "Clear" comes first and "Pick all" last: when the words of the others change, "Clear" stays under the finger.
  const pickBar = n > 0 && <><b className="am-picked">{count(n)} picked</b>{phone && unpickAll}{bulk()}{pickAllOf}{!phone && unpickAll}</>

  // ── the ⋯ of a line ──
  const menuItems = (row: Row): MenuItemDef[] => extra?.menu?.(row) ?? itemsOf(row)
  const itemsOf = (row: Row): MenuItemDef[] => {
    const sep = { id: 'sep', separator: true } as MenuItemDef
    if (row.kind === 'channel') return [{ id: 'all', label: 'See these campaigns', onSelect: () => campaignsOf(row.product, row.channel) }]
    if (!isLine(row)) return []
    const l = row.line
    if (l.level === 'products') return [
      { id: 'o', label: 'Do I earn?', onSelect: () => open({ kind: 'product', id: l.id, tab: 'money' }) }, { id: 'g', label: 'Goal and mode…', onSelect: () => open({ kind: 'product', id: l.id, tab: 'goal' }) }, { id: 'c', label: 'See its campaigns', onSelect: () => campaignsOf(l) },
      { id: 'b', label: 'Budgets of all its campaigns…', onSelect: () => open({ kind: 'change', products: [l.id], what: 'budget' }) }, { id: 's', label: 'Sleep or pause all…', onSelect: () => open({ kind: 'change', products: [l.id], what: 'onoff' }) },
      { id: 'n', label: 'New campaign for it…', href: inBusiness(`${ADS}/create`) }, sep, { id: 'p', label: 'Open the product in Commerce', href: inBusiness(`/products/${l.id}/edit`), target: '_blank' },
    ]
    if (l.level === 'portfolios') {
      const see: MenuItemDef = { id: 's', label: 'See its campaigns', onSelect: () => set({ level: 'campaigns', filters: { portfolio: [l.id] }, ranges: {} }) }
      if (!l.portfolio) return [{ ...see, label: 'See these campaigns' }]
      const why = heldWhy(l), held = why ? { disabled: true, description: why } : {}
      return [{ id: 'o', label: 'Open', href: inBusiness(world.current.portfolioHref(l.id)) }, see, { id: 'c', label: 'Change the cap…', onSelect: () => open({ kind: 'cap', line: l }), ...held }, { id: 'n', label: 'Rename…', onSelect: () => open({ kind: 'rename', line: l }), ...held }, { id: 'r', label: 'Put a rule on it…', onSelect: () => open({ kind: 'where', portfolio: l }) }, sep, { id: 'a', label: 'Archive…', onSelect: () => open({ kind: 'archive', lines: [l] }), ...held }]
    }
    if (l.level === 'campaigns') {
      const eb = l.channel === 'EBAY', off = heldWhy(l), held = off ? { disabled: true, description: off } : {}
      return [
        { id: 'o', label: 'Open', href: inBusiness(world.current.campaignHref(l)) }, { id: 'c', label: 'Change…', onSelect: () => openChange([l], eb && l.kind === 'ebay_general' ? 'rate' : 'budget'), ...held }, { id: 'p', label: eb ? 'Pause or start…' : 'Sleep or pause…', onSelect: () => openChange([l], 'onoff'), ...held },
        { id: 'a', label: 'At the shop: why, and my last change…', onSelect: () => open({ kind: 'shop', line: l }) }, ...(eb ? [] : [{ id: 'r', label: 'Rules…', onSelect: () => openChange([l], 'rule'), ...held }]), { id: 'h', label: 'History', href: inBusiness(eb ? `${world.current.campaignHref(l)}?tab=activity` : `${ADS}/changelog?campaign=${l.id}`) },
        eb ? { id: 'd', label: 'Copy the campaign…', onSelect: () => open({ kind: 'copy', line: l }), ...held } : { id: 'd', label: 'Copy the campaign…', href: inBusiness(`${ADS}/create/replicate?campaigns=${encodeURIComponent(l.id)}${l.market ? `&market=${l.market}` : ''}`) },
        ...(eb || !l.shopId ? [] : [{ id: 'f', label: 'Give to a Claude worker…', href: inBusiness(`/fleet/assignments?new=1&targetKind=CAMPAIGN&targetId=${encodeURIComponent(l.shopId)}&targetLabel=${encodeURIComponent(l.name)}`) }]), sep,
        { id: 'x', label: eb ? 'End for ever…' : 'Archive for ever…', onSelect: () => open({ kind: 'change', ids: [l.id], what: 'onoff', start: 'archive' }), ...held },
      ]
    }
    if (l.level === 'searches') { const ok = !searchUse([l]).why && !heldWhy(l); return [{ id: 'k', label: 'Make it a keyword…', disabled: !ok, onSelect: () => open({ kind: 'keyword', lines: [l] }) }, { id: 'b', label: 'Block it…', disabled: !ok, onSelect: () => open({ kind: 'block', lines: [l] }) }, ...(l.campaign ? [{ id: 'o', label: 'Open its campaign', href: inBusiness(world.current.campaignHref({ channel: l.channel, id: l.campaign.id })) }] : [])] }
    const off = shopHeldWhy(l), held = off ? { disabled: true, description: off } : {}, isOn = l.status === 'on' || l.status === 'sleeping'
    const flip: MenuItemDef = { id: 'p', label: isOn ? 'Pause…' : 'Turn on…', onSelect: () => (l.level === 'keywords' && l.keptOff && !isOn ? open({ kind: 'kept', line: l }) : open({ kind: 'run', to: isOn ? 'pause' : 'on', lines: [l] })), ...held }
    const gone: MenuItemDef = { id: 'x', label: 'Archive for ever…', onSelect: () => open({ kind: 'run', to: 'archive', lines: [l] }), ...held }
    if (l.level === 'groups') return [{ id: 'o', label: 'Open', href: inBusiness(world.current.groupHref(l)) }, { id: 'n', label: 'Rename…', onSelect: () => open({ kind: 'groupName', line: l }), ...held }, { id: 'b', label: 'Change the start bid…', onSelect: () => open({ kind: 'bids', lines: [l] }), ...held }, flip, sep, gone]
    if (l.level === 'keywords') {
      const mine = l.setBy?.kind === 'person'
      return [{ id: 'o', label: 'Why this bid?', onSelect: () => onAct('open', row, document.body) }, { id: 'c', label: 'Change the bid…', onSelect: () => open({ kind: 'bids', lines: [l] }), ...held }, ...(l.channel === 'AMAZON' ? [{ id: 'i', label: 'Use Amazon’s idea…', onSelect: () => open({ kind: 'bids', lines: [l], how: 'idea' }), ...held }, { id: 'l', label: mine ? 'Let Nexus set it again…' : 'Only I set it…', onSelect: () => open({ kind: 'mode', to: mine ? 'AUTO' : 'MANUAL', lines: [l] }), ...held }] : []), flip, ...(l.channel === 'AMAZON' ? [sep, gone] : [])]
    }
    return [{ id: 'w', label: 'Its numbers', onSelect: () => onOpen(row) }, ...(l.product ? [{ id: 'p0', label: 'Open the product in Commerce', href: inBusiness(`/products/${l.product.familyId}/edit`), target: '_blank' as const }] : []), flip, sep, gone]
  }

  // ── the tools at the right of the bar ──
  const [ownCols, setOwnCols] = useState<string[] | null>(null)
  useEffect(() => { setOwnCols(stored(OWN_KEY, (x) => (Array.isArray(x) ? (x as string[]) : null), null)) }, [])
  const viewsMenu = !scope && <ViewsMenu view={view} onApply={replace} onSave={() => open({ kind: 'viewSave', query: withView('', { ...view, page: 1 }) })} onManage={() => open({ kind: 'views' })} />
  const tools = <>
    {level === 'campaigns' && !scope && <Listbox size="sm" width={148} ariaLabel="Columns" value={view.set} onChange={(v) => (v === 'own' ? set({ set: 'own', cols: ownCols ?? view.cols ?? [...SETS.money.cols] }) : set({ set: v as SetId }))} options={[...Object.entries(SETS).map(([value, s]) => ({ value, label: s.label })), ...(view.set === 'own' || ownCols ? [{ value: 'own', label: 'My columns' }] : [])]} />}
    {viewsMenu}
    <ToolbarButton icon={<Columns3 size={14} />} label="Columns" onClick={() => setColumnsOpen(true)} />
    <ToolbarButton icon={<Download size={14} />} label="Export or change in Excel" onClick={() => open({ kind: 'export', picked: of<Line>('campaigns').filter((l) => l.channel === 'AMAZON').map((l) => l.id) })} />
    {actions}
    {level === 'portfolios' && <><Button size="sm" onClick={() => open({ kind: 'syncPortfolios' })}><RefreshCw size={13} aria-hidden /> Read from Amazon</Button><Button size="sm" onClick={() => open({ kind: 'cap', line: null })}><Plus size={13} aria-hidden /> New portfolio</Button></>}
  </>

  const clear = () => set({ filters: {}, ranges: {}, q: '' })
  const state = lines.error && !answer ? 'failed' : !answer ? 'reading' : answer.lines.length ? null : 'empty'
  const list = state === 'failed' ? <NotRead what={`The ${words.many}`} why={lines.error} again={() => lines.again()}>Your ads go on as before. Only this list has no answer from Nexus.</NotRead>
    : state === 'reading' ? <Reading label={words.many} />
      : <ManagerList
          key={level} noun={answer!.page.lines === 1 ? words.one : words.many} total={level === 'portfolios' && !narrowed ? allLines ?? answer!.page.lines : answer!.page.lines} rows={rows} totals={totals} cols={cols} phone={phone} widths={widths} onWidth={(id, w) => setWidths((x) => { const next = { ...x, [id]: w }; keepIn(WIDTHS_KEY, next); return next })}
          search={{ words: words.search, value: view.q, onChange: (q) => set({ q }) }} filters={{ ...bar, on: filtersOn(view), onClear: clear }} tools={tools} sort={{ sort: answer!.sorted.by, dir: answer!.sorted.dir, onChange: (sort, dir) => set({ sort, dir }) }}
          page={{ number: answer!.page.number, pages: answer!.page.pages, size: view.size, onPage: (p) => set({ page: p }), onSize: (size) => set({ size }), hide: !!scope && answer!.page.pages === 1 && answer!.page.lines <= 100 }} picked={{ ...picked, onChange: (r) => setPicked({ rows: r, all: false }), bar: pickBar }}
          onAct={onAct} onOpen={onOpen} waiting={lines.waiting} redraw={redraw} rowClass={(r) => (r.kind === 'channel' || r.kind === 'more' || r.kind === 'reading' || (r.kind === 'line' && r.inside) ? 'nds-grid-kid' : undefined)}
          state={state === 'empty' ? !narrowed && empty ? empty : <EmptyState icon={<Rows3 size={22} />} title={narrowed ? `No ${words.one} fits these filters` : `No ${words.many} here`} description={narrowed ? `${allLines == null ? 'Other' : count(allLines)} ${words.many} are here. Your filters hide them all.` : emptyWhy(answer!, words.many)} action={narrowed ? <Button size="sm" onClick={clear}>Clear the filters</Button> : onEverywhere && <Button size="sm" onClick={onEverywhere}>Look everywhere</Button>} /> : undefined}
          hrefOf={(r) => (isLine(r) ? (r.line.level === 'campaigns' ? world.current.campaignHref(r.line) : r.line.level === 'groups' ? world.current.groupHref(r.line) : r.line.level === 'portfolios' && r.line.portfolio ? world.current.portfolioHref(r.line.id) : null) : null)}
          phoneTotals={phone && totals.length ? <PhoneTotals rows={totals} /> : undefined}
          drop={dock && (level === 'portfolios' || level === 'campaigns') ? { over: (r) => isLine(r) && (r.line.level === 'campaigns' || (r.line.level === 'portfolios' && !!r.line.portfolio)), onDrop: (r, data) => { const id = data.getData('application/x-nexus-rule'); if (id && isLine(r)) open({ kind: 'where', ...(r.line.level === 'campaigns' ? { campaign: r.line } : { portfolio: r.line as AdsManagerPortfolioLine }), rule: (JSON.parse(id) as { id: string }).id }) } } : undefined}
        />

  const notes = answer && <Notes answer={answer} noun={words.many} onHidden={() => set({ filters: { ...view.filters, status: ['archived', 'ended'] } })} />
  const overlays = <>
    {draftSteps.length > 0 && <EditModeBar message={<><b>{draftSteps.length} {draftSteps.length === 1 ? 'change' : 'changes'}</b> not saved yet. Nothing went to {scope ? (scope.channel === 'EBAY' ? 'eBay' : 'Amazon') : 'the shops'}.</>} count={draftSteps.length} applyLabel={scope ? 'Look and save…' : `Review ${draftSteps.length} ${draftSteps.length === 1 ? 'change' : 'changes'}…`} onApply={() => open({ kind: 'review', steps: draftSteps, own: !!scope })} onDiscard={() => setDrafts({})} />}
    {edit && <EditHere key={`${edit.row.key}${edit.field}`} at={edit} onKeep={(text) => keepDraft(edit.row, edit.field, text)} onClose={() => setEdit(null)} />}
    {menu && <RowMenu key={menu.row.key} at={menu.at} el={menu.el} name={menu.row.name} items={menuItems(menu.row)} onNavigate={(href) => router.push(href)} onClose={() => setMenu(null)} />}
    {opening && <Windows opening={opening} query={query} days={view.days} testMode={testMode} view={view} answer={answer} compare={compare} onOpen={setOpening} onClose={closeWindow} onChanged={changed} onView={replace} />}
    {columnsOpen && <ColumnsWindow level={level} view={view} cols={cols} onlyEbay={onlyEbay} onClose={() => setColumnsOpen(false)} onOwn={(ids) => { if (level === 'campaigns') { keepIn(OWN_KEY, ids); setOwnCols(ids) } else setLevelCols((x) => { const next = { ...x, [level]: ids }; keepIn(LEVEL_COLS_KEY, next); return next }) }} onSet={set} onSaveView={(name, next) => open({ kind: 'viewSave', name, query: withView('', next) })} />}
  </>
  return { lines, answer, list, tools, words, narrowed, again, changed, notes, overlays, open, rows }
}

/** Why a list is empty although nothing is filtered: said by the server, never guessed. */
function emptyWhy(a: NonNullable<ReturnType<typeof useLines>['data']>, noun: string): string {
  if (a.leftOut.length && a.leftOut.length === a.choice.places.length) return a.leftOut.every((x) => x.why === 'no_ads') ? 'The chosen places have no ads.' : `The chosen channels have no ${noun}.`
  if (a.hidden.lines) return `${count(a.hidden.lines)} archived or ended ones are hidden.`
  return 'Nothing is advertised in the chosen places.'
}

/** What the totals do not count, in one line each. */
function Notes({ answer: a, noun, onHidden }: { answer: NonNullable<ReturnType<typeof useLines>['data']>; noun: string; onHidden: () => void }) {
  const cost = (list: ReadonlyArray<{ currency: string; spendCents?: number }>) => list.map((c) => money(c.spendCents, c.currency)).join(' + ')
  const away = a.leftOut.filter((x) => x.why !== 'no_ads'), name = (id: string) => id.split('-')[0]!
  const channels = [...new Set(away.map((x) => name(x.place)))].map((c) => a.channels.find((k) => k.channel.toLowerCase() === c)?.label ?? c)
  const none = a.withoutProduct?.filter((x) => (x.spendCents ?? 0) > 0) ?? []
  const items = [
    a.hidden.lines > 0 && <span key="h">{count(a.hidden.lines)} archived or ended {noun} are not in the list and its totals{a.hidden.cost?.length ? `. They cost ${cost(a.hidden.cost)} in these days` : ''}. {a.level !== 'searches' && a.level !== 'products' && a.level !== 'portfolios' && <Button variant="link" inline onClick={onHidden}>Show them</Button>}</span>,
    channels.length > 0 && <span key="l">{channels.join(' and ')}: {away.some((x) => x.why === 'own_page') ? `their ${noun} stand on the page of the channel. Pick only ${channels.length === 1 ? 'this channel' : 'one of them'} above to see them.` : `${channels.length === 1 ? 'it has' : 'they have'} no ${noun}.`}</span>,
    ...a.otherWindows.map((w) => <span key={w.channel}>{a.channels.find((k) => k.channel === w.channel)?.label ?? w.channel} gives these numbers only as one sum of other days: {dayWords(w.from)} to {dayWords(w.to)}.</span>),
    none.length > 0 && <span key="p">{cost(none)} of ads cost belongs to campaigns whose product Nexus does not know: it is in no line.</span>,
  ].filter(Boolean)
  return items.length ? <div className="am-notes"><Info size={14} aria-hidden /><div>{items}</div></div> : null
}

function PhoneTotals({ rows }: { rows: Row[] }) {
  return (
    <div className="am-phone-sum">
      {rows.map((r) => (r.kind === 'total' ? <div key={r.key}><b>{/\d/.test(r.name) ? r.name : `${r.name} (${count(r.lines)})`}</b><span>Spend {money(r.numbers.spendCents, r.currency)} · sales {money(r.numbers.salesCents, r.currency)} · ACoS {percent(r.numbers.acos)} · {count(r.numbers.orders)} orders · {count(r.numbers.clicks)} clicks</span></div>
        : r.kind === 'product-total' ? <div key={r.key}><b>{r.name}</b>{r.answer.totals.map((t) => <span key={`${t.channel}${t.currency}`}>{r.answer.channels.find((c) => c.channel === t.channel)?.label ?? t.channel}: spend {money(t.numbers.spendCents, t.currency)} · sales {money(t.numbers.salesCents, t.currency)} · ACoS {percent(t.numbers.acos)}</span>)}</div> : null))}
    </div>
  )
}

function ViewsMenu({ view, onApply, onSave, onManage }: { view: ManagerView; onApply: (query: string) => void; onSave: () => void; onManage: () => void }) {
  const [mine, setMine] = useState<{ views: import('./views').SavedView[]; error?: string } | null>(null)
  const where = useWhere()
  const now = withView('', { ...view, page: 1 })
  const load = async () => {
    const { listViews, oldViews } = await import('./views')
    const old = oldViews()
    try { setMine({ views: [...(await listViews()), ...old] }) } catch (e) { setMine({ views: old, error: e instanceof Error ? e.message : String(e) }) }
  }
  const apply = async (query: string) => { const { whereFromAddress } = await import('../../_where/whereModel'); const w = whereFromAddress(new URLSearchParams(query)); if (w) where.set(w); onApply(query) }
  const copyText = useCopy(), copy = () => copyText(window.location.href, 'The link')
  const items: MenuItemDef[] = [
    { id: 'h', heading: true, label: 'My views' } as MenuItemDef, { id: 'start', label: 'Start view', description: 'Every product, most spend first', onSelect: () => onApply('') },
    { id: 'lose', label: 'Loses money', description: 'Products whose ads cost more than they earn', onSelect: () => onApply('level=products&show=loses_money') }, { id: 'used', label: 'Budget used up', description: 'Campaigns with no money left today', onSelect: () => onApply('level=campaigns&status=budget_used_up') },
    ...(mine === null ? [{ id: 'r', label: 'Reading your views…', disabled: true }] : mine.views.map((v) => ({ id: v.id, label: v.name, description: v.old ? `${v.says} · from the old list` : v.says, onSelect: () => void apply(v.query) }))),
    ...(mine?.error ? [{ id: 'e', label: 'Your saved views could not be read', description: mine.error, disabled: true }] : []),
    { id: 's1', separator: true } as MenuItemDef, { id: 'save', label: 'Save this view…', icon: <Star size={14} />, onSelect: onSave }, { id: 'man', label: 'Rename or delete views…', onSelect: onManage }, { id: 'link', label: 'Copy the link to this view', icon: <Link2 size={14} />, onSelect: copy },
    ...(now ? [{ id: 'back', label: 'Show it as when you open the page', icon: <RefreshCw size={14} />, onSelect: () => onApply('') }] : []),
  ]
  return <Menu align="right" label={<><Bookmark size={13} aria-hidden /> Views</>} triggerProps={{ className: 'nds-btn sm' }} items={items} onOpenChange={(o) => { if (o) void load() }} />
}

function ColumnsWindow({ level, view, cols, onlyEbay, onClose, onOwn, onSet, onSaveView }: { level: AdsManagerLevel; view: ManagerView; cols: Col[]; onlyEbay: boolean; onClose: () => void; onOwn: (ids: string[]) => void; onSet: (v: Partial<ManagerView>) => void; onSaveView: (name: string, v: ManagerView) => void }) {
  const camps = level === 'campaigns'
  const all = camps ? CAMPAIGN_COLUMNS.map((c) => ({ key: c.id, label: c.label, group: c.group, defaultLocked: c.id === 'name' })) : cols.filter((c) => c.colId && c.headerName).map((c, i) => ({ key: c.colId!, label: c.headerName!, defaultLocked: i === 0 }))
  const visible = camps ? columnsOf(view.set, view.cols, onlyEbay) : cols.filter((c) => c.headerName && !c.hide).map((c) => c.colId!)
  const sorts = cols.flatMap((c) => (c as { children?: Col[] }).children ?? [c]).flatMap((c) => { const s = ((c as Col).context as { sort?: string } | undefined)?.sort; return s ? [{ value: s, label: (c as Col).headerName ?? s }] : [] })
  const next = (v: { visibleColumns: string[]; pageSize: number; sortBy: string; sortDir: 'asc' | 'desc' }): Partial<ManagerView> => {
    const same = Object.entries(SETS).find(([, s]) => s.cols.join() === v.visibleColumns.join())?.[0] as SetId | undefined
    if (!camps || !same) onOwn(v.visibleColumns)
    return { ...(!camps ? { set: 'own' as const, cols: v.visibleColumns } : same ? { set: same, cols: null } : { set: 'own' as const, cols: v.visibleColumns }), size: v.pageSize, sort: v.sortBy as ManagerView['sort'], dir: v.sortDir }
  }
  return (
    <PreferencesModal open onClose={onClose} title="Columns" value={{ visibleColumns: visible, stickyFirstColumn: true, stickyLastColumn: true, pageSize: view.size, sortBy: view.sort, sortDir: view.dir }} onConfirm={(v) => { onSet(next(v as never)); onClose() }} defaultVisible={camps ? SETS.money.cols : visible} showSticky={false}
      pageSizeChoices={[25, 50, 100, 200]} allColumns={all} {...(camps ? { quickPicks: Object.entries(SETS).filter(([k]) => k !== 'all').map(([id, s]) => ({ id, label: s.label, columns: s.cols })), groupToggles: true } : {})}
      viewSave={{ activeName: null, onSaveAs: async (name, v) => { const change = next(v as never); onSet(change); onSaveView(name, { ...view, ...change }); onClose() } }} inViewCount sortFieldOptions={sorts} />
  )
}

/** The columns of a level in a person's own order; the first one and the ⋯ stay where they are. */
function arranged(cols: Col[], chosen: readonly string[] | null): Col[] {
  if (!chosen) return cols
  const first = cols[0]!, menu = cols.at(-1)!, middle = cols.slice(1, -1), at = (c: Col) => chosen.indexOf(c.colId!)
  return [first, ...middle.filter((c) => at(c) >= 0).sort((a, b) => at(a) - at(b)).map((c) => ({ ...c, hide: false })), ...middle.filter((c) => at(c) < 0).map((c) => ({ ...c, hide: true })), menu]
}
