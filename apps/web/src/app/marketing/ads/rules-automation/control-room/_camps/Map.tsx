'use client'

/** Tab Map: the account as a picture. Markets, each with its portfolios; a press goes into a portfolio: its campaigns, the facts at the right. Many can be picked and changed together. */
import { useMemo, useState, type CSSProperties } from 'react'
import { ArrowRight, Check, ChevronRight, MousePointerClick, X } from 'lucide-react'
import { nowOf, type AdsRoom, type AdsRoomStep } from '@nexus/shared/ads-room'
import type { AdsManagerAnswer, AdsManagerGroupLine } from '@nexus/shared/ads-manager'
import { KeyValue, Menu } from '@/design-system/components'
import { Button, SegmentedControl } from '@/design-system/primitives'
import '../../../campaigns/_manager/manager.css'
import { AdsLink, ChannelMark, marketName, useWhere } from '../../../_frame'
import { Card } from '../../../_parts/Card'
import { NotRead, ReadingLines } from '../../../_parts/states'
import type { AddressChange } from '../../../_today/useAddress'
import { plural } from '../../../_today/values'
import { WINDOW_REST } from '../../../budget-manager/_camps/AllBids'
import { LowBids } from '../../../budget-manager/_camps/LowBids'
import { count, money, percent } from '../../../campaigns/_manager/format'
import { SHOP_WORDS, STATUS_WORDS } from '../../../campaigns/_manager/levels'
import { ChangeWindow } from '../../../campaigns/_manager/windows/ChangeWindow'
import { useRead } from '../../dayparting/_data/api'
import { WORD } from '../_room/model'
import { acosOf, acosTone, helpsOf, mapOf, NO_GROUP, sumOf, type Camp } from './camps'
import { useRoomCamps } from './useRoomCamps'
import { NEEDS_MONEY } from '../../../_shared/whole'

type Act = 'budget' | 'onoff' | 'low'
const STEPS: readonly AdsRoomStep[] = ['AUTO', 'ASK', 'WATCH', 'OFF'], TONES = [['good', 'Up to 22%'], ['mid', 'Up to 30%'], ['bad', 'More, or no sale']] as const
/** On a phone the biggest boxes stand; all of them stand in the list. */
const INSIDE = 60
export function AdsMap({ q, put, held, room }: { q: URLSearchParams; put: (change: AddressChange, step?: boolean) => void; held: string | null; room: AdsRoom | null }) {
  const where = useWhere(), read = useRoomCamps(where), { camps } = read, by = q.get('colour') === 'acos' ? 'acos' : 'mode', inside = q.get('box'), [at, setAt] = useState<string | null>(null), [many, setMany] = useState(false), [picked, setPicked] = useState<ReadonlySet<string>>(new Set()), [act, setAct] = useState<{ what: Act; ids: string[] } | null>(null)
  const steps = useMemo(() => new Map((room?.helpers ?? []).map((h) => [h.id, nowOf(h, h.step, room![h.channel]).step])), [room]), markets = useMemo(() => (camps ? mapOf(camps, marketName) : []), [camps]), byId = useMemo(() => new Map((camps ?? []).map((c) => [c.id, c])), [camps])
  const market = inside ? markets.find((m) => m.boxes.some((b) => b.id === inside)) ?? null : null, box = market?.boxes.find((b) => b.id === inside) ?? null, chosen = [...picked].flatMap((id) => byId.get(id) ?? []), one = at ? byId.get(at) ?? null : null
  const helps = (c: Camp) => helpsOf(c, steps), mode = (cs: readonly Camp[]): AdsRoomStep => { const n = (s: AdsRoomStep) => cs.filter((c) => helps(c) === s).reduce((a, c) => a + Math.max(1, c.line.numbers.spendCents ?? 0), 0); return [...STEPS].sort((a, b) => n(b) - n(a))[0]! }
  const flip = (ids: readonly string[]) => setPicked((p) => { const all = ids.every((i) => p.has(i)), next = new Set(p); for (const i of ids) if (all) next.delete(i); else next.add(i); return next }), enter = (id: string | null) => { setAt(null); put({ box: id }, true) }
  if (read.error && !camps) return <NotRead what="The campaigns" onRetry={read.again}>They go on as before. {read.error}</NotRead>
  if (!camps) return <ReadingLines rows={8} label="the campaigns" />
  const acosWords = (cs: readonly Camp[]) => { const s = sumOf(cs), a = acosOf(s); return s.hidden ? 'ACoS –' : s.mixed ? 'More than one money' : a === null ? 'No sale' : `ACoS ${percent(a, 0)}` }
  const face = (cs: readonly Camp[]) => (cs.every((c) => c.held) ? 'Only read' : WORD[mode(cs)]), toneOf = (cs: readonly Camp[]) => (by === 'mode' ? mode(cs) : acosTone(acosOf(sumOf(cs)))), spent = (s: ReturnType<typeof sumOf>) => (s.hidden ? '–' : s.mixed ? 'More than one money' : money(s.spendCents, s.currency, true))
  const blind = camps.some((c) => c.line.numbers.spendCents === undefined)
  const start = (what: Act, ids: readonly string[]) => setAct({ what, ids: [...ids] }), acting = act ? act.ids.flatMap((id) => byId.get(id) ?? []) : [], sent = () => read.again(), big = box ? [...box.camps].sort((a, b) => (b.line.numbers.spendCents ?? 0) - (a.line.numbers.spendCents ?? 0)) : [], most = Math.max(1, big[0]?.line.numbers.spendCents ?? 1)
  const verbs = (ids: readonly string[], small?: boolean) => <><Button size="sm" heldReason={held} onClick={() => start('budget', ids)}>Budget…</Button>{small ? <Menu label="More" triggerProps={{ className: 'nds-btn sm' }} items={[{ id: 'low', label: 'Stop with low bids…', disabled: !!held, onSelect: () => start('low', ids) }, { id: 'state', label: 'Start, pause or archive…', disabled: !!held, onSelect: () => start('onoff', ids) }, ...(box && !one ? [{ id: 'all', label: 'Pick all here', onSelect: () => { setMany(true); setPicked(new Set(ids)) } }] : [])]} /> : <><Button size="sm" heldReason={held} onClick={() => start('low', ids)}>Low bids…</Button><Button size="sm" heldReason={held} onClick={() => start('onoff', ids)}>Start, pause or archive…</Button></>}</>
  const title = box ? <span className="ads-cr-crumb"><Button variant="link" inline onClick={() => enter(null)}>All markets</Button><ChevronRight size={14} aria-hidden /><span className="ads-muted">{market!.name}</span><ChevronRight size={14} aria-hidden /><span>{box.name}</span></span> : 'Your ads as a map'
  return (
    <>
      {inside && !box && <NotRead what="This portfolio" onRetry={() => enter(null)}>It has no campaign at the chosen places.</NotRead>}
      <Card title={title} sub={many ? 'Press the boxes you want. A portfolio takes all its campaigns.' : blind ? `${NEEDS_MONEY}, so all boxes are of one size. Press one to look into it.` : box ? 'A bigger box is more money in 30 days. Press a campaign to see its facts.' : 'A bigger box is more money in 30 days. Press a portfolio to go into it.'}
        right={<span className="ads-row"><span className="ads-cr-legend">{(by === 'mode' ? STEPS.map((s) => [s, WORD[s]] as const) : TONES).map(([t, w]) => <span key={t}><i data-t={t} aria-hidden />{w}</span>)}</span><SegmentedControl size="sm" ariaLabel="Colour by" value={by} onChange={(v) => put({ colour: v === 'mode' ? null : v })} options={[{ value: 'mode', label: 'Who helps' }, { value: 'acos', label: 'ACoS' }]} /><Button size="sm" active={many} aria-pressed={many} onClick={() => { setMany(!many); if (many) setPicked(new Set()) }}><MousePointerClick size={13} aria-hidden /> Pick many</Button></span>}>
        {chosen.length > 0 && <div className="ads-cr-bar"><b>{plural(chosen.length, 'campaign')} picked</b><span className="ads-sub">{spent(sumOf(chosen))} in 30 days</span><span className="ads-grow" />{verbs(chosen.map((c) => c.id))}<Button size="sm" variant="link" onClick={() => setPicked(new Set())}>Clear</Button></div>}
        <div className="ads-cr-map">
          {!box ? markets.map((m) => (
            <section key={m.id} style={{ '--f': Math.max(0.9, Math.sqrt(m.sum.spendCents / Math.max(1, markets[0]!.sum.spendCents)) * 2) } as CSSProperties} aria-label={m.name}>
              <header><b>{m.name}</b><span>{spent(m.sum)} · {plural(m.camps.length, 'campaign')}{m.camps.every((c) => c.held) ? ' · Nexus only reads here' : ''}</span></header>
              <div>{m.boxes.map((b) => { const on = b.camps.filter((c) => picked.has(c.id)).length; return <Button variant="ghost" key={b.id} className="bx" data-t={toneOf(b.camps)} data-on={on > 0} aria-pressed={many ? on === b.camps.length : undefined} title={`${b.name}: ${spent(b.sum)}, ${acosWords(b.camps)}, ${plural(b.camps.length, 'campaign')}`} style={{ flexGrow: Math.max(1, Math.round(b.sum.spendCents / 100)) }} onClick={() => (many ? flip(b.camps.map((c) => c.id)) : enter(b.id))}>{on > 0 && <Dot n={on < b.camps.length ? on : null} />}<b>{b.name}</b><span>{spent(b.sum)}</span><em>{by === 'mode' ? face(b.camps) : acosWords(b.camps)}</em></Button> })}</div>
            </section>
          )) : (
            <div className="in">
              <div className="camps">{big.slice(0, INSIDE).map((c) => { const on = picked.has(c.id), s = c.line.numbers.spendCents ?? 0; return <Button variant="ghost" key={c.id} className="bx big" data-t={toneOf([c])} data-on={on || at === c.id} aria-pressed={many ? on : at === c.id} title={c.line.name} style={{ flexGrow: Math.max(1, Math.round((s / most) * 10)), flexBasis: `${Math.round(120 + (s / most) * 120)}px` }} onClick={() => (many ? flip([c.id]) : setAt(at === c.id ? null : c.id))}>{on && <Dot n={null} />}<b><ChannelMark channel={c.line.channel} size={13} /> {c.line.name}</b><span>{c.line.numbers.spendCents === undefined ? '–' : c.line.numbers.spendCents === null ? 'Not read' : money(s, c.line.currency, true)} · {acosWords([c])}</span><em>{c.line.status !== 'on' ? STATUS_WORDS[c.line.status] : face([c])}</em></Button> })}
                {big.length > INSIDE && <p className="ads-sub">The {INSIDE} that cost most. <AdsLink className="ads-link" href={`/marketing/ads/rules-automation/control-room?tab=campaigns&gr=portfolio:${encodeURIComponent(inside!.split('|')[1] ?? NO_GROUP)}`}>See all {big.length} in the list</AdsLink></p>}</div>
              <Facts camps={one ? [one] : box.camps} name={one ? one.line.name : box.name} one={one} helps={one ? helps(one) : null} portfolio={box.camps[0]!.line.portfolio?.id ?? null} onClose={() => setAt(null)}>{verbs(one ? [one.id] : box.camps.map((c) => c.id), true)}</Facts>
            </div>
          )}
        </div>
        {!camps.length && <p className="ads-sub">No campaign at the chosen places.</p>}
      </Card>
      {act && acting.length > 0 && (act.what === 'low' ? <LowBids lines={acting.map((c) => c.line)} first="low" name={acting.length === 1 ? acting[0]!.line.name : plural(acting.length, 'campaign')} onChanged={sent} onClose={() => setAct(null)} /> : <ChangeWindow {...WINDOW_REST} ids={acting.map((c) => c.line.id)} what={act.what} onChanged={sent} onClose={() => setAct(null)} />)}
    </>
  )
}
const Dot = ({ n }: { n: number | null }) => <i className="dot" aria-hidden>{n ?? <Check size={11} />}</i>

/** The numbers of a portfolio or a campaign, and its ad groups. A number that needs two currencies added is not said. */
function Facts({ camps, name, one, helps, portfolio, onClose, children }: { camps: readonly Camp[]; name: string; one: Camp | null; helps: AdsRoomStep | null; portfolio: string | null; onClose: () => void; children: React.ReactNode }) {
  const groups = useRead<AdsManagerAnswer<AdsManagerGroupLine>>(one && !one.ebay ? `manager/lines?${new URLSearchParams({ level: 'groups', campaign: one.line.id, size: '8', page: '1', sort: 'spend' })}` : null, { keep: false }), s = sumOf(camps), a = acosOf(s), part = (x: number, of: number, k = 1) => (of ? (x / of) * k : null), m = (c: number | null) => (s.hidden || s.mixed || c === null ? '–' : money(c, s.currency))
  const items: Array<[string, string]> = [['Ads cost', m(s.spendCents)], ['Sales', m(s.salesCents)], ['ACoS', s.hidden || s.mixed ? '–' : a === null ? 'No sale' : percent(a, 1)], ['ROAS', s.hidden || s.mixed || !s.spendCents ? '–' : (s.salesCents / s.spendCents).toFixed(1)], ['Orders', count(Math.round(s.orders))], ['Clicks', count(s.clicks)], ['Views', count(s.views)], ['Clicks of 100 views', percent(part(s.clicks, s.views, 100), 1)], ['Orders of 100 clicks', percent(part(s.orders, s.clicks, 100), 1)], ['Price of a click', m(part(s.spendCents, s.clicks))]]
  return (
    <aside className="facts" aria-label={`Facts of ${name}`}>
      <header><span className="ads-two-line ads-wraps"><b>{name}</b><em>{one ? [STATUS_WORDS[one.line.status], one.line.settings?.budgetCents == null ? 'no budget of its own' : `${money(one.line.settings.budgetCents, one.line.currency)} a day`, one.line.delivery ? SHOP_WORDS[one.line.delivery.shop] : null].filter(Boolean).join(' · ') : `${plural(camps.length, 'campaign')}, ${camps.filter((c) => c.line.status === 'on').length} are on`}</em></span>{one && <Button size="xs" variant="link" aria-label="Back to the portfolio" onClick={onClose}><X size={14} aria-hidden /></Button>}</header>
      <KeyValue columns={3} phoneColumns={2} labelCase="sentence" dense items={items.map(([label, value]) => ({ label, value }))} />
      {!!groups.data?.lines.length && <div className="gs"><h4>Ad groups</h4>{groups.data.lines.map((g) => <AdsLink key={g.key} href={`/marketing/ads/campaigns/${encodeURIComponent(one!.line.id)}/ad-groups/${encodeURIComponent(g.id)}`}><i data-on={g.status === 'on'} title={STATUS_WORDS[g.status]} /><b>{g.name}</b><span>{money(g.numbers.spendCents, g.currency, true)}</span><span>{g.numbers.acos === null ? 'No sale' : percent(g.numbers.acos, 0)}</span></AdsLink>)}</div>}
      {one && groups.error && <p className="ads-sub">Its ad groups could not be read.</p>}
      <p className="ads-sub">{one ? `${one.held ?? (!one.may ? 'Nexus may not change it.' : helps === 'OFF' ? 'Nobody helps here now.' : `${plural(one.helpers.length, 'helper')}, at most ${WORD[helps!]}.`)} ` : ''}{s.unread ? `Of ${s.unread} no number was read. ` : ''}The last 30 days.</p>
      <footer>{children}<span className="ads-grow" />{(one || portfolio) && <AdsLink className="ads-link ads-lv" href={one ? (one.ebay ? `/marketing/ads/ebay/campaigns/${encodeURIComponent(one.line.id)}` : `/marketing/ads/campaigns/${encodeURIComponent(one.line.id)}`) : `/marketing/ads/portfolios/${encodeURIComponent(portfolio!)}`}>Open <ArrowRight size={12} aria-hidden /></AdsLink>}</footer>
    </aside>
  )
}
