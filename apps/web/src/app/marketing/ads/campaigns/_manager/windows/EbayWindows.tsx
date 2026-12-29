'use client'

/** eBay: promote listings, match one with a product, give it its cost, change rates, take it out, which one wins, and copy a campaign. */
import { useEffect, useMemo, useState } from 'react'
import { CheckCircle2, Info, Package } from 'lucide-react'
import type { AdsManagerCampaignLine } from '@nexus/shared/ads-manager'
import { adsMarketName } from '@nexus/shared/ads-places'
import { Banner, Field, Listbox, Modal, SummaryTable, Thumbnail } from '@/design-system/components'
import { Button, Checkbox, Input, RadioCard, SegmentedControl, Tag, Textarea, Toggle } from '@/design-system/primitives'
import { PercentStepper } from '../../../_parts/PercentStepper'
import type { Step } from '../changes'
import { NO_RATE, generalRate, homeOf, type EbayListing, type ListingGroup } from '../ebayListings'
import { count, money, ordersWords, percent, readNumber } from '../format'
import { Go, GoesTo, NotRead, Reading, Table } from '../parts'
import { getJson, noteChange } from '../read'
import { post, type Outcome } from '../send'
import { DoneFoot, Results, outcomeWords, useFlow } from './flow'
import type { WindowProps } from './Windows'
import { serverWords } from '../../../_shared/serverWords'
import { Planned } from '../../../_parts/Planned'
import { NEEDS_MARGINS, whole } from '../../../_shared/whole'
import { leavesWords, limitsFrom, losesWords } from '../../../_shared/leaves'
import { TwoLimits } from '../../../_parts/TwoLimits'
import { BoxesOf, useBoxes } from '../../../_parts/boxes'

const E = '/api/ebay-ads'
type Changed = (o: readonly Outcome[]) => void
const lineOf = (l: EbayListing) => ({ key: l.key, id: l.itemId, name: l.title, channel: 'EBAY', currency: l.currency })
/** One write of eBay with one answer: null when it worked, else the reason. */
async function write(path: string, body: Record<string, unknown>): Promise<string | null> {
  try { const { status, body: b } = await post({ method: 'POST', path: `${E}${path}`, body }); noteChange(); return status < 300 && b.ok !== false ? null : serverWords(b.error ?? b.message, { shop: 'eBay', status }) } catch { return 'No answer from Nexus. Look at it again.' }
}

/** General campaigns that take a listing by hand, in one market. */
function useGeneral(market: string | null) {
  const [got, setGot] = useState<{ list: AdsManagerCampaignLine[] | null; error: string | null }>({ list: null, error: null })
  useEffect(() => { getJson<{ lines: AdsManagerCampaignLine[] }>(`/advertising/manager/lines?${new URLSearchParams({ level: 'campaigns', channels: 'ebay', kind: 'ebay_general', status: 'on,paused', size: '200', sets: 'settings', ...(market ? { markets: market } : {}) })}`).then((a) => setGot({ list: a.lines.filter((l) => l.settings?.rateBy !== 'by_rule'), error: null })).catch((e: unknown) => setGot({ list: null, error: e instanceof Error ? e.message : String(e) })) }, [market])
  return got
}
export const promoteStep = (l: { key: string; id: string; name: string; channel: string }, campaign: { id: string; name: string; marketplace: string }, rate: number, reason: string): Step => ({
  id: `promote:${l.key}`, kind: 'run', line: l, now: 'No ad', next: `${campaign.name}, ${percent(rate, 1)}`, to: 'shop', many: `ebay:promote:${campaign.id}`,
  req: { method: 'POST', path: `${E}/promote`, body: { campaignId: campaign.id, marketplace: campaign.marketplace, defaultRatePct: rate, listingIds: [l.id], ...(reason.trim() ? { override: { reason: reason.trim() } } : {}) } },
})
const removeSteps = (l: EbayListing): Step[] => l.runs.filter((r) => r.general).map((r): Step => ({ id: `out:${l.key}:${r.id}`, kind: 'run', line: lineOf(l), now: r.name, next: 'Out of the ads', to: 'shop', stops: true, many: `ebay:remove:${r.id}`, req: { method: 'POST', path: `${E}/campaigns/${encodeURIComponent(r.id)}/ads/remove`, body: { listingIds: [l.itemId] } } }))

/** The ads of a group as they are wanted. What goes out waits for what goes in: when eBay does not take the new one, the others keep their ads. */
export function winsSteps(g: ListingGroup, want: ReadonlySet<string>, home: ReturnType<typeof homeOf>, rate: number): Step[] {
  const general = (l: EbayListing) => l.runs.some((r) => r.general)
  const goes = home ? g.listings.filter((l) => want.has(l.key) && !general(l)).map((l) => promoteStep(lineOf(l), home, rate, '')) : []
  return [...goes, ...g.listings.filter((l) => !want.has(l.key)).flatMap(removeSteps).map((s) => (goes[0] ? { ...s, after: goes[0].id } : s))]
}

export function PromoteWindow({ listings, chosen, testMode, onClose, onChanged }: Pick<WindowProps, 'testMode' | 'onClose'> & { onChanged: Changed; listings?: string[]; chosen?: EbayListing[] }) {
  const boxes = useBoxes(), flow = useFlow(onChanged, testMode), list = chosen ?? [], markets = [...new Set(list.map((l) => l.market))], camps = useGeneral(markets.length === 1 ? markets[0]! : null)
  const [camp, setCamp] = useState(''), [rate, setRate] = useState(8), [why, setWhy] = useState(''), [pasted, setPasted] = useState((listings ?? []).join('\n'))
  useEffect(() => { if (!camp && camps.list?.[0]) setCamp(camps.list[0].id) }, [camps.list, camp])
  const c = camps.list?.find((x) => x.id === camp), numbers = pasted.split(/[\s,;]+/).filter((x) => /^\d{9,15}$/.test(x)), over = list.filter((l) => l.losesOver != null && rate > l.losesOver)
  const target = c && { id: c.id, name: c.name, marketplace: `EBAY_${c.market === 'UK' ? 'GB' : c.market}` }
  const steps = target ? [...list.map((l) => promoteStep(lineOf(l), target, rate, why)), ...numbers.filter((x) => !list.some((l) => l.itemId === x)).map((x) => promoteStep({ key: x, id: x, name: x, channel: 'EBAY' }, target, rate, why))] : []
  const done = flow.phase === 'done', held = markets.length > 1 ? 'These listings are in different markets: take one market at a time' : boxes.why ? boxes.why : !steps.length ? (target ? 'Paste at least one eBay number' : 'Pick a campaign first') : over.length && !why.trim() ? 'Write why first: this rate loses money' : null
  return (
    <BoxesOf boxes={boxes}><Modal className="am-win" open onClose={onClose} size="lg" title={done ? outcomeWords(flow.outcomes) : list.length ? `Promote ${list.length} ${list.length === 1 ? 'listing' : 'listings'}` : 'Promote listings'} subtitle={done ? undefined : 'You pay the rate only when the ad brings a sale.'}
      footer={done ? <DoneFoot flow={flow} onClose={onClose} test={testMode} /> : <><GoesTo to={testMode ? 'Nexus' : 'eBay'} /><span className="am-grow" /><Button onClick={onClose}>Cancel</Button><Go variant="primary" busy={flow.phase === 'sending'} heldReason={held} onClick={() => flow.start(steps)}>Promote {steps.length || ''}</Go></>}>
      {done ? <Results outcomes={flow.outcomes} noun="Listing" /> : (
        <div className="am-col am-gap">
          {camps.error && <NotRead what="The campaigns" why={camps.error} />}
          <div className="am-setbox"><Field label="Campaign" hint="A campaign by a rule takes its listings by itself"><Listbox size="sm" searchable width={280} value={camp} emptyIsPlaceholder placeholder={camps.list ? (camps.list.length ? 'Pick a campaign' : 'No General campaign here yet') : 'Reading…'} onChange={setCamp} options={(camps.list ?? []).map((x) => ({ value: x.id, label: x.name }))} /></Field><Field label="Rate"><PercentStepper size="sm" value={rate} min={2} max={100} step={0.5} suffix="%" onChange={setRate} aria-label="Rate" /></Field></div>
          {over.length > 0 && <><Banner tone="warning" title="This rate loses money">{over.length === 1 ? `“${over[0]!.title}” ${losesSaid(over[0]!)}` : `${over.length} of these listings lose money at this rate.`}</Banner><Field label="Why do you want this?"><Input value={why} onChange={(e) => setWhy(e.target.value)} placeholder="For example: a push of two weeks" /></Field></>}
          <BlindReason list={list} why={why} onChange={setWhy} />
          {list.length > 0 ? <Table min={760} label="Listings" density="roomy" stackOnPhone columns={['Listing', 'Price', 'Loses over', 'A sale costs']} widths={['52%', '16%', '16%', '16%']} align={[undefined, 'right', 'right', 'right']} rows={list.map((l) => ({ id: l.key, cells: [<span key="p" className="am-two"><b>{l.title}</b><em>{l.itemId}</em>{l.losesOver == null && <Unknown losesOver={l.losesOver} noRate={l.noRate} />}</span>, money(l.priceCents, l.currency), l.losesOver == null ? <span key="u" className="am-muted">{l.losesOver === undefined ? '–' : l.noRate ? 'Not known' : 'Cost not known'}</span> : <Loses key="l" l={l} />, <b key="b">{l.priceCents == null ? '–' : money((l.priceCents * rate) / 100, l.currency)}</b>] }))} />
            : <Field label="eBay numbers" hint={`One on each line, or with spaces. ${numbers.length} found`}><Textarea rows={4} value={pasted} onChange={(e) => setPasted(e.target.value)} aria-label="eBay numbers" placeholder="256568121061" /></Field>}
        </div>
      )}
    </Modal></BoxesOf>
  )
}

export function MatchWindow({ l, onClose, onDone }: { l: EbayListing; onClose: () => void; onDone: () => void }) {
  const [q, setQ] = useState(''), [list, setList] = useState<Array<{ id: string; sku: string; name: string; costPriceCents?: number | null; suggested: boolean }> | null>(null), [on, setOn] = useState(l.productId ?? ''), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null)
  useEffect(() => { const stop = new AbortController(), t = window.setTimeout(() => { getJson<{ candidates: NonNullable<typeof list> }>(`/ebay-ads/products/match-candidates?${new URLSearchParams({ itemId: l.itemId, marketplace: l.marketplace, ...(q.trim() ? { q: q.trim() } : {}) })}`, stop.signal).then((x) => { setList(x.candidates); setError(null) }).catch((e: unknown) => { if (!stop.signal.aborted) setError(e instanceof Error ? e.message : String(e)) }) }, q ? 250 : 0); return () => { window.clearTimeout(t); stop.abort() } }, [q, l])
  const save = async (productId: string | null) => { setBusy(true); const why = await write('/products/match', { itemId: l.itemId, marketplace: l.marketplace, productId }); setBusy(false); if (why) setError(why); else { onDone(); onClose() } }
  return (
    <Modal className="am-win" open onClose={onClose} size="lg" title={`Match “${l.title}”`} subtitle="Then Nexus knows the cost, and can guard your profit. The ad runs on either way." footer={<><GoesTo to="Nexus" /><span className="am-grow" />{l.matched && <Go busy={busy} onClick={() => void save(null)}>Take the match away</Go>}<Button onClick={onClose}>Cancel</Button><Go variant="primary" busy={busy} heldReason={on ? null : 'Pick a product first'} onClick={() => void save(on)}>Match</Go></>}>
      <div className="am-col am-gap"><Input data-autofocus placeholder="Find a product or SKU" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a product" />{error && <Banner tone="danger" title="That did not work">{error}</Banner>}
        {!list ? <Reading rows={4} label="products" /> : !list.length ? <p className="am-sub">No product fits. Type a word of its name or its SKU.</p> : <SummaryTable label="Products" density="roomy" stackOnPhone columns={['Pick', 'Product', 'Why', 'Cost']} widths={['56px', '50%', '26%', '18%']} align={[undefined, undefined, 'left', 'right']} rows={list.map((p) => ({ id: p.id, cells: [<Checkbox key="c" checked={on === p.id} onChange={() => setOn(p.id)} aria-label={p.name} />, <span key="p" className="am-two"><b>{p.name}</b><em>{p.sku}</em></span>, p.suggested ? <Tag key="w" tone="positive">The same words in the title</Tag> : <span key="w" className="am-muted">–</span>, money(p.costPriceCents, 'EUR')] }))} />}</div>
    </Modal>
  )
}

export function CostWindow({ l, onClose, onDone }: { l: EbayListing; onClose: () => void; onDone: () => void }) {
  const hidden = l.hasCost && l.costCents === undefined, [text, setText] = useState(l.costCents == null ? '' : (l.costCents / 100).toFixed(2)), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), n = readNumber(text)
  const save = async () => { setBusy(true); const why = await write('/products/cost', { itemId: l.itemId, marketplace: l.marketplace, costEur: n }); setBusy(false); if (why) setError(why); else { onDone(); onClose() } }
  return (
    <Modal className="am-win" open onClose={onClose} size="md" title={`Cost of “${l.title}”`} subtitle={l.priceCents == null ? undefined : `Sold for ${money(l.priceCents, l.currency)}`} footer={<><GoesTo to="Nexus" /><span className="am-grow" /><Button onClick={onClose}>Cancel</Button><Go variant="primary" busy={busy} heldReason={!l.matched ? 'Match the listing with a product first' : n && n > 0 ? null : 'Type the cost first'} onClick={() => void save()}>Save the cost</Go></>}>
      <div className="am-col am-gap"><Field label="What one piece costs you" hint="Buying, making and bringing it in, in euro. 12,50 and 12.50 both work"><Input data-autofocus prefix="€" inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} aria-label="Cost" /></Field>{hidden && <Banner tone="info" title="It has a cost already">You need the permission to see costs to read it. What you save here replaces it.</Banner>}{error && <Banner tone="danger" title="The cost was not saved">{error}</Banner>}<Banner tone="warning" title="It is the cost of the product">The cost goes to every product of this listing, everywhere in Nexus. An old cost is replaced.</Banner></div>
    </Modal>
  )
}

/** A rate of a listing without a cost can be saved, but nobody can say if it loses money. `losesOver` not there at all: this person may not see margins; the check of the server stays. */
export const unknownWords = (losesOver: number | null | undefined, noRate?: true): string => (losesOver === undefined ? `${NEEDS_MARGINS}. Nexus checks the rate all the same when you save it.` : noRate ? `${NO_RATE}.` : 'Nexus does not know what a sale of it earns. Add its cost first.')
/** What a sale of this listing leaves for ads, both numbers with their names. */
export const losesSaid = (l: Pick<EbayListing, 'losesOver' | 'losesOverTax'>): string => losesWords(limitsFrom(l.losesOver, l.losesOverTax)!, 'loses money over')
/** The same in a cell: the number in force, the other one under it. */
export const Loses = ({ l }: { l: Pick<EbayListing, 'losesOver' | 'losesOverTax'> }) => <TwoLimits l={limitsFrom(l.losesOver, l.losesOverTax)} />
/** What a goal is counted from: the lower number. */
const baseOf = (l: Pick<EbayListing, 'losesOver' | 'losesOverTax'>): number | null => limitsFrom(l.losesOver, l.losesOverTax)?.safe ?? null
export const Unknown = ({ losesOver, noRate }: Pick<EbayListing, 'losesOver' | 'noRate'>) => <span className={losesOver === undefined ? 'am-small am-muted' : 'am-small am-warnword'}>{unknownWords(losesOver, noRate)}</span>
/** Why rates that are counted from what a sale leaves stay as they are: these listings have no such number. */
export function keptWhy(ls: ReadonlyArray<Pick<EbayListing, 'losesOver' | 'noRate'>>): string {
  if (ls.every((l) => l.losesOver === undefined)) return `${NEEDS_MARGINS.charAt(0).toLowerCase()}${NEEDS_MARGINS.slice(1)} for this way.`
  if (ls.some((l) => l.losesOver != null)) return 'Nexus does not know the tax of its market.'
  if (ls.every((l) => l.noRate)) return `Nexus has no exchange rate for ${ls.length === 1 ? 'its' : 'their'} money.`
  return ls.some((l) => l.noRate) ? 'Nexus does not know the cost, or has no exchange rate for the money of the listing.' : 'Nexus does not know the cost. Add it first.'
}
/** This person may not see what a sale earns, but may set a rate: the reason that a rate over it needs can be given at once. */
export const BlindReason = ({ list, why, onChange }: { list: ReadonlyArray<Pick<EbayListing, 'losesOver'>>; why: string; onChange: (v: string) => void }) => (list.some((l) => l.losesOver === undefined)
  ? <Field label="If the rate is over what a sale earns: why do you want this?" hint="Without a reason Nexus does not send such a rate"><Input value={why} onChange={(e) => onChange(e.target.value)} placeholder="For example: a push of two weeks" /></Field> : null)
/** Rates of the ticked listings in their General campaigns. */
export function RateWindow({ list, testMode, onClose, onChanged }: { list: EbayListing[]; testMode: boolean; onClose: () => void; onChanged: Changed }) {
  const flow = useFlow(onChanged, testMode), one = list.length === 1, [how, setHow] = useState<'earn' | 'set' | 'up' | 'down'>(one ? 'set' : 'up'), [text, setText] = useState(one ? String(generalRate(list[0]!) ?? 8) : '10'), [why, setWhy] = useState(''), n = readNumber(text)
  // "Part of what it earns": 70% of what a sale leaves for ads, counted from the lower number. A listing without a cost, or without a known tax, keeps its rate.
  const next = (l: EbayListing, was: number) => (n == null || (how === 'earn' && baseOf(l) === null) ? was : Math.min(100, Math.max(2, Math.round((how === 'earn' ? (baseOf(l)! * n) / 100 : how === 'set' ? n : was * (1 + (how === 'up' ? n : -n) / 100)) * 10) / 10)))
  const able = list.flatMap((l) => l.runs.filter((r) => r.general && r.ratePct != null).map((r) => ({ l, r, to: next(l, r.ratePct!) }))), over = able.filter(({ l, r, to }) => l.losesOver != null && to > l.losesOver && !(to < r.ratePct!)), still = able.filter(({ l, r, to }) => l.losesOver != null && to > l.losesOver && to < r.ratePct!).length, kept = how === 'earn' ? able.flatMap(({ l }) => (baseOf(l) === null ? [l] : [])) : [], many = new Set(able.map((x) => x.r.id)).size > 1
  const steps = able.filter(({ r, to }) => to !== r.ratePct).map(({ l, r, to }): Step => { const req = (rate: number) => ({ method: 'POST' as const, path: `${E}/campaigns/${encodeURIComponent(r.id)}/ad-rates`, body: { items: [{ listingId: l.itemId, ratePct: rate }], ...(why.trim() ? { override: { reason: why.trim() } } : {}) } }); return { id: `rate:${r.id}:${l.key}`, kind: 'rate', line: lineOf(l), now: percent(r.ratePct, 1), next: percent(to, 1), to: 'shop', many: `ebay:rates:${r.id}`, req: req(to), back: req(r.ratePct!) } })
  const done = flow.phase === 'done', skipped = list.length - new Set(able.map((x) => x.l.key)).size, earns = [...new Set(over.map(({ l }) => leavesWords(limitsFrom(l.losesOver, l.losesOverTax)!)))]
  return (
    <Modal className="am-win" open onClose={onClose} size="xl" title={done ? outcomeWords(flow.outcomes) : one ? `Rate of “${list[0]!.title}”` : `Rate of ${list.length} listings`} subtitle={done ? 'eBay takes a few minutes.' : 'You pay this part of the price, only when the ad brings a sale. Each listing has its own rate. eBay gets it at once.'}
      footer={done ? <DoneFoot flow={flow} onClose={onClose} test={testMode} /> : <><GoesTo to={testMode ? 'Nexus' : 'eBay'} /><span className="am-grow" /><Button onClick={onClose}>Cancel</Button><Go variant="primary" busy={flow.phase === 'sending'} heldReason={!able.length ? 'None of them has a rate of its own' : !(n && n > 0) ? 'Type a number over 0 first' : over.length && !why.trim() ? 'Write why first: this rate loses money' : steps.length ? null : 'This is how it is now'} onClick={() => flow.start(steps)}>Save {steps.length} {steps.length === 1 ? 'rate' : 'rates'}</Go></>}>
      {done ? <Results outcomes={flow.outcomes} noun="Listing" /> : <div className="am-col am-gap">
        <div className="am-setbox"><Field label="How"><SegmentedControl wrap size="sm" ariaLabel="How" value={how} onChange={(v) => { setHow(v as 'set'); setText(v === 'earn' ? '70' : v === 'set' ? (one ? String(generalRate(list[0]!) ?? 8) : '8') : '10') }} options={[{ value: 'earn', label: 'Part of what it earns' }, { value: 'set', label: 'Set to %' }, { value: 'up', label: 'Up by %' }, { value: 'down', label: 'Down by %' }]} /></Field><Field label="How much"><span className="am-w136"><Input size="sm" suffix="%" inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} aria-label="How much" /></span></Field></div>
        {over.length > 0 && <><Banner tone="warning" title={able.length === 1 ? 'This listing would lose money' : over.length === able.length ? 'These listings would lose money' : `${over.length} of ${able.length} listings would lose money`}>{earns.length === 1 ? `${earns[0]} Over the first number you pay for each sale.` : 'Over what a sale leaves for ads, you pay for each sale.'}</Banner><Field label="Why do you want this?" required><Input value={why} onChange={(e) => setWhy(e.target.value)} placeholder="For example: clear the stock before spring" /></Field></>}
        <BlindReason list={able.map((x) => x.l)} why={why} onChange={setWhy} />
        {still > 0 && <p className="am-check"><Info size={14} aria-hidden /><span>{still === 1 ? '1 rate goes down, and is still over what a sale leaves for ads' : `${still} rates go down, and are still over what a sale leaves for ads`}. It is less than now, so it needs no reason.</span></p>}
        {kept.length > 0 && <p className="am-check"><Info size={14} aria-hidden /><span>{kept.length} {kept.length === 1 ? 'keeps its' : 'keep their'} rate: {keptWhy(kept)}</span></p>}
        {skipped > 0 && <p className="am-check"><Info size={14} aria-hidden /><span>{skipped} left out: no ad, or eBay or a rule sets the rate for the whole campaign.</span></p>}
        <Table min={640} label="Rates" density="roomy" stackOnPhone columns={['Listing', ...(many ? ['Campaign'] : []), 'Price', 'Loses over', 'Now', 'New']} widths={many ? ['34%', '22%', '12%', '12%', '10%', '10%'] : ['48%', '14%', '14%', '12%', '12%']} align={[undefined, ...(many ? [undefined] : []), 'right', 'right', 'right', 'right']} rows={able.slice(0, 40).map(({ l, r, to }) => ({ id: `${r.id}${l.key}`, cells: [<span key="n" className="am-listing"><Thumbnail src={l.imageUrl} alt="" /><span className="am-two"><b>{l.title}</b><em>{l.label} · {l.itemId}</em>{l.losesOver == null && <Unknown losesOver={l.losesOver} noRate={l.noRate} />}</span></span>, ...(many ? [<span key="c" className="am-sub">{r.name}</span>] : []), money(l.priceCents, l.currency), l.losesOver == null ? <span key="u" className="am-muted">{l.losesOver === undefined ? '–' : 'Not known'}</span> : <Loses key="l" l={l} />, percent(r.ratePct, 1), <b key="x" className={l.losesOver != null && to > l.losesOver ? 'am-over' : to === r.ratePct ? 'am-muted' : 'am-new'}>{percent(to, 1)}</b>] }))} />
        {able.length > 40 && <span className="am-small am-sub">and {able.length - 40} more</span>}
      </div>}
    </Modal>
  )
}

export function TakeOutWindow({ list, testMode, onClose, onChanged }: { list: EbayListing[]; testMode: boolean; onClose: () => void; onChanged: Changed }) {
  const flow = useFlow(onChanged, testMode), steps = list.flatMap(removeSteps), done = flow.phase === 'done'
  return <Modal className="am-win" open onClose={onClose} size="lg" title={done ? outcomeWords(flow.outcomes) : `Take ${list.length === 1 ? `“${list[0]!.title}”` : `${list.length} listings`} out of the ads?`} subtitle={done ? undefined : 'They stay for sale on eBay, only the ad ends. You can promote them again at any time.'} footer={done ? <DoneFoot flow={flow} onClose={onClose} test={testMode} /> : <><GoesTo to={testMode ? 'Nexus' : 'eBay'} /><span className="am-grow" /><Button onClick={onClose}>Cancel</Button><Go variant="primary" busy={flow.phase === 'sending'} heldReason={steps.length ? null : 'They are in no General campaign'} onClick={() => flow.start(steps)}>Take {steps.length} out</Go></>}>{done ? <Results outcomes={flow.outcomes} noun="Listing" /> : <Table min={760} label="Listings" density="roomy" stackOnPhone columns={['Listing', 'Campaign']} rows={steps.map((s) => ({ id: s.id, cells: [<b key="n">{s.line.name}</b>, s.now] }))} />}</Modal>
}

/** One product in one market: which of its listings should get the ads? */
export function WinsWindow({ g, testMode, onClose, onChanged }: { g: ListingGroup; testMode: boolean; onClose: () => void; onChanged: Changed }) {
  const boxes = useBoxes(), flow = useFlow(onChanged, testMode), [how, setHow] = useState<'all' | 'best' | 'pick'>(g.best ? 'best' : 'pick'), [on, setOn] = useState<string[]>(g.listings.filter((l) => l.runs.some((r) => r.general)).map((l) => l.key))
  const home = useMemo(() => homeOf(g), [g])
  const [rate, setRate] = useState(home?.rate ?? 8), want = new Set(how === 'all' ? g.listings.map((l) => l.key) : how === 'best' ? (g.best ? [g.best.key] : []) : on)
  const steps = winsSteps(g, want, home, rate)
  const main = g.listings.find((l) => l.main), lost = g.listings.filter((l) => l.clicks > 0 && !l.orders), lostFees = whole(lost, (l) => l.feesCents), out = steps.filter((s) => s.stops).length, done = flow.phase === 'done'
  return (
    <BoxesOf boxes={boxes}><Modal className="am-win" open onClose={onClose} size="xl" title={done ? outcomeWords(flow.outcomes) : `${g.name}: ${g.listings.length} ${g.listings.length === 1 ? 'listing' : 'listings'} in ${adsMarketName(g.market)}`} subtitle={done ? undefined : 'They sell the same pieces from one stock. Only the listing that brings the sale costs a fee.'}
      footer={done ? <DoneFoot flow={flow} onClose={onClose} test={testMode} /> : <><span className="am-sub">{out ? `${out} ${out === 1 ? 'listing leaves' : 'listings leave'} the ads. They stay for sale.` : 'Nothing leaves the ads.'}</span><span className="am-grow" /><Button onClick={onClose}>Cancel</Button><Go variant="primary" busy={flow.phase === 'sending'} heldReason={boxes.why ? boxes.why : steps.length ? null : how !== 'best' && !home ? 'Promote one of them first: then the others can join its campaign' : 'This is how it is now'} onClick={() => flow.start(steps)}>Save {steps.length || ''}</Go></>}>
      {done ? <Results outcomes={flow.outcomes} noun="Listing" /> : <div className="am-col am-gap">
        {g.best && main && g.best !== main && <Banner tone="info" title={`“${g.best.label}” sells better than your main listing`}>{ordersWords(g.best.orders)} orders against {ordersWords(main.orders)}. 30 days are not much: look again in two weeks.</Banner>}
        <div className="am-three"><RadioCard name="wins" checked={how === 'all'} selected={how === 'all'} onChange={() => setHow('all')} title="All listings" description="Each one with its own rate. Buyers can meet you more than once." /><RadioCard name="wins" checked={how === 'best'} selected={how === 'best'} disabled={!g.best} onChange={() => setHow('best')} title="Only the best one" description={<>Now, once. That Nexus asks you when another one becomes the best is <Planned /></>} /><RadioCard name="wins" checked={how === 'pick'} selected={how === 'pick'} onChange={() => setHow('pick')} title="I choose" description="Turn each listing on or off below." /></div>
        <Table min={760} label="Listings" density="roomy" stackOnPhone columns={['Ad', 'Listing', 'Price', 'Views', 'Clicks', 'Orders', 'Fees', 'Sales', 'Rate']} widths={['7%', '30%', '9%', '9%', '8%', '8%', '9%', '9%', '11%']} align={[undefined, undefined, 'right', 'right', 'right', 'right', 'right', 'right', 'right']} rows={g.listings.map((l) => ({ id: l.key, cells: [<Toggle key="t" checked={want.has(l.key)} disabled={how !== 'pick'} aria-label={`Ad for ${l.label}`} onChange={(v) => setOn(v ? [...on, l.key] : on.filter((x) => x !== l.key))} />, <span key="n" className="am-two"><span className="am-lv"><b>{l.label}</b>{l === g.best && <Tag tone="positive">Sells best</Tag>}</span><em>{l.itemId} · {l.title}</em></span>, money(l.priceCents, l.currency), count(l.views), count(l.clicks), ordersWords(l.orders), money(l.feesCents, l.currency), money(l.salesCents, l.currency, true), percent(generalRate(l), 1)] }))} />
        {steps.some((s) => !s.stops) && home && <div className="am-setbox"><Field label={`Rate of the new ones, in “${home.name}”`}><PercentStepper size="sm" value={rate} min={2} max={100} step={0.5} suffix="%" onChange={setRate} aria-label="Rate" /></Field></div>}
        <p className="am-check"><Package size={14} aria-hidden /><span>{g.stock == null ? 'One stock for all of them.' : <b>One stock of {count(g.stock)}.</b>} When it is empty, the ads of all of them stop together.</span></p>
        {lost.length > 0 && <p className="am-small am-sub">{lost.length} {lost.length === 1 ? 'listing' : 'listings'} got clicks and no order{lostFees == null ? '' : `: ${money(lostFees, lost[0]!.currency)} of fees`}.</p>}
      </div>}
    </Modal></BoxesOf>
  )
}

export function CopyWindow({ line, testMode, onClose, onChanged }: WindowProps & { line: AdsManagerCampaignLine }) {
  const [name, setName] = useState(`${line.name} copy`), [busy, setBusy] = useState(false), [said, setSaid] = useState<{ ok: boolean; words: string } | null>(null)
  const general = line.kind === 'ebay_general'
  const go = async () => { setBusy(true); const why = await write(`/campaigns/${encodeURIComponent(line.id)}/clone`, { name: name.trim() }); setBusy(false); setSaid({ ok: !why, words: why ?? `“${name.trim()}” is there.` }); if (!why) onChanged([{ step: { id: 'copy', kind: 'name', line, now: '', next: '', to: 'shop', req: { method: 'POST', path: '', body: {} } }, state: 'saved' }]) }
  return (
    <Modal className="am-win" open onClose={onClose} size="md" title={`Copy “${line.name}”`} subtitle="eBay makes a new campaign with the same settings." footer={said?.ok ? <><span className="am-check ok"><CheckCircle2 size={15} aria-hidden /><b>{said.words}</b></span><span className="am-grow" /><Button variant="primary" onClick={onClose}>Done</Button></> : <><GoesTo to={testMode ? 'Nexus' : 'eBay'} /><span className="am-grow" /><Button onClick={onClose}>Cancel</Button><Go variant="primary" busy={busy} heldReason={!name.trim() ? 'Type a name first' : name.trim() === line.name ? 'It needs a name of its own' : null} onClick={() => void go()}>Copy it</Go></>}>
      <div className="am-col am-gap">{said && !said.ok && <Banner tone="danger" title="It was not copied">{said.words}</Banner>}<Field label="Name of the copy"><Input data-autofocus value={name} onChange={(e) => setName(e.target.value)} /></Field><ul className="am-list-dots"><li>{general ? 'Its way of setting the rate comes along.' : 'Its budget, ad groups and words come along.'}</li>{general && <li>A listing can be in one General campaign only: the copy starts without the listings of the old one.</li>}<li>Its numbers start at zero. Rules that are tied to the old one work on the copy too.</li></ul></div>
    </Modal>
  )
}
