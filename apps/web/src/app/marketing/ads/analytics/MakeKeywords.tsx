'use client'

/**
 * "Make it a keyword": the plan of Keyword harvest for a search that never ran as one. The server says where each search goes and what
 * is blocked beside it; the person sees that before the press, and what goes is the plan they saw.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Ban, KeyRound } from 'lucide-react'
import type { AdsSearchProduct, AdsSearchRow } from '@nexus/shared/ads-insight'
import { Banner, Field, Listbox, Modal } from '@/design-system/components'
import { Button, Input, Select } from '@/design-system/primitives'
import { AdsLink, marketName } from '../_frame'
import { LaterSays, SentFoot, sentState } from '../_insight/parts'
import { NotRead } from '../_parts/states'
import { Swap } from '../_parts/Swap'
import { Table } from '../_parts/Table'
import { Wraps } from '../_parts/Wraps'
import { currencySymbol } from '../_shell/adsMarkets'
import { count, readNumber } from '../campaigns/_manager/format'
import { destinationPlaces, matchWord } from '../rules-automation/_shared/destinationOptions'
import { ProductCell, ReadingRows } from '../rules-automation/_searches/parts'
import { useDetail } from '../rules-automation/_searches/useDetail'
import { plural, searches } from '../rules-automation/_searches/words'
import { previewHarvest, readDestinations } from '../rules-automation/keyword-harvest/_shared/harvestApi'
import type { HarvestMatch, PreviewAnswer, PreviewBody } from '../rules-automation/keyword-harvest/_shared/types'
import { partWords } from './marketWords'
import type { SearchActs } from './useSearchActs'

export type ProductOf = (r: AdsSearchRow) => (AdsSearchProduct & { asin: string }) | null
const NEW = 'new', centsOf = (t: string | undefined): number | null => { const n = t === undefined ? null : readNumber(t); return n === null ? null : Math.round(n * 100) }
const NO_BID = /needs a bid/i

export function MakeKeywords({ rows, productOf, families, currency, middle, t, held, onClose }: {
  rows: readonly AdsSearchRow[]; productOf: ProductOf; /** Our products with a campaign, for a search where none of ours was seen. */ families: ReadonlyArray<{ id: string; name: string }>
  currency: (market: string) => string; /** The bid in the middle of our keywords of a market: the start when Nexus knows no price. */ middle: (market: string) => number | null; t: SearchActs; held: string | null; onClose: () => void
}) {
  const one = rows.length === 1 ? rows[0]! : null, [picked, setPicked] = useState<string | null>(null), [match, setMatch] = useState<HarvestMatch>('EXACT'), [place, setPlace] = useState<string | null>(null), [bids, setBids] = useState<Record<string, string>>({})
  const familyOf = (r: AdsSearchRow): string | null => picked ?? productOf(r)?.family ?? null, can = rows.filter((r) => familyOf(r)), without = rows.filter((r) => !familyOf(r)), family = one ? familyOf(one) : null, idOf = (r: AdsSearchRow) => `${r.market}|${familyOf(r)}|${r.word.toLowerCase().replace(/\s+/g, ' ').trim()}`
  const tree = useDetail(one && family ? `${one.market}|${family}|${match}` : null, () => readDestinations({ market: one!.market, productId: family!, match })), places = useMemo(() => (tree.a ? destinationPlaces(tree.a) : []), [tree.a])
  const suggested = tree.a?.suggested?.kind === 'existing' ? tree.a.suggested.adGroupId : places.find((p) => p.adGroup.suggested && !p.adGroup.held)?.adGroup.id ?? null, at = place ?? suggested
  useEffect(() => { setPlace(null) }, [family, match])

  // ── the plan of the server, asked again a moment after the last change ──
  const body = useMemo((): PreviewBody => ({ items: can.map((r) => { const cents = centsOf(bids[r.id]); return { candidateId: idOf(r), match, ...(cents ? { bidCents: cents } : {}), ...(one && at ? { to: { adGroupId: at } } : {}) } }) }), [can.map(idOf).join(), match, at, JSON.stringify(bids)]) // eslint-disable-line react-hooks/exhaustive-deps
  const key = JSON.stringify(body), [plan, setPlan] = useState<{ key: string; a: PreviewAnswer } | null>(null), [error, setError] = useState<string | null>(null), [round, setRound] = useState(0), [moved, setMoved] = useState(false), [pressed, setPressed] = useState(false), asked = useRef(0), waitsForPlaces = !!one && !!family && !tree.a && !tree.error
  useEffect(() => {
    if (!body.items.length || waitsForPlaces || pressed) return
    const n = ++asked.current
    setError(null)
    const w = window.setTimeout(() => { void previewHarvest(JSON.parse(key) as PreviewBody).then((o) => { if (n !== asked.current) return; if (o.ok) setPlan({ key, a: o.data }); else setError(o.words) }) }, plan ? 450 : 0)
    return () => window.clearTimeout(w)
  }, [key, round, waitsForPlaces, pressed]) // eslint-disable-line react-hooks/exhaustive-deps
  const itemOf = (r: AdsSearchRow) => plan?.a.items.find((x) => x.candidateId === idOf(r)) ?? null
  // Nexus knows a price only for a search our ads met already. For the others the person starts from the middle of their own bids.
  const guessed = useRef(new Set<string>())
  useEffect(() => {
    if (!plan) return
    const more: Record<string, string> = {}
    for (const r of can) { const x = itemOf(r), mid = middle(r.market); if (x && !x.ok && bids[r.id] === undefined && NO_BID.test(x.hold?.label ?? '') && mid && !guessed.current.has(r.id)) { guessed.current.add(r.id); more[r.id] = (mid / 100).toFixed(2) } }
    if (Object.keys(more).length) setBids((b) => ({ ...b, ...more }))
  }, [plan]) // eslint-disable-line react-hooks/exhaustive-deps
  const bidText = (r: AdsSearchRow): string => { const x = itemOf(r); return bids[r.id] ?? (typeof x?.bidCents === 'number' ? (x.bidCents / 100).toFixed(2) : '') }
  const fresh = plan?.key === key ? plan.a : null, n = fresh?.totals.ok ?? 0, blocks = fresh ? fresh.totals.sourceNegatives + fresh.totals.funnelNegatives : 0, bad = can.find((r) => bids[r.id] !== undefined && !(centsOf(bids[r.id])! >= 2)), ids = rows.map((r) => r.id), state = sentState(t, ids, pressed)
  const no = one && fresh ? fresh.blocked[0]?.reason ?? null : null, why = held ?? (!can.length ? (one ? 'Choose the product first' : 'Nexus does not know which of your products belongs to them') : bad ? `Type a bid for “${bad.word}”, like 0.45` : error ? 'The plan could not be read' : !fresh ? 'Nexus looks where it goes…' : n ? null : one ? 'It cannot go now: the reason stands above' : 'None of them can go now')
  const press = async () => { if (!fresh) return; setPressed(true); if ((await t.make(can, body, fresh)) === 'moved') { setPressed(false); setMoved(true); setPlan(null); setRound((x) => x + 1) } }

  const bidBox = (r: AdsSearchRow) => <Input size="sm" fieldClassName="ads-i-price" prefix={currencySymbol(currency(r.market))} inputMode="decimal" aria-label={`Bid of ${r.word}`} maxLength={7} value={bidText(r)} disabled={pressed} onChange={(e) => setBids((b) => ({ ...b, [r.id]: e.target.value }))} />
  const foot = state !== 'no' ? <SentFoot t={t} ids={ids} state={state} n={Math.max(1, n)} later="The rules of the campaign can change its bid from tomorrow." onClose={onClose} />
    : <><Button onClick={onClose}>Cancel</Button><LaterSays>Goes to Amazon.</LaterSays><span className="ads-grow" /><Button variant="primary" heldReason={why} onClick={() => void press()}><Swap icon={<KeyRound size={14} aria-hidden />} now={one ? 'Make the keyword' : `Make ${plural(n || can.length, 'keyword')}`} all={[]} /></Button></>
  const product = one ? productOf(one) : null
  return (
    <Modal open size={one ? 'lg' : 'xl'} initialFocus="dialog" onClose={onClose} title={<Wraps>{one ? `Make “${one.word}” a keyword` : `Make ${searches(rows.length)} to keywords`}</Wraps>} subtitle={one ? `Buyers see it ${count(one.steps[0]?.all)} times a week in ${marketName(one.market)}. You get ${partWords(one.parts[0])} of that.` : 'Each one goes to the exact campaign of its product.'} footer={foot}>
      <div className="ads-col ads-gap">
        {moved && <Banner tone="warning" title="Something changed since you opened this" onDismiss={() => setMoved(false)}>Nexus read it again. Look once more, then press the button.</Banner>}
        {one ? <>
          {product && <ProductCell name={product.name ?? product.sku ?? product.asin} src={product.image} under={product.sku ?? product.asin} />}
          {(!product?.family || picked) && <Field label="Product" hint="None of yours was seen in this search: which one belongs to it?"><Listbox width="100%" searchable ariaLabel="Product" placeholder="Choose a product" value={picked ?? ''} onChange={setPicked} options={families.map((f) => ({ value: f.id, label: f.name }))} disabled={pressed} /></Field>}
          {tree.error ? <NotRead what="The campaigns of this product" onRetry={tree.again}>{tree.error}</NotRead> : family && !tree.a ? <ReadingRows label="your campaigns" n={2} /> : family && <>
            <Field label="Campaign" hint={place && place !== suggested ? 'Your choice' : suggested ? 'Nexus picked the best campaign of this product' : 'This product has no campaign that can take it: make one first'}>
              <Listbox width="100%" searchable ariaLabel="Campaign" placeholder="Choose a campaign" value={at ?? ''} disabled={pressed} onChange={(v) => { if (v !== NEW) setPlace(v) }} options={[...places.map((p) => ({ value: p.adGroup.id, label: p.campaign.adGroups.length > 1 ? `${p.campaign.name}, ${p.adGroup.name}` : p.campaign.name, note: p.adGroup.held ? undefined : matchWord(p.adGroup.role ?? p.campaign.role) ?? undefined, ...(p.adGroup.held ? { heldReason: p.adGroup.held.reason } : {}) }))]} /></Field>
            <div className="ads-three">
              <Field label="Match"><Select aria-label="Match" value={match} disabled={pressed} onChange={(e) => setMatch(e.target.value as HarvestMatch)}><option value="EXACT">Exact</option><option value="PHRASE">Phrase</option></Select></Field>
              <Field label="Bid" hint={itemOf(one)?.bidWhy && bids[one.id] === undefined ? 'What Nexus would bid' : guessed.current.has(one.id) ? 'The middle of your bids there: Nexus knows no price yet' : undefined} error={bad ? 'Type a bid, like 0.45' : undefined}>{bidBox(one)}</Field>
              <Field label="Who sets it later" hint="Lock it on the page Bids if only you may"><Input readOnly value="Your rules" aria-label="Who sets it later" /></Field></div>
            <span className="ads-sub">No campaign fits? <AdsLink className="ads-link" href="/marketing/ads/create/single">Make a new one for this word</AdsLink>.</span></>}
          {no && <Banner tone="warning" title="It cannot go like this">{no}</Banner>}
        </> : <Table narrow label="The searches" columns={['Buyers search', 'Goes to', 'Bid']} widths={['36%', '42%', '22%']} rows={rows.map((r) => { const x = itemOf(r), to = x?.destination, reason = without.includes(r) ? 'Left out: Nexus does not know which of your products belongs to it' : fresh && x && !x.ok ? `Left out: ${x.refusal ?? x.hold?.reason ?? ''}` : null; return { id: r.id, ...(reason ? { tone: 'muted' as const } : {}), cells: [
          <span key="w" className="ads-two-line ads-i-long"><b>{r.word}</b><em>{marketName(r.market)}</em></span>, <span key="t" className="ads-two-line ads-i-long"><b>{to ? (to.kind === 'existing' ? to.campaign.name : to.name) : reason ? '–' : '…'}</b>{reason && <em>{reason}</em>}</span>, without.includes(r) ? '–' : bidBox(r)] } })} />}
        {error && <NotRead what="The plan" onRetry={() => setRound((x) => x + 1)}>Nothing was sent. {error}</NotRead>}
        {fresh?.pastOwnLimits?.map((l) => <span key={l.reason} className="ads-check warn"><AlertTriangle size={14} aria-hidden /><span><b>Over your own limit.</b> {l.reason} It goes all the same when you press the button.</span></span>)}
        {fresh && n > 0 && <span className="ads-check ok"><Ban size={14} aria-hidden /><span>{blocks ? `Nexus also blocks ${one ? 'this exact search' : 'them'} in ${plural(blocks, 'wide ad group')} of ${one ? 'this product' : 'these products'}, after the keyword stands at Amazon. So only one of your campaigns wants the buyer.` : `No other campaign of ${one ? 'this product' : 'these products'} gets ${one ? 'it' : 'them'} now, so nothing has to be blocked.`}</span></span>}
      </div>
    </Modal>
  )
}
