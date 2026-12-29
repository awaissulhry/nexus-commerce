'use client'

/** Plan: its numbers, its stage and what leads on, one piece, its days, its sizes, the lights and what Nexus watches. */
import dynamic from 'next/dynamic'
import { useMemo } from 'react'
import { AlertTriangle, Check, CircleHelp, Pencil, SearchCheck, X } from 'lucide-react'
import type { AdsManagerProductLine } from '@nexus/shared/ads-manager'
import type { AdsOverviewProduct } from '@nexus/shared/ads-overview'
import type { AdsProductFacts, AdsProductMoney, AdsProductPlan, AdsProductPlanAt } from '@nexus/shared/ads-products'
import { EmptyState, Listbox } from '@/design-system/components'
import { Tiles } from '../../_parts/money/Tiles'
import { Button, Skeleton, Tag } from '@/design-system/primitives'
import { FIELDS } from '@nexus/shared/permissions'
import { usePermission } from '@/lib/auth/AuthProvider'
import { AdsLink, marketName } from '../../_frame'
import { Card } from '../../_parts/Card'
import { plural } from '../../_today/values'
import { NEEDS_MARGINS, NEEDS_MONEY } from '../../_shared/whole'
import { dayWords, money, percent, whenWords } from '../../campaigns/_manager/format'
import type { Read } from '../../rules-automation/dayparting/_data/api'
import { goalLine, leavesWords } from '../../_shared/leaves'
import { sideBySide } from '../../_parts/words'
import { ADS, mainOf, STAGE } from '../_list/model'
import { StagePath, Rules } from './StageWindow'
import { doesLines, LIGHT_STATE, leavesAt, lightsFor, lightWords, TABS, type Shops } from './one'
import { DoNow, Got, More, Piece, SizeRun } from './parts'
import { Swap } from '../../_parts/Swap'

const Graph = dynamic(() => import('../../_parts/money/Fit').then((m) => m.Graph), { ssr: false, loading: () => <Skeleton height={220} /> })
const ICON = { ok: Check, look: AlertTriangle, no: X, unknown: CircleHelp }
export function Lights({ plan }: { plan: AdsProductPlan }) {
  return <ul className="ads-p-lights">{plan.lights.map((l) => { const w = lightWords(l), Icon = ICON[l.state]; return <li key={l.id} data-s={l.state}><span className="ic"><Icon size={13} aria-label={LIGHT_STATE[l.state]} /></span><span className="t"><b>{w.name}</b><em>{w.says}</em></span></li> })}</ul>
}
/** The days of one currency: all sales and what is left after the ads. */
export function DaysCard({ read, currency, amazon, onWhy }: { read: Read<AdsOverviewProduct>; currency: string; amazon: boolean; onWhy: () => void }) {
  const rows = useMemo(() => (read.data?.days ?? []).filter((d) => d.currency === currency).map((d) => ({ day: dayWords(d.date), ...(d.grossRevenueCents === undefined ? {} : { sales: d.grossRevenueCents / 100 }), ...(d.profitAfterAdsCents == null ? {} : { profit: d.profitAfterAdsCents / 100 }) })), [read.data, currency]), say = (v: number) => money(Math.round(v * 100), currency, true)
  if (!amazon) return <Card title="Is it working?" sub="What its ads on eBay cost and brought stands in the numbers above."><p className="ads-sub">What is left of each day is known only for Amazon: the fees of eBay are not in Nexus for each sale.</p></Card>
  return <Card title="Is it working?" sub="All its sales on Amazon and what is left after the ads, day by day." right={<Button size="sm" onClick={onWhy}><SearchCheck size={13} aria-hidden /> Why did it change?</Button>}><Got read={read} what="its days" rows={4}>{() => (rows.length > 1 && !rows.some((r) => 'sales' in r || 'profit' in r) ? <p className="ads-sub">You need the permission to see the sales of the shop, and what a sale leaves.</p> : rows.length > 1 ? <Graph data={rows as never} xKey="day" height={220} left={{ key: 'sales', label: 'All sales', color: 'var(--nds-viz-cat-1)', axis: 'left', shape: 'bar', format: say }} right={{ key: 'profit', label: 'Profit after ads', color: 'var(--nds-viz-good)', axis: 'left', format: say }} /> : <p className="ads-sub">Amazon sold too little of it in these days for a picture.</p>)}</Got></Card>
}
/** What Nexus watches today, with the number of now. None of them changes the ads by itself yet. */
function Watches({ f }: { f: AdsProductFacts }) {
  const s = f.stock, gone = f.steps.find((x) => x.kind === 'sizes'), rows: Array<[string, string, string, boolean]> = [
    ['Low stock', 'Lower bids when it ends soon', !s ? 'Not known' : s.units <= 0 ? 'Sold out' : s.days === null ? 'Not known' : plural(s.days, 'day'), !!s && (s.units <= 0 || (s.days ?? 99) < 14)], ['Main sizes gone', 'Spend less on a colour that few can buy', gone ? `${gone.what}, ${gone.n} of 100` : f.servedPct === null ? 'Not known' : `${f.servedPct} of 100`, !!gone],
    ['Stars', 'Spend less when they fall', f.stars ? f.stars.avg.toFixed(1) : 'Not known', !!f.stars && f.stars.avg < 4], ['Returns', 'Spend less when more comes back', f.returnsPct === null ? 'Not known' : percent(f.returnsPct, 1), false], ['Old stock', 'Sell what costs storage', s?.old == null ? 'Not known' : plural(s.old, 'piece'), (s?.old ?? 0) > 0],
  ]
  return <Card title="What Nexus watches for you" sub="It shows you the number and asks. It does not change your ads for it."><ul className="ads-p-watch">{rows.map(([name, does, now, bad]) => <li key={name}><span className="t"><b>{name}</b><em>{does}</em></span><b className="n" data-bad={bad || undefined}>{now}</b><Tag>By itself: planned</Tag></li>)}</ul></Card>
}

export interface PlanProps { id: string; at: string; facts: AdsProductFacts | null; line: AdsManagerProductLine | null; plan: Read<AdsProductPlan>; money: Read<AdsProductMoney>; days: Read<AdsOverviewProduct>; shops: Shops; here: (channel: string, market: string) => boolean; market: string | null; onMarket: (m: string) => void; onTab: (t: (typeof TABS)[number]['id']) => void; onStage: (to: string | null) => void; onCost: () => void; onWhy: () => void }
export function PlanTab({ id, at, facts, line, plan, money: cash, days, shops, here, market, onMarket, onTab, onStage, onCost, onWhy }: PlanProps) {
  const sale = (ch: string) => mainOf((line?.sales ?? []).filter((s) => s.channel === ch), line?.cost ?? []), shop = mainOf(line?.shop ?? [], line?.cost ?? []), profit = mainOf(line?.profit ?? [], line?.cost ?? []), s = facts?.stock
  const ads = (ch: string, name: string) => { const x = sale(ch), all = [...(x ? [x] : []), ...(line?.sales ?? []).filter((s) => s.channel === ch && s !== x)], n = line?.campaigns[ch as keyof typeof line.campaigns] ?? 0; return { label: `${name}: sales from ads`, value: !line ? '–' : x ? sideBySide(all.map((s) => money(s.salesCents, s.currency, true))) : n ? 'Not read' : 'No ads', accent: ch === 'EBAY' ? 'var(--nds-viz-cat-2)' : 'var(--nds-viz-cat-1)', hint: x && x.spendCents === undefined ? NEEDS_MONEY : x ? `cost ${sideBySide(all.map((s) => money(s.spendCents, s.currency, true)))}, ${ch === 'EBAY' ? '30 days after any click' : 'days after a click'}` : n ? 'Its numbers are not here yet' : 'Nobody pays to show it' } }
  return (
    <>
      <Tiles minTileWidth={180} metrics={[
        { label: 'Profit after ads', value: profit?.profitAfterAdsCents == null ? (line && !line.profit?.some((x) => x.profitAfterAdsCents !== undefined) && (!line.profit || line.profit.length > 0) ? '–' : 'Not known') : money(profit.profitAfterAdsCents, profit.currency, true), accent: 'var(--nds-success)', hint: line && !line.profit ? NEEDS_MARGINS : shop?.grossRevenueCents !== undefined && shop ? `of ${money(shop.grossRevenueCents, shop.currency, true)} shop sales` : 'No shop sales were read', onClick: () => onTab('money') }, ...(shops.amazon ? [ads('AMAZON', 'Amazon')] : []), ...(shops.ebay ? [ads('EBAY', 'eBay')] : []),
        { label: 'Ads of all shop sales', value: percent(shop?.tacos ?? null, 1), accent: 'var(--nds-viz-cat-3)', hint: line && !line.cost ? NEEDS_MONEY : shop && shop.tacos === undefined ? 'You need the permission to see the sales of the shop' : (line?.cost ?? []).map((c) => money(c.spendCents, c.currency, true)).join(' + ') || 'No ads cost' },
        { label: 'Stock', value: !s ? 'Not known' : s.units <= 0 ? 'Sold out' : s.days === null ? plural(s.units, 'piece') : plural(s.days, 'day'), accent: s && (s.units <= 0 || (s.days ?? 99) < 14) ? 'var(--nds-danger)' : 'var(--nds-text-3)', hint: !s ? 'Could not be read' : `${plural(s.units, 'piece')}. ${s.next ? `Next: ${dayWords(s.next.day)}` : 'No delivery planned'}`, onClick: () => onTab('stock') },
      ]} />
      <Got read={plan} what="its plan">{(p) => <StageCard p={p} amazon={shops.amazon} money={cash} market={market} onMarket={onMarket} onStage={onStage} onTab={onTab} />}</Got>
      <div className="ads-p-two">
        <DoNow id={id} facts={facts} onCost={onCost} />
        <Got read={cash} what="what one piece leaves">{(m) => { const x = (shops.amazon ? m.places.find((q) => q.channel === 'AMAZON' && q.market === market) : undefined) ?? m.places.find((q) => here(q.channel, q.market)) ?? m.places[0], l = x ? leavesAt(x) : null; return <Card title={l ? leavesWords(l) : 'What stays of one piece'} sub={x ? `One piece on ${x.channel === 'EBAY' ? 'eBay' : 'Amazon'}, ${marketName(x.market)}. An ad that costs more loses money.` : 'It sold nothing in 90 days, so there are no fees to count with.'} right={<More href={`${at}?tab=money`}>Money</More>}>{x ? <Piece at={x} /> : <p className="ads-sub">Its price and its cost stand under Money.</p>}</Card> }}</Got>
      </div>
      <div className="ads-p-two wide">
        <DaysCard read={days} amazon={shops.amazon} onWhy={onWhy} currency={shop?.currency ?? days.data?.sums[0]?.currency ?? 'EUR'} />
        <Card title="Sizes and colours" sub={!facts ? 'Could not be read.' : facts.servedPct === null ? 'Nobody knows yet which sizes sell most.' : `${facts.servedPct} of 100 buyers find their size today.`} right={<More href={`${at}?tab=sizes`}>All sizes</More>}>{facts?.colours.length ? <SizeRun compact colours={facts.colours.slice(0, 3)} /> : <p className="ads-sub">{facts ? 'It has one size.' : '–'}</p>}</Card>
      </div>
      <Got read={plan} what="its lights" rows={3}>{(p) => <Card title="Ready to advertise?" sub="Checked now. A red light warns you, it never blocks you." right={<Button size="sm" asChild><AdsLink href={`${ADS}/create`}>New campaign…</AdsLink></Button>}><Lights plan={{ ...p, lights: lightsFor(p.lights, shops) }} />{shops.ebay && <p className="ads-sub">eBay can have several listings of it, each with its own ad and rate. <AdsLink className="ads-link" href={`${ADS}/campaigns?chs=ebay&level=ads&q=${encodeURIComponent(line?.name ?? p.name)}`}>All its eBay listings</AdsLink></p>}{shops.amazon && p.allowed && <p className="ads-sub">Nexus may change <b>{p.allowed.n} of {p.allowed.of}</b> Amazon campaigns by itself. <AdsLink className="ads-link" href={`${ADS}/campaigns?level=campaigns&product=${encodeURIComponent(id)}`}>Allow or block them</AdsLink></p>}</Card>}</Got>
      {facts && <Watches f={facts} />}
    </>
  )
}

function StageCard({ p, amazon, money: cash, market, onMarket, onStage, onTab }: { p: AdsProductPlan; amazon: boolean; money: Read<AdsProductMoney>; market: string | null; onMarket: (m: string) => void; onStage: (to: string | null) => void; onTab: PlanProps['onTab'] }) {
  const seesAds = usePermission(FIELDS.financialsAdspendView)
  const at: AdsProductPlanAt | undefined = p.markets.find((m) => m.market === market) ?? p.markets[0]
  // Stages, goals and their plans are a thing of the Amazon ads.
  if (!at && !amazon) return <Card title="Stages work on Amazon" sub="On eBay a rule keeps the rate inside what a sale earns."><div><Button size="sm" asChild><AdsLink href={`${ADS}/rules-automation/bid`}>Open Rates and bids</AdsLink></Button></div></Card>
  if (!at) return <Card title="No stage yet" sub="A stage says how the ads of a product work: be seen, sell more, keep the money, keep the place, or sell old stock."><EmptyState title="Nobody chose a stage for it" description="Its ads follow the rules and the limits of the market." action={<Button asChild><AdsLink href={`${ADS}/ai-advertising/new-goal`}>Start a plan for it</AdsLink></Button>} /></Card>
  const place = cash.data?.places.find((x) => x.channel === 'AMAZON' && x.market === at.market), leaves = place ? leavesAt(place) : null, does = at.does.find((d) => d.stage === at.stage)
  return (
    <Card title={at.stage ? `Stage: ${STAGE[at.stage].name}` : 'No stage yet'} sub={at.stage ? `${STAGE[at.stage].long}${at.since ? ` Since ${whenWords(at.since)}${at.days === null ? '' : `, ${plural(at.days, 'day')}`}.` : ''}` : 'A target is set, but no stage.'}
      right={<span className="ads-row">{p.markets.length > 1 && <Listbox size="sm" ariaLabel="Market" value={at.market} onChange={(v) => onMarket(String(v))} options={p.markets.map((m) => ({ value: m.market, label: marketName(m.market) }))} />}<Button size="sm" onClick={() => onStage('')}><Pencil size={13} aria-hidden /> <Swap now={at.stage ? 'Change stage…' : 'Choose a stage…'} all={['Change stage…', 'Choose a stage…']} /></Button></span>}>
      {!amazon && <p className="ads-sub">It steers the ads on Amazon only. On eBay a rule keeps the rate inside what a sale earns.</p>}
      <StagePath now={at.stage} pick={at.stage} ready={at.ready} onPick={(s) => onStage(s)} />
      <div className="ads-p-goal">
        <div><h4>Its goal in {marketName(at.market)}</h4><p className="big">{at.targetAcosPct === null ? (seesAds ? 'No goal of its own' : '–') : <>Ads may take <b>{percent(at.targetAcosPct, 0)}</b> of a sale</>}</p><p>{at.targetAcosPct === null ? (seesAds ? 'It follows the goal of its category or of the market.' : `${NEEDS_MONEY}.`) : goalLine(at.targetAcosPct, leaves)}</p><div><Button size="xs" variant="link" onClick={() => onTab('money')}>Change the goal</Button></div></div>
        <div><h4>What Nexus does in this stage</h4>{does ? <ul className="ads-p-does">{doesLines(does).map(([k, v]) => <li key={k}><span>{k}</span><b>{v}</b></li>)}</ul> : <p>Nothing of its own.</p>}{does && !at.playbook && <p className="ads-small ads-muted">Numbers a playbook starts with. This product has none yet.</p>}</div>
        <div><h4>{at.ready ? `Ready for ${STAGE[at.ready].name}` : 'When does it move on?'}</h4><Rules at={at} />{at.heldDays > 0 && <p className="ads-small ads-muted">Nexus waits {plural(at.heldDays, 'more day')} before it proposes another one.</p>}</div>
      </div>
    </Card>
  )
}
