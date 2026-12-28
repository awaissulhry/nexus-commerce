'use client'

/** One product: its plan, its sizes, its words, its money, its stock and what happened. Every tab reads for itself when it is opened. */
import { useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, ExternalLink } from 'lucide-react'
import type { AdsOverviewProduct } from '@nexus/shared/ads-overview'
import type { AdsProductHistory, AdsProductMoney, AdsProductPlan, AdsProductSizes, AdsProductStock, AdsProductWords, AdsStage } from '@nexus/shared/ads-products'
import { isAdsStage } from '@nexus/shared/ads-products'
import { Banner, EmptyState, Tabs, Thumbnail, ToolbarButton } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { usePermission } from '@/lib/auth/AuthProvider'
import { useRouter } from '@/lib/workspaces/navigation'
import { categoryWords } from '../categoryWords'
import { AdsLink, AdsPage, useWhere } from '../../_frame'
import { Dates } from '../../_parts/Dates'
import { NotRead } from '../../_parts/states'
import { asked } from '../../_overview/parts'
import { useAddress } from '../../_today/useAddress'
import { plural } from '../../_today/values'
import { ymd } from '../../campaigns/_manager/format'
import { useRead } from '../../rules-automation/dayparting/_data/api'
import { CostWindow } from '../_list/CostWindow'
import type { Limits } from '../../_shared/leaves'
import { costsSaid, PRODUCTS, stepWords } from '../_list/model'
import { useProducts } from '../_list/useProducts'
import { GoalWindow } from './GoalWindow'
import { HistoryTab } from './HistoryTab'
import { MoneyTab } from './MoneyTab'
import { PlanTab } from './PlanTab'
import { SizesTab } from './SizesTab'
import { StageWindow } from './StageWindow'
import { StockTab } from './StockTab'
import { WhyWindow } from './WhyWindow'
import { WordsTab } from './WordsTab'
import { leavesAt, tabOf, TABS } from './one'
import '../products.css'
import '../one.css'
import { Swap } from '../../_parts/Swap'

const GONE = 'This product is not in Nexus any more.', DAY = /^\d{4}-\d{2}-\d{2}$/, MS = 86_400_000
export function ProductPage({ id }: { id: string }) {
  const [q, put] = useAddress(), router = useRouter(), where = useWhere(), tab = tabOf(q.get('tab')), from = q.get('from') ?? '', to = q.get('to') ?? '', days = useMemo(() => (DAY.test(from) && DAY.test(to) && from <= to ? { from, to } : null), [from, to]), list = useProducts(where, days)
  const span = days ?? { from: ymd(new Date(Date.now() - 30 * MS)), to: ymd(new Date(Date.now() - MS)) }, one = encodeURIComponent(id), is = (...t: string[]) => t.includes(tab), facts = list.board.data?.products.find((p) => p.id === id) ?? null, row = list.rows?.find((r) => r.id === id) ?? null
  const plan = useRead<AdsProductPlan>(is('plan', 'money') ? `products/plan?id=${one}` : null), cash = useRead<AdsProductMoney>(is('plan', 'money') ? `products/money?id=${one}` : null), sales = useRead<AdsOverviewProduct>(is('plan', 'money') && where.ready ? `overview/product?${asked(where, days, { id })}` : null)
  const stock = useRead<AdsProductStock>(is('stock') ? `products/stock?id=${one}` : null), sizes = useRead<AdsProductSizes>(is('sizes') ? `products/sizes?id=${one}` : null), history = useRead<AdsProductHistory>(is('history') ? `products/history?${new URLSearchParams({ id, ...span })}` : null)
  const markets = useMemo(() => { const own = new Set([...(facts?.piece.market ? [facts.piece.market] : []), ...(facts?.stages ?? []).map((s) => s.market), ...(where.list.answer?.places ?? []).filter((p) => p.channel === 'AMAZON' && p.market).map((p) => p.market!)]); return [...own] }, [facts, where.list.answer]), market = markets.includes(q.get('m') ?? '') ? q.get('m')! : markets[0] ?? null
  // While the places are not known, nothing is taken away.
  const known = where.ready && where.list.state !== 'reading', shops = { amazon: !known || where.has('AMAZON'), ebay: !known || where.has('EBAY') }, here = (channel: string, at_: string) => where.has(channel, at_)
  const words = useRead<AdsProductWords>(is('words') && market && shops.amazon ? `products/words?${new URLSearchParams({ id, market })}` : null)
  const mayCost = usePermission('pricing.costs.edit'), mayGoal = usePermission('ads.automation.manage'), [said, setSaid] = useState<{ words: string; undo?: () => Promise<string | null>; bad?: boolean } | null>(null), [busy, setBusy] = useState(false), [goal, setGoal] = useState<{ market: string; target: number; leaves: Limits; now: number | null } | null>(null)
  const win = q.get('win'), stageTo = q.get('to_stage'), planAt = plan.data?.markets.find((m) => m.market === market) ?? plan.data?.markets[0], stageAt = cash.data?.places.find((p) => p.channel === 'AMAZON' && p.market === planAt?.market), name = row?.line.name ?? plan.data?.name ?? 'This product', others = list.rows ?? [], at = others.findIndex((r) => r.id === id), step = (by: number) => { const r = others[(at + by + others.length) % others.length]; if (r) router.push(`${PRODUCTS}/${encodeURIComponent(r.id)}?${new URLSearchParams([...q].filter(([k]) => k !== 'win' && k !== 'm' && k !== 'to_stage'))}`) }
  const gone = [plan, cash, stock, sizes, words, history].some((r) => !r.data && r.error === GONE), open = (words: { win: string; to_stage?: string | null }) => put(words, true), cost = () => open({ win: 'cost' }), count = (t: string) => (facts?.steps ?? []).filter((s) => { const w = stepWords(s, id); return w.cost ? t === 'money' : w.href?.endsWith(`tab=${t}`) }).length || undefined
  const undo = async () => { if (!said?.undo) return; setBusy(true); const bad = await said.undo(); setBusy(false); setSaid(bad ? { words: bad, bad: true } : { words: 'The goal is as before.' }); void plan.again(); list.again() }
  return (
    <AdsPage where crumb={name} title={<span className="ads-p-title"><Thumbnail src={row?.line.imageUrl ?? null} alt="" hoverPreview={false} /><span>{name}</span></span>} subtitle={row ? `${row.line.sku}${row.line.variations ? ` · ${plural(row.line.variations, 'size')}` : ''}${facts?.category ? ` · ${categoryWords(facts.category)}` : ''}` : undefined}
      actions={<>{others.length > 1 && at >= 0 && <span className="ads-row tight ads-p-step"><ToolbarButton icon={<ChevronLeft size={16} />} label="Product before" onClick={() => step(-1)} /><span className="ads-sub">{at + 1} of {others.length}</span><ToolbarButton icon={<ChevronRight size={16} />} label="Next product" onClick={() => step(1)} /></span>}
        <Dates value={{ start: new Date(`${span.from}T00:00:00`), end: new Date(`${span.to}T00:00:00`) }} onChange={(d) => put({ from: ymd(d.start), to: ymd(d.end) })} /><Button size="sm" asChild><AdsLink href={`/products/${one}`} target="_blank" rel="noopener"><ExternalLink size={13} aria-hidden /> Commerce</AdsLink></Button></>}>
      {gone ? <div className="ads-card"><EmptyState title="This product is not in Nexus any more" description="It was deleted in Commerce, or it belongs to another business." action={<Button variant="primary" asChild><AdsLink href={PRODUCTS}>All products</AdsLink></Button>} /></div> : <>
        <Tabs size="lg" ariaLabel="Pages of this product" active={tab} onChange={(t) => put({ tab: t === 'plan' ? null : t }, true)} overflow="scroll" tabs={TABS.map((t) => ({ id: t.id, label: t.label, count: count(t.id) }))} />
        {said && <Banner tone={said.bad ? 'danger' : 'success'} title={said.bad ? 'Not taken back' : said.words} action={said.undo ? <Button size="sm" disabled={busy} onClick={() => void undo()}><Swap now={busy ? 'Taking it back…' : 'Take back'} all={['Taking it back…', 'Take back']} /></Button> : undefined} onDismiss={() => setSaid(null)}>{said.bad ? said.words : undefined}</Banner>}
        {list.error && !list.rows && <NotRead what="The sales and the cost of its ads" onRetry={list.again}>{list.error}</NotRead>}
        {list.board.error && !list.board.data && <NotRead what="Its stage, stock and next steps" onRetry={() => void list.board.again()}>{list.board.error}</NotRead>}
        {tab === 'plan' && <PlanTab id={id} at={`${PRODUCTS}/${one}`} facts={facts} line={row?.line ?? null} plan={plan} money={cash} days={sales} shops={shops} here={here} market={market} onMarket={(m) => put({ m })} onTab={(t) => put({ tab: t === 'plan' ? null : t }, true)} onStage={(s) => open({ win: 'stage', to_stage: s || null })} onCost={cost} onWhy={() => open({ win: 'why' })} />}
        {tab === 'sizes' && <SizesTab id={id} facts={facts} read={sizes} onCost={cost} />}
        {tab === 'words' && <WordsTab id={id} read={words} amazon={shops.amazon} market={market} markets={markets} onMarket={(m) => put({ m })} />}
        {tab === 'money' && <MoneyTab id={id} facts={facts} line={row?.line ?? null} read={cash} plan={plan} days={sales} shops={shops} here={here} at={q.get('shop')} onAt={(shop) => put({ shop })} held={mayGoal ? null : 'Needs the permission to change automation'} onGoal={(m, target, leaves, now) => setGoal({ market: m, target, leaves, now })} onCost={cost} />}
        {tab === 'stock' && <StockTab id={id} name={name} facts={facts} read={stock} />}
        {tab === 'history' && <HistoryTab id={id} read={history} what={q.get('show') === 'ads' || q.get('show') === 'shop' ? (q.get('show') as 'ads') : 'all'} onWhat={(v) => put({ show: v === 'all' ? null : v })} />}
      </>}
      {win === 'cost' && <CostWindow product={id} name={name} held={mayCost ? null : 'Needs the permission to change costs'} onClose={() => put({ win: null })} onDone={(n, kept) => { put({ win: null }); setSaid({ words: costsSaid(n, kept) }); void cash.again(); void plan.again(); list.again() }} />}
      {win === 'why' && <WhyWindow id={id} name={name} onClose={() => put({ win: null })} />}
      {win === 'stage' && planAt && <StageWindow key={`${planAt.market}${stageTo}`} name={name} at={planAt} leaves={stageAt ? leavesAt(stageAt) : null} to={isAdsStage(stageTo) ? (stageTo as AdsStage) : null} onClose={() => put({ win: null, to_stage: null })} />}
      {goal && <GoalWindow id={id} name={name} market={goal.market} now={goal.now} leaves={goal.leaves} target={goal.target} onClose={() => setGoal(null)} onSaved={(words, undoIt) => { setGoal(null); setSaid({ words, undo: undoIt }); void plan.again(); list.again() }} />}
    </AdsPage>
  )
}
