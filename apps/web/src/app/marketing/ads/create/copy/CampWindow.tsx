'use client'

/** One new campaign with everything in it: its settings, and each ad group with its start bid, its products and more words. Nothing changes before "Keep". */
import { useRef, useState } from 'react'
import { ChevronDown, ChevronRight, TriangleAlert } from 'lucide-react'
import { Banner, Field, Listbox } from '@/design-system/components'
import { Button, Checkbox, Input, SegmentedControl, Textarea } from '@/design-system/primitives'
import { currencySymbol } from '../../_shell/adsMarkets'
import { readNumber, unitsOf } from '../../campaigns/_manager/format'
import { sameAs, TypedModal } from '../../_parts/TypedKept'
import { MoneyCell, PlacesFields } from '../_makers/parts'
import { bidWhy, dayWhy, placeWhy, typedWords, type PlacesPct, type Product } from '../_makers/plans'
import { MATCH, setKeyed, setOut, type Added, type CampaignLook, type PlanEdits } from './edits'

const KEY = { top: 'PLACEMENT_TOP', rest: 'PLACEMENT_REST_OF_SEARCH', page: 'PLACEMENT_PRODUCT_PAGE' } as const
export const placeOf = (c: Pick<CampaignLook, 'places'>, k: keyof typeof KEY): number => c.places.find((p) => p.placement === KEY[k])?.percentage ?? 0
interface GroupForm { id: string; name: string; bid: string; asins: string[]; out: boolean; words: string; as: string }
const AS = [...Object.entries(MATCH).map(([value, label]) => ({ value, label })), { value: 'NO', label: 'Block it' }]

export function CampWindow({ c, products, currency, onClose, onKeep }: { c: CampaignLook; products: readonly Product[]; currency: string; onClose: () => void; onKeep: (change: (e: PlanEdits) => PlanEdits) => void }) {
  const units = unitsOf(currency), all = products.map((p) => ({ id: p.asin || p.sku, name: p.name || p.sku })), was = { top: placeOf(c, 'top'), rest: placeOf(c, 'rest'), page: placeOf(c, 'page') }
  const [name, setName] = useState(c.name), [day, setDay] = useState(c.budget.toFixed(2)), [places, setPlaces] = useState<PlacesPct>({ top: was.top ? String(was.top) : '', rest: was.rest ? String(was.rest) : '', page: was.page ? String(was.page) : '' }), [out, setOff] = useState(c.out), [open, setOpen] = useState<string | null>(c.groups[0]?.id ?? null)
  const [groups, setGroups] = useState<GroupForm[]>(() => c.groups.map((g) => ({ id: g.id, name: g.name, bid: g.bidCents == null ? '' : (g.bidCents / units).toFixed(2), asins: g.asins, out: g.own, words: '', as: 'EXACT' }))), put = (id: string, p: Partial<GroupForm>) => setGroups((l) => l.map((g) => (g.id === id ? { ...g, ...p } : g)))
  const now = [name, day, places, out, groups], first = useRef(now)
  const why = out ? null : !name.trim() ? 'Give it a name' : dayWhy(day, currency) ? 'The budget is not right' : [places.top, places.rest, places.page].some(placeWhy) ? 'A place is not right' : groups.some((g) => !g.out && !g.name.trim()) ? 'Every ad group needs a name' : groups.some((g) => !g.out && g.bid.trim() && bidWhy(g.bid, currency)) ? 'A start bid is not right' : null
  const keep = () => onKeep((e) => {
    let next = setOut(e, 'removedCampaigns', [c.id], out)
    if (out) return next
    const pct = (v: string) => readNumber(v) ?? 0, budget = readNumber(day) ?? c.budget, added: Added[] = []
    if (name.trim() !== c.name) next = setKeyed(next, 'renamedCampaigns', { id: c.id, name: name.trim() })
    if (Math.round(budget * units) !== Math.round(c.budget * units)) next = setKeyed(next, 'campaignBudgets', { id: c.id, dailyBudget: budget })
    if (pct(places.top) !== was.top || pct(places.rest) !== was.rest || pct(places.page) !== was.page) next = setKeyed(next, 'campaignPlacements', { id: c.id, placementBidding: (Object.keys(KEY) as Array<keyof typeof KEY>).filter((k) => pct(places[k]) > 0).map((k) => ({ placement: KEY[k], percentage: pct(places[k]) })) })
    for (const g of groups) {
      const old = c.groups.find((x) => x.id === g.id)!, bid = readNumber(g.bid)
      next = setOut(next, 'removedAdGroups', [g.id], g.out)
      if (g.out) continue
      if (g.name.trim() !== old.name) next = setKeyed(next, 'renamedAdGroups', { id: g.id, name: g.name.trim() })
      if (bid != null && Math.round(bid * units) !== old.bidCents) next = setKeyed(next, 'adGroupBids', { id: g.id, defaultBidCents: Math.round(bid * units) })
      if (g.asins.length !== old.asins.length || g.asins.some((a) => !old.asins.includes(a))) next = setKeyed(next, 'adGroupAsins', { id: g.id, asins: g.asins })
      added.push(...typedWords(g.words).map((w): Added => ({ adGroupId: g.id, expression: w, expressionType: g.as === 'NO' ? 'EXACT' : g.as, kind: 'KEYWORD', isNegative: g.as === 'NO', bidCents: null })))
    }
    return added.length ? { ...next, addedTargets: [...(next.addedTargets ?? []), ...added] } : next
  })
  return (
    <TypedModal open changed={!sameAs(now, first.current)} onClose={onClose} size="xl" title={name || c.name} subtitle={`Copy of ${c.from}. ${c.auto ? 'Automatic: Amazon picks the searches. A copy cannot change that.' : 'By hand: you pick what it aims at.'}`} footer={<><Button variant={out ? undefined : 'danger-outline'} onClick={() => setOff(!out)}>{out ? 'Build it after all' : 'Do not build this one'}</Button><span className="ads-grow" /><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={why} onClick={keep}>Keep</Button></>}>
      <div className="ads-col ads-gap">
        {out ? <Banner tone="warning" title="This campaign is not built">Its ad groups, words and products stay away too.</Banner> : <>
          <div className="ads-three"><Field label="Name" required error={name.trim() ? undefined : 'Give it a name'}><Input value={name} onChange={(e) => setName(e.target.value)} /></Field><Field label="Budget a day" required error={dayWhy(day, currency) ?? undefined}><Input prefix={currencySymbol(currency)} value={day} inputMode="decimal" onChange={(e) => setDay(e.target.value)} /></Field><Field label="Bidding type" hint="A new campaign always starts with “Down only”"><Listbox width="100%" ariaLabel="Bidding type" value="down" onChange={() => undefined} options={[{ value: 'down', label: 'Down only' }, { value: 'up', label: 'Up and down', disabled: true, title: 'Not for a new campaign' }, { value: 'fix', label: 'Fixed', disabled: true, title: 'Not for a new campaign' }]} /></Field></div>
          <div><h4 className="ads-h">Places</h4><PlacesFields value={places} onChange={setPlaces} /></div>
          <div><h4 className="ads-h">Ad groups</h4>{groups.map((g) => { const is = open === g.id && !g.out; return (
            <div key={g.id} className="mk-copygroup">
              <div className="mk-setbox">
                <Field label="Name"><span className="mk-w230"><Input size="sm" value={g.name} disabled={g.out} onChange={(e) => put(g.id, { name: e.target.value })} aria-label="Name of the ad group" /></span></Field>
                <Field label="Start bid" hint="For words without a bid of their own"><MoneyCell aria={`Start bid of ${g.name}`} currency={currency} value={g.bid} bad={!g.out && g.bid.trim() ? bidWhy(g.bid, currency) : null} onChange={(bid) => put(g.id, { bid })} /></Field>
                <Field label="Products"><Button size="sm" aria-expanded={is} heldReason={g.out ? 'It is not built' : null} onClick={() => setOpen(is ? null : g.id)}>{g.asins.length} of {all.length} products {is ? <ChevronDown size={13} aria-hidden /> : <ChevronRight size={13} aria-hidden />}</Button></Field>
                <span className="ads-grow" /><Button size="sm" onClick={() => put(g.id, { out: !g.out })}>{g.out ? 'Build it after all' : 'Do not build it'}</Button>
              </div>
              {!g.asins.length && !g.out && <p className="ads-check warn"><TriangleAlert size={14} aria-hidden /><span>This ad group has no product: it is made, but shows nothing.</span></p>}
              {is && <div className="ads-two">
                <div><div className="ads-row tight"><b className="ads-small">Shows these products</b><Button size="xs" variant="link" onClick={() => put(g.id, { asins: all.map((p) => p.id) })}>All</Button><Button size="xs" variant="link" onClick={() => put(g.id, { asins: [] })}>None</Button></div>{all.length ? <div className="ads-row">{all.map((p) => <Checkbox key={p.id} checked={g.asins.includes(p.id)} onChange={(e) => put(g.id, { asins: e.target.checked ? [...g.asins, p.id] : g.asins.filter((x) => x !== p.id) })} label={p.name} />)}</div> : <p className="ads-sub">Pick products in “Copy to” first.</p>}</div>
                <Field label="More words of your own" hint="One on each line. Nexus checks them against your other campaigns"><Textarea rows={3} value={g.words} onChange={(e) => put(g.id, { words: e.target.value })} /><SegmentedControl size="sm" overflow="scroll" ariaLabel="How these words are taken" value={g.as} onChange={(as) => put(g.id, { as })} options={AS} /></Field>
              </div>}
            </div>) })}</div>
        </>}
      </div>
    </TypedModal>
  )
}
