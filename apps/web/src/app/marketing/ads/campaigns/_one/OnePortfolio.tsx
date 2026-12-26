'use client'

/**
 * The page of one portfolio: its cap, six numbers, its campaigns with the rules beside them, page one, words its own
 * campaigns share, what works on it, its products and its history. The list is the one of the Ad Manager with a scope.
 *
 *   head      GET /advertising/one/portfolio/:id        numbers, cap, budgets
 *   cockpit   GET /advertising/portfolios/:id/cockpit   the week of page one, shared words, waste; read after the head
 */
import dynamic from 'next/dynamic'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Plus, RefreshCw, ShieldCheck, Workflow } from 'lucide-react'
import type { AdsManagerCampaignLine } from '@nexus/shared/ads-manager'
import type { AdsOneAbout, AdsOnePortfolio, AdsOneProducts } from '@nexus/shared/ads-one'
import { adsMarketName } from '@nexus/shared/ads-places'
import { Banner, EmptyState, Listbox, Menu, MetricStrip, ProgressBar, Tabs, Thumbnail, type MenuItemDef } from '@/design-system/components'
import { GridDensityProvider } from '@/design-system/lib/density'
import { useCardList } from '@/design-system/grid/card-list'
import { Button, Skeleton, Tag } from '@/design-system/primitives'
import { useRouter } from '@/lib/workspaces/navigation'
import { AdsPage, ChannelMark } from '../../_frame'
import { heldWhy, isTest } from '../_manager/changes'
import { count, dayWords, money, percent } from '../_manager/format'
import { PORTFOLIO_COLS } from '../_manager/columnSets'
import { HeadDates } from '../_manager/HeadDates'
import { useLevelList, type Scope } from '../_manager/LevelList'
import { metricsOf, twoLines, type MetricKey, type Tile } from '../_manager/overview'
import { Card, Codes, Name, NotRead, Reading, Steady, Table } from '../_manager/parts'
import { onePath, useRead } from '../_manager/read'
import { isLine, type Row } from '../_manager/rows'
import type { Outcome } from '../_manager/send'
import { Stamps } from '../_manager/stamps'
import { NONE, Tiles, TilesReading } from '../_manager/Tiles'
import type { ManagerView } from '../_manager/view'
import { Fact, PressFact } from './FactBar'
import { agoWords, oneTiles } from './numbers'
import { readWords } from './unread'
import { partOf, type Cockpit } from './pageone'
import { PORTFOLIO_TABS, TAB_WORDS, type Tab } from './tabs'
import { useRecord } from './useRecord'
import { NEEDS_MARGINS, NEEDS_MONEY } from '../../_shared/whole'
import { besideWords, limitsFrom, losesWords } from '../../_shared/leaves'
import '../_manager/manager.css'
import './one.css'

const later = <P extends object>(load: () => Promise<React.ComponentType<P>>, label: string) => dynamic(load, { ssr: false, loading: () => <Reading rows={6} label={label} /> })
const pop = <P extends object>(load: () => Promise<React.ComponentType<P>>) => dynamic(load, { ssr: false })
const ManagerGraph = dynamic(() => import('../_manager/ManagerGraph').then((m) => m.ManagerGraph), { ssr: false, loading: () => <Skeleton height={290} /> })
const RuleDock = dynamic(() => import('../_manager/RuleDock').then((m) => m.RuleDock), { ssr: false, loading: () => <span className="am-dock-edge" aria-hidden /> })
const PageOne = later(() => import('./PageOne').then((m) => m.PageOne), 'page one')
const SharedWords = later(() => import('./SharedWords').then((m) => m.SharedWords), 'the shared words')
const Workers = later(() => import('./Automation').then((m) => m.Workers), 'the automation')
const RuleQuestions = later(() => import('./Automation').then((m) => m.RuleQuestions), 'what waits for you')
const History = later(() => import('./History').then((m) => m.History), 'the history')
const MayWindow = pop(() => import('./windows/PortfolioParts').then((m) => m.MayWindow))
const PutWindow = pop(() => import('./windows/PortfolioParts').then((m) => m.PutWindow))
const RulesHereWindow = pop(() => import('./windows/PortfolioParts').then((m) => m.RulesHereWindow))

const ADS = '/marketing/ads'
const start = (tab: Tab): Partial<ManagerView> => (tab === 'campaigns' ? { sort: 'spend', dir: 'desc', size: 100, cols: PORTFOLIO_COLS } : {})

export function OnePortfolio({ id }: { id: string }) {
  const router = useRouter(), phone = useCardList()
  const { tab, view, set, go } = useRecord(PORTFOLIO_TABS, start), days = view.days
  const read = useRead<AdsOnePortfolio>(onePath(`portfolio/${encodeURIComponent(id)}`, days)), head = read.data, line = head?.line ?? null, own = line?.id ?? id, cur = line?.currency ?? null
  const about = useRead<AdsOneAbout>(head ? onePath(`portfolio/${encodeURIComponent(own)}/about`, days) : null).data
  const cockpit = useRead<Cockpit>(head ? `/advertising/portfolios/${encodeURIComponent(own)}/cockpit` : null)
  const choices = useRead<{ portfolios: Array<{ id: string; name: string; market: string | null; state: string }> }>(head ? '/advertising/manager/choices?channels=amazon' : null)
  const [win, setWin] = useState<'may' | 'put' | 'rules' | null>(null), opener = useRef<HTMLElement | null>(null), show = (w: 'may' | 'put' | 'rules') => { opener.current = document.activeElement as HTMLElement | null; setWin(w) }
  const shut = () => { setWin(null); window.setTimeout(() => { if (document.activeElement === document.body && opener.current?.isConnected) opener.current.focus({ preventScroll: true }) }, 60) }
  const [dock, setDock] = useState(false)

  // ── its campaigns ──
  const query = useMemo(() => ({ portfolio: own }), [own]), held = line ? heldWhy(line) : 'Reading the portfolio', test = line ? isTest(line) : false
  const scope = useMemo((): Scope => ({ in: 'portfolio', id: own, name: line?.name ?? '', channel: 'AMAZON', market: line?.market ?? null }), [own, line?.name, line?.market])
  const headAgain = read.again, cockpitAgain = cockpit.again, [stamp, setStamp] = useState(0), answered = useCallback(() => { headAgain(); cockpitAgain() }, [headAgain, cockpitAgain]), changedHere = useCallback((_o?: readonly Outcome[]) => { answered(); setStamp((n) => n + 1) }, [answered])
  const list = useLevelList({
    view, set, replace: () => {}, query, ready: tab === 'campaigns', phone, onlyEbay: false, testMode: test, scope, channels: ['AMAZON'], dock, without: dock ? ['who', 'bids'] : undefined, onChanged: changedHere, all: line ? line.campaigns.all - line.campaigns.archived : null,
    actions: <><Button size="sm" heldReason={held ?? undefined} onClick={() => show('may')}><ShieldCheck size={13} aria-hidden /> Nexus may write…</Button><Button size="sm" heldReason={held ?? undefined} onClick={() => show('put')}><Plus size={13} aria-hidden /> Put campaigns in…</Button></>,
    extra: {
      menu: (row: Row): MenuItemDef[] => {
        if (!isLine(row) || row.line.level !== 'campaigns') return undefined as unknown as MenuItemDef[]
        const l = row.line as AdsManagerCampaignLine, why = heldWhy(l), off = why ? { disabled: true, description: why } : {}, change = (what: string) => list.open({ kind: 'change', ids: [l.id], what })
        return [{ id: 'o', label: 'Open', onSelect: () => router.push(`${ADS}/campaigns/${l.id}`) }, { id: 'c', label: 'Change…', onSelect: () => change('budget'), ...off }, { id: 'p', label: 'Sleep or pause…', onSelect: () => change('onoff'), ...off }, { id: 'a', label: 'At the shop: why, and my last change…', onSelect: () => list.open({ kind: 'shop', line: l }) }, { id: 'r', label: 'Put a rule on it…', onSelect: () => list.open({ kind: 'where', campaign: l }) }, { id: 'm', label: 'Another portfolio, or none…', onSelect: () => change('portfolio'), ...off }, { id: 'h', label: 'History', onSelect: () => router.push(`${ADS}/campaigns/${l.id}?tab=history`) }]
      },
      bulk: (rows: Row[]): ReactNode => { const ids = rows.filter(isLine).map((r) => r.line).filter((l) => l.level === 'campaigns').map((l) => (l as AdsManagerCampaignLine).id); return ids.length ? <>{([['budget', 'Budget…'], ['onoff', 'On, sleep, pause…'], ['may', 'Nexus may write…'], ['bids', 'Bid limits…'], ['portfolio', 'Other portfolio…']] as const).map(([what, words]) => <Button key={what} size="sm" onClick={() => list.open({ kind: 'change', ids, what })}>{words}</Button>)}</> : null },
    },
  })
  const open = list.open, again = () => { changedHere(); list.again() }

  // ── the numbers above ──
  const part = cockpit.data?.coverage?.measured ? partOf(cockpit.data.coverage.totals.share) : null, loses = about?.losesOver ?? null
  const tiles = useMemo((): Tile[] | null => {
    if (!head) return null
    const base = oneTiles({ n: head.line.numbers, currency: head.line.currency, summary: head.summary, ebay: false, about, whole: true }).slice(0, 4)
    const plain = (key: string, label: string, value: string, hint: string): Tile => ({ key: key as MetricKey, label, value, hint, change: null, values: [], graph: true })
    return [...base, plain('pageone', 'Seen on page one', part == null ? (cockpit.data || cockpit.error ? '–' : '…') : percent(part, 0), part == null ? (cockpit.error ? 'could not be read' : cockpit.data ? 'Amazon did not measure it yet' : 'reading') : `of ${count(cockpit.data!.coverage!.rows.length)} searches Amazon measured`),
      plain('loses', 'Loses money over', loses ? (loses.min === loses.max || Math.round(loses.min) === Math.round(loses.max) ? percent(loses.min, 0) : `${percent(loses.min, 0)} to ${percent(loses.max, 0)}`) : '–', loses ? (loses.min === loses.max && besideWords(limitsFrom(loses.min, about?.losesOverTax)!)) || 'ACoS where an order earns nothing' : about ? (about.losesOver === undefined ? NEEDS_MARGINS : 'no product cost is known') : 'reading')]
  }, [head, about, part, loses, cockpit.data, cockpit.error])
  const [lines, setLines] = useState<MetricKey[]>(['spend', '']), onGraph = useMemo(() => (head ? twoLines(metricsOf(head.summary), lines).map((m) => m.key) : []), [head, lines])
  const press = useCallback((key: MetricKey) => { if ((key as string) === 'pageone') { go('pageone'); return } if ((key as string) === 'loses') { go('products'); return } setLines(onGraph.includes(key) ? onGraph : [key, onGraph[0]!]); set({ graph: true }) }, [onGraph, set, go])
  const hideGraph = useCallback(() => set({ graph: false }), [set])

  // ── the head ──
  const name = line?.name ?? 'Portfolio', off = held ? { disabled: true, description: held } : {}
  const all = (choices.data?.portfolios ?? []).filter((p) => p.state !== 'archived' || p.id === own), menu: MenuItemDef[] = line ? [
    { id: 'n', label: 'Read the numbers again', icon: <RefreshCw size={14} />, onSelect: again }, { id: 'r', label: 'Rename…', onSelect: () => open({ kind: 'rename', line }), ...off }, { id: 's', label: 'Read from Amazon', icon: <RefreshCw size={14} />, onSelect: () => open({ kind: 'syncPortfolios' }) },
    { id: 'sep', separator: true } as MenuItemDef, { id: 'a', label: 'Archive…', onSelect: () => open({ kind: 'archive', lines: [line] }), ...(line.portfolio?.state === 'archived' ? { disabled: true, description: 'It is archived already' } : off) },
  ] : []
  const headButtons = <>
    <span className="am-w190" title={name}><Listbox size="sm" searchable width="100%" ariaLabel="Portfolio" value={own} onChange={(to) => { if (to !== own) router.push(`${ADS}/portfolios/${to}${tab === 'campaigns' ? '' : `?tab=${tab}`}`) }} options={all.length ? all.map((p) => ({ value: p.id, label: p.name })) : [{ value: own, label: name }]} /></span>
    <HeadDates days={days} onDays={(next) => set({ days: next })} />
    <Menu align="right" label="More" triggerProps={{ className: 'nds-btn sm' }} items={menu} />
  </>
  const alive = line ? line.campaigns.all - line.campaigns.archived : 0, sub: ReactNode = !line ? <Skeleton width={260} /> : <>Portfolio{about?.product && ` of ${about.product.name}`}{line.market && ` · ${adsMarketName(line.market)}`} · {line.campaigns.on} of {alive} campaigns on{line.portfolio?.state === 'archived' && ' · archived'}{head && readWords(head.summary)}</>
  const page = (children: ReactNode) => <AdsPage title={<span className="am-title"><ChannelMark channel="amazon" size={22} /><Name>{name}</Name></span>} subtitle={<Steady className="am-subline">{sub}</Steady>} crumb={name} actions={headButtons}><Stamps channels={['amazon']} />{children}</AdsPage>
  useEffect(() => { if (line && line.id !== id) window.history.replaceState(null, '', window.location.pathname.replace(encodeURIComponent(id), encodeURIComponent(line.id)) + window.location.search) }, [line, id])
  if (read.error && !head) return page(read.missing ? <EmptyState title="This portfolio is not here" description="It may belong to another business, or the link is old." action={<Button onClick={() => router.push(`${ADS}/campaigns?level=portfolios`)}>See all portfolios</Button>} /> : <NotRead what="This portfolio" why={read.error} again={() => read.again()} />)

  const cap = line?.cap ?? null, spent = head?.spentOfCap ?? null, pct = cap?.amountCents && spent?.spendCents !== undefined ? (spent.spendCents / cap.amountCents) * 100 : cap?.usedPct ?? null
  const body = (): ReactNode => {
    if (tab === 'campaigns') return <><div className="am-docked" data-open={dock || undefined}><div className="main">{list.list}</div><RuleDock open={dock} onOpen={setDock} onPlace={(rule) => open({ kind: 'where', rule })} /></div>{list.notes}</>
    if (!head || !line) return <Reading rows={8} label="this portfolio" />
    switch (tab) {
      case 'pageone': return <PageOne head={head} cockpit={cockpit.data} cockpitError={cockpit.error} held={held} onCockpit={() => cockpit.again()} />
      case 'words': return <SharedWords cockpit={cockpit.data} error={cockpit.error} again={() => cockpit.again()} currency={cur} held={held} test={test} onChanged={changedHere} />
      case 'automation': return held && !test ? <section className="am-card"><EmptyState title="Nothing works on it" description={`No rule and no plan can change a campaign ${line.market ? `in ${adsMarketName(line.market)}` : 'here'} now, so nothing waits for you here.`} /></section> : (
        <div className="am-col am-gap">
          <MetricStrip size="sm" metrics={[{ label: 'Nexus may write', value: `${line.campaigns.mayWrite} of ${alive}`, hint: 'campaigns', onClick: () => show('may'), title: 'Press to change it' }, { label: 'Follow an hourly plan', value: cockpit.data ? cockpit.data.automation.schedulesEnabled : '…', hint: 'campaigns' }, { label: 'Waiting for you', value: cockpit.data ? count(cockpit.data.proposals?.pending ?? 0) : '…', accent: 'var(--nds-warning)', hint: 'questions of your rules' }, { label: 'Wasted money to stop', value: cockpit.data?.proposals ? money(cockpit.data.proposals.recoverableCents, cur) : '–', hint: cockpit.data?.proposals && cockpit.data.proposals.recoverableCents === undefined ? NEEDS_MONEY : '30 days, no sale' }]} />
          <Workers stamp={stamp} of="portfolio" id={own} modes onOpen={open} title={`What works on these ${alive} campaigns`} sub="From strong to weak. New campaigns of this portfolio join by themselves." right={<Button size="sm" variant="primary" onClick={() => show('rules')}><Workflow size={13} aria-hidden /> Add a rule…</Button>} />
          <RuleQuestions of="portfolio" id={own} currency={cur} test={test} held={held} onChanged={answered} more={<Button size="sm" onClick={() => router.push(`${ADS}/suggestions`)}>All suggestions</Button>} />
        </div>
      )
      case 'products': return <Products id={own} days={days} product={about?.product?.id ?? null} onEarn={(p) => router.push(`${ADS}/campaigns?open=${encodeURIComponent(p)}`)} />
      default: return <History stamp={stamp} of="portfolio" id={own} ebay={false} line={{ channel: 'AMAZON', access: line.access }} held={held} onSteps={(steps) => open({ kind: 'review', own: true, steps })} onChanged={answered} allHref={`${ADS}/changelog`} />
    }
  }
  return page(<>
    {line && held && !test && <Banner tone="info" title={`Nexus only reads Amazon${line.market ? ` ${adsMarketName(line.market)}` : ''}`} action={<Button size="sm" onClick={() => router.push('/marketing/ads/settings?tab=connections')}>Let Nexus write</Button>}>You see all numbers. Changes and rules wait until writing is open{line.market ? ` for ${adsMarketName(line.market)}` : ''}.</Banner>}
    {test && <Banner tone="warning" title="Test mode: nothing on this page goes to the shops">You can try every button. Changes stay in Nexus.</Banner>}
    {read.error && <NotRead what="The newest numbers" why={`You see the numbers of before. ${read.error}`} again={() => read.again()} />}
    <p className="am-only-phone am-sub"><b>{name}</b><br />{sub}</p>
    {!line || !head ? <Skeleton height={46} /> : (
      <div className="am-factbar">
        <PressFact wide held={held ?? (cap && cap.amountCents === undefined ? NEEDS_MONEY : null)} onClick={() => open({ kind: 'cap', line })} label="The cap. Change it"><em>Cap</em><b>{cap ? `${money(cap.amountCents, cap.currency, true)}${cap.policy === 'month' ? ' a month' : cap.to ? ` until ${dayWords(cap.to)}` : ''}` : 'None'}</b>{cap && pct != null && <span className="am-bar60"><ProgressBar value={Math.min(100, pct)} aria-label={`${Math.round(pct)}% of the cap is used`} /></span>}{cap && spent && <em className={cap.reached || (pct ?? 0) >= 100 ? 'am-over' : undefined}>{money(spent.spendCents, cap.currency, true)} spent, day {spent.day} of {spent.of}</em>}</PressFact>
        <Fact><em>Budgets a day</em><b>{money(line.budgetsCents, cur, true)}</b></Fact>
        <PressFact held={held} onClick={() => show('may')} label="Nexus may write. Change it"><em>Nexus may write</em><b>{held && !test ? 'No, only read' : `${line.campaigns.mayWrite} of ${alive}`}</b></PressFact>
        <Fact last tone={line.portfolio?.atShop === false ? 'wait' : undefined}><RefreshCw size={13} aria-hidden /> {line.portfolio?.atShop === false ? 'Amazon does not know it yet' : agoWords(head.readAt ?? line.portfolio?.readAt ?? null) ? `Same as at Amazon, ${agoWords(head.readAt ?? line.portfolio?.readAt ?? null)}` : 'Not read from Amazon yet'}</Fact>
      </div>
    )}
    {tiles ? <Tiles tiles={tiles} width={150} days={head!.summary.comparison?.days ?? null} on={view.graph ? onGraph : NONE} onPress={press} /> : <TilesReading n={6} />}
    {view.graph && head && <ManagerGraph summary={head.summary} lines={lines} onLines={setLines} onHide={hideGraph} marks={false} few />}
    <Tabs ariaLabel="Portfolio" overflow="scroll" active={tab} onChange={(t) => go(t as Tab)} tabs={PORTFOLIO_TABS.map((t) => ({ id: t, label: TAB_WORDS[t], count: t === 'campaigns' ? (line ? alive : undefined) : t === 'words' ? cockpit.data?.contests.length : t === 'products' ? head?.products : t === 'automation' ? cockpit.data?.proposals?.pending || undefined : undefined }))} />
    <div role="tabpanel" className="am-col am-gap" aria-label={TAB_WORDS[tab]}>{body()}</div>
    {list.overlays}
    {line && win === 'may' && <MayWindow portfolio={line} onClose={shut} onChanged={list.changed} />}
    {line && win === 'put' && <PutWindow portfolio={line} onClose={shut} onChanged={(o) => { list.changed(o); again() }} />}
    {line && win === 'rules' && <RulesHereWindow portfolio={{ id: line.id, name: line.name, campaigns: alive }} onClose={shut} onDone={again} />}
  </>)
}

function Products({ id, days, product, onEarn }: { id: string; days: ManagerView['days']; product: string | null; onEarn: (product: string) => void }) {
  const read = useRead<AdsOneProducts>(onePath(`portfolio/${encodeURIComponent(id)}/products`, days)), [most, setMost] = useState(50), d = read.data
  if (read.error && !d) return <NotRead what="The products" why={read.error} again={() => read.again()} />
  if (!d) return <Reading rows={6} label="the products" />
  return (
    <Card title="Products in these ads" sub={`${count(d.products.length)} variations. A variation without stock stays in: Amazon does not show it, and it starts again by itself.`} right={product && <Button size="sm" onClick={() => onEarn(product)}>Do I earn with it?</Button>}>
      {!d.products.length ? <EmptyState title="No product has an ad here" description="Put campaigns in, or add products to its campaigns." /> : <Table min={820} label="Products" density="roomy" stackOnPhone columns={['Product', 'In campaigns', 'Spend', 'Sales', 'ACoS', 'Stock']} widths={[undefined, '110px', '126px', '126px', '96px', '90px']} align={[undefined, 'right', 'right', 'right', 'right', 'right']} rows={d.products.slice(0, most).map((p) => ({ id: p.id, cells: [
        <span key="p" className="am-prod4"><GridDensityProvider value="compact"><Thumbnail src={p.imageUrl} alt="" /></GridDensityProvider><span className="am-two"><b title={p.name}>{p.name}</b><em><Codes>{[p.sku, p.shopItem].filter(Boolean).join(' · ')}</Codes></em></span></span>, `${p.campaigns} of ${d.campaigns}`, money(p.spendCents, d.currency), money(p.salesCents, d.currency),
        p.acos == null ? <span key="a" className="am-muted">{p.acos === null && p.spendCents ? 'No sale' : '–'}</span> : <span key="a" className={p.losesOverPct != null && p.acos > p.losesOverPct ? 'am-over' : undefined} title={p.losesOverPct != null ? losesWords(limitsFrom(p.losesOverPct, p.losesOverTax)!) : undefined}>{percent(p.acos)}</span>, p.stock == null ? <span key="s" className="am-muted">–</span> : p.stock > 0 ? count(p.stock) : <Tag key="s" tone="warning">None</Tag>,
      ] }))} />}
      {d.products.length > most && <div className="am-row"><Button size="sm" onClick={() => setMost(d.products.length)}>See all {count(d.products.length)}</Button></div>}
    </Card>
  )
}
