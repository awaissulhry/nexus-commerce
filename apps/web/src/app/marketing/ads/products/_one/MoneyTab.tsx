'use client'

/** Money: one piece in each shop and market, the true way and the number the engines use today; the goal; another price to look at; 30 days of sales. */
import { useState } from 'react'
import type { AdsManagerProductLine } from '@nexus/shared/ads-manager'
import type { AdsOverviewProduct } from '@nexus/shared/ads-overview'
import type { AdsProductFacts, AdsProductMoney, AdsProductPieceAt, AdsProductPlan } from '@nexus/shared/ads-products'
import { Waterfall } from '@/design-system/charts/waterfall'
import { Banner, EmptyState, Listbox } from '@/design-system/components'
import { Button, RadioCard } from '@/design-system/primitives'
import { PercentStepper } from '../../_parts/PercentStepper'
import { FIELDS } from '@nexus/shared/permissions'
import { usePermission } from '@/lib/auth/AuthProvider'
import { AdsLink, marketName } from '../../_frame'
import { Card } from '../../_parts/Card'
import { OwnNumber } from '../../_parts/OwnNumber'
import { isWithoutTax } from '../../_shared/ownNumber'
import { Table } from '../../_parts/Table'
import { plural } from '../../_today/values'
import { NEEDS_MARGINS, NEEDS_MONEY } from '../../_shared/whole'
import { money, percent } from '../../campaigns/_manager/format'
import type { Read } from '../../rules-automation/dayparting/_data/api'
import { leavesWords, secondWords, type Limits } from '../../_shared/leaves'
import { ADS } from '../_list/model'
import { signOf } from '../../_parts/money/format'
import { sideBySide } from '../../_parts/words'
import { GOALS, goalOf, goalPct, leavesAt, salesSteps, tryPrice, type GoalId, type Shops } from './one'
import { DoNow, Got, Piece } from './parts'
import { BoxesOf, useBoxes } from '../../_parts/boxes'

const keyOf = (x: AdsProductPieceAt) => `${x.channel}-${x.market}`, shopName = (x: Pick<AdsProductPieceAt, 'channel'>) => (x.channel === 'EBAY' ? 'eBay' : 'Amazon')
export interface MoneyProps { id: string; facts: AdsProductFacts | null; line: AdsManagerProductLine | null; read: Read<AdsProductMoney>; plan: Read<AdsProductPlan>; days: Read<AdsOverviewProduct>; /** The shops and places chosen in the bar "Where". */ shops: Shops; here: (channel: string, market: string) => boolean; at: string | null; onAt: (k: string) => void; held: string | null; onGoal: (market: string, target: number, leaves: Limits, now: number | null) => void; onCost: () => void }
export function MoneyTab({ id, facts, line, read, plan, days, shops, here, at, onAt, held, onGoal, onCost }: MoneyProps) {
  const [seesAds, seesLeft] = [usePermission(FIELDS.financialsAdspendView), usePermission(FIELDS.financialsMarginsView)], hidden = !seesAds ? NEEDS_MONEY : !seesLeft ? NEEDS_MARGINS : null
  return (
    <>
      <DoNow id={id} facts={facts} only={['cost']} onCost={onCost} />
      <Got read={read} what="its money" rows={8}>{(m) => {
        // What a person looks at stands first: with only eBay chosen its own piece, not that of Amazon.
        const x = m.places.find((p) => keyOf(p) === at) ?? m.places.find((p) => here(p.channel, p.market)) ?? m.places[0]
        if (!x) return <Card title="What stays of one piece"><EmptyState title="It sold nothing in 90 days" description="Then nobody knows its fees. Its price and its cost are in Commerce." action={<Button asChild><AdsLink href={`/products/${encodeURIComponent(id)}`}>Open in Commerce</AdsLink></Button>} /></Card>
        const l = leavesAt(x), goal = plan.data?.markets.find((g) => g.market === x.market)?.targetAcosPct ?? null
        return (
          <>
            {x.piece.missing.includes('cost') && m.costMissing > 0 && <Banner tone="warning" title={`${plural(m.costMissing, 'size')} ${m.costMissing === 1 ? 'has' : 'have'} no cost`} action={<Button size="sm" variant="primary" onClick={onCost}>Fill in…</Button>}>Without it nobody knows if an ad earns.</Banner>}
            {x.channel === 'EBAY' && x.currency !== 'EUR' && !x.piece.missing.includes('cost') && <p className="ads-sub">Commerce keeps what a product costs in euro. Nexus takes the same number here in {x.currency}, without an exchange rate: what is left is not exact.</p>}
            <div className="ads-p-two wide">
              <div className="ads-col ads-gap ads-p-fill">
                <Card title={l ? `${shopName(x)}: ${leavesWords(l).charAt(0).toLowerCase()}${leavesWords(l).slice(1)}` : `What stays of one piece on ${shopName(x)}`} sub={x.from === 'orders' ? `From its orders of 90 days, ${plural(x.pieces, 'piece')} in ${marketName(x.market)}.` : `From its best listing in ${marketName(x.market)}. The fee is what eBay takes as a rule.`}
                  right={m.places.length > 1 ? <Listbox size="sm" ariaLabel="Shop and market" value={keyOf(x)} onChange={(v) => onAt(String(v))} options={m.places.map((p) => ({ value: keyOf(p), label: `${shopName(p)}, ${marketName(p.market)}` }))} /> : undefined}>
                  <Piece at={x} />
                  {l && l.second !== null && <div className="ads-p-oldnew"><span><em>{l.firstIs === 'with_tax' ? 'With the tax, in force' : 'Without the tax, in force'}</em><b>{percent(l.first, 0)}</b></span><span><em>{l.firstIs === 'with_tax' ? 'Without the tax' : 'With the tax'}</em><b>{percent(l.second, 0)}</b></span><p>The rules and engines of Nexus use the first number. {l.firstIs === 'with_tax' ? `It counts the tax in the price as if it stayed with you.${x.channel === 'EBAY' ? '' : ' How Amazon counts the sales of its ads is still being checked with your own orders, so both stand here.'}` : 'The tax in the price is taken off first.'}</p></div>}
                </Card>
                <Places m={m} />
              </div>
              <div className="ads-col ads-gap ads-p-fill">
                {x.channel === 'AMAZON' && <Goal key={keyOf(x)} leaves={l} now={goal} held={held ?? hidden} hidden={hidden} market={x.market} onGoal={onGoal} />}
                <Try key={`t${keyOf(x)}`} at={x} />
              </div>
            </div>
          </>
        )
      }}</Got>
      <Got read={days} what="its sales" rows={4}>{(d) => { const s = d.sums[0], gross = s ? d.days.filter((y) => y.currency === s.currency).reduce((n, y) => n + (y.grossRevenueCents ?? 0), 0) : 0, hidden = !!s && (s.grossRevenueCents === undefined || s.profitAfterAdsCents === undefined), steps = s && gross > 0 ? salesSteps(s, gross) : null, eb = (line?.sales ?? []).filter((y) => y.channel === 'EBAY'), side = (of: (y: (typeof eb)[number]) => number | null | undefined) => (eb.some((y) => of(y) === undefined) ? '–' : sideBySide(eb.map((y) => money(of(y), y.currency, true))))
        const onEbay = eb.length > 0 && <p className="ads-sub">On eBay the ads cost {side((y) => y.spendCents)} and brought {side((y) => y.salesCents)} of sales, 30 days after any click. Its fees are not in Nexus for each sale.</p>, all = <Button size="sm" asChild><AdsLink href={`${ADS}/campaigns?level=campaigns&product=${encodeURIComponent(id)}`}>All campaigns</AdsLink></Button>
        // Without Amazon in the choice nothing of Amazon was asked: then nothing is said about it.
        if (!shops.amazon) return <Card title={`${plural(d.window.days, 'day')}, all sales`} sub="Every order on eBay, with ads and without." right={all}><p>{d.sums.some((y) => y.grossRevenueCents === undefined) ? `${NEEDS_MARGINS}: the sales of the shop are hidden from you.` : d.sums.some((y) => y.grossRevenueCents) ? <>eBay sold <b>{sideBySide(d.sums.filter((y) => y.grossRevenueCents).map((y) => money(y.grossRevenueCents, y.currency, true)))}</b> of it. What stays of them is not known.</> : 'eBay sold none of it in these days.'}</p>{onEbay}</Card>
        return <Card title={`${plural(d.window.days, 'day')}, all sales`} sub="Every order on Amazon, with ads and without." right={all}>{steps && s ? <Waterfall label="All sales" format={(v) => money(Math.round(v * 100), s.currency, true)} steps={steps} /> : <p className="ads-sub">{hidden ? `${NEEDS_MARGINS}: from the sales to what stays, all of it is hidden from you.` : s && gross > 0 ? 'The cost of most of these sales is not known, so nobody can say what stayed.' : 'Amazon sold none of it in these days.'}</p>}{onEbay}</Card> }}</Got>
    </>
  )
}
function Places({ m }: { m: AdsProductMoney }) {
  // What this person may not see is hidden, not unknown.
  const hidden = !usePermission(FIELDS.financialsMarginsView), no = (k: string) => (hidden ? <span key={k} className="ads-muted" title={NEEDS_MARGINS}>–</span> : 'Not known')
  if (m.places.length < 2) return null
  return <Card title="Each shop and market" sub={`Each shop counts its ads its own way: Amazon against the sale without tax, eBay against the whole price.${hidden ? ` ${NEEDS_MARGINS}: what is left, and what a sale leaves for ads.` : ''}`}><Table narrow label="Each shop and market" density="roomy" stackOnPhone columns={['Shop', 'Price', 'Left before ads', 'A sale leaves for ads', 'The other way']} widths={['28%', '14%', '18%', '20%', '20%']} align={[undefined, 'right', 'right', 'right', 'right']} rows={m.places.map((p) => { const l = leavesAt(p); return { id: keyOf(p), cells: [`${shopName(p)}, ${marketName(p.market)}`, money(p.piece.priceCents, p.currency), p.piece.leftCents === null ? no('l') : <b key="l">{money(p.piece.leftCents, p.currency)}</b>, l ? <b key="m">{percent(l.first, 0)}</b> : no('m'), (l && secondWords(l)) ?? no('s')] } })} /></Card>
}
function Goal({ leaves, now, held, hidden, market, onGoal }: { leaves: Limits | null; now: number | null; held: string | null; /** The goal of now, or what a sale leaves, is not for this person. */ hidden: string | null; market: string; onGoal: MoneyProps['onGoal'] }) {
  // Counted from the lower number: a goal from the higher one could make ads dearer than a sale can carry. So without the tax there is none.
  const boxes = useBoxes(), safe = leaves?.safe ?? null, noTax = isWithoutTax(leaves), nothing = safe === 0, is = goalOf(now, safe), [pick, setPick] = useState<GoalId | null>(is), [own, setOwn] = useState<number | null>(null), to = noTax ? own : pick && safe ? goalPct(safe, pick) : null
  return (
    <Card title="Your goal" sub={`How much of it may the ads take in ${marketName(market)}?`} right={<Button size="sm" variant="primary" heldReason={held ?? boxes.why ?? (!leaves ? 'First Nexus must know what a piece leaves' : nothing ? 'A sale leaves nothing for ads' : !to ? (noTax ? 'Type a number of your own' : 'Pick a goal') : to === now ? 'It is this already' : null)} onClick={() => { if (to && leaves) onGoal(market, to, leaves, now) }}>Look and save…</Button>}>
      <div className="ads-p-goalpick" role="radiogroup" aria-label="Goal">{GOALS.map((g) => { const n = safe ? goalPct(safe, g.id) : null; return <RadioCard key={g.id} name="ads-goal" disabled={noTax || nothing} checked={pick === g.id} selected={pick === g.id} onChange={() => setPick(g.id)} title={g.name} description={g.says} aside={n === null ? '–' : `Ads up to ${n}%`} /> })}</div>
      <p className="ads-sub">{hidden ? `${hidden}.` : now === null ? 'It has no goal of its own: it follows its category or the market.' : is || noTax ? `Now: ${percent(now, 0)}.` : `Now: ${percent(now, 0)}, a number of your own.`}{leaves && leaves.second !== null && safe !== null && ` A goal here is counted from ${percent(safe, 0)}, the lower of the two numbers.`}{nothing && ' A sale leaves nothing for ads here, so there is no goal to pick.'}</p>
      {noTax && <BoxesOf boxes={boxes}><OwnNumber value={own} onChange={setOwn} /></BoxesOf>}
    </Card>
  )
}
function Try({ at }: { at: AdsProductPieceAt }) {
  const was = (at.piece.priceCents ?? 0) / 100, [price, setPrice] = useState(was), t = tryPrice(at, Math.round(price * 100)), now = leavesAt(at)
  if (at.piece.leftCents === null) return null
  return (
    <Card title="Try another price" sub="Only a look. Prices are changed in Commerce, and nothing is saved here." right={<Button size="sm" onClick={() => setPrice(was)}>Back to {money(at.piece.priceCents, at.currency)}</Button>}>
      <div className="ads-p-try"><PercentStepper value={price} min={1} max={Math.round(was * 3)} step={was > 60 ? 5 : 1} onChange={setPrice} decimals={2} unit={signOf(at.currency)} aria-label="Price to try" />
        <div className="r"><span><em>Left before ads</em><b data-bad={(t?.leftCents ?? 0) < 0 || undefined}>{t ? money(t.leftCents, at.currency) : '–'}</b><small>now {money(at.piece.leftCents, at.currency)}</small></span><span><em>A sale leaves for ads</em><b>{t ? percent(t.leaves.first, 0) : '–'}</b><small>{t && secondWords(t.leaves)}{t && now ? '. ' : ''}{now && `Now ${percent(now.first, 0)}`}</small></span></div></div>
      <p className="ads-sub">{shopName(at)}, one piece. Nobody can say how many more you sell at another price, so Nexus does not guess it{at.piece.missing.includes('returns') ? '. Returns are not known, so they are not taken off' : ''}.</p>
    </Card>
  )
}
