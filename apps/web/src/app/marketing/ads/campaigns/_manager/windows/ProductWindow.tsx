'use client'

/** One product over all its channels: do I earn with it, its variations, and its goal. And the goal of many at once. */
import { browserWorkspaceId, workspaceHref } from '@/lib/workspaces/paths'
import { useEffect, useState } from 'react'
import { ArrowRight, Info, Package } from 'lucide-react'
import type { AdsManagerProductLine } from '@nexus/shared/ads-manager'
import { adsMarketName } from '@nexus/shared/ads-places'
import { channelLabel } from '@nexus/shared/channel-label'
import { Waterfall } from '@/design-system/charts/waterfall'
import { Modal, SummaryTable } from '@/design-system/components'
import { DetailModal } from '@/design-system/patterns'
import { Button, RadioCard, Tag } from '@/design-system/primitives'
import { useRouter } from '@/lib/workspaces/navigation'
import { useWhere } from '../../../_frame'
import { acosWords, count, money, percent } from '../format'
import { RULE_WORDS } from '../overview'
import { NotRead, Reading } from '../parts'
import { getJson, linesPath } from '../read'
import type { WindowProps } from './Windows'
import { Planned } from '../../../_parts/Planned'
import { NEEDS_MARGINS, whole } from '../../../_shared/whole'
import { leavesWords, limitsFrom } from '../../../_shared/leaves'
import { TwoLimits } from '../../../_parts/TwoLimits'

const GOALS: Array<[string, string]> = [['Earn', 'Every order should leave money. Few ads, only what pays.'], ['Balance', 'Sell more and still earn.'], ['Grow', 'Be seen first. An order may leave almost nothing.']]
const MODES: Array<[string, string]> = [['Off', 'Nexus changes nothing.'], ['Watch', 'Nexus looks and tells you.'], ['Ask me', 'Nexus asks before each change.'], ['Auto', 'Nexus changes it, inside your limits.']]
/** One goal and one mode for a whole product: drawn, and said to be planned. What there is today stands beside it. */
function GoalPart() {
  return (
    <div className="am-col am-gap">
      <p className="am-help"><Info size={14} aria-hidden /><span>One goal and one mode for a whole product <Planned />. Nothing reads them yet, so they cannot be set here. Today a target ACoS stands at each campaign, and each rule and plan has its own mode.</span></p>
      <div><h4 className="am-h">What do you want from this product?</h4><div className="am-three">{GOALS.map(([t, d]) => <RadioCard key={t} name="goal" checked={false} disabled onChange={() => {}} title={t} description={d} />)}</div></div>
      <div><h4 className="am-h">What may Nexus do by itself?</h4><div className="am-four">{MODES.map(([t, d]) => <RadioCard key={t} name="mode" checked={false} disabled onChange={() => {}} title={t} description={d} />)}</div></div>
    </div>
  )
}

/** What is not there is not for this person. */
interface Variant { id: string; sku: string; name: string; adSpendCents?: number; revenueCents?: number; profitCents?: number; units: number; tacos?: number | null; campaignCount: number }
function Variations({ id, days }: { id: string; days: number }) {
  const [rows, setRows] = useState<Variant[] | null>(null), [error, setError] = useState<string | null>(null), [round, setRound] = useState(0)
  useEffect(() => { const stop = new AbortController(); getJson<{ rows: Variant[] }>(`/advertising/by-product/variants?parentId=${encodeURIComponent(id)}&windowDays=${Math.min(90, Math.max(7, days))}`, stop.signal).then((x) => { setRows(x.rows); setError(null) }).catch((e: unknown) => { if (!stop.signal.aborted) setError(e instanceof Error ? e.message : String(e)) }); return () => stop.abort() }, [id, days, round])
  if (error) return <NotRead what="The variations" why={error} again={() => setRound((n) => n + 1)} />
  if (!rows) return <Reading rows={4} label="the variations" />
  if (!rows.length) return <p className="am-sub">No variation had ads cost or sales in these days.</p>
  const e = (n: number | undefined) => money(n, 'EUR')
  return (
    <div className="am-col am-gap">
      <SummaryTable label="Variations" density="roomy" stackOnPhone columns={['Variation', 'Ads cost', 'Shop sales', 'Ads cost of sales', 'Profit after ads', 'Campaigns']} align={[undefined, 'right', 'right', 'right', 'right', 'right']}
        rows={rows.map((v) => ({ id: v.id, cells: [<span key="n" className="am-two"><b>{v.name}</b><em>{v.sku}</em></span>, e(v.adSpendCents), e(v.revenueCents), percent(v.tacos), <b key="p" className={(v.profitCents ?? 0) < 0 ? 'am-over' : undefined}>{e(v.profitCents)}</b>, count(v.campaignCount)] }))} />
      <p className="am-small am-sub">Amazon ads and the shop sales of these variations, last {Math.min(90, Math.max(7, days))} days, in euro.</p>
    </div>
  )
}

export function ProductWindow({ id, tab: t0, view, query, answer, onClose, onOpen }: WindowProps & { id: string; tab: string }) {
  const router = useRouter(), where = useWhere()
  const list = (answer?.level === 'products' ? answer.lines : []) as AdsManagerProductLine[]
  const [at, setAt] = useState(id), [tab, setTab] = useState(t0)
  const [read, setRead] = useState<AdsManagerProductLine | null>(null), [error, setError] = useState<string | null>(null)
  const p = list.find((x) => x.id === at) ?? (read?.id === at ? read : null)
  useEffect(() => { if (p) return; getJson<{ lines: AdsManagerProductLine[] }>(linesPath({ ...view, level: 'products', filters: { product: [at] }, ranges: {}, q: '', page: 1 }, query)).then((a) => setRead(a.lines[0] ?? null)).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e))) }, [at, p, view, query])
  const days = answer?.window.days ?? 30, n = p ? Object.values(p.campaigns).reduce((a, x) => a + x, 0) : 0
  const profit = p?.profit?.[0], shop = p?.shop.find((s) => s.currency === profit?.currency) ?? p?.shop[0]
  // The steps from sales to profit, only when every part is known in one currency.
  const ads = p && shop ? p.sales.filter((s) => s.currency === shop.currency) : [], spent = whole(ads, (s) => s.spendCents), sold = shop?.grossRevenueCents
  const steps = profit?.profitAfterAdsCents != null && sold !== undefined && spent !== null ? [{ id: 's', kind: 'start' as const, label: 'Shop sales', amount: sold / 100 }, { id: 'c', kind: 'step' as const, label: 'Product and fees', amount: -(sold - spent - profit.profitAfterAdsCents) / 100 }, ...ads.map((s) => ({ id: s.channel, kind: 'step' as const, label: `Ads on ${channelLabel(s.channel)}`, amount: -(s.spendCents ?? 0) / 100 })), { id: 'p', kind: 'total' as const, label: 'Profit after ads', amount: profit.profitAfterAdsCents / 100 }] : null
  return (
    <DetailModal open onClose={onClose} loading={!p && !error} error={!p && error ? error : undefined} title={p?.name ?? 'Product'} subtitle={p ? `${p.sku} · ${p.variations} ${p.variations === 1 ? 'variation' : 'variations'} · ${!p.stock ? 'stock not known' : !p.stock.units ? 'no stock' : p.stock.days == null ? `${count(p.stock.units)} pieces` : `${count(p.stock.days)} days of stock`}` : undefined}
      nav={list.length > 1 && list.some((x) => x.id === at) ? { ids: list.map((x) => x.id), current: at, onGo: setAt, noun: 'product' } : undefined}
      meta={profit?.profitAfterAdsCents != null ? <Tag tone={profit.profitAfterAdsCents > 0 ? 'positive' : 'danger'}>{profit.profitAfterAdsCents > 0 ? 'Earns' : 'Loses'} {money(Math.abs(profit.profitAfterAdsCents), profit.currency, true)}</Tag> : undefined}
      actions={p && <><Button size="sm" onClick={() => { onClose(); where.set({}); router.push(`/marketing/ads/campaigns?level=campaigns&product=${p.id}`) }}>{count(n)} {n === 1 ? 'campaign' : 'campaigns'} <ArrowRight size={13} aria-hidden /></Button><Button size="sm" onClick={() => window.open(workspaceHref(browserWorkspaceId(), `/products/${p.id}/edit`), '_blank', 'noopener')}><Package size={13} aria-hidden /> Open the product</Button></>}
      activeTab={tab} onTabChange={setTab} tabs={[{ id: 'money', label: 'Do I earn?' }, { id: 'vars', label: 'Variations', count: p?.variations }, { id: 'goal', label: 'Goal and mode' }]}>
      {p && tab === 'money' && <div className="am-col am-gap">
        {steps ? <Waterfall label={`From sales to profit, ${days} days`} format={(v: number) => money(v * 100, shop!.currency, true)} steps={steps} /> : <p className="am-help"><Info size={14} aria-hidden /><span>{!p.profit || (shop && sold === undefined) || spent === null ? `${NEEDS_MARGINS}.` : !shop ? 'The shop sales of this product are not known here, so nobody can say if it earns.' : `The cost of ${profit ? `only ${percent(profit.knownPct, 0)}` : 'none'} of its sales is known. Give the product its cost in Commerce, then the profit stands here.`}</span></p>}
        {p.sales.length > 0 ? <SummaryTable label="By channel" density="roomy" stackOnPhone columns={['Channel', 'Ads cost', 'Sales from ads', 'ACoS', 'Loses money over', 'A sale counts']} align={[undefined, 'right', 'right', 'right', 'right', undefined]}
          rows={p.sales.map((s) => { const card = answer?.channels.find((c) => c.channel === s.channel); return { id: `${s.channel}${s.currency}`, cells: [<b key="n">{channelLabel(s.channel)}</b>, money(s.spendCents, s.currency), money(s.salesCents, s.currency), s.acos == null ? acosWords(s.acos) : <span key="a" className={profit?.losesOverPct != null && s.acos > profit.losesOverPct ? 'am-over' : undefined}>{percent(s.acos)}</span>, <TwoLimits key="l" l={limitsFrom(profit?.losesOverPct, profit?.losesOverTax)} />, <span key="w" className="am-sub">{card ? RULE_WORDS[card.salesRule] : '–'}</span>] } })} /> : <p className="am-sub">It has no ads in the chosen places.</p>}
        <p className="am-sub">Each channel counts a sale in its own way, so there is no one ACoS for all.{shop?.tacos != null && <> The honest total: <b>{percent(shop.tacos)}</b> of all shop sales went to ads.</>}{p.made.sharedPct >= 1 && ` ${percent(p.made.sharedPct, 0)} of the ads cost is shared out: it comes from campaigns with several products.`} VAT and returns are not taken off.</p>
      </div>}
      {p && tab === 'vars' && <Variations id={p.id} days={days} />}
      {p && tab === 'goal' && <div className="am-col am-gap">
        <div><h4 className="am-h">What is set today</h4>{p.goals.length ? <SummaryTable label="Targets" density="roomy" columns={['Market', 'Goal of the ads strategy', 'Target ACoS']} align={[undefined, undefined, 'right']} rows={p.goals.map((g) => ({ id: g.market, cells: [<b key="m">{adsMarketName(g.market)}</b>, g.goal ?? '–', percent(g.targetAcosPct, 0)] }))} /> : <p className="am-sub">The ads strategy has no goal for this product.</p>}{profit?.losesOverPct != null && <p className="am-sub">{leavesWords(limitsFrom(profit.losesOverPct, profit.losesOverTax)!)} When the ads cost more than that, an order loses money.</p>}</div>
        <GoalPart />
        <div className="am-row"><Button size="sm" onClick={() => onOpen({ kind: 'change', products: [p.id], what: 'acos' })}>Set one target ACoS for its campaigns…</Button></div>
      </div>}
    </DetailModal>
  )
}

export function GoalWindow({ products, onClose }: { products: AdsManagerProductLine[]; onClose: () => void }) {
  const n = products.reduce((a, p) => a + Object.values(p.campaigns).reduce((x, y) => x + y, 0), 0)
  return (
    <Modal className="am-win" open onClose={onClose} size="lg" title={products.length === 1 ? `Goal and mode of ${products[0]!.name}` : `Goal and mode of ${products.length} products`} subtitle={`For all their ${count(n)} campaigns, on every channel.`} footer={<><span className="am-grow" /><Button variant="primary" onClick={onClose}>Close</Button></>}>
      <div className="am-col am-gap">
        <GoalPart />
        <SummaryTable label="Products" density="roomy" stackOnPhone columns={['Product', 'Target ACoS now', 'Loses money over']} align={[undefined, 'right', 'right']} rows={products.map((p) => ({ id: p.id, cells: [<b key="b">{p.name}</b>, p.goals.length ? p.goals.map((g) => `${g.market} ${percent(g.targetAcosPct, 0)}`).join(' · ') : 'None', <TwoLimits key="l" l={limitsFrom(p.profit?.[0]?.losesOverPct, p.profit?.[0]?.losesOverTax)} />] }))} />
      </div>
    </Modal>
  )
}
