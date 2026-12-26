'use client'

/** Money: one piece in each shop and market, the true way and the number the engines use today; the goal; another price to look at; 30 days of sales. */
import { useState } from 'react'
import { ArrowRight } from 'lucide-react'
import type { AdsManagerProductLine } from '@nexus/shared/ads-manager'
import type { AdsOverviewProduct } from '@nexus/shared/ads-overview'
import type { AdsProductFacts, AdsProductMoney, AdsProductPieceAt, AdsProductPlan } from '@nexus/shared/ads-products'
import { Waterfall } from '@/design-system/charts/waterfall'
import { Banner, EmptyState, Listbox } from '@/design-system/components'
import { Button, NumberStepper, RadioCard } from '@/design-system/primitives'
import { AdsLink, marketName } from '../../_frame'
import { Card } from '../../_parts/Card'
import { Table } from '../../_parts/Table'
import { plural } from '../../_today/values'
import { money, percent } from '../../campaigns/_manager/format'
import type { Read } from '../../rules-automation/dayparting/_data/api'
import { ADS } from '../_list/model'
import { GOALS, goalOf, goalPct, mayPct, salesSteps, tryPrice, type GoalId } from './one'
import { DoNow, Got, Piece } from './parts'

const keyOf = (x: AdsProductPieceAt) => `${x.channel}-${x.market}`, shopName = (x: Pick<AdsProductPieceAt, 'channel'>) => (x.channel === 'EBAY' ? 'eBay' : 'Amazon')
export interface MoneyProps { id: string; facts: AdsProductFacts | null; line: AdsManagerProductLine | null; read: Read<AdsProductMoney>; plan: Read<AdsProductPlan>; days: Read<AdsOverviewProduct>; at: string | null; onAt: (k: string) => void; held: string | null; onGoal: (market: string, target: number, earns: number, now: number | null) => void; onCost: () => void }
export function MoneyTab({ id, facts, line, read, plan, days, at, onAt, held, onGoal, onCost }: MoneyProps) {
  return (
    <>
      <DoNow id={id} facts={facts} only={['cost']} onCost={onCost} />
      <Got read={read} what="its money" rows={8}>{(m) => {
        const x = m.places.find((p) => keyOf(p) === at) ?? m.places[0]
        if (!x) return <Card title="What stays of one piece"><EmptyState title="It sold nothing in 90 days" description="Then nobody knows its fees. Its price and its cost are in Commerce." action={<Button asChild><AdsLink href={`/products/${encodeURIComponent(id)}`}>Open in Commerce</AdsLink></Button>} /></Card>
        const may = mayPct(x), goal = plan.data?.markets.find((g) => g.market === x.market)?.targetAcosPct ?? null
        return (
          <>
            {x.piece.missing.includes('cost') && m.costMissing > 0 && <Banner tone="warning" title={`${plural(m.costMissing, 'size')} ${m.costMissing === 1 ? 'has' : 'have'} no cost`} action={<Button size="sm" variant="primary" onClick={onCost}>Fill in…</Button>}>Without it nobody knows if an ad earns.</Banner>}
            <div className="ads-p-two wide">
              <div className="ads-col ads-gap ads-p-fill">
                <Card title={may === null ? `What stays of one piece on ${shopName(x)}` : `${shopName(x)}: an ad sale may cost up to ${percent(may, 0)}`} sub={x.from === 'orders' ? `From its orders of 90 days, ${plural(x.pieces, 'piece')} in ${marketName(x.market)}.` : `From its best listing in ${marketName(x.market)}. The fee is what eBay takes as a rule.`}
                  right={m.places.length > 1 ? <Listbox size="sm" ariaLabel="Shop and market" value={keyOf(x)} onChange={(v) => onAt(String(v))} options={m.places.map((p) => ({ value: keyOf(p), label: `${shopName(p)}, ${marketName(p.market)}` }))} /> : undefined}>
                  <Piece at={x} />
                  {may !== null && x.todayPct !== null && <div className="ads-p-oldnew"><span><em>The engines count today</em><s>{percent(x.todayPct, 0)}</s></span><ArrowRight size={16} aria-hidden /><span><em>True</em><b>{percent(may, 0)}</b></span><p>The rules and engines of Nexus still work with the first number: it leaves the tax in the price{x.piece.returnsCents === null ? '' : ' and the returns out'}. So they think a sale earns more than it does. A goal that you set here comes from the true one.</p></div>}
                </Card>
                <Places m={m} />
              </div>
              <div className="ads-col ads-gap ads-p-fill">
                {x.channel === 'AMAZON' && <Goal key={keyOf(x)} earns={may} now={goal} held={held} market={x.market} onGoal={onGoal} />}
                <Try key={`t${keyOf(x)}`} at={x} />
              </div>
            </div>
          </>
        )
      }}</Got>
      <Got read={days} what="its sales" rows={4}>{(d) => { const s = d.sums[0], gross = s ? d.days.filter((y) => y.currency === s.currency).reduce((n, y) => n + y.grossRevenueCents, 0) : 0, steps = s && gross > 0 ? salesSteps(s, gross) : null, eb = line?.sales.find((y) => y.channel === 'EBAY')
        return <Card title={`${plural(d.window.days, 'day')}, all sales`} sub="Every order on Amazon, with ads and without." right={<Button size="sm" asChild><AdsLink href={`${ADS}/campaigns?level=campaigns&product=${encodeURIComponent(id)}`}>All campaigns</AdsLink></Button>}>{steps && s ? <Waterfall label="All sales" format={(v) => money(Math.round(v * 100), s.currency, true)} steps={steps} /> : <p className="ads-sub">{s && gross > 0 ? 'The cost of most of these sales is not known, so nobody can say what stayed.' : 'Amazon sold none of it in these days.'}</p>}{eb && <p className="ads-sub">On eBay the ads cost {money(eb.spendCents, eb.currency, true)} and brought {money(eb.salesCents, eb.currency, true)} of sales, 30 days after any click. Its fees are not in Nexus for each sale.</p>}</Card> }}</Got>
    </>
  )
}
function Places({ m }: { m: AdsProductMoney }) {
  if (m.places.length < 2) return null
  return <Card title="Each shop and market" sub="Each shop counts its ads its own way: Amazon against the sale without tax, eBay against the whole price."><Table label="Each shop and market" density="roomy" stackOnPhone columns={['Shop', 'Price', 'Left before ads', 'An ad sale may cost', 'Engines count']} widths={['30%', '15%', '20%', '19%', '16%']} align={[undefined, 'right', 'right', 'right', 'right']} rows={m.places.map((p) => ({ id: keyOf(p), cells: [`${shopName(p)}, ${marketName(p.market)}`, money(p.piece.priceCents, p.currency), p.piece.leftCents === null ? 'Not known' : <b key="l">{money(p.piece.leftCents, p.currency)}</b>, mayPct(p) === null ? 'Not known' : <b key="m">{percent(mayPct(p), 0)}</b>, percent(p.todayPct, 0)] }))} /></Card>
}
function Goal({ earns, now, held, market, onGoal }: { earns: number | null; now: number | null; held: string | null; market: string; onGoal: MoneyProps['onGoal'] }) {
  const is = goalOf(now, earns), [pick, setPick] = useState<GoalId | null>(is), to = pick && earns ? goalPct(earns, pick) : null
  return (
    <Card title="Your goal" sub={`How much of it may the ads take in ${marketName(market)}?`} right={<Button size="sm" variant="primary" heldReason={held ?? (earns === null ? 'First Nexus must know what a piece leaves' : !to ? 'Pick a goal' : to === now ? 'It is this already' : null)} onClick={() => { if (to && earns !== null) onGoal(market, to, earns, now) }}>Look and save…</Button>}>
      <div className="ads-p-goalpick" role="radiogroup" aria-label="Goal">{GOALS.map((g) => { const n = earns ? goalPct(earns, g.id) : null; return <RadioCard key={g.id} name="ads-goal" checked={pick === g.id} selected={pick === g.id} onChange={() => setPick(g.id)} title={g.name} description={g.says} aside={n === null ? '–' : `Ads up to ${n}%`} /> })}</div>
      <p className="ads-sub">{now === null ? 'It has no goal of its own: it follows its category or the market.' : is ? `Now: ${percent(now, 0)}.` : `Now: ${percent(now, 0)}, a number of your own.`}</p>
    </Card>
  )
}
function Try({ at }: { at: AdsProductPieceAt }) {
  const was = (at.piece.priceCents ?? 0) / 100, [price, setPrice] = useState(was), t = tryPrice(at, Math.round(price * 100)), now = mayPct(at)
  if (at.piece.leftCents === null) return null
  return (
    <Card title="Try another price" sub="Only a look. Prices are changed in Commerce, and nothing is saved here." right={<Button size="sm" onClick={() => setPrice(was)}>Back to {money(at.piece.priceCents, at.currency)}</Button>}>
      <div className="ads-p-try"><NumberStepper value={price} min={1} max={Math.round(was * 3)} step={was > 60 ? 5 : 1} onChange={(v) => setPrice(Number(v) || was)} aria-label="Price to try" />
        <div className="r"><span><em>Left before ads</em><b data-bad={(t?.leftCents ?? 0) < 0 || undefined}>{t ? money(t.leftCents, at.currency) : '–'}</b><small>now {money(at.piece.leftCents, at.currency)}</small></span><span><em>An ad sale may cost</em><b>{t ? percent(t.mayPct, 0) : '–'}</b><small>now {percent(now, 0)}</small></span></div></div>
      <p className="ads-sub">{shopName(at)}, one piece. Nobody can say how many more you sell at another price, so Nexus does not guess it{at.piece.missing.includes('returns') ? '. Returns are not known, so they are not taken off' : ''}.</p>
    </Card>
  )
}
