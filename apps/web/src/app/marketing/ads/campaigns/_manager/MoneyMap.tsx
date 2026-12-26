'use client'

/**
 * "Where the money goes": the markets under each other, the channels side by side. Every number is a button: press it and
 * the page looks only there; press it again and it looks everywhere. Beside it the days, together or side by side.
 */
import dynamic from 'next/dynamic'
import { memo, useEffect, useState } from 'react'
import { ChevronDown, ChevronUp, Info } from 'lucide-react'
import type { AdsPlacesAnswer, AdsPlacesSummary } from '@nexus/shared/ads-places'
import { Button, SegmentedControl, Skeleton, Tooltip } from '@/design-system/primitives'
import { ChannelMark, channelName, marketName, useWhere, type WhereSplit } from '../../_frame'
import { count, money } from './format'
import { NEEDS_MONEY } from '../../_shared/whole'
import { NO_MARKET, mainCurrency, moneyOnAxis, moneyTable, seesCost, seesSpend, splitDays, type MoneyMetric } from './overview'
import { Card } from './parts'

const HEIGHT = 292
const Bars = dynamic(() => import('@/design-system/components/PerformanceGraph').then((m) => m.PerformanceGraph), { ssr: false, loading: () => <div style={{ height: HEIGHT }} aria-hidden /> })
const METRICS: Array<{ value: MoneyMetric; label: string }> = [{ value: 'spend', label: 'Ads cost' }, { value: 'sales', label: 'Sales' }, { value: 'orders', label: 'Orders' }, { value: 'acos', label: 'ACoS' }]
const SPLITS: Array<{ value: WhereSplit; label: string }> = [{ value: 'none', label: 'Together' }, { value: 'channel', label: 'By channel' }, { value: 'market', label: 'By market' }]
const NEAR = 6
const KEY = 'nexus.ads.manager.map'

export const MoneyMap = memo(function MoneyMap({ places, summary, error }: { places: AdsPlacesAnswer | null; summary: AdsPlacesSummary | null; error: string | null }) {
  const where = useWhere()
  const [picked, setMetric] = useState<MoneyMetric>('spend')
  // Without the right to see money there is one number left to compare the places with.
  const see = seesSpend(summary) && (places?.places ?? []).every((p) => seesCost(p.numbers)), metric = see ? picked : 'orders', metrics = see ? METRICS : METRICS.filter((m) => m.value === 'orders')
  const [open, setOpen] = useState(true)
  const [more, setMore] = useState(false)
  useEffect(() => { try { setOpen(window.localStorage.getItem(KEY) !== '0') } catch { /* open */ } }, [])
  const fold = (next: boolean) => { setOpen(next); try { window.localStorage.setItem(KEY, next ? '1' : '0') } catch { /* for this visit */ } }
  const total = see && summary?.total.numbers.cost?.map((c) => money(c.spendCents, c.currency, true)).join(' + ')
  if (!open) return <div className="am-row"><Button size="sm" className="am-longbtn" onClick={() => fold(true)}><ChevronDown size={13} aria-hidden /> Where the money goes{total ? `: ${total} in ${where.places.length} ${where.places.length === 1 ? 'place' : 'places'}` : ''}</Button></div>

  const chosen = new Set(where.places.map((p) => p.id))
  const t = places && moneyTable(places.places, chosen, metric, more ? 99 : NEAR)
  const cards = places?.channels ?? []
  const only = (id: string) => where.set(where.choice.places?.length === 1 && where.choice.places[0] === id ? { channels: null, markets: null, places: null } : { places: [id] })
  const noSum = metric === 'sales' || metric === 'acos'
  const days = summary && splitDays(summary), axis = days && moneyOnAxis(days.rows)
  const cur = mainCurrency(summary), moreMoney = (summary?.total.numbers.cost?.length ?? 0) > 1
  return (
    <div className="am-omni" data-many={(t?.channels.length ?? 0) > 5 || undefined}>
      <Card title="Where the money goes" sub="Press a number to look only there."
        right={<div className="am-row am-tight"><SegmentedControl size="sm" ariaLabel="Number" value={metric} onChange={(v) => setMetric(v as MoneyMetric)} options={metrics} /><Button size="sm" variant="link" onClick={() => fold(false)}><ChevronUp size={13} aria-hidden /> Hide</Button></div>}>
        {!t ? (error ? <p className="am-sub">{error}</p> : <div className="am-col" role="status" aria-label="Reading where the money goes">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} height={48} />)}</div>)
          : !t.rows.length ? <p className="am-sub">No ads in these days.</p>
            : (
              <div className="am-money" role="group" aria-label={`${METRICS.find((m) => m.value === metric)!.label} by market and channel`} style={{ ['--n' as never]: t.channels.length }}>
                <span className="h">Market</span>
                {t.channels.map((c) => <span key={c} className="h r am-lv"><ChannelMark channel={c} size={15} />{channelName(c, cards)}</span>)}
                <span className="h r">All channels</span>
                {t.rows.map((r) => [
                  <span key={`${r.market}:n`} className="n">{r.market === NO_MARKET ? 'All markets' : marketName(r.market)}</span>,
                  ...r.cells.map((c, i) => (c
                    ? <Button variant="ghost" key={c.place.id} className="c" aria-pressed={!!where.choice.places?.includes(c.place.id)} data-off={!c.on || undefined} style={{ ['--w' as never]: c.weight.toFixed(3) }} title={`Look only at ${c.place.name}`} onClick={() => only(c.place.id)}><b>{c.words}</b><em>{c.under}</em></Button>
                    : <span key={`${r.market}:${t.channels[i]}`} className="none">No ads</span>)),
                  <span key={`${r.market}:t`} className="t"><b>{r.total}</b></span>,
                ])}
                <span className="n sum">Chosen</span>
                {t.chosen.byChannel.map((c, i) => <span key={t.channels[i]} className="t sum"><b>{c.words}</b></span>)}
                <span className="t sum"><b>{t.chosen.total}</b>{noSum && <em><Tooltip label="Every channel counts a sale in its own way: Amazon 7 days after a click, eBay 30 days. Added up, the number would be wrong." portal><span tabIndex={0}>no sum <Info size={11} aria-hidden className="am-inline" /></span></Tooltip></em>}</span>
                {(t.hidden > 0 || more) && <span className="all"><Button size="sm" variant="link" onClick={() => setMore(!more)}>{more ? `Show the ${NEAR} largest` : `Show ${t.hidden} more markets`}</Button></span>}
              </div>
            )}
      </Card>
      <Card title="Ads cost, day by day" sub={`${where.words}${where.split === 'none' ? '' : where.split === 'channel' ? ', by channel' : ', by market'}${moreMoney ? `. Only the places in ${cur}` : ''}`}
        right={<SegmentedControl size="sm" ariaLabel="Show" value={where.split} onChange={(v) => where.set({ split: v as WhereSplit })} options={SPLITS} />}>
        {!see ? <p className="am-sub">{NEEDS_MONEY}.</p> : days && axis
          ? <Bars key={`${where.split}${days.parts.length}`} data={axis.rows} xKey="day" height={HEIGHT}
              left={{ key: 'spend', label: axis.per > 1 ? 'Ads cost, in thousands' : 'Ads cost', color: 'var(--nds-viz-cat-1)', axis: 'left', shape: 'bar', format: (v: number) => money(v * axis.per * 100, cur, true), ...(where.split !== 'none' && days.parts.length ? { stack: days.parts.map((p, i) => ({ key: p.key, label: p.label, color: p.key === 'spend_rest' ? 'var(--nds-viz-neutral)' : `var(--nds-viz-cat-${i + 1})` })) } : {}) }}
              right={{ key: 'orders', label: 'Orders', color: 'var(--nds-viz-neutral)', axis: 'right', format: (v: number) => count(v) }} />
          : error ? <p className="am-sub">{error}</p> : <Skeleton height={HEIGHT} />}
      </Card>
    </div>
  )
})
