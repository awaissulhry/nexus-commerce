'use client'

/** One campaign with its three places: what each costs and brings, its % to change, paying less where it loses money, and who changed what. */
import { useMemo, useState } from 'react'
import { Clock, LockKeyhole } from 'lucide-react'
import { Banner } from '@/design-system/components'
import { DetailModal } from '@/design-system/patterns'
import { Button, Tag } from '@/design-system/primitives'
import { PercentStepper } from '../../../_parts/PercentStepper'
import { AdsLink, marketName } from '../../../_frame'
import { Graph, Table, Tiles } from '../../../_parts/money/Fit'
import { Changes } from '../../../_parts/money/ChangeTable'
import { euro, euro0, int, pct } from '../../../_parts/money/format'
import { WhoTag } from '../../../_parts/money/parts'
import { NotRead, ReadingLines } from '../../../_parts/states'
import { useRead } from '../../dayparting/_data/api'
import { dateSaid, whenSaid } from '../../dayparting/_model/clock'
import { movedOf, acosAt, at, bestOf, clickAt, ownerOf, placeName, planned, PLACES, shutForAll, shutOf, verdictOf, type PlaceCamp, type PlaceKey, type PlacesBoard } from '../_data/places'
import { editsOf, keyOf, type Draft } from '../_model/draft'
import { LessBody, LessReview, SendReview, useLess } from './Send'
import { limitsFrom, losesWords } from '../../../_shared/leaves'
import { BoxesOf, useBoxes } from '../../../_parts/boxes'

export const PLACE_TABS = ['now', 'move', 'history'] as const
export type PlaceTab = (typeof PLACE_TABS)[number]
const HOURLY = '/marketing/ads/rules-automation/dayparting'
interface Day { day: string; spend: Record<PlaceKey, { spendCents?: number }>; salesCents?: number }
export function PlaceWindow({ c, b, portfolio, tab: asked, onTab, nav, held, onLock, onSent, onClose }: {
  c: PlaceCamp; b: PlacesBoard; portfolio: string; tab: string | null; onTab: (t: PlaceTab) => void; nav: { ids: string[]; onGo: (id: string) => void; total?: number }; held: string | null; onLock: () => void; onSent: () => void; onClose: () => void
}) {
  const read = c.noWrite?.kind === 'read', locked = !!c.lock?.places, tab: PlaceTab = PLACE_TABS.includes(asked as PlaceTab) && !(asked === 'move' && read) ? (asked as PlaceTab) : 'now', best = bestOf(c), owner = ownerOf(c), hold = held ?? (shutOf(c, 'top') && shutOf(c, 'rest') && shutOf(c, 'page'))
  const boxes = useBoxes(), [v, setV] = useState<Draft>({}), [look, setLook] = useState<null | 'places' | 'less'>(null), byId = useMemo(() => new Map([[c.id, c]]), [c]), edits = editsOf(v, byId).filter((e) => e.to !== e.from), less = useLess(useMemo(() => [{ c, best: best ?? 'top', moved: movedOf(c, best) }], [c, best])), shutAll = held ?? shutForAll(c)
  const value = (k: PlaceKey) => { const x = v[keyOf(c.id, k)]; return x ?? at(c, k).pct }, sub = best && acosAt(c, best) != null ? `${placeName(best)} ${best === 'page' ? 'sell' : 'sells'} best: ACoS ${pct(acosAt(c, best))}.${c.limitAcosPct != null ? ` ${losesWords(limitsFrom(c.limitAcosPct, c.limitAcosTax)!, 'This product loses money over an ACoS of')}` : ''}` : undefined
  return (<BoxesOf boxes={boxes}>
    <DetailModal open fixedHeight onClose={onClose} title={c.name} subtitle={sub} meta={<>{!locked && <WhoTag who={owner} title={c.noWrite?.why} />}{c.marketplace && <Tag>{marketName(c.marketplace)}</Tag>}<Tag>{portfolio || 'No portfolio'}</Tag>{c.middleBidCents != null && <Tag>Middle bid {euro(c.middleBidCents, c.currency)}</Tag>}{locked && <Tag tone="warning">Locked</Tag>}</>}
      actions={read ? undefined : <Button size="sm" heldReason={held} onClick={onLock}><LockKeyhole size={13} aria-hidden /> {locked ? 'Open the lock…' : 'Lock…'}</Button>} nav={{ ids: nav.ids, current: c.id, onGo: nav.onGo, noun: 'campaign', ...(nav.total ? { total: nav.total } : {}) }} activeTab={tab} onTabChange={(t) => onTab(t as PlaceTab)} tabs={[{ id: 'now', label: 'The three places' }, ...(read ? [] : [{ id: 'move', label: 'Pay less in the weak places' }]), { id: 'history', label: 'History' }]}
      footer={read ? undefined : tab === 'now' ? <><span className="ads-sub">{hold ?? boxes.why ? `${hold ?? boxes.why}.` : edits.length ? `${edits.length} changed, not sent` : 'Change a % and send'}</span><span className="ads-grow" /><Button onClick={onClose}>Close</Button><Button variant="primary" heldReason={hold ?? boxes.why ?? (edits.length ? edits.find((e) => e.fault)?.fault ?? null : 'Nothing changed yet')} onClick={() => setLook('places')}>Send to Amazon</Button></>
        : tab === 'move' ? <><span className="ads-grow" /><Button variant="primary" heldReason={shutAll ?? (best ? null : 'No place has enough clicks to say which one sells best') ?? (less.on.length ? null : 'Pick it first')} onClick={() => setLook('less')}>Look and save…</Button></> : undefined}>
      {tab === 'now' && <div className="ads-col ads-gap">
        {c.noWrite && <Banner tone="info" title={read ? 'Only read' : 'Closed for Nexus'} action={<Button size="sm" asChild><AdsLink href={read ? '/marketing/ads/settings?tab=connections' : '/marketing/ads/rules-automation/control-room?tab=campaigns'}>Let Nexus write…</AdsLink></Button>}>{c.noWrite.why}. You see all numbers. A change is made at Amazon.</Banner>}
        {locked && !read && <Banner tone="info" icon={<LockKeyhole size={18} aria-hidden />} title={`Locked by ${c.lock!.by ?? 'a person'}`} action={<Button size="sm" heldReason={held} onClick={onLock}>Open the lock…</Button>}>No rule, plan, Brain or Claude may change the three places. Only a stop puts them at 0 %, and gives your % back when it ends.{c.lock!.note && ` Note: “${c.lock!.note}”.`}{c.plan && ` The hourly plan “${c.plan.name}” waits here.`}</Banner>}
        {!locked && !c.noWrite && c.plan && Object.keys(c.plan.range).length > 0 && <Banner tone="info" title={planned(c, 'page') ? 'The hourly plan sets all three places' : 'The hourly plan sets top and rest of search'} action={<span className="ads-row tight"><Button size="sm" asChild><AdsLink href={`${HOURLY}${c.plan.id ? `?plan=${c.plan.id}` : ''}`}>Open the plan</AdsLink></Button>{!held && <Button size="sm" asChild><AdsLink href={`${HOURLY}?view=campaigns&out=${c.id}`}>Take out of the plan…</AdsLink></Button>}</span>}>
          “{c.plan.name}”{c.plan.range.top && `: now +${at(c, 'top').pct}% at the top, in a week between +${c.plan.range.top.from}% and +${c.plan.range.top.to}%`}.{c.last?.kind === 'plan' && ` Last set ${whenSaid(c.last.at).replace(/^(Today|Yesterday)/, (t) => t.toLowerCase())}.`} {planned(c, 'page') ? 'It has a level with several places, so it also writes product pages.' : 'Product pages are yours.'} A number typed for a planned place is gone in 15 minutes, so these boxes are closed.</Banner>}
        {!locked && !c.plan && c.brain && <Banner tone="info" title="The Brain sets these places">{c.brain}</Banner>}
        <div className="ads-three ads-m-three">{PLACES.map((p) => {
          const n = at(c, p.key), a = acosAt(c, p.key), verdict = verdictOf(c, p.key), range = planned(c, p.key) ? c.plan!.range[p.key]! : null, shut = held ?? shutOf(c, p.key), cost = clickAt(c, value(p.key))
          return (
            <div className="ads-card" key={p.key}><div className="ads-row"><b>{p.name}</b><span className="ads-grow" />{best === p.key && <Tag tone="positive">Sells best</Tag>}{(verdict === 'loses' || verdict === 'noSale') && <Tag tone="danger">{verdict === 'noSale' ? 'No sale' : 'Loses money'}</Tag>}</div>
              {range ? <span className="set"><Clock size={14} aria-hidden /><b>+{n.pct}%</b><span className="ads-sub">the plan sets it, {range.from === range.to ? `always +${range.to}%` : `${range.from} to ${range.to}%`}</span></span>
                : shut ? <span className="set">{locked && <LockKeyhole size={14} aria-hidden />}<b>+{n.pct}%</b><span className="ads-sub">{locked ? 'locked' : read ? 'only read' : c.brain ? 'the Brain sets it' : 'closed'}</span></span>
                : <div className="set"><PercentStepper size="sm" value={value(p.key)} min={0} max={900} step={5} suffix="%" aria-label={`${p.name}, percent`} onChange={(x) => setV({ ...v, [keyOf(c.id, p.key)]: x })} />{cost != null && <span className="ads-sub">a click up to <b>{euro(cost, c.currency)}</b></span>}{n.old != null && <span className={`ads-sub${value(p.key) === n.pct ? '' : ' ads-ghost'}`} aria-hidden={value(p.key) !== n.pct || undefined}>was +{n.old}%, on its way</span>}</div>}
              <Table label={p.name} columns={[`${b.days} days`, ' ']} align={[undefined, 'right']} rows={[
                ...(n.spendCents === undefined ? [] : [{ id: 'a', cells: ['ACoS', <b key="b">{a == null ? (n.clicks ? 'No sale' : '–') : pct(a)}</b>] }, { id: 's', cells: ['Spend', euro0(n.spendCents, c.currency)] }, { id: 'v', cells: ['Sales', euro0(n.salesCents, c.currency)] }]), { id: 'c', cells: ['Clicks', int(n.clicks)] },
                ...(n.spendCents === undefined ? [] : [{ id: 'p', cells: ['Price of a click', n.clicks ? euro(Math.round(n.spendCents / n.clicks), c.currency) : '–'] }]), { id: 'o', cells: ['Orders', int(n.orders)] }, { id: 'r', cells: ['Orders per 100 clicks', n.clicks ? pct((n.orders / n.clicks) * 100, 1) : '–'] }, { id: 'w', cells: ['Views', int(n.views)] }, { id: 't', cells: ['Clicks per 100 views', n.views ? pct((n.clicks / n.views) * 100, 1) : '–'] },
                { id: 'e', cells: ['Seen at the top', p.key !== 'top' ? <span key="e" className="ads-muted">Only for the top</span> : c.seenPct == null ? <span key="e" title="Not measured is not 0: Amazon has too few searches">Not measured</span> : <b key="e" title="Amazon’s own number">{Math.round(c.seenPct)} of 100 searches</b>] },
              ]} /></div>
          )
        })}</div>
        <Days id={c.id} currency={c.currency} />
      </div>}
      {tab === 'move' && (shutAll && shutAll !== held ? <Banner tone="info" title="Not possible for this campaign">{shutAll}.</Banner> : best ? <LessBody s={less} /> : <Tiles size="sm" metrics={[{ label: 'Best place', value: 'Not known', hint: 'No place has 10 clicks and a sale in these days' }]} />)}
      {tab === 'history' && <Changes one ask={`entityType=CAMPAIGN&entityId=${encodeURIComponent(c.id)}`} days={[30, 7, 90]} currencyOf={() => c.currency} held={held} places empty="Nobody changed its places in these days." onChanged={onSent} />}
    </DetailModal>
    {look === 'places' && <SendReview atOnce edits={edits} onSent={(went) => { setV((x) => Object.fromEntries(Object.entries(x).filter(([k]) => !went.includes(k)))); onSent() }} onClose={() => setLook(null)} />}
    {look === 'less' && <LessReview list={less.on} less={less.less} onSent={onSent} onClose={() => setLook(null)} />}
  </BoxesOf>)
}

function Days({ id, currency }: { id: string; currency: string | null }) {
  const read = useRead<{ items: Day[] }>(`money-pages/places/${encodeURIComponent(id)}/days?days=30`), items = read.data?.items
  if (!items) return read.error ? <NotRead what="The days" onRetry={() => void read.again()} /> : <ReadingLines rows={3} label="the days" />
  if (!items.some((d) => d.salesCents !== undefined)) return null
  return <Graph data={items.map((d) => ({ day: dateSaid(d.day), sales: (d.salesCents ?? 0) / 100, ...Object.fromEntries(PLACES.map((p) => [p.key, (d.spend[p.key]?.spendCents ?? 0) / 100])) })) as never} xKey="day" height={210} left={{ key: 'spend', label: 'Spend', axisLabel: 'Spend', color: 'var(--nds-viz-cat-1)', axis: 'left', shape: 'bar', format: (x) => euro(Math.round(x * 100), currency), stack: PLACES.map((p) => ({ key: p.key, label: p.name, color: p.color })) }} right={{ key: 'sales', label: 'Sales', axisLabel: 'Sales', color: 'var(--nds-viz-cat-2)', axis: 'right', format: (x) => euro0(x * 100, currency) }} />
}
