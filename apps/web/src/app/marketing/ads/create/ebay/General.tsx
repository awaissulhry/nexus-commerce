'use client'

/** What only a General campaign has: which listings (by hand or by a rule), and the part of the price that each sale pays. */
import { useId, useState } from 'react'
import { Plus } from 'lucide-react'
import { Banner, Disclosure, Field, Listbox, SummaryTable, Thumbnail } from '@/design-system/components'
import { Button, Checkbox, CheckboxCard, Input, RadioCard, SegmentedControl, Tag } from '@/design-system/primitives'
import { PercentStepper } from '../../_parts/PercentStepper'
import { currencySymbol } from '../../_shell/adsMarkets'
import { CostWindow } from '../../campaigns/_manager/windows/EbayWindows'
import { NO_RATE, type EbayListing } from '../../campaigns/_manager/ebayListings'
import { count, money, percent, readNumber } from '../../campaigns/_manager/format'
import { leavesWords, mayLose, type Limits } from '../../_shared/leaves'
import { TwoLimits } from '../../_parts/TwoLimits'
import { Card, Planned, Sub } from '../_makers/parts'
import { comesAlong, GIVES_IDEAS, ladderOf, leavesOf, mayNeedWhy, noRate, rateText, rateWhy, ruleSays, siteOf, sumOf, TPL, type EbayForm, type Listing, type RuleLine } from './ebay'
import { useChoices, type SetEbay, type useFits } from './useEbay'

const NEW: RuleLine = { brands: '', kind: '', from: '', to: '' }
export function Which({ f, set, currency, fits }: { f: EbayForm; set: SetEbay; currency: string; fits: ReturnType<typeof useFits> }) {
  const name = useId(), rule = f.by === 'rule', choices = useChoices(f.market, rule), put = (i: number, p: Partial<RuleLine>) => set((x) => ({ rules: x.rules.map((r, j) => (j === i ? { ...r, ...p } : r)) })), sign = currencySymbol(currency)
  const known = new Set((choices.data?.brands ?? []).map((b) => b.name.toLowerCase())), strange = choices.data ? [...new Set(f.rules.flatMap((r) => r.brands.split(',').map((b) => b.trim()).filter((b) => b && !known.has(b.toLowerCase()))))] : []
  return (
    <Card step={2} done={!rule || f.rules.some(ruleSays)} title="Which listings?" sub="This choice cannot change after the start. Later: copy the campaign.">
      <div className="ads-two"><RadioCard name={name} checked={!rule} selected={!rule} onChange={() => set({ by: 'hand' })} title="I pick them" description="Each listing has its own rate." /><RadioCard name={name} checked={rule} selected={rule} onChange={() => set((x) => ({ by: 'rule', rules: x.rules.length ? x.rules : [NEW] }))} title="By a rule" description="eBay looks each day which listings fit. One rate for all." /></div>
      {rule && <>
        <div className="mk-lines">{f.rules.map((r, i) => (
          <div key={i} className="mk-line">{i > 0 && <Tag>or</Tag>}
            <span className="mk-w230"><Input size="sm" value={r.brands} prefix="Brand" placeholder="any" onChange={(e) => put(i, { brands: e.target.value })} aria-label="Brands, with commas between them" /></span>
            <Listbox size="sm" width={200} searchable ariaLabel="Kind" value={r.kind} onChange={(kind) => put(i, { kind })} options={[{ value: '', label: choices.state === 'notRead' ? 'Any kind (not read)' : 'Any kind' }, ...(r.kind && !choices.data?.kinds.some((k) => k.id === r.kind) ? [{ value: r.kind, label: `Kind ${r.kind}` }] : []), ...(choices.data?.kinds ?? []).map((k) => ({ value: k.id, label: k.name, trailing: `${k.listings}` }))]} />
            <span className="mk-w120"><Input size="sm" prefix={`from ${sign}`} inputMode="decimal" value={r.from} onChange={(e) => put(i, { from: e.target.value })} aria-label="Lowest price" /></span><span className="mk-w120"><Input size="sm" prefix={`to ${sign}`} inputMode="decimal" value={r.to} onChange={(e) => put(i, { to: e.target.value })} aria-label="Highest price" /></span>
            <span className="ads-grow" /><Button size="sm" onClick={() => set((x) => ({ rules: x.rules.filter((_, j) => j !== i) }))}>Remove</Button></div>))}</div>
        <div className="ads-row"><Button size="sm" onClick={() => set((x) => ({ rules: [...x.rules, NEW] }))}><Plus size={13} aria-hidden /> {f.rules.length ? 'Or one more rule' : 'Add a rule'}</Button>{f.rules.some(ruleSays) && (fits.state === 'ready' ? <><b className="ads-small">{count(fits.data!.count)} of {count(fits.data!.totalLive)} listings fit now</b><span className="ads-sub">A listing joins when it fits one of the rules.</span></> : <span className="ads-sub">{fits.state === 'reading' ? 'Counting…' : 'Nexus could not count now. eBay counts itself when the campaign starts.'}</span>)}</div>
        {strange.length > 0 && <p className="ads-sub mk-over">No listing of yours has the brand {strange.map((b) => `“${b}”`).join(', ')}.</p>}
        <CheckboxCard variant="row" title="New listings join by themselves" description={f.join ? 'eBay looks each day: what fits comes in.' : 'Only the listings that fit today. Nothing joins later.'} checked={f.join} selected={f.join} onChange={() => set((x) => ({ join: !x.join }))} />
        {!!fits.data?.sample.length && <Disclosure summary={`${fits.data.sample.length} that fit`}><ul className="mk-list ads-sub">{fits.data.sample.map((s) => <li key={s.itemId}>{s.title ?? s.itemId}{s.priceCents != null && ` · ${money(s.priceCents, currency)}`}</li>)}</ul><p className="ads-small ads-muted">New or used: eBay can look at this too, but Nexus cannot count it here.</p></Disclosure>}
      </>}
    </Card>
  )
}

const Limit = ({ f, set }: { f: EbayForm; set: SetEbay }) => <Field label="Never over" error={rateWhy(f.cap) ?? undefined}><PercentStepper size="sm" value={readNumber(f.cap) ?? ''} min={2} max={100} step={0.5} suffix="%" onChange={(v) => set({ cap: String(v) })} onNone={() => set({ cap: '' })} aria-label="Never over" /></Field>
/** One rate for all: a campaign that takes its listings by a rule has no rate of each. */
export function OneRate({ f, set, lowest }: { f: EbayForm; set: SetEbay; /** The least that one of them earns, when Nexus knows it. */ lowest: Limits | null }) {
  const name = useId(), own = f.way === 'own'
  return (
    <Card step={3} done={!rateWhy(f.one)} title="Rate" sub="One rate for all listings of this campaign. You can change it later.">
      <div className="ads-two"><RadioCard name={name} checked={own} selected={own} onChange={() => set({ way: 'own' })} title="One rate for all" description="It stays until you change it." /><RadioCard name={name} checked={!own} selected={!own} onChange={() => set({ way: 'dyn' })} title="eBay’s rate, up to a limit" description="eBay moves it each day, never over your limit." /></div>
      <div className="mk-setbox"><Field label={own ? 'Rate for all' : 'It starts at'} required error={f.one.trim() ? rateWhy(f.one) ?? undefined : 'Type a rate'}><span className="mk-w90"><Input size="sm" suffix="%" inputMode="decimal" value={f.one} onChange={(e) => set({ one: e.target.value })} aria-label="Rate for all" /></span></Field>{!own && <Limit f={f} set={set} />}<span className="ads-sub say">of the price, only when it sells.</span></div>
      <Banner tone="warning" title="Nexus does not guard each listing here">The same rate goes on every listing, also on one that earns less.{lowest && ` The lowest of your listings: ${leavesWords(lowest).replace(/^A/, 'a')}`}</Banner>
    </Card>
  )
}

const asManaged = (l: Listing, market: string, currency: string): EbayListing => ({ key: `${siteOf(market)}:${l.itemId}`, itemId: l.itemId, marketplace: siteOf(market), market, title: l.title ?? l.itemId, label: '', main: true, priceCents: l.priceCents, currency, stock: l.quantity, imageUrl: l.imageUrl, matched: !!l.productId, productId: l.productId, hasCost: false, costCents: null, losesOver: l.breakEvenPct, losesOverTax: l.breakEvenTax, runs: [], views: 0, clicks: 0, orders: 0, feesCents: 0, salesCents: 0, acos: null })
export function Rates({ f, set, picked, currency, place, onCost }: { f: EbayForm; set: SetEbay; picked: readonly Listing[]; currency: string; place: string; onCost: () => void }) {
  const name = useId(), own = f.way === 'own', s = sumOf(f, picked), [cost, setCost] = useState<Listing | null>(null), first = s.mine.find((l) => leavesOf(l)?.safe != null), base = first ? leavesOf(first)! : null, part = readNumber(f.part) ?? 0, none = f.tpl ? TPL[f.tpl].noCost : 5, steps = ladderOf(f.ladder), fill = (p: string) => set({ part: p, same: '', rates: {} }), short = (l: Listing) => l.title ?? l.itemId
  const why = !mayNeedWhy(s) ? null : <Field label={!s.over.length ? 'If a rate is over what a sale earns: why do you want this?' : `Why more than ${s.over.length === 1 ? 'it earns' : 'they earn'}?`} hint={!s.over.length ? 'Nexus has no exchange rate for some listings. Without a reason it does not send a rate that may be too high' : `Without a reason eBay does not get ${s.over.length === 1 ? 'this listing' : `these ${s.over.length} listings`}. The reason stays in the history.`}><Input value={f.why} onChange={(e) => set({ why: e.target.value })} placeholder="For example: clear the stock" /></Field>
  /** The start asks for this tick, whichever way the rate is set: it stands under both. */
  const know = s.blind.length > 0 && <Checkbox checked={f.ack} onChange={(e) => set({ ack: e.target.checked })} label={`I know: for ${s.blind.length === 1 ? `“${short(s.blind[0]!)}”` : `${s.blind.length} listings`} Nexus cannot see if it loses money`} />
  return (
    <Card step={4} done={s.mine.length > 0 && !s.over.length && s.mine.every((l) => !rateWhy(rateText(f, l)))} title="Rate of each listing" sub="The part of the price you pay. It lives on each listing, not on the campaign.">
      <div className="ads-two"><RadioCard name={name} checked={own} selected={own} onChange={() => set({ way: 'own' })} title="My own rates" description="They stay until you or a rule change them." /><RadioCard name={name} checked={!own} selected={!own} onChange={() => set({ way: 'dyn', find: false })} title="eBay’s rate, up to a limit" description="eBay moves it each day, never over your limit." /></div>
      {!own ? <><div className="mk-setbox"><Limit f={f} set={set} /><span className="ads-sub say">{s.over.length ? <span className="mk-over">{s.over.length} {s.over.length === 1 ? 'listing earns' : 'listings earn'} less than {f.cap}%.</span> : 'Every listing with a cost earns more than this.'} No rate for each listing, and no rate finder, while eBay moves it.</span></div>{why}{know}</> : <>
        <div className="mk-setbox"><Field label="Fill all rates with"><PercentStepper size="sm" value={readNumber(f.part) ?? ''} min={5} max={100} step={5} suffix="%" onChange={(v) => fill(String(v))} onNone={() => fill('')} aria-label="Part of what a sale earns" /></Field><SegmentedControl size="sm" wrap ariaLabel="Quick" value={f.same.trim() ? "" : f.part} onChange={fill} options={[{ value: '15', label: 'Keep most' }, { value: '40', label: 'Half and half' }, { value: '70', label: 'Sell more, as today' }, ...(f.tpl === 'clear' ? [{ value: '100', label: 'Clear it' }] : [])]} /><Field label="Or one rate for all" error={f.same.trim() ? rateWhy(f.same) ?? undefined : undefined}><span className="mk-w90"><Input size="sm" suffix="%" inputMode="decimal" value={f.same} placeholder="none" onChange={(e) => set({ same: e.target.value, rates: {} })} aria-label="One rate for all listings" /></span></Field>{f.same.trim() ? <span className="ads-sub say">Every listing pays {f.same.trim()}% of the price, also one that earns less. A rate of its own in the list is stronger.</span> : <span className="ads-sub say">of what a sale leaves for ads{base?.second != null && ', counted from the lower number'}.{first && base && ` “${short(first)}”: ${leavesWords(base).replace(/^A/, 'a')} That makes a rate of ${percent(Math.max(2, Math.round(base.safe! * part / 10) / 10))}.`} A listing without a cost gets {none}%.</span>}</div>
        {!picked.length ? <Sub>Pick listings first. Then each one has its rate here.</Sub> : <>
          <SummaryTable label="Rates" density="roomy" stackOnPhone columns={['Listing', 'Loses over', 'Rate', 'Sales, 30 days', 'About a month', 'In another campaign?']} widths={['25%', '17%', '16%', '11%', '12%', '19%']} align={[undefined, 'right', undefined, 'right', 'right', 'left']} rows={[...picked.map((l) => {
            const along = comesAlong(f, l), v = rateText(f, l), n = readNumber(v), over = l.breakEvenPct != null && n != null && n > l.breakEvenPct, bad = along && f.rates[l.itemId] !== undefined ? rateWhy(v) : null
            return { id: l.itemId, tone: along ? undefined : 'muted' as const, cells: [
              <span key="p" className="mk-lv"><Thumbnail src={l.imageUrl} alt="" size="grid" /><span className="ads-two-line ads-wraps"><b>{short(l)}</b><em>{l.priceCents == null ? l.itemId : money(l.priceCents, currency)}</em></span></span>,
              l.breakEvenPct != null ? <TwoLimits key="l" l={leavesOf(l)} /> : l.economicsStatus === 'MISSING_RATE' ? <span key="c" className="ads-small ads-muted" title={NO_RATE}>Not known</span> : l.productId ? <Button key="c" size="xs" onClick={() => setCost(l)}>Add cost…</Button> : <span key="c" className="ads-small ads-muted" title="Match the listing with a product first, in the Ad Manager">No product</span>,
              <span key="r" className="ads-two-line ads-wraps"><span className="mk-w90"><Input size="sm" suffix="%" inputMode="decimal" value={v} disabled={!along} aria-invalid={over || !!bad || undefined} onChange={(e) => set((x) => ({ rates: { ...x.rates, [l.itemId]: e.target.value } }))} aria-label={`Rate of ${short(l)}`} /></span>{bad ? <em className="mk-over">{bad}</em> : along && over ? <em className="mk-over">It loses money</em> : along && n != null && mayLose(n, leavesOf(l)) ? <em className="mk-over">It may lose money</em> : l.breakEvenPct == null ? <em>{noRate(l) ? 'Not known' : 'No cost'}{f.same.trim() || f.rates[l.itemId] !== undefined ? '' : `: ${none}%`}</em> : leavesOf(l)!.safe === null && <em>Tax not known: {v}%</em>}</span>,
              money(l.trailingSales30dCents, currency, true), along && n != null ? money(Math.round((l.trailingSales30dCents * n) / 100), currency) : '–',
              l.conflict ? <span key="s" title={`In “${l.conflict.campaignName}”`}><Listbox size="sm" width="100%" ariaLabel={`What to do with ${short(l)}`} value={along ? 'move' : 'skip'} onChange={(to) => set((x) => ({ moves: to === 'move' ? [...x.moves, l.itemId] : x.moves.filter((id) => id !== l.itemId) }))} options={[{ value: 'skip', label: 'Yes: leave it there' }, { value: 'move', label: 'Yes: move it here' }]} /></span> : <span key="n" className="ads-muted">No</span>] }
          }), { id: 'sum', tone: 'total' as const, cells: [`${s.mine.length} ${s.mine.length === 1 ? 'listing' : 'listings'}`, '', '', money(s.soldCents, currency, true), money(s.monthCents, currency), ''] }]} />
          <p className="ads-small ads-sub">“About a month” = the sales of the last 30 days × the rate. {GIVES_IDEAS.has(f.market) ? <>eBay has its own idea for the rate in {place}. To read it here: <Planned /></> : 'eBay gives no idea for the rate in this market: what a sale earns is the guide.'}</p>
          {why}
          {know}
        </>}
        <CheckboxCard variant="row" title="Rate finder" description="Tries one rate after the other and shows you the best. Every step asks you first. You can set it only here, before the start." checked={f.find} selected={f.find} onChange={() => set((x) => ({ find: !x.find }))} />
        {f.find && <div className="mk-setbox">{([['From', 'from', '%'], ['To', 'to', '%'], ['Step', 'step', '%'], ['Days for each', 'days', '']] as const).map(([l, k, u]) => <Field key={k} label={l}><span className="mk-w90"><Input size="sm" suffix={u || undefined} inputMode="decimal" value={f.ladder[k]} onChange={(e) => set((x) => ({ ladder: { ...x.ladder, [k]: e.target.value } }))} aria-label={l} /></span></Field>)}<span className={steps ? 'ads-sub say' : 'ads-sub say mk-over'}>{steps ? `${steps.steps} steps, ${steps.days} days in all. After the start you see how far it is on the page of the campaign.` : 'From 2 up to 100, a step over 0, and at least 1 day.'}</span></div>}
      </>}
      {cost && <CostWindow l={asManaged(cost, f.market, currency)} onClose={() => setCost(null)} onDone={onCost} />}
    </Card>
  )
}
