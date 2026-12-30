'use client'

/** What nobody set up yet, one window for each thing, and the window does it: start ads on eBay, enter costs, link a listing to its product, give a campaign a rule. */
import { useEffect, useMemo, useState } from 'react'
import { Check, LockKeyhole } from 'lucide-react'
import { FIELDS } from '@nexus/shared/permissions'
import { usePermission } from '@/lib/auth/AuthProvider'
import type { AdsOverviewGapId, AdsOverviewGapLine, AdsOverviewGapLines } from '@nexus/shared/ads-overview'
import { Listbox, Modal } from '@/design-system/components'
import { Button, Checkbox, Input } from '@/design-system/primitives'
import { AdsLink, ChannelMark, marketName, type Where } from '../../_frame'
import { Table } from '../../_parts/money/Fit'
import { centsOf, euro, euro0, many, pct, signOf } from '../../_parts/money/format'
import { NotRead, ReadingLines } from '../../_parts/states'
import { saysLost } from '../../_shared/lostWords'
import { call, useRead } from '../../rules-automation/dayparting/_data/api'
import { adSaid, gapShut, HAS_COST, rulesWords, stillEmpty, withCampaigns, worksAlone, type AdSaid, type RuleNow, type Said } from '../_model/gaps'
import { asked } from '../parts'
import { GAP } from '../Stands'
import { limitsFrom } from '../../_shared/leaves'
import { TwoLimits } from '../../_parts/TwoLimits'
import '../overview.css'

const NOTE: Record<AdsOverviewGapId, string> = {
  no_ad: 'You pay the rate only when an ad sells. It goes to eBay at once.', cost: 'The grey number is what the other sizes cost. A cost is saved in Commerce, so every page uses the same one.',
  match: 'Look at each line once: Nexus only finds products with a like name.', rules: 'The rule works as it is set: at “Ask me” each change waits for your yes.',
}
/** Commerce keeps what a product costs in euro, whatever money the market sells in. */
const COST_IN = 'EUR'
const code = (market: string | null) => `EBAY_${market === 'UK' ? 'GB' : market}`
interface Campaign { id: string; name: string; status: string; marketplace: string; fundingModel: string | null; isRulesBased?: boolean; bidPercentage: number | null; channels?: string[] }

/** No start rate over what a sale leaves for ads: the lower number, or the only one while the tax is not known. */
const startOf = (l: AdsOverviewGapLine): number | null => { const x = limitsFrom(l.earnsPct, l.earnsTax), most = x && (x.safe ?? x.first); return most != null && most > 2 ? Math.floor(most * 10) / 10 : null }
export function GapWindow({ id, where, held, onDone, onClose }: { id: AdsOverviewGapId; where: Where; held: string | null; onDone: () => void; onClose: () => void }) {
  const read = useRead<AdsOverviewGapLines>(`overview/gaps/${id}?${asked(where, null)}`), lines = useMemo(() => read.data?.lines ?? [], [read.data]), [off, setOff] = useState<ReadonlySet<string>>(new Set()), [typed, setTyped] = useState<Record<string, string>>({}), [said, setSaid] = useState<Said | null>(null), [busy, setBusy] = useState(false), [more, setMore] = useState(false)
  const campaigns = useRead<{ campaigns: Campaign[] }>(id === 'no_ad' ? '../ebay-ads/campaigns' : null), rules = useRead<{ rules: RuleNow[] }>(id === 'rules' ? '../ebay-ads/automation/rules' : null), [into, setInto] = useState<Record<string, string>>({}), [yes, setYes] = useState('')
  const shut = gapShut(id, usePermission(FIELDS.financialsMarginsView))
  const put = (k: string, v: string) => setTyped((t) => ({ ...t, [k]: v })), done = said != null, n = read.data?.total ?? 0, shown = more ? lines : lines.slice(0, 12)

  // ── start ads: into which General campaign of the market, at which rate ──
  const general = (market: string | null) => (campaigns.data?.campaigns ?? []).filter((c) => c.marketplace === code(market) && c.fundingModel === 'COST_PER_SALE' && !c.isRulesBased && ['RUNNING', 'PAUSED'].includes(c.status) && !c.channels?.includes('OFF_SITE')).sort((a, b) => Number(b.status === 'RUNNING') - Number(a.status === 'RUNNING')), target = (market: string | null) => general(market).find((c) => c.id === into[market ?? '']) ?? general(market)[0] ?? null, markets = [...new Set(lines.map((l) => l.market))]
  const rateOf = (l: AdsOverviewGapLine): number | null => { const t = typed[l.key], own = target(l.market)?.bidPercentage ?? 8, v = t === undefined ? Math.min(own, startOf(l) ?? own) : Number(t.trim().replace(',', '.')); return t !== undefined && t.trim() === '' ? null : v }
  const rateFault = (l: AdsOverviewGapLine): string | null => { const v = rateOf(l); return v == null ? 'Type a rate' : !Number.isFinite(v) || v < 2 || v > 100 ? 'From 2% to 100%' : null }, homeless = (l: AdsOverviewGapLine) => id === 'no_ad' && !!campaigns.data && !target(l.market)
  const costOf = (l: AdsOverviewGapLine) => centsOf(typed[l.key] ?? ''), costFault = (l: AdsOverviewGapLine): string | null => { const c = costOf(l); return c == null ? null : Number.isNaN(c) || c <= 0 ? 'Type a number, for example 12.50' : null }
  const ruleList = (rules.data?.rules ?? []).filter((r) => (r.scope?.campaignIds?.length ?? 0) > 0), ready = (l: AdsOverviewGapLine) => !off.has(l.key) && (id === 'cost' ? (costOf(l) ?? 0) > 0 : id === 'match' ? !!typed[l.key] : id === 'rules' ? l.channel === 'EBAY' && !!typed[l.key] : !rateFault(l) && !!target(l.market)), picked = lines.filter(ready)
  const wrong = lines.filter((l) => !off.has(l.key) && !homeless(l)).map((l) => (id === 'no_ad' ? rateFault(l) : id === 'cost' ? costFault(l) : null)).find(Boolean) ?? null
  // A rule that works alone starts at once with what it gets: that needs its own tick, for exactly these rules.
  const alone = id === 'rules' ? ruleList.filter((r) => worksAlone(r) && picked.some((l) => typed[l.key] === r.id)) : [], aloneKey = alone.map((r) => r.id).join(' '), saidYes = yes === aloneKey

  const save = async () => {
    setBusy(true); const out: Said = {}, no = (xs: readonly AdsOverviewGapLine[], words: string) => { for (const l of xs) out[l.key] = { ok: false, words } }
    try {
      if (id === 'no_ad') for (const m of [...new Set(picked.map((l) => l.market))]) {
        const mine = picked.filter((l) => l.market === m), c = target(m)!, a = await call<{ results?: AdSaid[]; error?: string }>('POST', '../ebay-ads/promote', { listingIds: mine.map((l) => l.id), marketplace: code(m), campaignId: c.id, perListing: mine.map((l) => ({ listingId: l.id, ratePct: rateOf(l) })) })
        if (!a.ok) no(mine, a.error); else for (const l of mine) out[l.key] = adSaid(l.id, a.body?.results, c.name)
      }
      if (id === 'cost') {
        // Somebody may have typed one since the window was opened: a cost that is there is never written over.
        const now = await call<AdsOverviewGapLines>('GET', `overview/gaps/cost?${asked(where, null)}`); if (!now.ok || !now.body) { no(picked, 'Nexus could not look at the costs again, so nothing was saved'); return }
        const { save: free, kept } = stillEmpty(picked, (l) => l.key, new Set(now.body.lines.map((l) => l.key))), amazon = free.filter((l) => l.channel === 'AMAZON'); no(kept, HAS_COST)
        if (amazon.length) { const a = await call<{ error?: string }>('PATCH', '../products/costs', { updates: amazon.map((l) => ({ productId: l.id, costPrice: costOf(l)! / 100 })) }); if (a.ok) for (const l of amazon) out[l.key] = { ok: true, words: 'Saved' }; else no(amazon, a.error) }
        for (const l of free.filter((x) => x.channel === 'EBAY')) { const a = await call<{ ok?: boolean; error?: string }>('POST', '../ebay-ads/products/cost', { itemId: l.id, marketplace: l.market, costEur: costOf(l)! / 100 }); out[l.key] = a.ok ? { ok: true, words: 'Saved' } : { ok: false, words: a.error } }
      }
      if (id === 'match') for (const l of picked) { const a = await call<{ ok?: boolean }>('POST', '../ebay-ads/products/match', { itemId: l.id, marketplace: l.market, productId: typed[l.key] }); out[l.key] = a.ok ? { ok: true, words: 'Linked' } : { ok: false, words: a.error } }
      if (id === 'rules') for (const r of ruleList) {
        const mine = picked.filter((l) => typed[l.key] === r.id); if (!mine.length) continue
        // Counted from the rule as it stands now: a campaign that somebody else gave it or took from it meanwhile stays so.
        const path = `../ebay-ads/automation/rules/${encodeURIComponent(r.id)}`, now = await call<RuleNow>('GET', path); if (!now.ok || !now.body) { no(mine, now.error || 'The rule could not be read again'); continue }
        const next = withCampaigns(now.body, mine.map((l) => l.id), worksAlone(r) && saidYes); if ('why' in next) { no(mine, next.why); continue }
        const a = await call<{ error?: string }>('POST', path, next); if (a.ok) for (const l of mine) out[l.key] = { ok: true, words: now.body.enabled ? `“${r.name}” watches it` : `In “${r.name}”, which is Off` }; else no(mine, a.error)
      }
    } finally { setBusy(false); setSaid(out); onDone() }
  }
  const cell = (l: AdsOverviewGapLine) => {
    const r = said?.[l.key]; if (r) return <span className={r.ok ? 'ads-m-good' : 'ads-m-bad'}>{r.words}</span>; if (done) return <span className="ads-muted">Not changed</span>
    if (homeless(l)) return <span className="ads-sub">{l.market ? marketName(l.market) : 'This market'} has no General campaign</span>
    if (id === 'no_ad') { const bad = typed[l.key] !== undefined ? rateFault(l) : null, v = rateOf(l); return <span title={bad ?? undefined}><Input size="sm" suffix="%" inputMode="decimal" value={typed[l.key] ?? String(v ?? '')} aria-label={`Rate, ${l.name}`} aria-invalid={!!bad || undefined} onChange={(e) => put(l.key, e.target.value)} /></span> }
    if (id === 'cost') { const bad = costFault(l); return <span title={bad ?? undefined}><Input size="sm" prefix={signOf(COST_IN)} inputMode="decimal" value={typed[l.key] ?? ''} placeholder={l.nearCents == null ? 'Cost' : (l.nearCents / 100).toFixed(2)} aria-label={`Product cost, ${l.name}`} aria-invalid={!!bad || undefined} onChange={(e) => put(l.key, e.target.value)} /></span> }
    if (id === 'match') return <Candidates line={l} value={typed[l.key] ?? ''} onChange={(v) => put(l.key, v)} />
    return l.channel === 'AMAZON' ? <Button size="sm" asChild><AdsLink href={`/marketing/ads/campaigns/${encodeURIComponent(l.id)}?tab=automation`}>Open it…</AdsLink></Button> : <Listbox size="sm" width="100%" ariaLabel={`Rule for ${l.name}`} value={typed[l.key] ?? ''} onChange={(v) => put(l.key, v)} options={[{ value: '', label: ruleList.length ? 'Pick a rule' : 'No rule for single campaigns yet' }, ...ruleList.map((r) => ({ value: r.id, label: r.name, note: r.enabled ? (r.mode === 'AUTOPILOT' ? 'Auto' : 'Ask me') : 'Off' }))]} />
  }
  const heads: Record<AdsOverviewGapId, string[]> = { no_ad: ['Pick', 'Listing', 'Price', 'A sale leaves for ads', 'Rate to start'], cost: ['Pick', 'Product', 'Price', 'Sold, 30 days', 'Product cost'], match: ['Pick', 'eBay listing', 'Price', 'Sold, 30 days', 'It is this product'], rules: ['Pick', 'Campaign', 'Ads cost, 30 days', 'ACoS', 'Rule'] }
  const facts = (l: AdsOverviewGapLine) => (id === 'no_ad' ? [euro(l.priceCents, l.currency), l.earnsPct == null ? 'Not known' : <TwoLimits key="e" l={limitsFrom(l.earnsPct, l.earnsTax)} />] : id === 'rules' ? [euro0(l.spendCents, l.currency), pct(l.acos)] : [euro(l.priceCents, l.currency), String(Math.round(l.sold ?? 0))]), verb = id === 'no_ad' ? (picked.length ? `Start ads for ${picked.length}` : 'Start ads') : id === 'cost' ? (picked.length ? `Save ${many(picked.length, 'cost')}` : 'Save') : id === 'match' ? (picked.length ? `Link ${picked.length}` : 'Link') : picked.length ? `Give ${picked.length} a rule` : 'Give a rule', bad = said ? Object.values(said).filter((x) => !x.ok).length : 0, lost = said ? Object.values(said).filter((x) => !x.ok && saysLost(x.words)).length : 0
  return (
    <Modal open onClose={onClose} size="xxl" title={done ? (bad ? [`${Object.keys(said).length - bad} done`, ...(bad > lost ? [`${bad - lost} not`] : []), ...(lost ? [`${lost} without an answer`] : [])].join(', ') : `${many(Object.keys(said).length, 'line')} done`) : shut ? 'Product costs' : read.data ? `${n} ${GAP[id].title(n)}` : 'Not set up yet'} subtitle={done ? undefined : GAP[id].text}
      footer={<>{!done && <span className="ads-sub">{NOTE[id]}</span>}<span className="ads-grow" />{done ? <Button variant="primary" onClick={onClose}>Done</Button> : <><Button onClick={onClose}>Cancel</Button><Button variant="primary" aria-busy={busy || undefined} heldReason={busy ? 'One moment…' : shut ?? held ?? wrong ?? (picked.length ? (alone.length && !saidYes ? `First say yes: ${alone.length === 1 ? 'the rule works' : 'the rules work'} without asking you` : null) : id === 'cost' ? 'Type a cost first' : id === 'match' ? 'Pick a product first' : id === 'rules' ? 'Pick a rule first' : 'Nothing is picked')} onClick={() => void save()}><Check size={14} aria-hidden /> {verb}</Button></>}</>}>
      {shut ? <p className="ads-check warn"><LockKeyhole size={15} aria-hidden /><span>{shut}. Ask the owner of the business.</span></p> : read.error && !read.data ? <NotRead what="The list" onRetry={() => void read.again()}>Nothing was changed.</NotRead> : !read.data ? <ReadingLines rows={6} label="the list" /> : !lines.length ? <p className="ads-check ok"><Check size={15} aria-hidden /><span>Nothing is missing here any more.</span></p> : <div className="ads-col ads-gap">
        {id === 'no_ad' && !done && <div className="ads-row">{markets.map((m) => { const g = general(m); return <span key={m} className="ads-row tight"><span className="ads-sub">{m ? marketName(m) : 'Market'}: into</span>{!campaigns.data ? <span className="ads-sub">{campaigns.error ? 'the campaigns could not be read' : 'reading the campaigns'}</span> : g.length ? <Listbox size="sm" width={230} ariaLabel={`Campaign for ${m ? marketName(m) : 'this market'}`} value={target(m)!.id} onChange={(v) => setInto((x) => ({ ...x, [m ?? '']: v }))} options={g.map((c) => ({ value: c.id, label: c.name, note: `${c.status === 'RUNNING' ? 'On' : 'Paused'}${c.bidPercentage == null ? '' : `, ${c.bidPercentage}%`}` }))} /> : <AdsLink className="ads-link" href="/marketing/ads/create/ebay-general">Make a General campaign first</AdsLink>}</span> })}</div>}
        {id === 'rules' && !done && rules.error && !rules.data && <p className="ads-check warn" role="status"><LockKeyhole size={15} aria-hidden /><span>{rulesWords(rules.error)}</span></p>}
        {id === 'rules' && !done && <p className="ads-sub">A rule for a whole market watches its campaigns by itself. <AdsLink className="ads-link" href="/marketing/ads/ebay/automation/rules/new">Make a rule for eBay</AdsLink>{lines.some((l) => l.channel === 'AMAZON') && <> · <AdsLink className="ads-link" href="/marketing/ads/campaigns?who=nobody&status=on">All of Amazon in the Ad Manager</AdsLink>, where many get a rule at once</>}</p>}
        <Table label={GAP[id].title(n)} density="roomy" stackOnPhone columns={heads[id]} widths={['52px', '40%', '14%', '16%', '26%']} align={[undefined, undefined, 'right', 'right', undefined]} rows={shown.map((l) => ({ id: l.key, cells: [homeless(l) || (id === 'rules' && l.channel === 'AMAZON') ? '' : <Checkbox key="c" checked={!off.has(l.key)} disabled={done} aria-label={`Pick ${l.name}`} onChange={() => setOff((o) => { const x = new Set(o); if (x.has(l.key)) x.delete(l.key); else x.add(l.key); return x })} />, <span key="p" className="ads-o-pic">{id !== 'rules' && (l.imageUrl ? <img src={l.imageUrl} alt="" loading="lazy" /> : <i aria-hidden />)}<ChannelMark channel={l.channel.toLowerCase()} size={15} /><span className="ads-two-line"><b>{l.name}</b><em>{[l.sku, l.market && marketName(l.market), (l.listings ?? 1) > 1 && `${l.listings} listings of it, one cost`].filter(Boolean).join(' · ')}</em></span></span>, ...facts(l), <span key="v">{cell(l)}</span>] }))} />
        {!done && alone.length > 0 && <Checkbox checked={saidYes} onChange={() => setYes(saidYes ? '' : aloneKey)} label={`Yes: ${alone.map((r) => `“${r.name}”`).join(' and ')} ${alone.length === 1 ? 'is' : 'are'} on Auto and may change these ads at once, without asking me.`} />}
        {!more && lines.length > shown.length && <span><Button size="sm" variant="link" onClick={() => setMore(true)}>Show all {lines.length}{id === 'no_ad' && picked.length > shown.filter(ready).length ? `, ${picked.length} are picked` : ''}</Button></span>}
        {n > lines.length && <p className="ads-sub">The {lines.length} that matter most stand here, of {n}.</p>}
      </div>}
    </Modal>
  )
}

interface Found { candidates: Array<{ id: string; sku: string; name: string; suggested?: boolean }> }
/** Products with a like name, found when the line is opened: one question for each line, not for all at once. */
function Candidates({ line, value, onChange }: { line: AdsOverviewGapLine; value: string; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false), [found, setFound] = useState<Found['candidates'] | null>(null), [bad, setBad] = useState<string | null>(null)
  useEffect(() => {
    if (!open) return
    let live = true; setBad(null)
    void call<Found>('GET', `../ebay-ads/products/match-candidates?${new URLSearchParams({ itemId: line.id, marketplace: line.market ?? '' })}`).then((a) => { if (!live) return; if (a.ok) setFound(a.body?.candidates ?? []); else setBad(a.error) })
    return () => { live = false }
  }, [open, line.id, line.market])
  if (!open) return <Button size="sm" onClick={() => setOpen(true)}>Find it…</Button>
  if (bad) return <span className="ads-m-bad">{bad}</span>
  if (!found) return <span className="ads-sub">Looking…</span>
  return found.length ? <Listbox size="sm" width="100%" searchable ariaLabel={`Product of ${line.name}`} value={value} onChange={onChange} options={[{ value: '', label: 'Pick the product' }, ...found.map((p) => ({ value: p.id, label: p.name, note: p.sku }))]} /> : <span className="ads-sub">No product with a like name</span>
}
